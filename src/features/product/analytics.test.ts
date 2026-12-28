import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AnalyticsEvent } from '../../shared/product/contract'
import {
  ANALYTICS_ENDPOINT,
  ANALYTICS_MAX_QUEUE,
  ANALYTICS_STATE_KEY,
  AnalyticsService,
  VISIT_IDLE_MS,
  type AnalyticsTransportResult,
} from './analytics'
import { MemoryProductStore } from './memory-store'

const T0 = Date.parse('2026-12-28T04:00:00.000Z') // 北京时间 2026-12-28 12:00
const DAY = 86_400_000
const DAY1 = '2026-12-28'

interface Call {
  path: string
  body: { v: number; events: AnalyticsEvent[] }
  keepalive: boolean
}

let idCounter = 0
function nextId(): string {
  idCounter += 1
  return `00000000-0000-4000-8000-${idCounter.toString(16).padStart(12, '0')}`
}

function createHarness(responder?: (call: Call) => AnalyticsTransportResult | Promise<AnalyticsTransportResult>) {
  const clock = { now: T0 }
  const store = new MemoryProductStore()
  const calls: Call[] = []
  const transport = {
    async send(path: string, body: unknown, options: { keepalive: boolean }) {
      const call: Call = { path, body: body as Call['body'], keepalive: options.keepalive }
      calls.push(call)
      return responder ? await responder(call) : { status: 204 }
    },
  }
  const service = new AnalyticsService({
    store,
    transport,
    now: () => clock.now,
    randomId: nextId,
  })
  return { clock, store, calls, service }
}

function sentEvents(calls: Call[]): AnalyticsEvent[] {
  return calls.flatMap((call) => call.body.events)
}

async function readState(store: MemoryProductStore): Promise<unknown> {
  return store.transact((tx) => tx.get(ANALYTICS_STATE_KEY))
}

afterEach(() => {
  vi.useRealTimers()
})

describe('行为统计同意与访问', () => {
  it('未 start 时不写状态、不发请求', async () => {
    const h = createHarness()
    await h.service.observeActivity()
    await h.service.questionOpened()
    await h.service.sessionConfirmed('session-should-not-leak', true)
    await h.service.flush()
    expect(h.calls).toHaveLength(0)
    expect(await readState(h.store)).toBeUndefined()
  })

  it('允许后首次可见访问发 visit_started；30 分钟内刷新/交互不新增访问，超时后新访问', async () => {
    const h = createHarness()
    h.service.start()
    await h.service.flush()
    expect(h.calls).toHaveLength(1)
    expect(h.calls[0]?.path).toBe(ANALYTICS_ENDPOINT)
    expect(sentEvents(h.calls).map((event) => event.name)).toEqual(['visit_started'])
    expect(sentEvents(h.calls)[0]).toEqual({ eventId: expect.any(String), name: 'visit_started', day: DAY1 })

    // 5 分钟后刷新：新实例读取同一存储，不产生新的 visit_started
    h.clock.now += 5 * 60 * 1000
    const refreshed = new AnalyticsService({
      store: h.store,
      transport: {
        async send(path, body, options) {
          h.calls.push({ path, body: body as Call['body'], keepalive: options.keepalive })
          return { status: 204 }
        },
      },
      now: () => h.clock.now,
      randomId: nextId,
    })
    refreshed.start()
    await refreshed.flush()
    expect(sentEvents(h.calls)).toHaveLength(1)

    // 交互刷新活动时间
    h.clock.now += 20 * 60 * 1000
    await refreshed.observeActivity()
    h.clock.now += 20 * 60 * 1000
    await refreshed.observeActivity()
    await refreshed.flush()
    expect(sentEvents(h.calls)).toHaveLength(1)

    // 距最后一次活动超过 30 分钟，新访问开始
    h.clock.now += VISIT_IDLE_MS + 1
    await refreshed.observeActivity()
    await refreshed.flush()
    expect(sentEvents(h.calls).map((event) => event.name)).toEqual([
      'visit_started',
      'visit_started',
    ])
    refreshed.stop()
    h.service.stop()
  })

  it('stop 撤回后清除本地状态，即使发送响应迟到也不回写', async () => {
    const releaseHolder: { fn: ((value: AnalyticsTransportResult) => void) | null } = { fn: null }
    const h = createHarness(
      () =>
        new Promise<AnalyticsTransportResult>((resolve) => {
          releaseHolder.fn = resolve
        }),
    )
    h.service.start()
    // 等待首次发送进入在途状态
    for (let index = 0; index < 50 && releaseHolder.fn === null; index += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    expect(releaseHolder.fn).not.toBeNull()
    h.service.stop()
    expect(h.service.isEnabled).toBe(false)
    releaseHolder.fn?.({ status: 204 })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(await readState(h.store)).toBeUndefined()
    await h.service.observeActivity()
    await h.service.flush()
    expect(h.calls).toHaveLength(1)
  })
})

describe('行为统计漏斗与归属', () => {
  it('只对允许后确认的新局记录漏斗；抽满三张/完成/AI 结果各一次且不含隐私字段', async () => {
    const h = createHarness()
    h.service.start()
    await h.service.questionOpened()
    await h.service.questionOpened() // 当次访问只记一次
    await h.service.flush()
    expect(sentEvents(h.calls).map((event) => event.name)).toEqual([
      'visit_started',
      'question_opened',
    ])

    const sessionId = 'local-session-id-must-not-leave-browser'
    h.clock.now += 1000
    await h.service.sessionConfirmed(sessionId, true)
    await h.service.readingStarted(sessionId)
    await h.service.readingStarted(sessionId)
    h.clock.now += 1000
    await h.service.syncSession({ sessionId, drawnCount: 2, completed: false, aiSelected: true })
    await h.service.flush()
    expect(sentEvents(h.calls).map((event) => event.name)).toEqual([
      'visit_started',
      'question_opened',
      'question_confirmed',
      'visit_confirmed_new_session',
      'reading_started',
    ])
    expect(sentEvents(h.calls)[2]).toEqual({
      eventId: expect.any(String),
      name: 'question_confirmed',
      day: DAY1,
      attributionDay: DAY1,
    })

    h.clock.now += 1000
    await h.service.syncSession({ sessionId, drawnCount: 3, completed: false, aiSelected: true })
    await h.service.syncSession({ sessionId, drawnCount: 3, completed: true, aiSelected: true })
    await h.service.syncSession({ sessionId, drawnCount: 3, completed: true, aiSelected: true })
    await h.service.flush()
    const afterComplete = sentEvents(h.calls).map((event) => event.name)
    expect(afterComplete).toEqual([
      'visit_started',
      'question_opened',
      'question_confirmed',
      'visit_confirmed_new_session',
      'reading_started',
      'cards_drawn',
      'reading_completed',
      'ai_selected',
      'first_completed',
      'visit_completed_new_session',
    ])
    const completed = sentEvents(h.calls).find((event) => event.name === 'reading_completed')
    expect(completed).toEqual({
      eventId: expect.any(String),
      name: 'reading_completed',
      day: DAY1,
      attributionDay: DAY1,
    })

    h.clock.now += 1000
    await h.service.aiResultShown(sessionId)
    await h.service.aiResultShown(sessionId)
    await h.service.aiFailure(sessionId)
    await h.service.aiFailure(sessionId)
    await h.service.flush()
    expect(sentEvents(h.calls).map((event) => event.name).slice(-2)).toEqual([
      'ai_result_shown',
      'ai_technical_failure',
    ])
    const afterAi = sentEvents(h.calls).length

    // 已完成的局刷新后再同步不重复
    await h.service.syncSession({ sessionId, drawnCount: 3, completed: true, aiSelected: false })
    await h.service.flush()
    expect(sentEvents(h.calls)).toHaveLength(afterAi)

    // 发送内容与路径均不含会话 ID、问题、牌面或解读正文
    const wire = JSON.stringify(h.calls)
    expect(wire).not.toContain(sessionId)
    expect(wire).not.toContain('questionText')
    expect(wire).not.toContain('drawnCards')
    for (const event of sentEvents(h.calls)) {
      expect(Object.keys(event).sort()).toEqual(
        event.attributionDay !== undefined
          ? ['attributionDay', 'day', 'eventId', 'name']
          : ['day', 'eventId', 'name'],
      )
    }
  })

  it('未允许时已完成的旧局不补算漏斗；允许后新局才进入 cohort', async () => {
    const h = createHarness()
    const oldSession = 'old-session'
    // 允许前不存在 track：同步/进入阅读/AI 事件都忽略
    await h.service.readingStarted(oldSession)
    await h.service.syncSession({ sessionId: oldSession, drawnCount: 3, completed: true, aiSelected: true })
    await h.service.aiResultShown(oldSession)
    h.service.start()
    await h.service.syncSession({ sessionId: oldSession, drawnCount: 3, completed: true, aiSelected: true })
    await h.service.readingStarted(oldSession)
    await h.service.flush()
    expect(sentEvents(h.calls).map((event) => event.name)).toEqual(['visit_started'])
    const state = (await readState(h.store)) as { cohort: { firstCompletedDay: string | null } }
    expect(state.cohort.firstCompletedDay).toBeNull()
    h.service.stop()
  })

  it('第二局同日完成只记 same_day_extra_completed 与额外局漏斗，不重复访问转化或首次完成', async () => {
    const h = createHarness()
    h.service.start()
    await h.service.sessionConfirmed('s1', false)
    await h.service.syncSession({ sessionId: 's1', drawnCount: 3, completed: true, aiSelected: false })
    h.clock.now += 1000
    await h.service.sessionConfirmed('s2', false)
    await h.service.syncSession({ sessionId: 's2', drawnCount: 3, completed: true, aiSelected: false })
    await h.service.flush()
    const names = sentEvents(h.calls).map((event) => event.name)
    expect(names.filter((name) => name === 'first_completed')).toHaveLength(1)
    expect(names.filter((name) => name === 'visit_completed_new_session')).toHaveLength(1)
    expect(names.filter((name) => name === 'visit_confirmed_new_session')).toHaveLength(1)
    expect(names.filter((name) => name === 'same_day_extra_completed')).toHaveLength(1)
    expect(names).not.toContain('ai_selected')
    h.service.stop()
  })

  it('跨日新局：首次回访/首次回访完成各一次，按首次完成日 1..30 天自然日归属', async () => {
    const h = createHarness()
    h.service.start()
    await h.service.sessionConfirmed('day1-session', false)
    await h.service.syncSession({ sessionId: 'day1-session', drawnCount: 3, completed: true, aiSelected: false })
    await h.service.flush()

    // 第二天：刷新/新实例从同一存储开启，首次可见访问发 first_return_visit
    h.clock.now = T0 + DAY + 60_000
    const day2 = new AnalyticsService({
      store: h.store,
      transport: {
        async send(path, body, options) {
          h.calls.push({ path, body: body as Call['body'], keepalive: options.keepalive })
          return { status: 204 }
        },
      },
      now: () => h.clock.now,
      randomId: nextId,
    })
    day2.start()
    await day2.flush()
    const returnVisit = sentEvents(h.calls).find((event) => event.name === 'first_return_visit')
    expect(returnVisit).toEqual({
      eventId: expect.any(String),
      name: 'first_return_visit',
      day: DAY1,
      offset: 1,
    })

    // 同一天第二次访问不再发 first_return_visit
    h.clock.now += VISIT_IDLE_MS + 1
    await day2.observeActivity()
    await day2.flush()
    expect(sentEvents(h.calls).filter((event) => event.name === 'first_return_visit')).toHaveLength(1)

    // 第二天新发起并完成新局：first_return_completed 一次
    await day2.sessionConfirmed('day2-session', false)
    await day2.syncSession({ sessionId: 'day2-session', drawnCount: 3, completed: true, aiSelected: false })
    await day2.flush()
    const returnCompleted = sentEvents(h.calls).filter(
      (event) => event.name === 'first_return_completed',
    )
    expect(returnCompleted).toEqual([
      { eventId: expect.any(String), name: 'first_return_completed', day: DAY1, offset: 1 },
    ])

    // 第二天第二局不再发回访完成，但计入同日额外完成
    h.clock.now += 1000
    await day2.sessionConfirmed('day2-extra', false)
    await day2.syncSession({ sessionId: 'day2-extra', drawnCount: 3, completed: true, aiSelected: false })
    await day2.flush()
    expect(sentEvents(h.calls).filter((event) => event.name === 'first_return_completed')).toHaveLength(1)
    expect(sentEvents(h.calls).filter((event) => event.name === 'same_day_extra_completed')).toHaveLength(1)
    await day2.flush()
  })

  it('31..90 天回访不计 30 天回访；超过 90 天窗口重置并清空旧 track，不补发历史', async () => {
    const h = createHarness()
    h.service.start()
    await h.service.sessionConfirmed('s1', false)
    await h.service.syncSession({ sessionId: 's1', drawnCount: 3, completed: true, aiSelected: false })
    await h.service.flush()

    // 第 31 天
    h.clock.now = T0 + 30 * DAY + DAY + 60_000
    const day31 = new AnalyticsService({
      store: h.store,
      transport: {
        async send(path, body, options) {
          h.calls.push({ path, body: body as Call['body'], keepalive: options.keepalive })
          return { status: 204 }
        },
      },
      now: () => h.clock.now,
      randomId: nextId,
    })
    day31.start()
    await day31.sessionConfirmed('s31', false)
    await day31.syncSession({ sessionId: 's31', drawnCount: 3, completed: true, aiSelected: false })
    await day31.flush()
    const names31 = sentEvents(h.calls).map((event) => event.name)
    expect(names31).not.toContain('first_return_visit')
    expect(names31).not.toContain('first_return_completed')

    // 第 92 天：窗口过期，新周期从今天开始
    const sentBefore92 = sentEvents(h.calls).length
    h.clock.now = T0 + 91 * DAY + 60_000
    const day92 = new AnalyticsService({
      store: h.store,
      transport: {
        async send(path, body, options) {
          h.calls.push({ path, body: body as Call['body'], keepalive: options.keepalive })
          return { status: 204 }
        },
      },
      now: () => h.clock.now,
      randomId: nextId,
    })
    day92.start()
    await day92.flush()
    // 旧 s1 已不在 track：不补发任何旧局事件
    await day92.syncSession({ sessionId: 's1', drawnCount: 3, completed: true, aiSelected: false })
    await day92.flush()
    const state = (await readState(h.store)) as {
      cohort: { firstCompletedDay: string | null; windowStartedDay: string }
      sessions: Record<string, unknown>
    }
    expect(state.cohort.firstCompletedDay).toBeNull()
    expect(state.cohort.windowStartedDay).toBe('2027-03-29')
    expect(state.sessions).toEqual({})
    expect(sentEvents(h.calls).slice(sentBefore92).filter((event) => event.day === DAY1)).toHaveLength(0)

    // 新周期首次完成重新开始
    await day92.sessionConfirmed('new-cycle', false)
    await day92.syncSession({ sessionId: 'new-cycle', drawnCount: 3, completed: true, aiSelected: false })
    await day92.flush()
    expect(
      sentEvents(h.calls)
        .slice(sentBefore92)
        .filter((event) => event.name === 'first_completed'),
    ).toHaveLength(1)
  })
})

describe('行为统计队列、批量与退避', () => {
  it('500 后保留队列并按退避重试；Retry-After 优先；成功后清空', async () => {
    vi.useFakeTimers()
    let fail = true
    let retryAfter: number | undefined = undefined
    const h = createHarness(() => {
      if (fail) {
        return retryAfter === undefined
          ? { status: 500 }
          : { status: 429, retryAfterSeconds: retryAfter }
      }
      return { status: 204 }
    })
    h.service.start()
    await h.service.flush()
    expect(h.calls).toHaveLength(1)
    let state = (await readState(h.store)) as { queue: { attempts: number; nextAttemptAt: number }[] }
    expect(state.queue).toHaveLength(1)
    expect(state.queue[0]?.attempts).toBe(1)
    expect(state.queue[0]?.nextAttemptAt).toBe(h.clock.now + 2000)

    // 未到时间不重发
    await h.service.flush()
    expect(h.calls).toHaveLength(1)

    // 到时间自动重试；这次返回 429 + Retry-After: 7
    fail = true
    retryAfter = 7
    h.clock.now += 2000
    await vi.advanceTimersByTimeAsync(2000)
    await h.service.flush()
    expect(h.calls).toHaveLength(2)
    state = (await readState(h.store)) as { queue: { attempts: number; nextAttemptAt: number }[] }
    expect(state.queue[0]?.attempts).toBe(2)
    expect(state.queue[0]?.nextAttemptAt).toBe(h.clock.now + 7000)

    // 7 秒前不重发，到点后成功清空
    fail = false
    h.clock.now += 6999
    await vi.advanceTimersByTimeAsync(6999)
    await h.service.flush()
    expect(h.calls).toHaveLength(2)
    h.clock.now += 1
    await vi.advanceTimersByTimeAsync(1)
    await h.service.flush()
    expect(h.calls).toHaveLength(3)
    state = (await readState(h.store)) as { queue: { attempts: number; nextAttemptAt: number }[] }
    expect(state.queue).toEqual([])
    // 相同 eventId 重试，服务端可按凭据去重
    expect(h.calls[0]?.body.events[0]?.eventId).toBe(h.calls[1]?.body.events[0]?.eventId)
    expect(h.calls[2]?.body.events[0]?.eventId).toBe(h.calls[1]?.body.events[0]?.eventId)
    h.service.stop()
  })

  it('超时/5xx 最多重试 3 次（共 4 次发送），之后丢弃', async () => {
    vi.useFakeTimers()
    const h = createHarness(() => ({ status: 0 }))
    h.service.start()
    await h.service.flush()
    expect(h.calls).toHaveLength(1)
    h.clock.now += 2000
    await vi.advanceTimersByTimeAsync(2000)
    await h.service.flush()
    expect(h.calls).toHaveLength(2)
    h.clock.now += 4000
    await vi.advanceTimersByTimeAsync(4000)
    await h.service.flush()
    expect(h.calls).toHaveLength(3)
    h.clock.now += 8000
    await vi.advanceTimersByTimeAsync(8000)
    await h.service.flush()
    expect(h.calls).toHaveLength(4)
    const state = (await readState(h.store)) as { queue: unknown[] }
    expect(state.queue).toEqual([])
    await vi.advanceTimersByTimeAsync(60_000)
    expect(h.calls).toHaveLength(4)
    h.service.stop()
  })

  it('400 等不可恢复拒绝丢弃本批且不重试', async () => {
    vi.useFakeTimers()
    const h = createHarness(() => ({ status: 400 }))
    h.service.start()
    await h.service.flush()
    expect(h.calls).toHaveLength(1)
    const state = (await readState(h.store)) as { queue: unknown[] }
    expect(state.queue).toEqual([])
    await vi.advanceTimersByTimeAsync(120_000)
    expect(h.calls).toHaveLength(1)
    h.service.stop()
  })

  it('批量最多 10 条、队列上限 50 条、24 小时过期丢弃', async () => {
    vi.useFakeTimers()
    const h = createHarness()
    h.service.start()
    await h.service.flush()
    expect(sentEvents(h.calls)).toHaveLength(1)
    h.calls.length = 0

    // 直接写入 60 条待发队列，nextAttemptAt=0 立即到期
    const queue = Array.from({ length: 60 }, (_, index) => ({
      event: {
        eventId: nextId(),
        name: 'visit_started' as const,
        day: DAY1,
        ...(index === 0 ? {} : {}),
      },
      queuedAt: h.clock.now,
      attempts: 0,
      nextAttemptAt: 0,
    }))
    const state = (await readState(h.store)) as Record<string, unknown>
    await h.store.transact(async (tx) => {
      await tx.set(ANALYTICS_STATE_KEY, { ...state, queue })
    })
    await h.service.flush()
    expect(h.calls.every((call) => call.body.events.length <= 10)).toBe(true)
    expect(h.calls).toHaveLength(5)
    expect(sentEvents(h.calls)).toHaveLength(ANALYTICS_MAX_QUEUE)
    // 丢最旧的 10 条，保留后 50 条
    const sentIds = new Set(sentEvents(h.calls).map((event) => event.eventId))
    expect(sentIds.has(queue[0]!.event.eventId)).toBe(false)
    expect(sentIds.has(queue[59]!.event.eventId)).toBe(true)

    // 24 小时过期事件在发送前被清理
    h.calls.length = 0
    const expiredState = (await readState(h.store)) as Record<string, unknown>
    await h.store.transact(async (tx) => {
      await tx.set(ANALYTICS_STATE_KEY, {
        ...expiredState,
        queue: [
          {
            event: { eventId: nextId(), name: 'visit_started', day: DAY1 },
            queuedAt: h.clock.now - 24 * 60 * 60 * 1000,
            attempts: 0,
            nextAttemptAt: 0,
          },
        ],
      })
    })
    await h.service.flush()
    expect(h.calls).toHaveLength(0)
    h.service.stop()
  })

  it('keepalive 标志透传到传输层', async () => {
    const h = createHarness()
    h.service.start()
    await h.service.flush()
    for (let index = 0; index < 20; index += 1) await Promise.resolve()
    expect(h.calls[0]?.keepalive).toBe(false)
    // 队列已空时不再发送；直接写入一条待发事件再验证 keepalive
    const state = (await readState(h.store)) as Record<string, unknown>
    await h.store.transact(async (tx) => {
      await tx.set(ANALYTICS_STATE_KEY, {
        ...state,
        queue: [
          {
            event: { eventId: nextId(), name: 'question_opened', day: DAY1 },
            queuedAt: h.clock.now,
            attempts: 0,
            nextAttemptAt: 0,
          },
        ],
      })
    })
    h.calls.length = 0
    const pending = h.service.flush({ keepalive: true })
    await pending
    expect(h.calls).toHaveLength(1)
    expect(h.calls[0]?.keepalive).toBe(true)
    h.service.stop()
  })
})
