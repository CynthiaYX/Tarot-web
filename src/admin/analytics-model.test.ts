import { describe, expect, it } from 'vitest'
import type {
  AdminAnalyticsResponse,
  AdminFeedbackBucket,
  AdminFeedbackRow,
  AdminMetricRow,
  AdminPeriodData,
} from '@/shared/admin/analytics'
import type { ProductMetric } from '@/shared/product/contract'
import {
  buildAnalyticsCsv,
  buildAnalyticsView,
  formatPercent,
} from './analytics-model'

function metric(
  day: string,
  name: ProductMetric,
  count: number,
  dayOffset = 0,
): AdminMetricRow {
  return { day, name, dayOffset, count }
}

function feedback(
  day: string,
  rating: AdminFeedbackBucket,
  count: number,
  releaseVersion = 'r1',
  promptVersion = 'p1',
): AdminFeedbackRow {
  return { day, releaseVersion, promptVersion, rating, count }
}

function period(metrics: AdminMetricRow[] = [], rows: AdminFeedbackRow[] = []): AdminPeriodData {
  return { metrics, feedback: rows, hasData: metrics.length > 0 || rows.length > 0 }
}

function makeData(options: {
  current?: AdminPeriodData
  previous?: AdminAnalyticsResponse['previous']
  days?: string[]
  today?: string
} = {}): AdminAnalyticsResponse {
  const current = options.current ?? period()
  return {
    version: 1,
    generatedAt: '2026-12-28T04:00:00.000Z',
    timezone: 'Asia/Shanghai',
    today: options.today ?? '2026-12-28',
    retention: { oldestDay: '2026-09-30', days: 90 },
    window: {
      from: options.days?.[0] ?? '2026-12-28',
      to: options.days?.[options.days.length - 1] ?? '2026-12-28',
      days: options.days ?? ['2026-12-28'],
    },
    current,
    previous: options.previous ?? {
      from: '2026-12-21',
      to: '2026-12-27',
      comparable: false,
      data: null,
    },
  }
}

describe('运营看板展示模型', () => {
  it('未收到数据时使用空态与破折号，不把缺失误写成零使用', () => {
    const view = buildAnalyticsView(makeData())

    expect(view.hasAnyData).toBe(false)
    expect(view.hasMetricData).toBe(false)
    expect(view.hasFeedbackData).toBe(false)
    expect(view.summaries.map((card) => card.value)).toEqual(['—', '—', '—', '—'])
    expect(view.summaries.every((card) => card.delta.tone === 'unavailable')).toBe(true)
    expect(view.trend).toEqual([])
    expect(view.visitFunnel.every((step) => step.count === null && step.rate === null)).toBe(true)
    expect(view.sessionFunnel.every((step) => step.count === null && step.rate === null)).toBe(true)
    expect(view.ai).toEqual({ selected: null, shown: null, failed: null, selectionRate: null })
    expect(view.feedback).toMatchObject({ hasData: false, total: 0, helpfulRate: null, reasons: [] })
    expect(view.feedback.ratings.every((rating) => rating.count === 0 && rating.share === null)).toBe(true)
    expect(view.returns).toEqual({
      firstCompleted: null,
      returnVisit: null,
      returnCompleted: null,
      extraCompleted: null,
      offsets: [],
      incompleteObservation: false,
    })
    expect(view.versions).toEqual([])
  })

  it('计算概览、环比、趋势补零、漏斗、AI、满意度、原因与版本分组', () => {
    const metrics = [
      metric('2026-12-27', 'visit_started', 4),
      metric('2026-12-28', 'visit_started', 6),
      metric('2026-12-27', 'visit_confirmed_new_session', 2),
      metric('2026-12-28', 'visit_confirmed_new_session', 3),
      metric('2026-12-27', 'visit_completed_new_session', 1),
      metric('2026-12-28', 'visit_completed_new_session', 2),
      metric('2026-12-27', 'question_confirmed', 5),
      metric('2026-12-28', 'question_confirmed', 5),
      metric('2026-12-27', 'reading_started', 4),
      metric('2026-12-28', 'reading_started', 4),
      metric('2026-12-27', 'cards_drawn', 3),
      metric('2026-12-28', 'cards_drawn', 3),
      metric('2026-12-27', 'reading_completed', 2),
      metric('2026-12-28', 'reading_completed', 3),
      metric('2026-12-27', 'ai_selected', 2),
      metric('2026-12-28', 'ai_selected', 2),
      metric('2026-12-27', 'ai_result_shown', 1),
      metric('2026-12-28', 'ai_result_shown', 2),
      metric('2026-12-27', 'ai_technical_failure', 1),
      metric('2026-12-28', 'ai_technical_failure', 1),
      metric('2026-12-27', 'first_completed', 2),
      metric('2026-12-27', 'first_return_visit', 1, 1),
      metric('2026-12-27', 'first_return_visit', 2, 2),
      metric('2026-12-27', 'first_return_completed', 1, 1),
      metric('2026-12-27', 'same_day_extra_completed', 1),
    ]
    const rows = [
      feedback('2026-12-27', 'rating_total', 4),
      feedback('2026-12-27', 'helpful', 2),
      feedback('2026-12-27', 'partly_helpful', 1),
      feedback('2026-12-27', 'not_helpful', 1),
      feedback('2026-12-27', 'reason:new_angle', 2),
      feedback('2026-12-27', 'reason:other', 1),
      feedback('2026-12-28', 'rating_total', 2, 'r2', 'p2'),
      feedback('2026-12-28', 'helpful', 1, 'r2', 'p2'),
      feedback('2026-12-28', 'partly_helpful', 1, 'r2', 'p2'),
      feedback('2026-12-28', 'reason:new_angle', 1, 'r2', 'p2'),
      feedback('2026-12-28', 'reason:other', 1, 'r2', 'p2'),
      feedback('2026-12-28', 'reason:too_generic', 1, 'r2', 'p2'),
    ]
    const previous = period(
      [
        metric('2026-12-20', 'visit_started', 5),
        metric('2026-12-20', 'reading_completed', 4),
        metric('2026-12-20', 'ai_result_shown', 2),
      ],
      [
        feedback('2026-12-20', 'rating_total', 4),
        feedback('2026-12-20', 'helpful', 1),
      ],
    )
    const data = makeData({
      current: period(metrics, rows),
      previous: { from: '2026-12-20', to: '2026-12-21', comparable: true, data: previous },
      days: ['2026-12-26', '2026-12-27', '2026-12-28'],
    })
    const view = buildAnalyticsView(data)

    expect(view.hasAnyData).toBe(true)
    expect(view.hasMetricData).toBe(true)
    expect(view.hasFeedbackData).toBe(true)
    expect(view.summaries.map((card) => [card.key, card.value, card.delta.label, card.delta.tone])).toEqual([
      ['visits', '10', '+100.0%', 'up'],
      ['completed', '5', '+25.0%', 'up'],
      ['aiShown', '3', '+50.0%', 'up'],
      ['helpfulRate', '50.0%', '+25.0 个百分点', 'up'],
    ])
    expect(view.summaries[3]?.note).toBe('评价样本 6 条')
    expect(view.trend).toEqual([
      { day: '2026-12-26', visits: 0, completed: 0, aiShown: 0 },
      { day: '2026-12-27', visits: 4, completed: 2, aiShown: 1 },
      { day: '2026-12-28', visits: 6, completed: 3, aiShown: 2 },
    ])
    expect(view.visitFunnel.map((step) => [step.count, step.rate])).toEqual([
      [10, 1],
      [5, 0.5],
      [3, 0.3],
    ])
    expect(view.sessionFunnel.map((step) => [step.count, step.rate])).toEqual([
      [10, 1],
      [8, 0.8],
      [6, 0.6],
      [5, 0.5],
    ])
    expect(view.ai).toEqual({ selected: 4, shown: 3, failed: 2, selectionRate: 0.8 })
    expect(view.feedback.total).toBe(6)
    expect(view.feedback.helpfulRate).toBe(0.5)
    expect(view.feedback.ratings).toEqual([
      { key: 'helpful', label: '有帮助', count: 3, share: 0.5 },
      { key: 'partly_helpful', label: '有一点帮助', count: 2, share: 2 / 6 },
      { key: 'not_helpful', label: '没有帮助', count: 1, share: 1 / 6 },
    ])
    expect(view.feedback.reasons.map((reason) => [reason.code, reason.count])).toEqual([
      ['other', 2],
      ['new_angle', 3],
      ['too_generic', 1],
    ].sort((left, right) => (right[1] as number) - (left[1] as number)))
    expect(view.returns).toMatchObject({
      firstCompleted: 2,
      returnVisit: 3,
      returnCompleted: 1,
      extraCompleted: 1,
      incompleteObservation: true,
    })
    expect(view.returns.offsets).toHaveLength(30)
    expect(view.returns.offsets.slice(0, 3)).toEqual([
      { offset: 1, visits: 1, completed: 1 },
      { offset: 2, visits: 2, completed: 0 },
      { offset: 3, visits: 0, completed: 0 },
    ])
    expect(view.versions.map((row) => [row.releaseVersion, row.promptVersion, row.total, row.helpfulRate])).toEqual([
      ['r1', 'p1', 4, 0.5],
      ['r2', 'p2', 2, 0.5],
    ])
  })

  it('上期不可比较、未收到数据或缺指标时，环比一律不可用', () => {
    const current = period([metric('2026-12-28', 'visit_started', 3)])
    const withPreviousData = period([metric('2026-12-27', 'visit_started', 2)])

    const notComparable = buildAnalyticsView(makeData({
      current,
      previous: { from: '2026-12-26', to: '2026-12-27', comparable: false, data: withPreviousData },
      days: ['2026-12-28'],
    }))
    const previousMissing = buildAnalyticsView(makeData({
      current,
      previous: { from: '2026-12-26', to: '2026-12-27', comparable: true, data: null },
      days: ['2026-12-28'],
    }))
    const previousMetricMissing = buildAnalyticsView(makeData({
      current,
      previous: { from: '2026-12-26', to: '2026-12-27', comparable: true, data: period([metric('2026-12-27', 'ai_result_shown', 2)]) },
      days: ['2026-12-28'],
    }))

    for (const view of [notComparable, previousMissing, previousMetricMissing]) {
      expect(view.summaries[0]?.value).toBe('3')
      expect(view.summaries[0]?.delta.tone).toBe('unavailable')
      expect(view.summaries[1]?.value).toBe('0')
      expect(view.summaries[1]?.delta.label).toBe('—')
    }
  })

  it('零分母、仅原因反馈与零值观察保持可区分', () => {
    const data = makeData({
      current: period(
        [metric('2026-12-28', 'visit_started', 0)],
        [
          feedback('2026-12-28', 'reason:new_angle', 2),
          feedback('2026-12-28', 'reason:other', 1),
        ],
      ),
      days: ['2026-12-28'],
    })
    const view = buildAnalyticsView(data)

    expect(view.hasMetricData).toBe(true)
    expect(view.hasFeedbackData).toBe(true)
    expect(view.summaries.map((card) => card.value)).toEqual(['0', '0', '0', '—'])
    expect(view.summaries[3]?.note).toBe('暂无评价样本，分母为零')
    expect(view.summaries[3]?.delta.tone).toBe('unavailable')
    expect(view.trend).toEqual([{ day: '2026-12-28', visits: 0, completed: 0, aiShown: 0 }])
    expect(view.visitFunnel.map((step) => [step.count, step.rate])).toEqual([
      [0, null],
      [0, null],
      [0, null],
    ])
    expect(view.ai.selectionRate).toBeNull()
    expect(view.feedback).toMatchObject({ hasData: true, total: 0, helpfulRate: null })
    expect(view.feedback.ratings.every((rating) => rating.share === null)).toBe(true)
    expect(view.feedback.reasons.map((reason) => [reason.code, reason.count])).toEqual([
      ['new_angle', 2],
      ['other', 1],
    ])
    expect(view.versions).toEqual([])
    expect(view.returns.offsets).toHaveLength(30)
    expect(view.returns.firstCompleted).toBe(0)
  })

  it('零基期不显示相对变化，四舍五入到零时标记持平', () => {
    const view = buildAnalyticsView(makeData({
      current: period([
        metric('2026-12-28', 'visit_started', 1000),
        metric('2026-12-28', 'reading_completed', 100),
        metric('2026-12-28', 'ai_result_shown', 0),
      ]),
      previous: {
        from: '2026-12-27',
        to: '2026-12-27',
        comparable: true,
        data: period([
          metric('2026-12-27', 'visit_started', 0),
          metric('2026-12-27', 'reading_completed', 100),
          metric('2026-12-27', 'ai_result_shown', 1),
        ]),
      },
      days: ['2026-12-28'],
    }))

    expect(view.summaries[0]?.delta).toEqual({ label: '—', tone: 'unavailable' })
    expect(view.summaries[1]?.delta).toEqual({ label: '0.0%', tone: 'flat' })
    expect(view.summaries[2]?.delta).toEqual({ label: '-100.0%', tone: 'down' })
  })

  it('回访观察期恰满 30 天不提示未满，未满则提示', () => {
    const row = metric('2026-11-28', 'first_completed', 1)
    const full = buildAnalyticsView(makeData({
      current: period([row]),
      days: ['2026-11-28'],
      today: '2026-12-28',
    }))
    const partial = buildAnalyticsView(makeData({
      current: period([metric('2026-11-29', 'first_completed', 1)]),
      days: ['2026-11-29'],
      today: '2026-12-28',
    }))

    expect(full.returns.incompleteObservation).toBe(false)
    expect(partial.returns.incompleteObservation).toBe(true)
  })

  it('比例格式保留一位小数，分母缺失时显示破折号', () => {
    expect(formatPercent(null)).toBe('—')
    expect(formatPercent(0)).toBe('0.0%')
    expect(formatPercent(1 / 3)).toBe('33.3%')
    expect(formatPercent(1)).toBe('100.0%')
  })
})

describe('运营看板 CSV 导出', () => {
  it('仅导出当前窗口明细，带 BOM、CRLF、安全引号与公式前缀转义', () => {
    const current = period(
      [
        metric('2026-12-28', 'visit_started', 12),
        metric('2026-12-28', 'first_return_visit', 3, 7),
      ],
      [
        feedback('2026-12-28', 'rating_total', 2, '=SUM(A1)', 'p,"1"'),
        feedback('2026-12-28', 'reason:new_angle', 1, '=SUM(A1)', 'p,"1"'),
      ],
    )
    const data = makeData({
      current,
      previous: {
        from: '2026-12-27',
        to: '2026-12-27',
        comparable: true,
        data: period([metric('2026-12-27', 'visit_started', 99)]),
      },
      days: ['2026-12-28'],
    })

    const csv = buildAnalyticsCsv(data)
    expect(csv.charCodeAt(0)).toBe(0xfeff)
    expect(csv.endsWith('\r\n')).toBe(true)
    const lines = csv.slice(1).split('\r\n').filter((line) => line !== '')
    expect(lines).toEqual([
      '记录类型,日期,指标代码,指标名称,发布版本,提示词版本,偏移天数,次数',
      '每日指标,2026-12-28,visit_started,访问开始,,,,12',
      '每日指标,2026-12-28,first_return_visit,首次回访,,,7,3',
      `评价与原因,2026-12-28,rating_total,评价总数,'=SUM(A1),"p,""1""",,2`,
      `评价与原因,2026-12-28,reason:new_angle,提供了新的角度,'=SUM(A1),"p,""1""",,1`,
    ])
    expect(csv).not.toContain('99')
  })

  it('空数据也导出带 BOM 的表头，不伪造记录', () => {
    const csv = buildAnalyticsCsv(makeData())
    expect(csv).toBe('\uFEFF记录类型,日期,指标代码,指标名称,发布版本,提示词版本,偏移天数,次数\r\n')
  })
})
