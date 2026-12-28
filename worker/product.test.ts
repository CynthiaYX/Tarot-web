import { describe, expect, it, vi } from 'vitest'
import worker from './index'
import { createWorker } from './app'
import type { WorkerEnv } from './config'
import {
  ANALYTICS_PATH,
  FEEDBACK_PATH,
  cleanupProductData,
  handleProductRequest,
} from './product'
import { createSqliteTestDb, type SqliteTestDb } from './testing/sqlite-d1'
import type { AnalyticsEvent, FeedbackReason, FeedbackRating } from '../src/shared/product/contract'

const NOW = new Date('2026-12-28T04:00:00.000Z') // 北京时间 2026-12-28 12:00
const TODAY = '2026-12-28'
const YESTERDAY = '2026-12-27'
const ORIGIN = 'https://tarot.test'

let counter = 0
function id(): string {
  counter += 1
  return `00000000-0000-4000-8000-${counter.toString(16).padStart(12, '0')}`
}

interface Harness {
  readonly testDb: SqliteTestDb
  readonly env: WorkerEnv
  readonly limit: ReturnType<typeof vi.fn>
}

function createHarness(overrides: Partial<WorkerEnv> = {}): Harness {
  const testDb = createSqliteTestDb()
  const limit = vi.fn(async (_options: { key: string }) => ({ success: true }))
  const env: WorkerEnv = {
    ANALYTICS_ENABLED: 'true',
    FEEDBACK_ENABLED: 'true',
    PRODUCT_DB: testDb.db,
    ANALYTICS_RATE_LIMITER: { limit },
    FEEDBACK_RATE_LIMITER: { limit },
    APP_RELEASE_VERSION: 'test-release',
    ...overrides,
  }
  return { testDb, env, limit }
}

async function post(
  path: string,
  body: unknown,
  env: WorkerEnv,
  init: RequestInit = {},
): Promise<Response> {
  const request = new Request(`${ORIGIN}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
    body: JSON.stringify(body),
    ...init,
  })
  const response = await handleProductRequest(request, env, path, {
    now: () => NOW,
    clientKey: () => '198.51.100.7',
  })
  if (response === null) throw new Error('expected product response')
  return response
}

async function postAnalytics(env: WorkerEnv, events: AnalyticsEvent[]): Promise<Response> {
  return post(ANALYTICS_PATH, { v: 1, events }, env)
}

function counts(testDb: SqliteTestDb, table: 'metric_counts' | 'feedback_counts'): unknown[] {
  return testDb.sqlite.prepare(`SELECT * FROM ${table} ORDER BY 1, 2, 3, 4`).all()
}

function metricCount(
  testDb: SqliteTestDb,
  name: string,
  day = TODAY,
  offset = 0,
): number {
  const row = testDb.sqlite
    .prepare('SELECT count FROM metric_counts WHERE metric_day = ? AND name = ? AND day_offset = ?')
    .get(day, name, offset) as { count: number } | undefined
  return row?.count ?? 0
}

function totalMetricCount(testDb: SqliteTestDb): number {
  const row = testDb.sqlite
    .prepare('SELECT COALESCE(SUM(count), 0) AS total FROM metric_counts')
    .get() as { total: number }
  return row.total
}

function feedbackCount(
  testDb: SqliteTestDb,
  bucket: string,
  day = TODAY,
  release = 'test-release',
  prompt = 'reading-zh-v5',
): number {
  const row = testDb.sqlite
    .prepare(
      'SELECT count FROM feedback_counts WHERE rating_day = ? AND release_version = ? AND prompt_version = ? AND rating = ?',
    )
    .get(day, release, prompt, bucket) as { count: number } | undefined
  return row?.count ?? 0
}

function rateBody(
  feedbackId: string,
  rating: FeedbackRating = 'helpful',
  promptVersion = 'reading-zh-v5',
): unknown {
  return { v: 1, action: 'rate', feedbackId, rating, promptVersion }
}

function reasonsBody(feedbackId: string, reasons: FeedbackReason[]): unknown {
  return { v: 1, action: 'reasons', feedbackId, reasons }
}

describe('产品统计接口', () => {
  it('覆盖全部 15 个指标并按归属日/offset 聚合', async () => {
    const h = createHarness()
    const events: AnalyticsEvent[] = [
      { eventId: id(), name: 'visit_started', day: TODAY },
      { eventId: id(), name: 'question_opened', day: TODAY },
      { eventId: id(), name: 'visit_confirmed_new_session', day: TODAY },
      { eventId: id(), name: 'visit_completed_new_session', day: TODAY },
      { eventId: id(), name: 'question_confirmed', day: TODAY, attributionDay: YESTERDAY },
      { eventId: id(), name: 'reading_started', day: TODAY, attributionDay: TODAY },
      { eventId: id(), name: 'cards_drawn', day: TODAY, attributionDay: TODAY },
      { eventId: id(), name: 'reading_completed', day: TODAY, attributionDay: TODAY },
      { eventId: id(), name: 'ai_selected', day: TODAY, attributionDay: TODAY },
      { eventId: id(), name: 'ai_result_shown', day: TODAY, attributionDay: TODAY },
      { eventId: id(), name: 'ai_technical_failure', day: TODAY, attributionDay: TODAY },
      { eventId: id(), name: 'first_completed', day: TODAY },
      { eventId: id(), name: 'first_return_visit', day: '2026-12-01', offset: 27 },
      { eventId: id(), name: 'first_return_completed', day: '2026-12-01', offset: 27 },
      { eventId: id(), name: 'same_day_extra_completed', day: TODAY },
    ]
    expect(events).toHaveLength(15)
    const response = await postAnalytics(h.env, events.slice(0, 10))
    expect(response.status).toBe(204)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.text()).toBe('')
    const rest = await postAnalytics(h.env, events.slice(10))
    expect(rest.status).toBe(204)

    expect(metricCount(h.testDb, 'question_confirmed', YESTERDAY)).toBe(1)
    expect(metricCount(h.testDb, 'question_confirmed', TODAY)).toBe(0)
    expect(metricCount(h.testDb, 'first_return_visit', '2026-12-01', 27)).toBe(1)
    expect(metricCount(h.testDb, 'first_return_completed', '2026-12-01', 27)).toBe(1)
    expect(metricCount(h.testDb, 'same_day_extra_completed')).toBe(1)
    expect(totalMetricCount(h.testDb)).toBe(15)
    // 归属日/offset 之外的原始发生日仅存在于短期凭据中，用于审计去重。
    const receipt = h.testDb.sqlite
      .prepare('SELECT occurred_day, attribution_day, day_offset FROM event_receipts WHERE event_id = ?')
      .get(events[4]!.eventId) as { occurred_day: string; attribution_day: string; day_offset: number }
    expect(receipt).toEqual({ occurred_day: TODAY, attribution_day: YESTERDAY, day_offset: 0 })
  })

  it('相同重放幂等 204 且不重复计数', async () => {
    const h = createHarness()
    const event: AnalyticsEvent = { eventId: id(), name: 'visit_started', day: TODAY }
    expect((await postAnalytics(h.env, [event])).status).toBe(204)
    expect((await postAnalytics(h.env, [event])).status).toBe(204)
    expect(metricCount(h.testDb, 'visit_started')).toBe(1)
    expect(h.testDb.sqlite.prepare('SELECT COUNT(*) AS n FROM event_receipts').get()).toEqual({ n: 1 })
  })

  it('相同凭据不同内容 409，整批回滚且不覆盖已有计数', async () => {
    const h = createHarness()
    const original: AnalyticsEvent = { eventId: id(), name: 'visit_started', day: TODAY }
    expect((await postAnalytics(h.env, [original])).status).toBe(204)

    const altered: AnalyticsEvent = { eventId: original.eventId, name: 'question_opened', day: TODAY }
    const fresh: AnalyticsEvent = { eventId: id(), name: 'reading_completed', day: TODAY, attributionDay: TODAY }
    const response = await postAnalytics(h.env, [fresh, altered])
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ code: 'CONFLICT' })
    expect(metricCount(h.testDb, 'visit_started')).toBe(1)
    expect(metricCount(h.testDb, 'question_opened')).toBe(0)
    expect(metricCount(h.testDb, 'reading_completed')).toBe(0)
    expect(h.testDb.sqlite.prepare('SELECT COUNT(*) AS n FROM event_receipts').get()).toEqual({ n: 1 })
  })

  it('严格拒绝未知字段、非法日期、超出时间窗与超量批次', async () => {
    const h = createHarness()
    const valid: AnalyticsEvent = { eventId: id(), name: 'visit_started', day: TODAY }
    const invalidBodies: unknown[] = [
      { v: 1, events: [valid], extra: 1 },
      { v: 1, events: [{ ...valid, text: '我的问题' }] },
      { v: 1, events: [{ ...valid, name: 'question_text' }] },
      { v: 1, events: [{ ...valid, eventId: 'client-id-123' }] },
      { v: 1, events: [{ ...valid, day: '2026-12-26' }] },
      { v: 1, events: [{ ...valid, day: '2026-12-29' }] },
      { v: 1, events: [{ eventId: id(), name: 'reading_completed', day: TODAY }] },
      {
        v: 1,
        events: [
          { eventId: id(), name: 'question_confirmed', day: TODAY, attributionDay: '2026-11-26' },
        ],
      },
      {
        v: 1,
        events: [{ eventId: id(), name: 'first_return_visit', day: '2026-12-01', offset: 25 }],
      },
      { v: 1, events: Array.from({ length: 11 }, () => ({ ...valid, eventId: id() })) },
      { v: 1, events: [] },
      { v: 1, events: [valid, valid] },
    ]
    for (const body of invalidBodies) {
      const response = await post(ANALYTICS_PATH, body, h.env)
      expect(response.status).toBe(400)
      expect(await response.json()).toEqual({ code: 'INVALID_INPUT' })
    }
    expect(totalMetricCount(h.testDb)).toBe(0)
    expect(h.testDb.sqlite.prepare('SELECT COUNT(*) AS n FROM event_receipts').get()).toEqual({ n: 0 })
  })

  it('离线跨日：昨天发生或昨天到期的 cohort 事件窗口仍被接受', async () => {
    const h = createHarness()
    const events: AnalyticsEvent[] = [
      { eventId: id(), name: 'visit_started', day: YESTERDAY },
      { eventId: id(), name: 'first_completed', day: YESTERDAY },
      { eventId: id(), name: 'first_return_visit', day: '2026-12-01', offset: 26 },
      {
        eventId: id(),
        name: 'reading_completed',
        day: YESTERDAY,
        attributionDay: '2026-11-27',
      },
    ]
    expect((await postAnalytics(h.env, events)).status).toBe(204)
    expect(metricCount(h.testDb, 'visit_started', YESTERDAY)).toBe(1)
    expect(metricCount(h.testDb, 'first_return_visit', '2026-12-01', 26)).toBe(1)
    expect(metricCount(h.testDb, 'reading_completed', '2026-11-27')).toBe(1)
  })
})

describe('站内反馈接口', () => {
  it('基础评价只计一次：首次/相同重试 204，变化或换发布版本 409', async () => {
    const h = createHarness()
    const feedbackId = id()
    expect((await post(FEEDBACK_PATH, rateBody(feedbackId), h.env)).status).toBe(204)
    expect((await post(FEEDBACK_PATH, rateBody(feedbackId), h.env)).status).toBe(204)
    expect((await post(FEEDBACK_PATH, rateBody(feedbackId, 'not_helpful'), h.env)).status).toBe(409)
    expect(
      (await post(FEEDBACK_PATH, rateBody(feedbackId, 'helpful'), { ...h.env, APP_RELEASE_VERSION: 'next' }))
        .status,
    ).toBe(409)
    expect(feedbackCount(h.testDb, 'rating_total')).toBe(1)
    expect(feedbackCount(h.testDb, 'helpful')).toBe(1)
    expect(feedbackCount(h.testDb, 'not_helpful')).toBe(0)
    const receipt = h.testDb.sqlite
      .prepare('SELECT rating, prompt_version, release_version, rating_day, reasons FROM feedback_receipts')
      .get()
    expect(receipt).toEqual({
      rating: 'helpful',
      prompt_version: 'reading-zh-v5',
      release_version: 'test-release',
      rating_day: TODAY,
      reasons: null,
    })
    // 不共享统计标识：反馈表没有任何 eventId 字段。
    const columns = (
      h.testDb.sqlite.prepare('PRAGMA table_info(feedback_receipts)').all() as { name: string }[]
    ).map((column) => column.name)
    expect(columns).not.toContain('event_id')
  })

  it('原因补充：正负向映射、一次保存、幂等与重复不放大', async () => {
    const h = createHarness()
    const positive = id()
    await post(FEEDBACK_PATH, rateBody(positive, 'helpful'), h.env)
    // 正向评价不能提交负向原因
    expect((await post(FEEDBACK_PATH, reasonsBody(positive, ['missed_question']), h.env)).status).toBe(400)
    // 超过 3 个或重复标签无效
    expect(
      (
        await post(
          FEEDBACK_PATH,
          reasonsBody(positive, ['new_angle', 'clarified_thinking', 'found_omissions', 'other']),
          h.env,
        )
      ).status,
    ).toBe(400)
    expect(
      (await post(FEEDBACK_PATH, reasonsBody(positive, ['new_angle', 'new_angle']), h.env)).status,
    ).toBe(400)

    expect(
      (
        await post(
          FEEDBACK_PATH,
          reasonsBody(positive, ['felt_understood', 'new_angle', 'other']),
          h.env,
        )
      ).status,
    ).toBe(204)
    // 顺序不同的相同集合幂等
    expect(
      (
        await post(
          FEEDBACK_PATH,
          reasonsBody(positive, ['other', 'new_angle', 'felt_understood']),
          h.env,
        )
      ).status,
    ).toBe(204)
    // 已提交后换内容 409
    expect((await post(FEEDBACK_PATH, reasonsBody(positive, ['too_generic']), h.env)).status).toBe(400)
    expect((await post(FEEDBACK_PATH, reasonsBody(positive, ['clarified_thinking']), h.env)).status).toBe(409)

    expect(feedbackCount(h.testDb, 'rating_total')).toBe(1)
    expect(feedbackCount(h.testDb, 'reason:new_angle')).toBe(1)
    expect(feedbackCount(h.testDb, 'reason:felt_understood')).toBe(1)
    expect(feedbackCount(h.testDb, 'reason:other')).toBe(1)
    expect(feedbackCount(h.testDb, 'reason:clarified_thinking')).toBe(0)
    const stored = h.testDb.sqlite
      .prepare('SELECT reasons FROM feedback_receipts WHERE feedback_id = ?')
      .get(positive) as { reasons: string }
    expect(JSON.parse(stored.reasons)).toEqual(['new_angle', 'felt_understood', 'other'])

    const negative = id()
    await post(FEEDBACK_PATH, rateBody(negative, 'partly_helpful'), h.env)
    expect((await post(FEEDBACK_PATH, reasonsBody(negative, ['new_angle']), h.env)).status).toBe(400)
    expect((await post(FEEDBACK_PATH, reasonsBody(negative, ['too_generic', 'too_long']), h.env)).status).toBe(204)
    expect(feedbackCount(h.testDb, 'reason:too_generic')).toBe(1)
    expect(feedbackCount(h.testDb, 'reason:too_long')).toBe(1)
    expect(feedbackCount(h.testDb, 'rating_total')).toBe(2)
    expect(feedbackCount(h.testDb, 'partly_helpful')).toBe(1)
  })

  it('并发补充原因只有一个内容生效，另一个 409 且计数不重复', async () => {
    const h = createHarness()
    const feedbackId = id()
    await post(FEEDBACK_PATH, rateBody(feedbackId, 'helpful'), h.env)
    const first = reasonsBody(feedbackId, ['new_angle', 'clarified_thinking'])
    const second = reasonsBody(feedbackId, ['found_omissions'])
    const responses = await Promise.all([
      post(FEEDBACK_PATH, first, h.env),
      post(FEEDBACK_PATH, second, h.env),
      post(FEEDBACK_PATH, first, h.env),
    ])
    expect(responses.map((response) => response.status).sort()).toEqual([204, 204, 409])
    expect(feedbackCount(h.testDb, 'rating_total')).toBe(1)
    const totalReasons =
      feedbackCount(h.testDb, 'reason:new_angle') +
      feedbackCount(h.testDb, 'reason:clarified_thinking') +
      feedbackCount(h.testDb, 'reason:found_omissions')
    expect(totalReasons).toBe(2)
  })

  it('补充超过 24 小时 410；未知凭据 410；均不增加计数', async () => {
    const h = createHarness()
    const feedbackId = id()
    await post(FEEDBACK_PATH, rateBody(feedbackId, 'not_helpful'), h.env)
    const late = new Date(NOW.getTime() + 24 * 60 * 60 * 1000 + 1)
    const request = new Request(`${ORIGIN}${FEEDBACK_PATH}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify(reasonsBody(feedbackId, ['missed_question'])),
    })
    const response = await handleProductRequest(request, h.env, FEEDBACK_PATH, {
      now: () => late,
      clientKey: () => '198.51.100.7',
    })
    expect(response?.status).toBe(410)
    expect(await response?.json()).toEqual({ code: 'GONE' })
    expect((await post(FEEDBACK_PATH, reasonsBody(id(), ['missed_question']), h.env)).status).toBe(410)
    expect(feedbackCount(h.testDb, 'rating_total')).toBe(1)
    expect(feedbackCount(h.testDb, 'reason:missed_question')).toBe(0)

    // 恰好在 24 小时内仍可补充
    const boundary = new Date(NOW.getTime() + 24 * 60 * 60 * 1000)
    const onTime = new Request(`${ORIGIN}${FEEDBACK_PATH}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify(reasonsBody(feedbackId, ['missed_question'])),
    })
    const allowed = await handleProductRequest(onTime, h.env, FEEDBACK_PATH, {
      now: () => boundary,
      clientKey: () => '198.51.100.7',
    })
    expect(allowed?.status).toBe(204)
    expect(feedbackCount(h.testDb, 'reason:missed_question')).toBe(1)
  })
})

describe('产品接口的拒绝路径与隐私边界', () => {
  it('开关优先 fail-closed，缺绑定 503，不读写任何数据', async () => {
    const h = createHarness({ ANALYTICS_ENABLED: 'false' })
    const response = await post(ANALYTICS_PATH, { v: 1, events: [] }, h.env)
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ code: 'DISABLED' })
    expect(h.limit).not.toHaveBeenCalled()
    expect(h.testDb.sqlite.prepare('SELECT COUNT(*) AS n FROM event_receipts').get()).toEqual({ n: 0 })

    const feedbackOff = await post(FEEDBACK_PATH, rateBody(id()), { ...h.env, FEEDBACK_ENABLED: undefined })
    expect(feedbackOff.status).toBe(503)
    expect(await feedbackOff.json()).toEqual({ code: 'DISABLED' })

    const noDb = await post(ANALYTICS_PATH, { v: 1, events: [] }, { ...h.env, ANALYTICS_ENABLED: 'true', PRODUCT_DB: undefined })
    expect(noDb.status).toBe(503)
    expect(await noDb.json()).toEqual({ code: 'NOT_CONFIGURED' })

    const noLimiter = await post(FEEDBACK_PATH, rateBody(id()), {
      ...h.env,
      FEEDBACK_ENABLED: 'true',
      FEEDBACK_RATE_LIMITER: undefined,
    })
    expect(noLimiter.status).toBe(503)
    expect(await noLimiter.json()).toEqual({ code: 'NOT_CONFIGURED' })
  })

  it('方法、来源、内容类型、大小、限流均有稳定错误码', async () => {
    const h = createHarness()
    const event: AnalyticsEvent = { eventId: id(), name: 'visit_started', day: TODAY }

    const get = new Request(`${ORIGIN}${ANALYTICS_PATH}`, { method: 'GET' })
    const method = await handleProductRequest(get, h.env, ANALYTICS_PATH, { now: () => NOW })
    expect(method?.status).toBe(405)
    expect(method?.headers.get('allow')).toBe('POST')
    expect(await method?.json()).toEqual({ code: 'METHOD_NOT_ALLOWED' })

    const crossOrigin = await post(ANALYTICS_PATH, { v: 1, events: [event] }, h.env, {
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.test' },
    })
    expect(crossOrigin.status).toBe(403)

    const plain = await post(FEEDBACK_PATH, rateBody(id()), h.env, {
      headers: { 'Content-Type': 'text/plain', Origin: ORIGIN },
    })
    expect(plain.status).toBe(415)

    const bigAnalytics = await post(ANALYTICS_PATH, { v: 1, events: [event], pad: 'x'.repeat(9000) }, h.env)
    expect(bigAnalytics.status).toBe(413)
    const bigFeedback = await post(FEEDBACK_PATH, { ...(rateBody(id()) as object), pad: 'x'.repeat(2100) }, h.env)
    expect(bigFeedback.status).toBe(413)

    const malformed = await post(ANALYTICS_PATH, null, h.env, { body: '{not json' })
    expect(malformed.status).toBe(400)

    const deniedLimit = vi.fn(async () => ({ success: false }))
    const limited = await post(ANALYTICS_PATH, { v: 1, events: [event] }, { ...h.env, ANALYTICS_RATE_LIMITER: { limit: deniedLimit } })
    expect(limited.status).toBe(429)
    expect(limited.headers.get('retry-after')).toBe('60')
    expect(await limited.json()).toEqual({ code: 'RATE_LIMITED' })
    expect(deniedLimit).toHaveBeenCalledWith({ key: 'analytics:198.51.100.7' })
    expect(metricCount(h.testDb, 'visit_started')).toBe(0)

    const brokenLimit = vi.fn(async () => {
      throw new Error('binding down')
    })
    const broken = await post(FEEDBACK_PATH, rateBody(id()), { ...h.env, FEEDBACK_RATE_LIMITER: { limit: brokenLimit } })
    expect(broken.status).toBe(503)
    expect(await broken.json()).toEqual({ code: 'NOT_CONFIGURED' })
    expect(h.limit).toHaveBeenCalledWith({ key: 'feedback:198.51.100.7' })

    // 非法反馈契约不落库
    expect((await post(FEEDBACK_PATH, { ...(rateBody(id()) as object), promptVersion: 'v0' }, h.env)).status).toBe(400)
    expect((await post(FEEDBACK_PATH, { v: 1, action: 'rate', feedbackId: id(), rating: 'helpful' }, h.env)).status).toBe(400)
    expect(feedbackCount(h.testDb, 'rating_total')).toBe(0)
  })

  it('产品路由不进入 AI 指标日志，未知 API 仍为 NOT_FOUND', async () => {
    const h = createHarness()
    const log = vi.fn()
    const app = createWorker({ now: () => 0, logger: { log } })
    const ok = await app.fetch(
      new Request(`${ORIGIN}${ANALYTICS_PATH}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
        body: JSON.stringify({ v: 1, events: [{ eventId: id(), name: 'visit_started', day: TODAY }] }),
      }),
      h.env,
    )
    expect(ok.status).toBe(204)
    expect(log).not.toHaveBeenCalled()

    const missing = await app.fetch(new Request(`${ORIGIN}/api/missing`), h.env)
    expect(missing.status).toBe(404)
    expect(await missing.json()).toEqual({ code: 'NOT_FOUND' })
    expect(log).toHaveBeenCalledTimes(1)
  })
})

describe('数据清理与 scheduled', () => {
  it('删除 48 小时前凭据与 90 天窗口外计数，保留边界日', async () => {
    const h = createHarness()
    const oldReceipt = NOW.getTime() - 48 * 60 * 60 * 1000 - 1
    const boundaryReceipt = NOW.getTime() - 48 * 60 * 60 * 1000
    const insertReceipt = h.testDb.sqlite.prepare(
      `INSERT INTO event_receipts (event_id, name, occurred_day, attribution_day, day_offset, created_at)
       VALUES (?, 'visit_started', ?, ?, 0, ?)`,
    )
    insertReceipt.run(id(), TODAY, TODAY, oldReceipt)
    insertReceipt.run(id(), TODAY, TODAY, boundaryReceipt)
    const insertFeedback = h.testDb.sqlite.prepare(
      `INSERT INTO feedback_receipts (feedback_id, rating, prompt_version, release_version, rating_day, reasons, reasons_updated_at, created_at)
       VALUES (?, 'helpful', 'reading-zh-v5', 'test-release', ?, NULL, NULL, ?)`,
    )
    insertFeedback.run(id(), TODAY, oldReceipt)
    insertFeedback.run(id(), TODAY, boundaryReceipt)

    const insertCount = h.testDb.sqlite.prepare(
      `INSERT INTO metric_counts (metric_day, name, day_offset, count) VALUES (?, ?, 0, ?)
       ON CONFLICT(metric_day, name, day_offset) DO UPDATE SET count = excluded.count`,
    )
    insertCount.run(TODAY, 'visit_started', 5)
    insertCount.run('2026-09-30', 'visit_started', 7) // 第 90 个自然日（含今天向前 89 天）
    insertCount.run('2026-09-29', 'visit_started', 9)
    const insertFeedbackCount = h.testDb.sqlite.prepare(
      `INSERT INTO feedback_counts (rating_day, release_version, prompt_version, rating, count)
       VALUES (?, 'test-release', 'reading-zh-v5', 'rating_total', ?)`,
    )
    insertFeedbackCount.run('2026-09-30', 3)
    insertFeedbackCount.run('2026-09-29', 4)

    await cleanupProductData(h.testDb.db, NOW)

    const eventDays = h.testDb.sqlite
      .prepare('SELECT created_at FROM event_receipts ORDER BY created_at')
      .all() as { created_at: number }[]
    expect(eventDays.map((row) => row.created_at)).toEqual([boundaryReceipt])
    const feedbackRows = h.testDb.sqlite
      .prepare('SELECT created_at FROM feedback_receipts')
      .all() as { created_at: number }[]
    expect(feedbackRows.map((row) => row.created_at)).toEqual([boundaryReceipt])
    const metricDays = (
      h.testDb.sqlite.prepare('SELECT metric_day FROM metric_counts ORDER BY metric_day').all() as {
        metric_day: string
      }[]
    ).map((row) => row.metric_day)
    expect(metricDays).toEqual(['2026-09-30', TODAY])
    const feedbackDays = (
      h.testDb.sqlite.prepare('SELECT rating_day FROM feedback_counts ORDER BY rating_day').all() as {
        rating_day: string
      }[]
    ).map((row) => row.rating_day)
    // 保留的边界凭据仍贡献今天的 helpful 与 rating_total 两个桶。
    expect(feedbackDays).toEqual(['2026-09-30', TODAY, TODAY])
  })

  it('scheduled 在写入开关关闭时仍清理旧数据；无 D1 时安全返回', async () => {
    const h = createHarness({ ANALYTICS_ENABLED: 'false', FEEDBACK_ENABLED: 'false' })
    h.testDb.sqlite
      .prepare(
        `INSERT INTO event_receipts (event_id, name, occurred_day, attribution_day, day_offset, created_at)
         VALUES (?, 'visit_started', '2020-01-01', '2020-01-01', 0, 0)`,
      )
      .run(id())
    const pending: Promise<unknown>[] = []
    await worker.scheduled({}, h.env, { waitUntil: (promise) => pending.push(promise) })
    expect(pending).toHaveLength(1)
    await Promise.all(pending)
    expect(h.testDb.sqlite.prepare('SELECT COUNT(*) AS n FROM event_receipts').get()).toEqual({ n: 0 })

    const noDb: Promise<unknown>[] = []
    await worker.scheduled({}, {}, { waitUntil: (promise) => noDb.push(promise) })
    expect(noDb).toHaveLength(0)

    // 直接调用的清理对空库也是幂等的
    await cleanupProductData(h.testDb.db, NOW)
    expect(counts(h.testDb, 'metric_counts')).toEqual([])
  })
})
