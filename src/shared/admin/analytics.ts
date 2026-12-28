/**
 * 私有运营看板的共享契约。
 *
 * 这里只定义只读聚合数据的结构和展示名称。看板不接触用户问题、牌面、
 * 解读正文、IP、User-Agent 或任何原始凭据，也不修改统计采集规则。
 */
import type {
  FeedbackRating,
  FeedbackReason,
  ProductMetric,
} from '../product/contract'

export const ADMIN_ANALYTICS_PATH = '/admin/api/v1/analytics'
export const ADMIN_PAGE_PATH = '/admin/analytics'
export const ADMIN_ANALYTICS_VERSION = 1
export const ADMIN_TIMEZONE = 'Asia/Shanghai'
export const ADMIN_RETENTION_DAYS = 90

export const ADMIN_METRIC_LABELS: Readonly<Record<ProductMetric, string>> = {
  visit_started: '访问开始',
  question_opened: '打开提问页',
  visit_confirmed_new_session: '访问中确认新牌局',
  visit_completed_new_session: '访问中完成新牌局',
  question_confirmed: '确认问题',
  reading_started: '开始占卜',
  cards_drawn: '抽牌事件',
  reading_completed: '完成牌局',
  ai_selected: '选择 AI 解读',
  ai_result_shown: 'AI 解读展示成功',
  ai_technical_failure: 'AI 技术失败',
  first_completed: '首次完成牌局',
  first_return_visit: '首次回访',
  first_return_completed: '首次回访后完成新局',
  same_day_extra_completed: '同日额外完成牌局',
}

export const ADMIN_RATING_LABELS: Readonly<Record<FeedbackRating, string>> = {
  helpful: '有帮助',
  partly_helpful: '有一点帮助',
  not_helpful: '没有帮助',
}

export const ADMIN_REASON_LABELS: Readonly<Record<FeedbackReason, string>> = {
  new_angle: '提供了新的角度',
  clarified_thinking: '帮我理清了思路',
  found_omissions: '指出了我忽略的地方',
  actionable_steps: '给出了可以行动的建议',
  felt_understood: '感觉被理解了',
  other: '其他（正向或负向共用）',
  missed_question: '没有回应我的问题',
  too_generic: '说得太笼统',
  weak_card_connection: '和牌面的联系不够',
  too_long: '内容太长',
  lacks_actions: '缺少可以行动的建议',
  felt_uncomfortable: '让我感到不舒服',
}

export type AdminFeedbackBucket =
  | 'rating_total'
  | FeedbackRating
  | `reason:${FeedbackReason}`

export interface AdminMetricRow {
  readonly day: string
  readonly name: ProductMetric
  readonly dayOffset: number
  readonly count: number
}

export interface AdminFeedbackRow {
  readonly day: string
  readonly releaseVersion: string
  readonly promptVersion: string
  readonly rating: AdminFeedbackBucket
  readonly count: number
}

export interface AdminPeriodData {
  readonly metrics: readonly AdminMetricRow[]
  readonly feedback: readonly AdminFeedbackRow[]
  /** 当前窗口是否至少有一条统计或评价汇总；false 表示未收到数据，而非零使用。 */
  readonly hasData: boolean
}

export interface AdminAnalyticsResponse {
  readonly version: typeof ADMIN_ANALYTICS_VERSION
  readonly generatedAt: string
  readonly timezone: typeof ADMIN_TIMEZONE
  readonly today: string
  readonly retention: {
    readonly oldestDay: string
    readonly days: number
  }
  readonly window: {
    readonly from: string
    readonly to: string
    readonly days: readonly string[]
  }
  readonly current: AdminPeriodData
  readonly previous: {
    readonly from: string
    readonly to: string
    /** 上期超出保留窗口或整段未收到数据时为 false，页面显示不可比较。 */
    readonly comparable: boolean
    readonly data: AdminPeriodData | null
  }
}

export interface AdminErrorResponse {
  readonly code:
    | 'INVALID_INPUT'
    | 'UNAUTHORIZED'
    | 'FORBIDDEN'
    | 'NOT_FOUND'
    | 'METHOD_NOT_ALLOWED'
    | 'NOT_CONFIGURED'
    | 'DATABASE_UNAVAILABLE'
}

const ISO_DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/u

/** 严格校验 YYYY-MM-DD，拒绝 2026-02-31 这类会被 Date 自动进位的日期。 */
export function isAdminDay(value: string): boolean {
  if (!ISO_DAY_PATTERN.test(value)) return false
  const [yearText, monthText, dayText] = value.split('-')
  const year = Number(yearText)
  const month = Number(monthText)
  const day = Number(dayText)
  if (!Number.isSafeInteger(year) || !Number.isSafeInteger(month) || !Number.isSafeInteger(day)) {
    return false
  }
  const timestamp = Date.UTC(year, month - 1, day)
  const date = new Date(timestamp)
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  )
}

export function adminDayToUtcMs(day: string): number {
  const [year, month, dayOfMonth] = day.split('-').map(Number)
  return Date.UTC(year ?? 0, (month ?? 1) - 1, dayOfMonth ?? 1)
}

export function adminDayBefore(day: string, days: number): string {
  return new Date(adminDayToUtcMs(day) - days * 86_400_000).toISOString().slice(0, 10)
}

export function adminDayDifference(fromDay: string, toDay: string): number {
  return Math.round((adminDayToUtcMs(toDay) - adminDayToUtcMs(fromDay)) / 86_400_000)
}

export function enumerateAdminDays(fromDay: string, toDay: string): string[] {
  const total = adminDayDifference(fromDay, toDay)
  const days: string[] = []
  for (let index = 0; index <= total; index += 1) {
    days.push(adminDayBefore(fromDay, -index))
  }
  return days
}

export function adminReasonCode(
  rating: AdminFeedbackBucket,
): FeedbackReason | null {
  if (!rating.startsWith('reason:')) return null
  return rating.slice('reason:'.length) as FeedbackReason
}
