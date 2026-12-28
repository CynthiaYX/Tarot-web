/**
 * 看板展示层计算：全部输入都是只读聚合接口返回的计数，不发起任何请求。
 * 「没有收到数据」「已观测但该指标为零」「比例分母为零」在这里分开表达。
 */
import {
  ADMIN_METRIC_LABELS,
  ADMIN_RATING_LABELS,
  ADMIN_REASON_LABELS,
  adminDayDifference,
  adminReasonCode,
  type AdminAnalyticsResponse,
  type AdminFeedbackBucket,
  type AdminFeedbackRow,
  type AdminMetricRow,
  type AdminPeriodData,
} from '@/shared/admin/analytics'
import {
  FEEDBACK_RATINGS,
  type FeedbackRating,
  type FeedbackReason,
  type ProductMetric,
} from '@/shared/product/contract'

const COUNT_FORMAT = new Intl.NumberFormat('zh-CN')

export type DeltaTone = 'up' | 'down' | 'flat' | 'unavailable'

export interface AdminDelta {
  readonly label: string
  readonly tone: DeltaTone
}

export interface AdminSummaryCard {
  readonly key: 'visits' | 'completed' | 'aiShown' | 'helpfulRate'
  readonly label: string
  readonly value: string
  readonly unit: string
  readonly delta: AdminDelta
  readonly note: string
}

export interface AdminTrendPoint {
  readonly day: string
  readonly visits: number
  readonly completed: number
  readonly aiShown: number
}

export interface AdminFunnelStep {
  readonly key: ProductMetric
  readonly label: string
  readonly count: number | null
  readonly rate: number | null
}

export interface AdminAiQuality {
  readonly selected: number | null
  readonly shown: number | null
  readonly failed: number | null
  readonly selectionRate: number | null
}

export interface AdminRatingShare {
  readonly key: FeedbackRating
  readonly label: string
  readonly count: number
  readonly share: number | null
}

export interface AdminReasonCount {
  readonly code: FeedbackReason
  readonly label: string
  readonly count: number
}

export interface AdminFeedbackView {
  readonly hasData: boolean
  readonly total: number
  readonly helpfulRate: number | null
  readonly ratings: readonly AdminRatingShare[]
  readonly reasons: readonly AdminReasonCount[]
}

export interface AdminReturnOffset {
  readonly offset: number
  readonly visits: number
  readonly completed: number
}

export interface AdminReturnsView {
  readonly firstCompleted: number | null
  readonly returnVisit: number | null
  readonly returnCompleted: number | null
  readonly extraCompleted: number | null
  readonly offsets: readonly AdminReturnOffset[]
  readonly incompleteObservation: boolean
}

export interface AdminVersionRow {
  readonly releaseVersion: string
  readonly promptVersion: string
  readonly total: number
  readonly helpful: number
  readonly partlyHelpful: number
  readonly notHelpful: number
  readonly helpfulRate: number | null
}

export interface AdminAnalyticsView {
  readonly hasAnyData: boolean
  readonly hasMetricData: boolean
  readonly hasFeedbackData: boolean
  readonly summaries: readonly AdminSummaryCard[]
  readonly trend: readonly AdminTrendPoint[]
  readonly visitFunnel: readonly AdminFunnelStep[]
  readonly sessionFunnel: readonly AdminFunnelStep[]
  readonly ai: AdminAiQuality
  readonly feedback: AdminFeedbackView
  readonly returns: AdminReturnsView
  readonly versions: readonly AdminVersionRow[]
}

function formatCount(value: number): string {
  return COUNT_FORMAT.format(value)
}

export function formatPercent(rate: number | null): string {
  return rate === null ? '—' : `${(rate * 100).toFixed(1)}%`
}

function metricTotals(period: AdminPeriodData | null | undefined): Map<ProductMetric, number> {
  const totals = new Map<ProductMetric, number>()
  if (period === null || period === undefined) return totals
  for (const row of period.metrics) {
    totals.set(row.name, (totals.get(row.name) ?? 0) + row.count)
  }
  return totals
}

function feedbackTotals(
  period: AdminPeriodData | null | undefined,
): Map<AdminFeedbackBucket, number> {
  const totals = new Map<AdminFeedbackBucket, number>()
  if (period === null || period === undefined) return totals
  for (const row of period.feedback) {
    totals.set(row.rating, (totals.get(row.rating) ?? 0) + row.count)
  }
  return totals
}

function observedMetricCount(
  period: AdminPeriodData | null | undefined,
  totals: ReadonlyMap<ProductMetric, number>,
  metric: ProductMetric,
): number | null {
  if (period === null || period === undefined || period.metrics.length === 0) return null
  return totals.get(metric) ?? 0
}

function helpfulRate(
  period: AdminPeriodData | null | undefined,
  totals: ReadonlyMap<AdminFeedbackBucket, number>,
): number | null {
  if (period === null || period === undefined || period.feedback.length === 0) return null
  const total = totals.get('rating_total') ?? 0
  if (total <= 0) return null
  return (totals.get('helpful') ?? 0) / total
}

function relativeDelta(current: number | null, previous: number | null): AdminDelta {
  if (current === null || previous === null || previous <= 0) {
    return { label: '—', tone: 'unavailable' }
  }
  const percent = ((current - previous) / previous) * 100
  const rounded = Math.round(percent * 10) / 10
  if (Math.abs(rounded) < 0.05) return { label: '0.0%', tone: 'flat' }
  return {
    label: `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)}%`,
    tone: rounded > 0 ? 'up' : 'down',
  }
}

function pointsDelta(current: number | null, previous: number | null): AdminDelta {
  if (current === null || previous === null) {
    return { label: '—', tone: 'unavailable' }
  }
  const points = Math.round((current - previous) * 1000) / 10
  if (Math.abs(points) < 0.05) return { label: '0.0 个百分点', tone: 'flat' }
  return {
    label: `${points > 0 ? '+' : ''}${points.toFixed(1)} 个百分点`,
    tone: points > 0 ? 'up' : 'down',
  }
}

function buildSummaries(
  data: AdminAnalyticsResponse,
  currentMetrics: ReadonlyMap<ProductMetric, number>,
  previousMetrics: ReadonlyMap<ProductMetric, number>,
  currentFeedback: ReadonlyMap<AdminFeedbackBucket, number>,
  previousFeedback: ReadonlyMap<AdminFeedbackBucket, number>,
): AdminSummaryCard[] {
  const prev = data.previous.comparable ? data.previous.data : null
  const currentVisits = observedMetricCount(data.current, currentMetrics, 'visit_started')
  const currentCompleted = observedMetricCount(data.current, currentMetrics, 'reading_completed')
  const currentAiShown = observedMetricCount(data.current, currentMetrics, 'ai_result_shown')
  const previousVisits = observedMetricCount(prev, previousMetrics, 'visit_started')
  const previousCompleted = observedMetricCount(prev, previousMetrics, 'reading_completed')
  const previousAiShown = observedMetricCount(prev, previousMetrics, 'ai_result_shown')
  const currentRate = helpfulRate(data.current, currentFeedback)
  const previousRate = helpfulRate(prev, previousFeedback)
  const feedbackTotal = currentFeedback.get('rating_total') ?? 0

  return [
    {
      key: 'visits',
      label: '访问开始',
      value: currentVisits === null ? '—' : formatCount(currentVisits),
      unit: currentVisits === null ? '' : '次',
      delta: relativeDelta(currentVisits, previousVisits),
      note: currentVisits === null ? '所选时段尚未收到统计事件' : '按访问开始日统计',
    },
    {
      key: 'completed',
      label: '完成牌局',
      value: currentCompleted === null ? '—' : formatCount(currentCompleted),
      unit: currentCompleted === null ? '' : '次',
      delta: relativeDelta(currentCompleted, previousCompleted),
      note: currentCompleted === null ? '所选时段尚未收到统计事件' : '含新发起及跨日确认的牌局',
    },
    {
      key: 'aiShown',
      label: 'AI 解读展示成功',
      value: currentAiShown === null ? '—' : formatCount(currentAiShown),
      unit: currentAiShown === null ? '' : '次',
      delta: relativeDelta(currentAiShown, previousAiShown),
      note: currentAiShown === null ? '所选时段尚未收到统计事件' : '仅完整显示的 AI 正文',
    },
    {
      key: 'helpfulRate',
      label: '评价「有帮助」占比',
      value: formatPercent(currentRate),
      unit: '',
      delta: pointsDelta(currentRate, previousRate),
      note:
        feedbackTotal > 0
          ? `评价样本 ${formatCount(feedbackTotal)} 条`
          : '暂无评价样本，分母为零',
    },
  ]
}

function buildTrend(data: AdminAnalyticsResponse): AdminTrendPoint[] {
  if (data.current.metrics.length === 0) return []
  const byDay = new Map<string, Map<ProductMetric, number>>()
  for (const row of data.current.metrics) {
    let dayTotals = byDay.get(row.day)
    if (dayTotals === undefined) {
      dayTotals = new Map<ProductMetric, number>()
      byDay.set(row.day, dayTotals)
    }
    dayTotals.set(row.name, (dayTotals.get(row.name) ?? 0) + row.count)
  }
  return data.window.days.map((day) => {
    const totals = byDay.get(day)
    return {
      day,
      visits: totals?.get('visit_started') ?? 0,
      completed: totals?.get('reading_completed') ?? 0,
      aiShown: totals?.get('ai_result_shown') ?? 0,
    }
  })
}

function buildFunnel(
  rows: readonly AdminMetricRow[],
  metrics: readonly ProductMetric[],
): AdminFunnelStep[] {
  if (rows.length === 0) {
    return metrics.map((metric) => ({
      key: metric,
      label: ADMIN_METRIC_LABELS[metric],
      count: null,
      rate: null,
    }))
  }
  const totals = new Map<ProductMetric, number>()
  for (const row of rows) totals.set(row.name, (totals.get(row.name) ?? 0) + row.count)
  const base = totals.get(metrics[0] as ProductMetric) ?? 0
  return metrics.map((metric) => {
    const count = totals.get(metric) ?? 0
    return {
      key: metric,
      label: ADMIN_METRIC_LABELS[metric],
      count,
      rate: base > 0 ? count / base : null,
    }
  })
}

function buildFeedback(rows: readonly AdminFeedbackRow[]): AdminFeedbackView {
  const hasData = rows.length > 0
  const totals = new Map<AdminFeedbackBucket, number>()
  for (const row of rows) totals.set(row.rating, (totals.get(row.rating) ?? 0) + row.count)
  const total = totals.get('rating_total') ?? 0
  const ratings = FEEDBACK_RATINGS.map((rating) => {
    const count = totals.get(rating) ?? 0
    return {
      key: rating,
      label: ADMIN_RATING_LABELS[rating],
      count,
      share: total > 0 ? count / total : null,
    }
  })
  const reasonCounts = new Map<FeedbackReason, number>()
  for (const row of rows) {
    const code = adminReasonCode(row.rating)
    if (code === null) continue
    reasonCounts.set(code, (reasonCounts.get(code) ?? 0) + row.count)
  }
  const reasons = [...reasonCounts.entries()]
    .filter(([code, count]) => code in ADMIN_REASON_LABELS && count > 0)
    .map(([code, count]) => ({ code, label: ADMIN_REASON_LABELS[code], count }))
    .sort((left, right) => right.count - left.count || left.label.localeCompare(right.label, 'zh-CN'))
  return {
    hasData,
    total,
    helpfulRate: total > 0 ? (totals.get('helpful') ?? 0) / total : null,
    ratings,
    reasons,
  }
}

function buildReturns(rows: readonly AdminMetricRow[], data: AdminAnalyticsResponse): AdminReturnsView {
  if (rows.length === 0) {
    return {
      firstCompleted: null,
      returnVisit: null,
      returnCompleted: null,
      extraCompleted: null,
      offsets: [],
      incompleteObservation: false,
    }
  }
  const totals = new Map<ProductMetric, number>()
  const offsetVisits = new Map<number, number>()
  const offsetCompleted = new Map<number, number>()
  for (const row of rows) {
    totals.set(row.name, (totals.get(row.name) ?? 0) + row.count)
    if (row.name === 'first_return_visit') {
      offsetVisits.set(row.dayOffset, (offsetVisits.get(row.dayOffset) ?? 0) + row.count)
    }
    if (row.name === 'first_return_completed') {
      offsetCompleted.set(row.dayOffset, (offsetCompleted.get(row.dayOffset) ?? 0) + row.count)
    }
  }
  const offsets = Array.from({ length: 30 }, (_, index) => {
    const offset = index + 1
    return {
      offset,
      visits: offsetVisits.get(offset) ?? 0,
      completed: offsetCompleted.get(offset) ?? 0,
    }
  })
  return {
    firstCompleted: totals.get('first_completed') ?? 0,
    returnVisit: totals.get('first_return_visit') ?? 0,
    returnCompleted: totals.get('first_return_completed') ?? 0,
    extraCompleted: totals.get('same_day_extra_completed') ?? 0,
    offsets,
    incompleteObservation: data.window.days.some(
      (day) => adminDayDifference(day, data.today) < 30,
    ),
  }
}

function buildVersions(rows: readonly AdminFeedbackRow[]): AdminVersionRow[] {
  const groups = new Map<
    string,
    {
      releaseVersion: string
      promptVersion: string
      total: number
      helpful: number
      partlyHelpful: number
      notHelpful: number
    }
  >()
  for (const row of rows) {
    if (
      row.rating !== 'rating_total' &&
      row.rating !== 'helpful' &&
      row.rating !== 'partly_helpful' &&
      row.rating !== 'not_helpful'
    ) {
      continue
    }
    const key = `${row.releaseVersion}\u0000${row.promptVersion}`
    let group = groups.get(key)
    if (group === undefined) {
      group = {
        releaseVersion: row.releaseVersion,
        promptVersion: row.promptVersion,
        total: 0,
        helpful: 0,
        partlyHelpful: 0,
        notHelpful: 0,
      }
      groups.set(key, group)
    }
    if (row.rating === 'rating_total') group.total += row.count
    else if (row.rating === 'helpful') group.helpful += row.count
    else if (row.rating === 'partly_helpful') group.partlyHelpful += row.count
    else group.notHelpful += row.count
  }
  return [...groups.values()]
    .filter((group) => group.total > 0)
    .map((group) => ({
      ...group,
      helpfulRate: group.total > 0 ? group.helpful / group.total : null,
    }))
    .sort(
      (left, right) =>
        right.total - left.total ||
        left.releaseVersion.localeCompare(right.releaseVersion) ||
        left.promptVersion.localeCompare(right.promptVersion),
    )
}

export function buildAnalyticsView(data: AdminAnalyticsResponse): AdminAnalyticsView {
  const currentFeedback = feedbackTotals(data.current)
  const previousFeedback = feedbackTotals(data.previous.comparable ? data.previous.data : null)
  const currentMetricTotals = metricTotals(data.current)
  const previousMetricTotals = metricTotals(data.previous.comparable ? data.previous.data : null)

  return {
    hasAnyData: data.current.hasData,
    hasMetricData: data.current.metrics.length > 0,
    hasFeedbackData: data.current.feedback.length > 0,
    summaries: buildSummaries(
      data,
      currentMetricTotals,
      previousMetricTotals,
      currentFeedback,
      previousFeedback,
    ),
    trend: buildTrend(data),
    visitFunnel: buildFunnel(data.current.metrics, [
      'visit_started',
      'visit_confirmed_new_session',
      'visit_completed_new_session',
    ]),
    sessionFunnel: buildFunnel(data.current.metrics, [
      'question_confirmed',
      'reading_started',
      'cards_drawn',
      'reading_completed',
    ]),
    ai: {
      selected: observedMetricCount(data.current, currentMetricTotals, 'ai_selected'),
      shown: observedMetricCount(data.current, currentMetricTotals, 'ai_result_shown'),
      failed: observedMetricCount(data.current, currentMetricTotals, 'ai_technical_failure'),
      selectionRate: (() => {
        const selected = observedMetricCount(data.current, currentMetricTotals, 'ai_selected')
        const completed = observedMetricCount(data.current, currentMetricTotals, 'reading_completed')
        return selected !== null && completed !== null && completed > 0 ? selected / completed : null
      })(),
    },
    feedback: buildFeedback(data.current.feedback),
    returns: buildReturns(data.current.metrics, data),
    versions: buildVersions(data.current.feedback),
  }
}

function feedbackBucketLabel(bucket: AdminFeedbackBucket): string {
  if (bucket === 'rating_total') return '评价总数'
  if (bucket === 'helpful' || bucket === 'partly_helpful' || bucket === 'not_helpful') {
    return ADMIN_RATING_LABELS[bucket]
  }
  const code = adminReasonCode(bucket)
  return code === null ? bucket : ADMIN_REASON_LABELS[code]
}

function csvCell(value: string | number | null): string {
  const raw = value === null ? '' : String(value)
  const safe = /^\s*[=+\-@\t\r]/u.test(raw) ? `'${raw}` : raw
  return /[",\r\n]/u.test(safe) ? `"${safe.replace(/"/gu, '""')}"` : safe
}

/**
 * 导出当前窗口的只读聚合明细，由浏览器直接从已获授权的响应生成，不额外请求接口。
 * 带 UTF-8 BOM、CRLF 换行，并对可能的公式前缀做文本化处理。
 */
export function buildAnalyticsCsv(data: AdminAnalyticsResponse): string {
  const rows: Array<Array<string | number | null>> = [
    ['记录类型', '日期', '指标代码', '指标名称', '发布版本', '提示词版本', '偏移天数', '次数'],
  ]
  for (const row of data.current.metrics) {
    const isReturn = row.name === 'first_return_visit' || row.name === 'first_return_completed'
    rows.push([
      '每日指标',
      row.day,
      row.name,
      ADMIN_METRIC_LABELS[row.name],
      '',
      '',
      isReturn ? row.dayOffset : '',
      row.count,
    ])
  }
  for (const row of data.current.feedback) {
    rows.push([
      '评价与原因',
      row.day,
      row.rating,
      feedbackBucketLabel(row.rating),
      row.releaseVersion,
      row.promptVersion,
      '',
      row.count,
    ])
  }
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`
}
