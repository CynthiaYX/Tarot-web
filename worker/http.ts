import type {
  EnhancementErrorCode,
  QuestionBlockCategory,
} from '../src/domain/tarot/enhancement'

/** 请求体硬上限：8 KiB（按实际 UTF-8 字节计，不信任 Content-Length）。 */
export const MAX_REQUEST_BYTES = 8 * 1024

export type WorkerErrorCode =
  | EnhancementErrorCode
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'METHOD_NOT_ALLOWED'

export const ERROR_HTTP_STATUS: Readonly<Record<WorkerErrorCode, number>> = {
  INVALID_INPUT: 400,
  VERSION_MISMATCH: 409,
  PAYLOAD_TOO_LARGE: 413,
  QUESTION_BLOCKED: 422,
  RATE_LIMITED: 429,
  BUDGET_EXCEEDED: 429,
  UPSTREAM_ERROR: 502,
  INVALID_OUTPUT: 502,
  TIMEOUT: 504,
  DISABLED: 503,
  NOT_CONFIGURED: 503,
  INTERNAL_ERROR: 500,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  METHOD_NOT_ALLOWED: 405,
}

/**
 * 所有 API 响应共用：不缓存、不嗅探。错误响应体只有稳定错误码
 * （仅 QUESTION_BLOCKED 额外带 category），绝不回显上游响应或堆栈。
 */
export function jsonResponse(
  status: number,
  body: unknown,
  extraHeaders: Readonly<Record<string, string>> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    },
  })
}

export function errorBody(
  code: WorkerErrorCode,
  category?: QuestionBlockCategory,
): { code: WorkerErrorCode; category?: QuestionBlockCategory } {
  if (code === 'QUESTION_BLOCKED' && category !== undefined) {
    return { code, category }
  }
  return { code }
}

/**
 * 来源校验只用于降低浏览器跨站滥用的风险，不是认证。
 * 同源判断基于请求 URL 的 origin；Origin / Sec-Fetch-Site 任一出现且不一致即拒绝，
 * 两者都缺失时（curl、服务端到服务端等非浏览器客户端）交由内容类型与大小限制约束。
 */
export function isSameOriginRequest(request: Request): boolean {
  let origin: string
  try {
    origin = new URL(request.url).origin
  } catch {
    return false
  }
  const originHeader = request.headers.get('origin')
  if (originHeader !== null && originHeader !== origin) return false
  const fetchSite = request.headers.get('sec-fetch-site')
  if (fetchSite !== null && fetchSite !== 'same-origin') return false
  return true
}

/** 仅接受 application/json（可带 charset=utf-8）；其它类型或参数一律拒绝。 */
export function isJsonContentType(value: string | null): boolean {
  if (value === null) return false
  const parts = value.split(';').map((part) => part.trim())
  const mediaType = parts[0]?.toLowerCase()
  if (mediaType !== 'application/json') return false
  for (const parameter of parts.slice(1)) {
    if (parameter === '') continue
    const equalIndex = parameter.indexOf('=')
    if (equalIndex <= 0) return false
    const name = parameter.slice(0, equalIndex).trim().toLowerCase()
    const rawValue = parameter.slice(equalIndex + 1).trim()
    const normalizedValue = rawValue.replace(/^"|"$/gu, '').toLowerCase()
    if (name !== 'charset' || (normalizedValue !== 'utf-8' && normalizedValue !== 'utf8')) {
      return false
    }
  }
  return true
}

export type BodyReadResult =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly code: 'INVALID_INPUT' | 'PAYLOAD_TOO_LARGE' }

function isByteChunk(value: unknown): value is Uint8Array {
  return value instanceof Uint8Array
}

/**
 * 声明长度与实际流都限制在 limit 字节内：
 * - Content-Length 非法 → 400；超过上限 → 413（不读 body）。
 * - 无长度或长度偏小的流式请求逐块计数；越界立即取消 reader 并返回 413。
 * - 只有完整读取、合法 UTF-8、可解析 JSON 才返回值；解析失败不修补。
 */
export async function readJsonBodyWithLimit(
  request: Request,
  limit: number = MAX_REQUEST_BYTES,
): Promise<BodyReadResult> {
  const declared = request.headers.get('content-length')
  if (declared !== null) {
    if (!/^\d+$/u.test(declared)) return { ok: false, code: 'INVALID_INPUT' }
    const declaredLength = Number(declared)
    if (!Number.isSafeInteger(declaredLength)) {
      return { ok: false, code: 'INVALID_INPUT' }
    }
    if (declaredLength > limit) return { ok: false, code: 'PAYLOAD_TOO_LARGE' }
  }

  const body = request.body
  if (body === null) return { ok: false, code: 'INVALID_INPUT' }

  let reader: ReadableStreamDefaultReader<Uint8Array>
  try {
    reader = body.getReader()
  } catch {
    return { ok: false, code: 'INVALID_INPUT' }
  }

  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!isByteChunk(value)) return { ok: false, code: 'INVALID_INPUT' }
      total += value.byteLength
      if (total > limit) {
        try {
          await reader.cancel()
        } catch {
          // 取消失败不影响 413 结论；不再继续读取。
        }
        return { ok: false, code: 'PAYLOAD_TOO_LARGE' }
      }
      chunks.push(value)
    }
  } catch {
    return { ok: false, code: 'INVALID_INPUT' }
  } finally {
    try {
      reader.releaseLock()
    } catch {
      // 已被取消/释放时忽略。
    }
  }

  if (total === 0) return { ok: false, code: 'INVALID_INPUT' }

  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }

  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return { ok: false, code: 'INVALID_INPUT' }
  }

  try {
    return { ok: true, value: JSON.parse(text) as unknown }
  } catch {
    return { ok: false, code: 'INVALID_INPUT' }
  }
}
