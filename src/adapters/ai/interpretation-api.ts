import type {
  EnhancementErrorCode,
  EnhancementRequest,
  EnhancementResponse,
  QuestionBlockCategory,
} from '@/domain/tarot/enhancement'
import {
  READING_PROMPT_VERSION,
  validateEnhancementRequest,
  validateEnhancementResponse,
} from '@/shared/tarot/enhancement-contract'

/**
 * 浏览器到 Worker 的唯一入口。端点固定为同源相对路径，不读取任何可配置
 * endpoint、密钥或模型参数；请求体只来自已规范化的最小事实契约。
 */
export const INTERPRETATION_API_PATH = '/api/v1/interpretations'
/** 仅计算 Worker 请求时间，不包含用户在浏览器完成挑战的时间。 */
export const INTERPRETATION_TIMEOUT_MS = 20_000

export type EnhancementApiFailureCode =
  | EnhancementErrorCode
  | 'NETWORK_ERROR'
  | 'FORBIDDEN'
  | 'CLIENT_TIMEOUT'
  | 'INVALID_RESPONSE'
  | 'ABORTED'

/** 只携带稳定分类，不保存上游正文、堆栈或响应文本。 */
export class EnhancementRequestError extends Error {
  readonly code: EnhancementApiFailureCode
  readonly category?: QuestionBlockCategory

  constructor(
    code: EnhancementApiFailureCode,
    category?: QuestionBlockCategory,
  ) {
    super(code)
    this.name = 'EnhancementRequestError'
    this.code = code
    if (category !== undefined) this.category = category
  }
}

export interface ReadingEnhancerOptions {
  readonly signal: AbortSignal
}

/** 结果页依赖注入的异步端口；实现不得包含密钥或自动重试。 */
export interface ReadingEnhancer {
  enhance(
    request: EnhancementRequest,
    options: ReadingEnhancerOptions,
  ): Promise<EnhancementResponse>
}

export interface EnhancerTimer {
  setTimeout(callback: () => void, delayMs: number): unknown
  clearTimeout(handle: unknown): void
}

export type EnhancerFetch = (
  input: string,
  init: RequestInit,
) => Promise<Response>

export interface BrowserReadingEnhancerOptions {
  readonly getToken: (signal: AbortSignal) => string | Promise<string>
  readonly fetch?: EnhancerFetch
  readonly timer?: EnhancerTimer
  readonly timeoutMs?: number
}

const defaultTimer: EnhancerTimer = {
  setTimeout: (callback, delayMs) => globalThis.setTimeout(callback, delayMs),
  clearTimeout: (handle) => {
    globalThis.clearTimeout(handle as Parameters<typeof globalThis.clearTimeout>[0])
  },
}

const BLOCK_CATEGORIES: readonly QuestionBlockCategory[] = [
  'crisis',
  'high-risk',
  'third-party-privacy',
  'future-prediction',
]

/**
 * HTTP 状态与稳定错误码的对应关系。错配、缺少 category、额外字段或非 JSON
 * 一律视为无效响应，而不是猜测服务端想表达什么。
 */
const STATUS_ERROR_CODES: Readonly<
  Partial<Record<number, readonly (EnhancementErrorCode | 'FORBIDDEN')[]>>
> = {
  400: ['INVALID_INPUT'],
  403: ['FORBIDDEN'],
  409: ['VERSION_MISMATCH'],
  413: ['PAYLOAD_TOO_LARGE'],
  422: ['QUESTION_BLOCKED'],
  429: ['RATE_LIMITED', 'BUDGET_EXCEEDED'],
  500: ['INTERNAL_ERROR'],
  502: ['UPSTREAM_ERROR', 'INVALID_OUTPUT'],
  503: ['DISABLED', 'NOT_CONFIGURED', 'BUDGET_EXCEEDED'],
  504: ['TIMEOUT'],
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function invalidResponse(): EnhancementRequestError {
  return new EnhancementRequestError('INVALID_RESPONSE')
}

function parseErrorBody(status: number, text: string): never {
  const allowedCodes = STATUS_ERROR_CODES[status]
  if (!allowedCodes) throw invalidResponse()

  let parsed: unknown
  try {
    parsed = JSON.parse(text) as unknown
  } catch {
    throw invalidResponse()
  }
  if (!isRecord(parsed)) throw invalidResponse()

  const keys = Object.keys(parsed)
  const code = parsed.code
  if (
    typeof code !== 'string' ||
    !allowedCodes.includes(code as EnhancementErrorCode)
  ) {
    throw invalidResponse()
  }

  if (code === 'QUESTION_BLOCKED') {
    const category = parsed.category
    if (
      keys.length !== 2 ||
      typeof category !== 'string' ||
      !BLOCK_CATEGORIES.includes(category as QuestionBlockCategory)
    ) {
      throw invalidResponse()
    }
    throw new EnhancementRequestError(
      'QUESTION_BLOCKED',
      category as QuestionBlockCategory,
    )
  }

  // 只有 422 QUESTION_BLOCKED 允许 category；其他错误严格只有 code 一个键。
  if (keys.length !== 1) throw invalidResponse()
  throw new EnhancementRequestError(code as EnhancementApiFailureCode)
}

function interpretResponse(
  status: number,
  text: string,
  request: EnhancementRequest,
): EnhancementResponse {
  if (status !== 200) return parseErrorBody(status, text)

  let parsed: unknown
  try {
    parsed = JSON.parse(text) as unknown
  } catch {
    throw invalidResponse()
  }
  const validated = validateEnhancementResponse(parsed, request, {
    promptVersion: READING_PROMPT_VERSION,
  })
  if (!validated.ok) throw invalidResponse()
  return validated.value
}

/**
 * 同源浏览器适配器。每次调用只发起一次 POST；不会重试。
 * 超时与取消都会中止底层 fetch，并用竞速保证即使 fetch 忽略 signal 也能结束。
 */
export function createBrowserReadingEnhancer(
  options: BrowserReadingEnhancerOptions,
): ReadingEnhancer {
  const fetchImpl: EnhancerFetch =
    options.fetch ??
    ((input, init) => globalThis.fetch(input, init))
  const timer = options.timer ?? defaultTimer
  const timeoutMs = options.timeoutMs ?? INTERPRETATION_TIMEOUT_MS

  return {
    async enhance(request, { signal }) {
      if (signal.aborted) throw new EnhancementRequestError('ABORTED')

      // 发请求前再次规范化与核对：只把契约白名单字段交给网络层。
      const validatedRequest = validateEnhancementRequest(request)
      if (!validatedRequest.ok) {
        throw new EnhancementRequestError(
          validatedRequest.code,
          validatedRequest.category,
        )
      }
      const normalizedRequest = validatedRequest.value

      let token: string
      try {
        const credential = options.getToken(signal)
        token = typeof credential === 'string' ? credential : await credential
      } catch {
        throw new EnhancementRequestError(signal.aborted ? 'ABORTED' : 'FORBIDDEN')
      }
      if (signal.aborted) throw new EnhancementRequestError('ABORTED')
      if (!token?.trim() || token.length > 2048) throw new EnhancementRequestError('FORBIDDEN')

      const controller = new AbortController()
      let settled = false
      let cleaned = false
      let timerHandle: unknown = undefined
      let rejectDecision!: (error: EnhancementRequestError) => void
      const decision = new Promise<never>((_resolve, reject) => {
        rejectDecision = reject
      })

      function cleanup(): void {
        if (cleaned) return
        cleaned = true
        timer.clearTimeout(timerHandle)
        signal.removeEventListener('abort', onExternalAbort)
      }

      function onExternalAbort(): void {
        if (settled) return
        settled = true
        cleanup()
        rejectDecision(new EnhancementRequestError('ABORTED'))
        controller.abort()
      }

      function onTimeout(): void {
        if (settled) return
        settled = true
        cleanup()
        rejectDecision(new EnhancementRequestError('CLIENT_TIMEOUT'))
        controller.abort()
      }

      signal.addEventListener('abort', onExternalAbort, { once: true })
      timerHandle = timer.setTimeout(onTimeout, timeoutMs)

      const operation = (async (): Promise<EnhancementResponse> => {
        let response: Response
        try {
          response = await fetchImpl(INTERPRETATION_API_PATH, {
            method: 'POST',
            headers: {
              accept: 'application/json',
              'content-type': 'application/json',
              'X-Turnstile-Token': token,
            },
            body: JSON.stringify(normalizedRequest),
            signal: controller.signal,
            credentials: 'same-origin',
            cache: 'no-store',
            redirect: 'error',
          })
        } catch {
          throw new EnhancementRequestError('NETWORK_ERROR')
        }

        let text: string
        try {
          text = await response.text()
        } catch {
          throw new EnhancementRequestError('NETWORK_ERROR')
        }
        return interpretResponse(response.status, text, normalizedRequest)
      })().then(
        (response) => {
          if (!settled) {
            settled = true
            cleanup()
          }
          return response
        },
        (error: unknown) => {
          if (!settled) {
            settled = true
            cleanup()
          }
          throw error
        },
      )

      try {
        return await Promise.race([operation, decision])
      } catch (error) {
        if (error instanceof EnhancementRequestError) throw error
        throw invalidResponse()
      }
    },
  }
}
