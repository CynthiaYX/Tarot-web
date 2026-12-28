/**
 * 产品统计与站内反馈的共享白名单契约。
 *
 * 浏览器只发送固定枚举、归属日和去重凭据；任何问题、牌面、解读正文、
 * 会话 ID 或长期浏览器 ID 都不在契约内。Worker 与前端使用同一份校验。
 */

export const ANALYTICS_EVENTS_MAX = 10
export const ANALYTICS_BATCH_MAX_BYTES = 8 * 1024
export const FEEDBACK_REQUEST_MAX_BYTES = 2 * 1024
export const FEEDBACK_REASONS_MAX = 3
export const FEEDBACK_REASONS_WINDOW_MS = 24 * 60 * 60 * 1000
export const PRODUCT_COUNTS_RETENTION_DAYS = 90
export const PRODUCT_RECEIPTS_RETENTION_MS = 48 * 60 * 60 * 1000

export const PRODUCT_METRICS = [
  'visit_started',
  'question_opened',
  'visit_confirmed_new_session',
  'visit_completed_new_session',
  'question_confirmed',
  'reading_started',
  'cards_drawn',
  'reading_completed',
  'ai_selected',
  'ai_result_shown',
  'ai_technical_failure',
  'first_completed',
  'first_return_visit',
  'first_return_completed',
  'same_day_extra_completed',
] as const

export type ProductMetric = (typeof PRODUCT_METRICS)[number]

/** 新局归属日：这些指标按新局确认日归组，occurredDay 可晚于 attributionDay。 */
export const SESSION_ATTRIBUTED_METRICS: readonly ProductMetric[] = [
  'question_confirmed',
  'reading_started',
  'cards_drawn',
  'reading_completed',
  'ai_selected',
  'ai_result_shown',
  'ai_technical_failure',
]

/** 批次 cohort 指标：day 为首次完成日，允许比 today 旧最多 31 天。 */
export const COHORT_METRICS: readonly ProductMetric[] = [
  'first_completed',
  'first_return_visit',
  'first_return_completed',
]

export const RETURN_METRICS: readonly ProductMetric[] = [
  'first_return_visit',
  'first_return_completed',
]

export const FEEDBACK_RATINGS = ['helpful', 'partly_helpful', 'not_helpful'] as const
export type FeedbackRating = (typeof FEEDBACK_RATINGS)[number]

export const POSITIVE_FEEDBACK_REASONS = [
  'new_angle',
  'clarified_thinking',
  'found_omissions',
  'actionable_steps',
  'felt_understood',
  'other',
] as const

export const NEGATIVE_FEEDBACK_REASONS = [
  'missed_question',
  'too_generic',
  'weak_card_connection',
  'too_long',
  'lacks_actions',
  'felt_uncomfortable',
  'other',
] as const

export type PositiveFeedbackReason = (typeof POSITIVE_FEEDBACK_REASONS)[number]
export type NegativeFeedbackReason = (typeof NEGATIVE_FEEDBACK_REASONS)[number]
export type FeedbackReason = PositiveFeedbackReason | NegativeFeedbackReason

export const FEEDBACK_REASONS: readonly FeedbackReason[] = [
  ...POSITIVE_FEEDBACK_REASONS,
  ...NEGATIVE_FEEDBACK_REASONS,
]

/** 基础评价只接受已发布的提示词版本常量，不接受任意标签。 */
export const FEEDBACK_PROMPT_VERSIONS = ['reading-zh-v5'] as const
export type FeedbackPromptVersion = (typeof FEEDBACK_PROMPT_VERSIONS)[number]

export function feedbackPromptVersion(value: string): FeedbackPromptVersion | null {
  return FEEDBACK_PROMPT_VERSIONS.find((known) => known === value) ?? null
}

export function reasonsForRating(rating: FeedbackRating): readonly FeedbackReason[] {
  return rating === 'helpful' ? POSITIVE_FEEDBACK_REASONS : NEGATIVE_FEEDBACK_REASONS
}

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/u

export function isEventId(value: unknown): value is string {
  return typeof value === 'string' && UUID_V4.test(value)
}

export function isProductMetric(value: unknown): value is ProductMetric {
  return typeof value === 'string' && (PRODUCT_METRICS as readonly string[]).includes(value)
}

export function isFeedbackRating(value: unknown): value is FeedbackRating {
  return typeof value === 'string' && (FEEDBACK_RATINGS as readonly string[]).includes(value)
}

export function isFeedbackReason(value: unknown): value is FeedbackReason {
  return typeof value === 'string' && (FEEDBACK_REASONS as readonly string[]).includes(value)
}

/** 校验真实存在的 UTC 日期（YYYY-MM-DD）。 */
export function isValidDay(value: unknown): value is string {
  if (typeof value !== 'string' || !DAY_PATTERN.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  if (year === undefined || month === undefined || day === undefined) return false
  if (year < 2020 || year > 2100) return false
  const date = new Date(Date.UTC(year, month - 1, day))
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value)
  return actual.length === keys.length && keys.every((key) => Object.hasOwn(value, key))
}

/** 一条统计事件：day 是发生日；会话里程碑另带 attributionDay 归回新局确认日。 */
export interface AnalyticsEvent {
  readonly eventId: string
  readonly name: ProductMetric
  readonly day: string
  readonly attributionDay?: string
  readonly offset?: number
}

export interface AnalyticsBatchRequest {
  readonly v: 1
  readonly events: readonly AnalyticsEvent[]
}

export type AnalyticsValidationResult =
  | { readonly ok: true; readonly request: AnalyticsBatchRequest }
  | { readonly ok: false }

function validateEvent(value: unknown): AnalyticsEvent | null {
  if (!isRecord(value)) return null
  if (!isEventId(value.eventId) || !isProductMetric(value.name) || !isValidDay(value.day)) {
    return null
  }
  const name = value.name
  if (SESSION_ATTRIBUTED_METRICS.includes(name)) {
    if (!hasExactKeys(value, ['eventId', 'name', 'day', 'attributionDay'])) return null
    if (!isValidDay(value.attributionDay)) return null
    if (value.attributionDay > value.day) return null
    return {
      eventId: value.eventId,
      name,
      day: value.day,
      attributionDay: value.attributionDay,
    }
  }
  if (RETURN_METRICS.includes(name)) {
    if (!hasExactKeys(value, ['eventId', 'name', 'day', 'offset'])) return null
    if (
      typeof value.offset !== 'number' ||
      !Number.isInteger(value.offset) ||
      value.offset < 1 ||
      value.offset > 30
    ) {
      return null
    }
    return { eventId: value.eventId, name, day: value.day, offset: value.offset }
  }
  if (!hasExactKeys(value, ['eventId', 'name', 'day'])) return null
  return { eventId: value.eventId, name, day: value.day }
}

export function validateAnalyticsBatch(value: unknown): AnalyticsValidationResult {
  if (!isRecord(value) || !hasExactKeys(value, ['v', 'events'])) return { ok: false }
  if (value.v !== 1 || !Array.isArray(value.events)) return { ok: false }
  if (value.events.length === 0 || value.events.length > ANALYTICS_EVENTS_MAX) return { ok: false }
  const events: AnalyticsEvent[] = []
  const ids = new Set<string>()
  for (const raw of value.events) {
    const event = validateEvent(raw)
    if (event === null) return { ok: false }
    if (ids.has(event.eventId)) return { ok: false }
    ids.add(event.eventId)
    events.push(event)
  }
  return { ok: true, request: { v: 1, events } }
}

export interface FeedbackRateRequest {
  readonly v: 1
  readonly action: 'rate'
  readonly feedbackId: string
  readonly rating: FeedbackRating
  readonly promptVersion: FeedbackPromptVersion
}

export interface FeedbackReasonsRequest {
  readonly v: 1
  readonly action: 'reasons'
  readonly feedbackId: string
  readonly reasons: readonly FeedbackReason[]
}

export type FeedbackRequest = FeedbackRateRequest | FeedbackReasonsRequest

export type FeedbackValidationResult =
  | { readonly ok: true; readonly request: FeedbackRequest }
  | { readonly ok: false }

/** 原因按固定枚举顺序归一化，便于重复提交与并发比较。 */
export function normalizeReasons(
  reasons: readonly FeedbackReason[],
): readonly FeedbackReason[] {
  // 'other' 在正向与负向枚举中都存在；输出必须按唯一枚举去重一次。
  const unique = new Set(reasons)
  return FEEDBACK_REASONS.filter(
    (reason, index) => FEEDBACK_REASONS.indexOf(reason) === index && unique.has(reason),
  )
}

export function validateFeedbackRequest(value: unknown): FeedbackValidationResult {
  if (!isRecord(value) || value.v !== 1 || !isEventId(value.feedbackId)) return { ok: false }
  if (value.action === 'rate') {
    if (
      !hasExactKeys(value, ['v', 'action', 'feedbackId', 'rating', 'promptVersion']) ||
      !isFeedbackRating(value.rating) ||
      !feedbackPromptVersion(value.promptVersion as string)
    ) {
      return { ok: false }
    }
    return {
      ok: true,
      request: {
        v: 1,
        action: 'rate',
        feedbackId: value.feedbackId,
        rating: value.rating,
        promptVersion: value.promptVersion as FeedbackPromptVersion,
      },
    }
  }
  if (value.action === 'reasons') {
    if (!hasExactKeys(value, ['v', 'action', 'feedbackId', 'reasons'])) return { ok: false }
    if (!Array.isArray(value.reasons)) return { ok: false }
    if (value.reasons.length === 0 || value.reasons.length > FEEDBACK_REASONS_MAX) {
      return { ok: false }
    }
    const seen = new Set<FeedbackReason>()
    for (const raw of value.reasons) {
      if (!isFeedbackReason(raw) || seen.has(raw)) return { ok: false }
      seen.add(raw)
    }
    return {
      ok: true,
      request: {
        v: 1,
        action: 'reasons',
        feedbackId: value.feedbackId,
        reasons: normalizeReasons([...seen]),
      },
    }
  }
  return { ok: false }
}

/** 北京时间（UTC+8，无夏令时）自然日。 */
export function beijingDay(date: Date): string {
  return new Date(date.getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10)
}

export function dayToUtcMs(day: string): number {
  const [year, month, dayOfMonth] = day.split('-').map(Number)
  return Date.UTC(year ?? 0, (month ?? 1) - 1, dayOfMonth ?? 1)
}

/** toDay - fromDay，单位自然日。 */
export function dayDifference(fromDay: string, toDay: string): number {
  return Math.round((dayToUtcMs(toDay) - dayToUtcMs(fromDay)) / 86_400_000)
}

export function dayBefore(day: string, days: number): string {
  return new Date(dayToUtcMs(day) - days * 86_400_000).toISOString().slice(0, 10)
}
