/**
 * 聚合指标日志。字段是封闭白名单：不包含问题正文、IP、请求体、密钥、
 * 上游原始响应或堆栈。日志实现可注入，失败不影响请求处理。
 */

export interface ModelTokenUsage {
  readonly inputTokens?: number
  readonly outputTokens?: number
  readonly totalTokens?: number
}

/**
 * 仅描述上游失败的稳定类别，不包含上游正文或原始错误。用于本机排查
 * 鉴权、余额、限流等问题；浏览器仍只收到原有的 UPSTREAM_ERROR。
 */
export type UpstreamFailureReason =
  | 'AUTH'
  | 'BALANCE'
  | 'RATE_LIMIT'
  | 'REQUEST_REJECTED'
  | 'SERVER_UNAVAILABLE'
  | 'REDIRECT'
  | 'NETWORK'
  | 'PROTOCOL'

export interface InterpretationMetric {
  readonly event: 'ai_interpretation'
  readonly status: number
  readonly code?: string
  readonly durationMs: number
  readonly modelId?: string
  readonly promptVersion?: string
  readonly inputTokens?: number
  readonly outputTokens?: number
  readonly totalTokens?: number
  readonly upstreamStatus?: number
  readonly upstreamReason?: UpstreamFailureReason
}

export interface MetricsLogger {
  log(metric: InterpretationMetric): void
}

const ALLOWED_KEYS: ReadonlySet<string> = new Set<keyof InterpretationMetric>([
  'event',
  'status',
  'code',
  'durationMs',
  'modelId',
  'promptVersion',
  'inputTokens',
  'outputTokens',
  'totalTokens',
  'upstreamStatus',
  'upstreamReason',
])

/** 再次按白名单裁剪字段，防止调用方意外夹带额外属性进入日志。 */
export function sanitizeMetric(metric: InterpretationMetric): InterpretationMetric {
  const output: Record<string, unknown> = {}
  for (const key of ALLOWED_KEYS) {
    const value = (metric as unknown as Record<string, unknown>)[key]
    if (value === undefined) continue
    if (typeof value === 'number') {
      if (Number.isFinite(value)) output[key] = value
    } else if (typeof value === 'string') {
      output[key] = value
    }
  }
  return output as unknown as InterpretationMetric
}

export const consoleMetricsLogger: MetricsLogger = {
  log(metric) {
    try {
      console.log(JSON.stringify(sanitizeMetric(metric)))
    } catch {
      // 聚合日志失败不应影响用户请求。
    }
  },
}

export function safeLog(logger: MetricsLogger, metric: InterpretationMetric): void {
  try {
    logger.log(sanitizeMetric(metric))
  } catch {
    // 注入的 logger 抛错不能泄漏或改变响应。
  }
}

export function normalizeTokenCount(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined
  if (!Number.isSafeInteger(value)) return undefined
  return value
}
