import type {
  EnhancementRequest,
  EnhancementResponse,
  EnhancementTextPatch,
} from '../src/domain/tarot/enhancement'
import {
  READING_PROMPT_VERSION,
  validateEnhancementRequest,
  validateEnhancementResponse,
  validateModelOutput,
} from '../src/shared/tarot/enhancement-contract'
import {
  TAROT_CONTENT_VERSION,
  THREE_CARD_SPREAD,
} from '../src/content/tarot'
import { TAROT_ENGINE_VERSION } from '../src/domain/tarot/versions'
import {
  MAX_OUTPUT_TOKENS,
  MODEL_TIMEOUT_MS,
  resolveRuntimeConfig,
  type RuntimeConfig,
  type WorkerEnv,
} from './config'
import { buildModelContext } from './context'
import {
  createBindingRateLimitGuard,
  createProviderHardBudgetDeclarationGuard,
  verifyTurnstile,
  type BudgetGuard,
  type RateLimitGuard,
} from './guards'
import {
  ERROR_HTTP_STATUS,
  MAX_REQUEST_BYTES,
  errorBody,
  isJsonContentType,
  isSameOriginRequest,
  jsonResponse,
  readJsonBodyWithLimit,
  type WorkerErrorCode,
} from './http'
import {
  consoleMetricsLogger,
  safeLog,
  type InterpretationMetric,
  type MetricsLogger,
  type ModelTokenUsage,
  type UpstreamFailureReason,
} from './logger'
import { READING_ZH_V5_SYSTEM_PROMPT } from './prompts'
import { createModelProvider, type FetchLike } from './providers'
import { ANALYTICS_PATH, FEEDBACK_PATH, handleProductRequest } from './product'
import { handleAdminRequest, isAdminPath } from './admin'

export const INTERPRETATIONS_PATH = '/api/v1/interpretations'

export interface WorkerDeps {
  /** 测试注入；生产使用全局 fetch。 */
  readonly fetchImpl?: FetchLike
  readonly siteverifyFetch?: FetchLike
  readonly logger?: MetricsLogger
  readonly now?: () => number
  readonly timeoutMs?: number
  /** 显式注入的限流/预算守卫；覆盖生产默认（Cloudflare binding + 硬预算声明）。 */
  readonly rateLimitGuard?: RateLimitGuard
  readonly budgetGuard?: BudgetGuard
  readonly clientKey?: (request: Request) => string
}

interface Outcome {
  readonly response: Response
  readonly code?: WorkerErrorCode
  readonly modelId?: string
  readonly promptVersion?: string
  readonly usage?: ModelTokenUsage
  readonly upstreamStatus?: number
  readonly upstreamReason?: UpstreamFailureReason
}

type ProviderConfig = RuntimeConfig

function failure(
  code: WorkerErrorCode,
  category?: Parameters<typeof errorBody>[1],
  extra?: {
    readonly headers?: Readonly<Record<string, string>>
    readonly modelId?: string
    readonly promptVersion?: string
    readonly usage?: ModelTokenUsage
    readonly upstreamStatus?: number
    readonly upstreamReason?: UpstreamFailureReason
  },
): Outcome {
  return {
    response: jsonResponse(
      ERROR_HTTP_STATUS[code],
      errorBody(code, category),
      extra?.headers,
    ),
    code,
    ...(extra?.modelId !== undefined ? { modelId: extra.modelId } : {}),
    ...(extra?.promptVersion !== undefined ? { promptVersion: extra.promptVersion } : {}),
    ...(extra?.usage !== undefined ? { usage: extra.usage } : {}),
    ...(extra?.upstreamStatus !== undefined ? { upstreamStatus: extra.upstreamStatus } : {}),
    ...(extra?.upstreamReason !== undefined ? { upstreamReason: extra.upstreamReason } : {}),
  }
}

function isApiPath(pathname: string): boolean {
  return pathname === '/api' || pathname.startsWith('/api/')
}

function isPrivateAppPath(pathname: string): boolean {
  // app.html 是构建产物文件名；静态资源层将 .html 规范化到 /app，内部必须
  // 直接请求规范地址，否则浏览器会收到 307 并改变 SPA 看到的路径。
  if (pathname === '/app' || pathname === '/app.html') return true
  return ['/question', '/reading', '/result'].some(
    (base) => pathname === base || pathname.startsWith(`${base}/`),
  )
}

function withRobotsHeader(response: Response): Response {
  const headers = new Headers(response.headers)
  headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive')
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

function defaultClientKey(request: Request): string {
  const connectingIp = request.headers.get('cf-connecting-ip')
  const trimmed = connectingIp === null ? '' : connectingIp.trim()
  return trimmed === '' ? 'anonymous' : trimmed
}

function retryAfterHeader(seconds: number | undefined): Readonly<Record<string, string>> {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return {}
  return { 'Retry-After': String(Math.max(1, Math.ceil(seconds))) }
}

function hasValidVersions(request: EnhancementRequest): boolean {
  return (
    request.contentVersion === TAROT_CONTENT_VERSION &&
    request.engineVersion === TAROT_ENGINE_VERSION &&
    request.spreadVersion === THREE_CARD_SPREAD.version
  )
}

/**
 * 创建 Worker 处理器。所有 API 路由均为 JSON、no-store；非 API 路径原样交给
 * 静态资源 binding（生产为 Cloudflare Assets，SPA 路由回退由 not_found_handling 处理）。
 */
export function createWorker(deps: WorkerDeps = {}) {
  const logger = deps.logger ?? consoleMetricsLogger
  const now = deps.now ?? (() => Date.now())

  async function executeInterpretation(
    request: Request,
    env: WorkerEnv,
  ): Promise<Outcome> {
    // 1) 功能开关最先判断：关闭时只读 AI_ENABLED，不读任何密钥/配置，不调用上游。
    if (env.AI_ENABLED !== 'true') {
      return failure('DISABLED')
    }

    if (request.method !== 'POST') {
      return failure('METHOD_NOT_ALLOWED', undefined, { headers: { Allow: 'POST' } })
    }

    const resolved = resolveRuntimeConfig(env)
    if (!resolved.ok) {
      // 不把具体缺失项暴露给匿名调用方；服务端配置错误只体现在稳定码上。
      return failure('NOT_CONFIGURED')
    }
    const config: ProviderConfig = resolved.config
    const modelInfo = {
      modelId: config.modelId,
      promptVersion: READING_PROMPT_VERSION,
    }

    if (!isSameOriginRequest(request)) {
      return failure('FORBIDDEN', undefined, modelInfo)
    }

    if (!isJsonContentType(request.headers.get('content-type'))) {
      return failure('INVALID_INPUT', undefined, modelInfo)
    }

    const read = await readJsonBodyWithLimit(request, MAX_REQUEST_BYTES)
    if (!read.ok) {
      return failure(read.code, undefined, modelInfo)
    }

    // 2) 共享契约：严格结构、规范化问题、安全检查、版本/牌阵/牌位事实。
    const validated = validateEnhancementRequest(read.value)
    if (!validated.ok) {
      return failure(validated.code, validated.category, modelInfo)
    }
    const enhancementRequest = validated.value

    // 3) 核对可信版本；Worker 不再生成规则基准或跨牌推断。
    if (!hasValidVersions(enhancementRequest)) {
      return failure('VERSION_MISMATCH', undefined, modelInfo)
    }

    // 4) 白名单上下文；问题只作为数据进入独立 user 消息。
    let userData: string
    try {
      const context = buildModelContext({
        request: enhancementRequest,
        modelId: config.modelId,
        promptVersion: READING_PROMPT_VERSION,
      })
      userData = JSON.stringify(context)
    } catch {
      return failure('INTERNAL_ERROR', undefined, modelInfo)
    }

    // 5) 匿名限流：生产必须由 Cloudflare Rate Limiting binding 提供原子保护。
    let clientKey: string
    try {
      clientKey = deps.clientKey ? deps.clientKey(request) : defaultClientKey(request)
    } catch {
      return failure('INTERNAL_ERROR', undefined, modelInfo)
    }
    let rateGuard: RateLimitGuard
    try {
      rateGuard = deps.rateLimitGuard ?? createBindingRateLimitGuard(config.rateLimiter)
    } catch {
      return failure('NOT_CONFIGURED', undefined, modelInfo)
    }
    let rateAllowed: boolean
    let retryAfter: number | undefined
    try {
      const decision = await rateGuard.check({ clientKey })
      rateAllowed = decision.allowed === true
      retryAfter = decision.retryAfterSeconds
    } catch {
      return failure('NOT_CONFIGURED', undefined, modelInfo)
    }
    if (!rateAllowed) {
      return failure('RATE_LIMITED', undefined, {
        ...modelInfo,
        headers: retryAfterHeader(retryAfter),
      })
    }

    // 非 fake 请求必须在限流后、预占预算前完成一次服务端验证。
    if (config.provider !== 'fake' &&
      !(await verifyTurnstile(request, config.turnstile, deps.siteverifyFetch))) {
      return failure('FORBIDDEN', undefined, modelInfo)
    }

    // 6) 预算保护：默认是供应商硬预算的显式声明守卫；缺失/拒绝都不调用上游。
    let budgetGuard: BudgetGuard
    try {
      budgetGuard =
        deps.budgetGuard ?? createProviderHardBudgetDeclarationGuard(config.hardBudgetConfigured)
    } catch {
      return failure('NOT_CONFIGURED', undefined, modelInfo)
    }
    let budgetAllowed: boolean
    try {
      const decision = await budgetGuard.reserve({
        modelId: config.modelId,
        estimatedMaxOutputTokens: MAX_OUTPUT_TOKENS,
      })
      budgetAllowed = decision.allowed === true
    } catch {
      return failure('NOT_CONFIGURED', undefined, modelInfo)
    }
    if (!budgetAllowed) {
      return failure('BUDGET_EXCEEDED', undefined, modelInfo)
    }

    // 7) 调用供应商（15 秒 AbortSignal 超时）；上游异常一律映射为稳定码。
    const provider = createModelProvider(config, { fetchImpl: deps.fetchImpl })
    const controller = new AbortController()
    let timedOut = false
    const timeoutMs =
      typeof deps.timeoutMs === 'number' && Number.isFinite(deps.timeoutMs) && deps.timeoutMs > 0
        ? deps.timeoutMs
        : MODEL_TIMEOUT_MS
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, timeoutMs)

    let result: Awaited<ReturnType<typeof provider.invoke>>
    try {
      result = await provider.invoke({
        systemPrompt: READING_ZH_V5_SYSTEM_PROMPT,
        userData,
        signal: controller.signal,
      })
    } catch {
      clearTimeout(timer)
      const aborted = timedOut || controller.signal.aborted
      return failure(aborted ? 'TIMEOUT' : 'UPSTREAM_ERROR', undefined, modelInfo)
    }
    clearTimeout(timer)

    // 即使供应商忽略了 AbortSignal 或恰好在超时后返回，也必须按 504 处理。
    if (timedOut || controller.signal.aborted) {
      return failure('TIMEOUT', undefined, modelInfo)
    }

    if (!result.ok) {
      return failure(result.error, undefined, {
        ...modelInfo,
        ...(result.upstreamStatus !== undefined
          ? { upstreamStatus: result.upstreamStatus }
          : {}),
        ...(result.upstreamReason !== undefined
          ? { upstreamReason: result.upstreamReason }
          : {}),
      })
    }

    const usage = result.usage
    const withUsage = {
      ...modelInfo,
      ...(usage !== undefined ? { usage } : {}),
    }

    // 8) 本地严格校验模型 JSON，再组装响应并做最终契约检查；绝不修补或截断。
    let parsed: unknown
    try {
      parsed = JSON.parse(result.content) as unknown
    } catch {
      return failure('INVALID_OUTPUT', undefined, withUsage)
    }
    const modelOutput = validateModelOutput(parsed, enhancementRequest)
    if (!modelOutput.ok) {
      return failure('INVALID_OUTPUT', undefined, withUsage)
    }
    if (modelOutput.value.status === 'blocked') {
      return failure('QUESTION_BLOCKED', modelOutput.value.category, withUsage)
    }
    const value = modelOutput.value
    const patch: EnhancementTextPatch = {
      summary: value.summary,
      interpretations: value.interpretations,
      synthesis: value.synthesis,
      action: value.action,
      caution: value.caution,
      progressSignal: value.progressSignal,
      reflections: value.reflections,
    }
    const candidate: EnhancementResponse = {
      patch,
      meta: {
        modelId: config.modelId,
        promptVersion: READING_PROMPT_VERSION,
        contentVersion: enhancementRequest.contentVersion,
        engineVersion: enhancementRequest.engineVersion,
        spreadVersion: enhancementRequest.spreadVersion,
      },
    }
    const checked = validateEnhancementResponse(candidate, enhancementRequest, {
      modelId: config.modelId,
      promptVersion: READING_PROMPT_VERSION,
    })
    if (!checked.ok) {
      return failure('INVALID_OUTPUT', undefined, withUsage)
    }
    return {
      response: jsonResponse(200, checked.value),
      modelId: config.modelId,
      promptVersion: READING_PROMPT_VERSION,
      ...(usage !== undefined ? { usage } : {}),
    }
  }

  return {
    async fetch(request: Request, env: WorkerEnv): Promise<Response> {
      const startedAt = now()

      const finish = (outcome: Outcome): Response => {
        const metric: InterpretationMetric = {
          event: 'ai_interpretation',
          status: outcome.response.status,
          ...(outcome.code !== undefined ? { code: outcome.code } : {}),
          durationMs: Math.max(0, Math.round(now() - startedAt)),
          ...(outcome.modelId !== undefined ? { modelId: outcome.modelId } : {}),
          ...(outcome.promptVersion !== undefined
            ? { promptVersion: outcome.promptVersion }
            : {}),
          ...(outcome.usage?.inputTokens !== undefined
            ? { inputTokens: outcome.usage.inputTokens }
            : {}),
          ...(outcome.usage?.outputTokens !== undefined
            ? { outputTokens: outcome.usage.outputTokens }
            : {}),
          ...(outcome.usage?.totalTokens !== undefined
            ? { totalTokens: outcome.usage.totalTokens }
            : {}),
          ...(outcome.upstreamStatus !== undefined
            ? { upstreamStatus: outcome.upstreamStatus }
            : {}),
          ...(outcome.upstreamReason !== undefined
            ? { upstreamReason: outcome.upstreamReason }
            : {}),
        }
        safeLog(logger, metric)
        return outcome.response
      }

      let pathname: string
      try {
        pathname = new URL(request.url).pathname
      } catch {
        return finish(failure('INTERNAL_ERROR'))
      }

      if (pathname === INTERPRETATIONS_PATH) {
        try {
          return finish(await executeInterpretation(request, env))
        } catch {
          return finish(failure('INTERNAL_ERROR'))
        }
      }

      // 产品统计与反馈不进入 AI 指标日志；处理函数自行保证 no-store 与稳定错误码。
      if (pathname === ANALYTICS_PATH || pathname === FEEDBACK_PATH) {
        return (await handleProductRequest(request, env, pathname)) ?? failure('NOT_FOUND').response
      }

      // 私有运营看板独立鉴权，不进入 AI 指标日志或公开静态资源回退。
      if (isAdminPath(pathname)) {
        return withRobotsHeader(
          await handleAdminRequest(request, env, {
            ...(deps.fetchImpl !== undefined ? { fetchImpl: deps.fetchImpl } : {}),
            now: () => new Date(now()),
          }),
        )
      }

      if (isApiPath(pathname)) {
        return finish(failure('NOT_FOUND'))
      }

      // 非 API：不解析 body、不 JSON 化、不套用 API 限制；公共静态页原样交给
      // assets binding。私人 SPA 路径只映射到 noindex 的应用壳规范地址 /app，绝不回退首页，
      // 未知公共路径由 404-page 处理，避免搜索引擎把错误网址当首页收录。
      if (env.ASSETS !== undefined) {
        const privateApp = isPrivateAppPath(pathname)
        const assetRequest = privateApp && (request.method === 'GET' || request.method === 'HEAD')
          ? new Request(new URL('/app', request.url), request)
          : request
        const response = await env.ASSETS.fetch(assetRequest)
        return isPrivateAppPath(pathname) ? withRobotsHeader(response) : response
      }
      const missing = new Response('Not Found', {
        status: 404,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      })
      return isPrivateAppPath(pathname) ? withRobotsHeader(missing) : missing
    },
  }
}
