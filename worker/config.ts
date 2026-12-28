/**
 * Worker 运行配置：开关、供应商选择、模型端点与费用保护。
 *
 * 生产 fail-closed 约定：
 * - AI_ENABLED 只有严格的字符串 "true" 才开启；默认/未设置 = 关闭。
 * - 生产只允许显式 production + deepseek + deepseek-flash；fake、通用聊天端点和
 *   DeepSeek 模型默认值/其它白名单模型只允许在 test 使用。绝不回退到其它供应商。
 * - 真实聊天接口必须同时提供 https 端点、模型 ID、MODEL_API_KEY（仅 Secret）、
 *   Turnstile 验证配置、Cloudflare Rate Limiting binding，以及供应商硬预算的显式声明。限流阈值只由
 *   Wrangler 的 ratelimits binding 配置决定，不接受可被误认为生效的环境变量。
 *   缺任何一项都不启用，不构造供应商，不调用上游。
 * - 预算声明 AI_PROVIDER_HARD_BUDGET_CONFIGURED 只是操作者在供应商后台已设置硬预算的
 *   声明，Worker 无法在本机验证它；实际硬上限必须在供应商侧配置并演练。
 */

export const MODEL_TIMEOUT_MS = 15_000
export const MAX_OUTPUT_TOKENS = 1_600
export const FAKE_MODEL_ID_DEFAULT = 'fake-reading-model'
/** DeepSeek 只允许固定官方端点；不从环境变量读取可改写端点。 */
export const DEEPSEEK_API_ENDPOINT = 'https://api.deepseek.com/chat/completions'
export const DEEPSEEK_PRODUCTION_MODEL = 'deepseek-flash'
export const DEEPSEEK_DEFAULT_MODEL = DEEPSEEK_PRODUCTION_MODEL
export const DEEPSEEK_MODEL_IDS = ['deepseek-flash', 'deepseek-v4-pro'] as const

export interface RateLimiterBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>
}

export interface AssetsBinding {
  fetch(request: Request): Promise<Response>
}

export interface WorkerEnv {
  readonly APP_ENV?: string
  readonly APP_RELEASE_VERSION?: string
  readonly ANALYTICS_ENABLED?: string
  readonly FEEDBACK_ENABLED?: string
  readonly PRODUCT_DB?: import('./d1').D1Database
  readonly ANALYTICS_RATE_LIMITER?: RateLimiterBinding
  readonly FEEDBACK_RATE_LIMITER?: RateLimiterBinding
  readonly AI_ENABLED?: string
  readonly AI_PROVIDER?: string
  readonly AI_MODEL_ID?: string
  readonly AI_MODEL_ENDPOINT?: string
  readonly MODEL_API_KEY?: string
  readonly TURNSTILE_SECRET_KEY?: string
  readonly TURNSTILE_EXPECTED_HOSTNAME?: string
  readonly AI_PROVIDER_HARD_BUDGET_CONFIGURED?: string
  readonly AI_RATE_LIMITER?: RateLimiterBinding
  readonly AI_FAKE_SCENARIO?: string
  readonly AI_FAKE_RESPONSE_JSON?: string
  readonly AI_FAKE_DELAY_MS?: string
  readonly ASSETS?: AssetsBinding
  /** 私有运营看板：四项全部配置后才允许访问，缺项或空值一律拒绝。 */
  readonly ADMIN_HOSTNAME?: string
  readonly ACCESS_TEAM_DOMAIN?: string
  readonly ACCESS_AUD?: string
  readonly ACCESS_ALLOWED_EMAILS?: string
}

export const FAKE_SCENARIOS = [
  'ok',
  'blocked',
  'invalid-json',
  'extra-field',
  'truncated',
  'upstream-error',
  'disconnect',
  'timeout',
  'raw',
] as const

export type FakeScenario = (typeof FAKE_SCENARIOS)[number]

export interface FakeProviderEnv {
  readonly scenario: FakeScenario
  readonly responseJson: string
  readonly delayMs: number
}

export interface ProtectionConfig {
  readonly rateLimiter: RateLimiterBinding
  readonly hardBudgetConfigured: true
}

export interface FakeRuntimeConfig extends ProtectionConfig {
  readonly provider: 'fake'
  readonly appEnv: 'test'
  readonly modelId: string
  readonly fake: FakeProviderEnv
}

export interface TurnstileConfig {
  readonly secret: string
  readonly hostname: string
  readonly localTest: boolean
}

export interface ChatRuntimeConfig extends ProtectionConfig {
  readonly turnstile: TurnstileConfig
  readonly provider: 'chat-completions'
  readonly appEnv: 'test'
  readonly modelId: string
  readonly endpoint: string
  readonly apiKey: string
}

export interface DeepSeekRuntimeConfig extends ProtectionConfig {
  readonly turnstile: TurnstileConfig
  readonly provider: 'deepseek'
  readonly appEnv: 'test' | 'production'
  readonly modelId: string
  readonly endpoint: typeof DEEPSEEK_API_ENDPOINT
  readonly apiKey: string
}

export type RuntimeConfig = FakeRuntimeConfig | ChatRuntimeConfig | DeepSeekRuntimeConfig

export type ConfigFailureReason =
  | 'disabled'
  | 'provider'
  | 'fake-not-allowed'
  | 'fake-scenario'
  | 'fake-delay'
  | 'endpoint'
  | 'model-id'
  | 'api-key'
  | 'turnstile'
  | 'budget'
  | 'rate-limiter'
  | 'deepseek-not-allowed'
  | 'deepseek-model'

export type ConfigResult =
  | { readonly ok: true; readonly config: RuntimeConfig }
  | { readonly ok: false; readonly reason: ConfigFailureReason }

function fail(reason: ConfigFailureReason): ConfigResult {
  return { ok: false, reason }
}

function trimmed(value: string | undefined): string {
  return typeof value === 'string' ? value.trim() : ''
}

function isRateLimiterBinding(value: unknown): value is RateLimiterBinding {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { limit?: unknown }).limit === 'function'
  )
}

function parseDelay(value: string | undefined): number | null {
  const raw = trimmed(value)
  if (raw === '') return 0
  if (!/^\d+$/u.test(raw)) return null
  const parsed = Number(raw)
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > 120_000) return null
  return parsed
}

function parseEndpoint(value: string): string | null {
  try {
    const url = new URL(value)
    if (
      url.protocol !== 'https:' ||
      url.hostname.length === 0 ||
      url.username !== '' ||
      url.password !== '' ||
      url.hash !== ''
    ) {
      return null
    }
    return url.toString()
  } catch {
    return null
  }
}

function readTurnstile(env: WorkerEnv): TurnstileConfig | null {
  const secret = trimmed(env.TURNSTILE_SECRET_KEY)
  const hostname = trimmed(env.TURNSTILE_EXPECTED_HOSTNAME).toLowerCase()
  if (!/^[a-z0-9.-]+$/u.test(hostname)) return null
  // 官方始终成功的测试密钥只能用于本机联调；不允许生产接受任何测试密钥。
  const localTest = env.APP_ENV === 'test' &&
    (hostname === 'localhost' || hostname === '127.0.0.1') &&
    secret === '1x0000000000000000000000000000000AA'
  if (!localTest && !/^0x[\w-]+$/u.test(secret)) return null
  return { secret, hostname, localTest }
}

function readProtections(env: WorkerEnv): ConfigResult | ProtectionConfig {
  if (env.AI_PROVIDER_HARD_BUDGET_CONFIGURED !== 'true') return fail('budget')
  const rateLimiter = env.AI_RATE_LIMITER
  if (!isRateLimiterBinding(rateLimiter)) return fail('rate-limiter')
  return {
    rateLimiter,
    hardBudgetConfigured: true,
  }
}

function isConfigFailure(value: ConfigResult | ProtectionConfig): value is ConfigResult {
  return 'ok' in value
}

/**
 * 解析本次请求可用的服务端配置。调用方必须先确认 AI_ENABLED === "true"，
 * 否则关闭状态不应走到这里（也就不会读取任何密钥或模型字段）。
 */
export function resolveRuntimeConfig(env: WorkerEnv): ConfigResult {
  if (env.AI_ENABLED !== 'true') return fail('disabled')

  const provider = env.APP_ENV === 'test' ? trimmed(env.AI_PROVIDER) : env.AI_PROVIDER

  if (provider === 'fake') {
    if (env.APP_ENV !== 'test') return fail('fake-not-allowed')
    const scenarioRaw = trimmed(env.AI_FAKE_SCENARIO) || 'ok'
    if (!(FAKE_SCENARIOS as readonly string[]).includes(scenarioRaw)) {
      return fail('fake-scenario')
    }
    const delayMs = parseDelay(env.AI_FAKE_DELAY_MS)
    if (delayMs === null) return fail('fake-delay')
    const protections = readProtections(env)
    if (isConfigFailure(protections)) return protections
    const requestedModelId = trimmed(env.AI_MODEL_ID)
    if (requestedModelId.length > 200) return fail('model-id')
    return {
      ok: true,
      config: {
        provider: 'fake',
        appEnv: 'test',
        modelId: requestedModelId || FAKE_MODEL_ID_DEFAULT,
        fake: {
          scenario: scenarioRaw as FakeScenario,
          responseJson: env.AI_FAKE_RESPONSE_JSON ?? '',
          delayMs,
        },
        ...protections,
      },
    }
  }

  if (provider === 'chat-completions') {
    if (env.APP_ENV !== 'test') return fail('provider')
    const endpointRaw = trimmed(env.AI_MODEL_ENDPOINT)
    const endpoint = endpointRaw === '' ? null : parseEndpoint(endpointRaw)
    if (endpoint === null) return fail('endpoint')
    const modelId = trimmed(env.AI_MODEL_ID)
    if (modelId.length === 0 || modelId.length > 200) return fail('model-id')
    const apiKey = trimmed(env.MODEL_API_KEY)
    if (apiKey.length === 0) return fail('api-key')
    const protections = readProtections(env)
    if (isConfigFailure(protections)) return protections
    const turnstile = readTurnstile(env)
    if (!turnstile) return fail('turnstile')
    return {
      ok: true,
      config: {
        provider: 'chat-completions',
        turnstile,
        appEnv: 'test',
        modelId,
        endpoint,
        apiKey,
        ...protections,
      },
    }
  }

  if (provider === 'deepseek') {
    const appEnv = env.APP_ENV
    let modelId: string
    if (appEnv === 'production') {
      if (env.AI_MODEL_ID !== DEEPSEEK_PRODUCTION_MODEL) return fail('deepseek-model')
      modelId = DEEPSEEK_PRODUCTION_MODEL
    } else if (appEnv === 'test') {
      modelId = trimmed(env.AI_MODEL_ID) || DEEPSEEK_DEFAULT_MODEL
      if (!(DEEPSEEK_MODEL_IDS as readonly string[]).includes(modelId)) {
        return fail('deepseek-model')
      }
    } else {
      return fail('deepseek-not-allowed')
    }
    const protections = readProtections(env)
    if (isConfigFailure(protections)) return protections
    const apiKey = trimmed(env.MODEL_API_KEY)
    if (apiKey.length === 0) return fail('api-key')
    const turnstile = readTurnstile(env)
    if (!turnstile) return fail('turnstile')
    return {
      ok: true,
      config: {
        provider: 'deepseek',
        turnstile,
        appEnv,
        modelId,
        endpoint: DEEPSEEK_API_ENDPOINT,
        apiKey,
        ...protections,
      },
    }
  }

  return fail('provider')
}
