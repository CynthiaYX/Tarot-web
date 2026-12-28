/**
 * 产品统计与站内反馈写入接口。
 *
 * 隐私边界：
 * - 只接受共享白名单契约；不记录请求体、IP、UA、问题、牌面、解读正文或会话标识。
 * - 事件/反馈凭据只保存 48 小时用于防重放；聚合计数保留 90 天。
 * - 关闭开关、缺 D1 或限流绑定时 fail-closed（503），不写任何数据。
 */
import type { WorkerEnv } from './config'
import type { D1Database } from './d1'
import {
  ANALYTICS_BATCH_MAX_BYTES,
  COHORT_METRICS,
  FEEDBACK_REASONS_WINDOW_MS,
  FEEDBACK_REQUEST_MAX_BYTES,
  PRODUCT_COUNTS_RETENTION_DAYS,
  PRODUCT_RECEIPTS_RETENTION_MS,
  RETURN_METRICS,
  SESSION_ATTRIBUTED_METRICS,
  beijingDay,
  dayBefore,
  dayDifference,
  dayToUtcMs,
  isFeedbackRating,
  isFeedbackReason,
  normalizeReasons,
  reasonsForRating,
  validateAnalyticsBatch,
  validateFeedbackRequest,
  type AnalyticsBatchRequest,
  type FeedbackRateRequest,
  type FeedbackReasonsRequest,
} from '../src/shared/product/contract'
import {
  isJsonContentType,
  isSameOriginRequest,
  jsonResponse,
  readJsonBodyWithLimit,
} from './http'

export const ANALYTICS_PATH = '/api/v1/analytics/batch'
export const FEEDBACK_PATH = '/api/v1/feedback'

const DAY_MS = 86_400_000

export type ProductErrorCode =
  | 'DISABLED'
  | 'NOT_CONFIGURED'
  | 'METHOD_NOT_ALLOWED'
  | 'FORBIDDEN'
  | 'RATE_LIMITED'
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'INVALID_INPUT'
  | 'PAYLOAD_TOO_LARGE'
  | 'CONFLICT'
  | 'GONE'
  | 'INTERNAL_ERROR'

const ERROR_STATUS: Readonly<Record<ProductErrorCode, number>> = {
  DISABLED: 503,
  NOT_CONFIGURED: 503,
  METHOD_NOT_ALLOWED: 405,
  FORBIDDEN: 403,
  RATE_LIMITED: 429,
  UNSUPPORTED_MEDIA_TYPE: 415,
  INVALID_INPUT: 400,
  PAYLOAD_TOO_LARGE: 413,
  CONFLICT: 409,
  GONE: 410,
  INTERNAL_ERROR: 500,
}

export interface ProductDeps {
  readonly now?: () => Date
  /** 发布版本字符串，写入反馈聚合分组；不接收客户端输入。 */
  readonly releaseVersion?: string
  readonly clientKey?: (request: Request) => string
}

function errorResponse(
  code: ProductErrorCode,
  extraHeaders: Readonly<Record<string, string>> = {},
): Response {
  return jsonResponse(ERROR_STATUS[code], { code }, extraHeaders)
}

function noContentResponse(): Response {
  return new Response(null, {
    status: 204,
    headers: {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}

function defaultClientKey(request: Request): string {
  const connectingIp = request.headers.get('cf-connecting-ip')
  const trimmed = connectingIp === null ? '' : connectingIp.trim()
  return trimmed === '' ? 'anonymous' : trimmed
}

/** SQLite 约束/触发器冲突 -> 409；其它数据库错误按 500 处理。 */
function isConflictError(error: unknown): boolean {
  if (error instanceof Error) {
    if (/event_conflict|feedback_conflict/u.test(error.message)) return true
  }
  const record = error as { cause?: { message?: string }; message?: string } | null
  const causeMessage = record?.cause?.message
  return typeof causeMessage === 'string' && /event_conflict|feedback_conflict/u.test(causeMessage)
}

function isSqliteConstraint(error: unknown): boolean {
  const message =
    error instanceof Error
      ? error.message
      : typeof (error as { message?: unknown } | null)?.message === 'string'
        ? String((error as { message?: unknown }).message)
        : ''
  return /SQLITE_CONSTRAINT|constraint failed/iu.test(message)
}

/** 服务端时间窗口校验：发生日只能是北京时间的今天或昨天；归属日不晚于发生日。 */
export function analyticsBatchWithinWindow(
  request: AnalyticsBatchRequest,
  now: Date,
): boolean {
  const today = beijingDay(now)
  for (const event of request.events) {
    if (RETURN_METRICS.includes(event.name) && event.offset !== undefined) {
      const occurrenceDay = new Date(dayToUtcMs(event.day) + event.offset * DAY_MS)
        .toISOString()
        .slice(0, 10)
      const delta = dayDifference(occurrenceDay, today)
      if (delta < 0 || delta > 1) return false
      continue
    }
    const occurrenceDelta = dayDifference(event.day, today)
    if (occurrenceDelta < 0 || occurrenceDelta > 1) return false
    if (SESSION_ATTRIBUTED_METRICS.includes(event.name) && event.attributionDay !== undefined) {
      const attributionDelta = dayDifference(event.attributionDay, today)
      if (attributionDelta < 0 || attributionDelta > 31) return false
      if (dayDifference(event.attributionDay, event.day) < 0) return false
    }
    if (COHORT_METRICS.includes(event.name) && !RETURN_METRICS.includes(event.name)) {
      // first_completed 的 day 即 cohort 日，由 occurrence 校验覆盖。
      continue
    }
  }
  return true
}

interface FeedbackReceiptRow {
  readonly rating: string
  readonly prompt_version: string
  readonly release_version: string
  readonly rating_day: string
  readonly reasons: string | null
  readonly created_at: number
}

function sameReasons(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  const sortedA = [...a].sort()
  const sortedB = [...b].sort()
  return sortedA.every((value, index) => value === sortedB[index])
}

function releaseVersionFor(env: WorkerEnv, deps: ProductDeps): string {
  const explicit = deps.releaseVersion?.trim()
  if (explicit !== undefined && explicit !== '') return explicit.slice(0, 80)
  const configured = env.APP_RELEASE_VERSION?.trim()
  if (configured !== undefined && configured !== '') return configured.slice(0, 80)
  return 'unknown'
}

async function writeAnalyticsBatch(
  db: D1Database,
  request: AnalyticsBatchRequest,
  nowMs: number,
): Promise<Response> {
  const statements = request.events.map((event) => {
    const attributionDay = event.attributionDay ?? event.day
    const offset = event.offset ?? 0
    return db
      .prepare(
        `INSERT INTO event_receipts (event_id, name, occurred_day, attribution_day, day_offset, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(event_id) DO NOTHING`,
      )
      .bind(event.eventId, event.name, event.day, attributionDay, offset, nowMs)
  })
  try {
    await db.batch(statements)
    return noContentResponse()
  } catch (error) {
    if (isConflictError(error)) return errorResponse('CONFLICT')
    if (isSqliteConstraint(error)) return errorResponse('INVALID_INPUT')
    return errorResponse('INTERNAL_ERROR')
  }
}

async function writeFeedbackRating(
  db: D1Database,
  request: FeedbackRateRequest,
  env: WorkerEnv,
  deps: ProductDeps,
  now: Date,
): Promise<Response> {
  try {
    await db
      .prepare(
        `INSERT INTO feedback_receipts
           (feedback_id, rating, prompt_version, release_version, rating_day, reasons, reasons_updated_at, created_at)
         VALUES (?, ?, ?, ?, ?, NULL, NULL, ?)
         ON CONFLICT(feedback_id) DO NOTHING`,
      )
      .bind(
        request.feedbackId,
        request.rating,
        request.promptVersion,
        releaseVersionFor(env, deps),
        beijingDay(now),
        now.getTime(),
      )
      .run()
    return noContentResponse()
  } catch (error) {
    if (isConflictError(error)) return errorResponse('CONFLICT')
    if (isSqliteConstraint(error)) return errorResponse('INVALID_INPUT')
    return errorResponse('INTERNAL_ERROR')
  }
}

async function writeFeedbackReasons(
  db: D1Database,
  request: FeedbackReasonsRequest,
  now: Date,
): Promise<Response> {
  const nowMs = now.getTime()
  let receipt: FeedbackReceiptRow | null
  try {
    receipt = await db
      .prepare(
        `SELECT rating, prompt_version, release_version, rating_day, reasons, created_at
         FROM feedback_receipts WHERE feedback_id = ?`,
      )
      .bind(request.feedbackId)
      .first<FeedbackReceiptRow>()
  } catch {
    return errorResponse('INTERNAL_ERROR')
  }
  // 未知与过期同样回答 410，不暴露凭据是否存在。
  if (receipt === null) return errorResponse('GONE')
  if (!isFeedbackRating(receipt.rating)) return errorResponse('INTERNAL_ERROR')
  const allowed = reasonsForRating(receipt.rating)
  if (request.reasons.some((reason) => !isFeedbackReason(reason) || !allowed.includes(reason))) {
    return errorResponse('INVALID_INPUT')
  }
  const normalized = normalizeReasons(request.reasons)

  if (receipt.reasons !== null) {
    let existing: unknown
    try {
      existing = JSON.parse(receipt.reasons)
    } catch {
      return errorResponse('INTERNAL_ERROR')
    }
    if (!Array.isArray(existing) || existing.some((value) => typeof value !== 'string')) {
      return errorResponse('INTERNAL_ERROR')
    }
    return sameReasons(existing as string[], normalized)
      ? noContentResponse()
      : errorResponse('CONFLICT')
  }

  if (nowMs - receipt.created_at > FEEDBACK_REASONS_WINDOW_MS) {
    return errorResponse('GONE')
  }

  let changes: number
  try {
    const result = await db
      .prepare(
        `UPDATE feedback_receipts
         SET reasons = ?, reasons_updated_at = ?
         WHERE feedback_id = ? AND reasons IS NULL`,
      )
      .bind(JSON.stringify(normalized), nowMs, request.feedbackId)
      .run()
    changes = result.meta?.changes ?? 0
  } catch (error) {
    if (isSqliteConstraint(error)) return errorResponse('INVALID_INPUT')
    return errorResponse('INTERNAL_ERROR')
  }
  if (changes > 0) return noContentResponse()

  // 并发提交时只有一个更新生效；相同内容幂等 204，不同内容 409。
  try {
    const latest = await db
      .prepare('SELECT reasons, created_at FROM feedback_receipts WHERE feedback_id = ?')
      .bind(request.feedbackId)
      .first<{ reasons: string | null; created_at: number }>()
    if (latest === null) return errorResponse('GONE')
    if (latest.reasons !== null) {
      const existing = JSON.parse(latest.reasons) as unknown
      if (Array.isArray(existing) && sameReasons(existing as string[], normalized)) {
        return noContentResponse()
      }
      return errorResponse('CONFLICT')
    }
    return errorResponse('INTERNAL_ERROR')
  } catch {
    return errorResponse('INTERNAL_ERROR')
  }
}

async function readJson(request: Request, limit: number): Promise<Response | unknown> {
  if (!isJsonContentType(request.headers.get('content-type'))) {
    return errorResponse('UNSUPPORTED_MEDIA_TYPE')
  }
  const read = await readJsonBodyWithLimit(request, limit)
  if (!read.ok) {
    return read.code === 'PAYLOAD_TOO_LARGE'
      ? errorResponse('PAYLOAD_TOO_LARGE')
      : errorResponse('INVALID_INPUT')
  }
  return read.value
}

/**
 * 处理两个产品接口之一。返回 null 表示 pathname 不属于产品接口。
 * 调用方（worker/app.ts）不应把这里的请求送入 AI 指标记录。
 */
export async function handleProductRequest(
  request: Request,
  env: WorkerEnv,
  pathname: string,
  deps: ProductDeps = {},
): Promise<Response | null> {
  const isAnalytics = pathname === ANALYTICS_PATH
  const isFeedback = pathname === FEEDBACK_PATH
  if (!isAnalytics && !isFeedback) return null

  try {
    const enabled = isAnalytics
      ? env.ANALYTICS_ENABLED === 'true'
      : env.FEEDBACK_ENABLED === 'true'
    if (!enabled) return errorResponse('DISABLED')

    const db = env.PRODUCT_DB
    const limiter = isAnalytics ? env.ANALYTICS_RATE_LIMITER : env.FEEDBACK_RATE_LIMITER
    if (db === undefined || limiter === undefined) return errorResponse('NOT_CONFIGURED')

    if (request.method !== 'POST') {
      return errorResponse('METHOD_NOT_ALLOWED', { Allow: 'POST' })
    }
    if (!isSameOriginRequest(request)) return errorResponse('FORBIDDEN')

    let clientKey: string
    try {
      clientKey = deps.clientKey ? deps.clientKey(request) : defaultClientKey(request)
    } catch {
      return errorResponse('INTERNAL_ERROR')
    }
    let allowed: boolean
    try {
      const decision = await limiter.limit({
        key: `${isAnalytics ? 'analytics' : 'feedback'}:${clientKey}`,
      })
      allowed = decision.success === true
    } catch {
      return errorResponse('NOT_CONFIGURED')
    }
    if (!allowed) return errorResponse('RATE_LIMITED', { 'Retry-After': '60' })

    const nowFactory = deps.now ?? (() => new Date())
    const now = nowFactory()
    const raw = await readJson(
      request,
      isAnalytics ? ANALYTICS_BATCH_MAX_BYTES : FEEDBACK_REQUEST_MAX_BYTES,
    )
    if (raw instanceof Response) return raw

    if (isAnalytics) {
      const validated = validateAnalyticsBatch(raw)
      if (!validated.ok) return errorResponse('INVALID_INPUT')
      if (!analyticsBatchWithinWindow(validated.request, now)) {
        return errorResponse('INVALID_INPUT')
      }
      return await writeAnalyticsBatch(db, validated.request, now.getTime())
    }

    const validated = validateFeedbackRequest(raw)
    if (!validated.ok) return errorResponse('INVALID_INPUT')
    if (validated.request.action === 'rate') {
      return await writeFeedbackRating(db, validated.request, env, deps, now)
    }
    return await writeFeedbackReasons(db, validated.request, now)
  } catch {
    // 绝不回显异常细节或请求体。
    return errorResponse('INTERNAL_ERROR')
  }
}

/**
 * 每日清理：去重凭据 48 小时；聚合计数保留 90 个自然日（含今天）。
 * 即使写入开关关闭也由 scheduled 调用，保证关停后旧数据按期删除。
 */
export async function cleanupProductData(db: D1Database, now: Date): Promise<void> {
  const receiptCutoff = now.getTime() - PRODUCT_RECEIPTS_RETENTION_MS
  const today = beijingDay(now)
  const oldestKeptDay = dayBefore(today, PRODUCT_COUNTS_RETENTION_DAYS - 1)
  await db.batch([
    db.prepare('DELETE FROM event_receipts WHERE created_at < ?').bind(receiptCutoff),
    db.prepare('DELETE FROM feedback_receipts WHERE created_at < ?').bind(receiptCutoff),
    db.prepare('DELETE FROM metric_counts WHERE metric_day < ?').bind(oldestKeptDay),
    db.prepare('DELETE FROM feedback_counts WHERE rating_day < ?').bind(oldestKeptDay),
  ])
}
