/**
 * 私有看板只读查询。只读取按日汇总的 metric_counts / feedback_counts；
 * 不触碰 event_receipts、feedback_receipts，也不修改任何数据。
 */
import {
  ADMIN_ANALYTICS_VERSION,
  ADMIN_RETENTION_DAYS,
  ADMIN_TIMEZONE,
  adminDayBefore,
  adminDayDifference,
  enumerateAdminDays,
  isAdminDay,
  type AdminAnalyticsResponse,
  type AdminFeedbackRow,
  type AdminMetricRow,
  type AdminPeriodData,
} from '../src/shared/admin/analytics'
import { beijingDay } from '../src/shared/product/contract'
import type { D1Database } from './d1'

export type AdminRangeResult =
  | {
      readonly ok: true
      readonly from: string
      readonly to: string
      readonly days: readonly string[]
      readonly today: string
      readonly oldestDay: string
    }
  | { readonly ok: false }

export function parseAdminRange(url: URL, today: string): AdminRangeResult {
  for (const key of url.searchParams.keys()) {
    if (key !== 'from' && key !== 'to') return { ok: false }
  }
  const fromValues = url.searchParams.getAll('from')
  const toValues = url.searchParams.getAll('to')
  if (fromValues.length !== 1 || toValues.length !== 1) return { ok: false }
  const from = fromValues[0] ?? ''
  const to = toValues[0] ?? ''
  if (!isAdminDay(from) || !isAdminDay(to)) return { ok: false }

  const oldestDay = adminDayBefore(today, ADMIN_RETENTION_DAYS - 1)
  if (from > to || to > today || from < oldestDay) return { ok: false }
  return {
    ok: true,
    from,
    to,
    days: enumerateAdminDays(from, to),
    today,
    oldestDay,
  }
}

const METRIC_ROWS_SQL = `
  SELECT metric_day AS day, name, day_offset AS dayOffset, SUM(count) AS count
  FROM metric_counts
  WHERE metric_day BETWEEN ? AND ?
  GROUP BY metric_day, name, day_offset
  ORDER BY metric_day, name, day_offset
`

const FEEDBACK_ROWS_SQL = `
  SELECT rating_day AS day, release_version AS releaseVersion,
         prompt_version AS promptVersion, rating, SUM(count) AS count
  FROM feedback_counts
  WHERE rating_day BETWEEN ? AND ?
  GROUP BY rating_day, release_version, prompt_version, rating
  ORDER BY rating_day, release_version, prompt_version, rating
`

function periodData(metrics: AdminMetricRow[], feedback: AdminFeedbackRow[]): AdminPeriodData {
  return {
    metrics,
    feedback,
    hasData: metrics.length > 0 || feedback.length > 0,
  }
}

export async function loadAdminAnalytics(
  db: D1Database,
  range: Extract<AdminRangeResult, { ok: true }>,
  now: Date,
): Promise<AdminAnalyticsResponse> {
  const dayCount = adminDayDifference(range.from, range.to) + 1
  const previousTo = adminDayBefore(range.from, 1)
  const previousFrom = adminDayBefore(range.from, dayCount)
  const previousInRetention = previousFrom >= range.oldestDay

  const statements = [
    db.prepare(METRIC_ROWS_SQL).bind(range.from, range.to),
    db.prepare(FEEDBACK_ROWS_SQL).bind(range.from, range.to),
  ]
  if (previousInRetention) {
    statements.push(
      db.prepare(METRIC_ROWS_SQL).bind(previousFrom, previousTo),
      db.prepare(FEEDBACK_ROWS_SQL).bind(previousFrom, previousTo),
    )
  }

  const results = await db.batch<unknown>(statements)
  const currentMetrics = (results[0]?.results ?? []) as AdminMetricRow[]
  const currentFeedback = (results[1]?.results ?? []) as AdminFeedbackRow[]
  const current = periodData(currentMetrics, currentFeedback)

  let previousData: AdminPeriodData | null = null
  if (previousInRetention) {
    const previousMetrics = (results[2]?.results ?? []) as AdminMetricRow[]
    const previousFeedback = (results[3]?.results ?? []) as AdminFeedbackRow[]
    previousData = periodData(previousMetrics, previousFeedback)
  }

  return {
    version: ADMIN_ANALYTICS_VERSION,
    generatedAt: now.toISOString(),
    timezone: ADMIN_TIMEZONE,
    today: range.today,
    retention: {
      oldestDay: range.oldestDay,
      days: ADMIN_RETENTION_DAYS,
    },
    window: {
      from: range.from,
      to: range.to,
      days: range.days,
    },
    current,
    previous: {
      from: previousFrom,
      to: previousTo,
      comparable: previousData?.hasData === true,
      data: previousData,
    },
  }
}

export function adminToday(now: Date): string {
  return beijingDay(now)
}
