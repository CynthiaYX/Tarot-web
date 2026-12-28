import { afterEach, describe, expect, it, vi } from 'vitest'
import { READING_AI_DISCLOSURE_VERSION } from '@/domain/tarot'
import type { AnalyticsEvent } from '../../shared/product/contract'
import type { AnalyticsTransportResult } from './analytics'
import { ConsentController, type ConsentStorage } from './consent'
import { FEEDBACK_KEY_PREFIX } from './feedback'
import { MemoryProductStore } from './memory-store'
import { createProductRuntime, readProductFlags, type ProductReadingSnapshot } from './runtime'

const T0 = Date.parse('2026-12-28T04:00:00.000Z')
const PROMPT = 'reading-zh-v5'

function memoryStorage(initial: Record<string, string> = {}): ConsentStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial))
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value)
    },
    removeItem: (key) => {
      data.delete(key)
    },
  }
}

class FakeWindow extends EventTarget {}
type FakeDocument = EventTarget & { visibilityState: 'visible' | 'hidden' }

let idCounter = 0
function nextId(): string {
  idCounter += 1
  return `22222222-2222-4222-8222-${idCounter.toString(16).padStart(12, '0')}`
}

async function settle(): Promise<void> {
  for (let index = 0; index < 40; index += 1) await Promise.resolve()
}

interface AnalyticsCall {
  path: string
  events: AnalyticsEvent[]
  keepalive: boolean
}

function createEnv(
  flags: { analyticsEnabled: boolean; feedbackEnabled: boolean },
  options: { consent?: ConsentController; storage?: ConsentStorage | null; store?: MemoryProductStore } = {},
) {
  const clock = { now: T0 }
  const store = options.store ?? new MemoryProductStore()
  const analyticsCalls: AnalyticsCall[] = []
  const feedbackCalls: { path: string; body: Record<string, unknown> }[] = []
  let analyticsStatus: AnalyticsTransportResult = { status: 204 }
  const consent =
    options.consent ?? new ConsentController(options.storage === undefined ? null : options.storage)
  const runtime = createProductRuntime({
    flags,
    consent,
    store,
    attachListeners: false,
    now: () => clock.now,
    randomId: nextId,
    analyticsTransport: {
      async send(path, body, opts) {
        analyticsCalls.push({
          path,
          events: (body as { events: AnalyticsEvent[] }).events,
          keepalive: opts.keepalive,
        })
        return analyticsStatus
      },
    },
    feedbackTransport: {
      async send(path, body) {
        feedbackCalls.push({ path, body: body as Record<string, unknown> })
        return { status: 204 }
      },
    },
  })
  return {
    clock,
    store,
    consent,
    runtime,
    analyticsCalls,
    feedbackCalls,
    setAnalyticsStatus(status: AnalyticsTransportResult) {
      analyticsStatus = status
    },
  }
}

function allEvents(calls: AnalyticsCall[]): AnalyticsEvent[] {
  return calls.flatMap((call) => call.events)
}

function completedSession(sessionId: string, aiSelected: boolean): ProductReadingSnapshot {
  return {
    sessionId,
    phase: 'completed',
    drawnCards: ['a', 'b', 'c'],
    ...(aiSelected ? { aiDisclosureVersion: READING_AI_DISCLOSURE_VERSION } : {}),
  }
}

async function readKey(store: MemoryProductStore, key: string): Promise<unknown> {
  return store.transact((tx) => tx.get(key))
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('运行时开关', () => {
  it('VITE 开关仅在严格 true 时开启', () => {
    expect(readProductFlags({})).toEqual({ analyticsEnabled: false, feedbackEnabled: false })
    expect(readProductFlags({ VITE_ANALYTICS_ENABLED: '1', VITE_FEEDBACK_ENABLED: 'TRUE' })).toEqual({
      analyticsEnabled: false,
      feedbackEnabled: false,
    })
    expect(readProductFlags({ VITE_ANALYTICS_ENABLED: 'true', VITE_FEEDBACK_ENABLED: 'true' })).toEqual({
      analyticsEnabled: true,
      feedbackEnabled: true,
    })
  })

  it('默认关闭：不创建服务、不写存储，允许统计也不产生任何请求', async () => {
    const h = createEnv({ analyticsEnabled: false, feedbackEnabled: false })
    expect(h.runtime.analytics).toBeNull()
    expect(h.runtime.feedback).toBeNull()
    h.consent.decide('granted')
    h.runtime.observeActivity()
    h.runtime.questionOpened()
    h.runtime.sessionReplaced(null, 's1', true)
    h.runtime.syncSession(completedSession('s1', true))
    h.runtime.aiResultShown('s1')
    h.runtime.aiFailure('s1')
    h.runtime.flushAnalytics(true)
    await settle()
    expect(h.analyticsCalls).toHaveLength(0)
    expect(await readKey(h.store, 'analytics:state')).toBeUndefined()
    h.runtime.dispose()
  })

  it('反馈开启但统计关闭时，拒绝统计仍可主动评价且互不写入', async () => {
    const h = createEnv({ analyticsEnabled: false, feedbackEnabled: true })
    expect(h.runtime.analytics).toBeNull()
    expect(h.runtime.feedback).not.toBeNull()
    h.consent.decide('denied')
    const result = await h.runtime.feedback!.submitRating('s1', 'helpful', PROMPT)
    expect(result.outcome).toBe('rated')
    expect(h.feedbackCalls).toHaveLength(1)
    expect(await readKey(h.store, 'analytics:state')).toBeUndefined()
    expect(await readKey(h.store, `${FEEDBACK_KEY_PREFIX}s1`)).toMatchObject({ rated: true })
    h.runtime.dispose()
  })
})

describe('统计同意与运行时流程', () => {
  it('未选择/拒绝不启动；允许后才开始记录并挂接生命周期', async () => {
    const storage = memoryStorage()
    const h = createEnv({ analyticsEnabled: true, feedbackEnabled: false }, { storage })
    expect(h.runtime.analytics?.isEnabled).toBe(false)
    h.runtime.observeActivity()
    await settle()
    expect(h.analyticsCalls).toHaveLength(0)
    expect(await readKey(h.store, 'analytics:state')).toBeUndefined()

    h.consent.decide('denied')
    await settle()
    expect(h.analyticsCalls).toHaveLength(0)
    expect(storage.data.get('tarot.product-consent.v1')).toBe('denied')

    h.consent.decide('granted')
    await settle()
    expect(h.runtime.analytics?.isEnabled).toBe(true)
    expect(allEvents(h.analyticsCalls).map((event) => event.name)).toEqual(['visit_started'])
    expect(storage.data.get('tarot.product-consent.v1')).toBe('granted')
    h.runtime.dispose()
  })

  it('已保存的同意在新实例构造时立即恢复；损坏值视为未选择', async () => {
    const granted = createEnv(
      { analyticsEnabled: true, feedbackEnabled: false },
      { storage: memoryStorage({ 'tarot.product-consent.v1': 'granted' }) },
    )
    await settle()
    expect(allEvents(granted.analyticsCalls).map((event) => event.name)).toEqual(['visit_started'])
    granted.runtime.dispose()

    const corrupt = createEnv(
      { analyticsEnabled: true, feedbackEnabled: false },
      { storage: memoryStorage({ 'tarot.product-consent.v1': 'yes' }) },
    )
    await settle()
    expect(corrupt.consent.choice.value).toBeNull()
    expect(corrupt.analyticsCalls).toHaveLength(0)
    corrupt.runtime.dispose()
  })

  it('换题清除旧局并开始新局；漏斗里程碑由运行时按快照映射', async () => {
    const h = createEnv({ analyticsEnabled: true, feedbackEnabled: true })
    h.consent.decide('granted')
    await settle()
    await h.runtime.feedback!.submitRating('s1', 'helpful', PROMPT)

    h.runtime.sessionReplaced(null, 's1', true)
    h.runtime.readingStarted('s1')
    h.runtime.syncSession({ sessionId: 's1', phase: 'drawing', drawnCards: ['a', 'b'] })
    await settle()
    h.runtime.sessionReplaced('s1', 's2', false)
    await settle()
    // 旧局 track 与反馈草稿均已清除；旧局后续信号不再产生漏斗事件
    expect(await h.runtime.feedback!.load('s1')).toBeNull()
    h.runtime.syncSession(completedSession('s1', true))
    h.runtime.aiResultShown('s1')
    await settle()

    h.runtime.readingStarted('s2')
    h.runtime.syncSession({ sessionId: 's2', phase: 'completed', drawnCards: ['a', 'b', 'c'] })
    h.runtime.aiResultShown('s2')
    h.runtime.aiFailure('s2')
    await settle()
    const names = allEvents(h.analyticsCalls).map((event) => event.name)
    expect(names.slice(0, 4)).toEqual([
      'visit_started',
      'question_confirmed',
      'visit_confirmed_new_session',
      'reading_started',
    ])
    expect(names).toContain('reading_completed')
    expect(names.filter((name) => name === 'reading_completed')).toHaveLength(1)
    expect(names.filter((name) => name === 'cards_drawn')).toHaveLength(1)
    expect(names).not.toContain('ai_selected')
    expect(names.filter((name) => name === 'ai_result_shown')).toHaveLength(1)
    expect(names.filter((name) => name === 'ai_technical_failure')).toHaveLength(1)
    expect(names).not.toContain('first_return_completed')
    // s1 的旧局信号被忽略；首次完成属于 s2
    const firstCompleted = allEvents(h.analyticsCalls).filter((event) => event.name === 'first_completed')
    expect(firstCompleted).toHaveLength(1)
    h.runtime.dispose()
  })

  it('aiSelected 仅在披露版本匹配时记录；syncSession(null) 忽略', async () => {
    const h = createEnv({ analyticsEnabled: true, feedbackEnabled: false })
    h.consent.decide('granted')
    await settle()
    h.runtime.sessionConfirmed('s1', false)
    h.runtime.syncSession(null)
    h.runtime.syncSession({
      sessionId: 's1',
      phase: 'completed',
      drawnCards: ['a', 'b', 'c'],
      aiDisclosureVersion: READING_AI_DISCLOSURE_VERSION + 1,
    })
    await settle()
    const names = allEvents(h.analyticsCalls).map((event) => event.name)
    expect(names).toContain('reading_completed')
    expect(names).not.toContain('ai_selected')
    expect(names).toContain('cards_drawn')
    h.runtime.dispose()
  })

  it('撤回同意立即停止并删除本地行为状态；之后流程调用无副作用', async () => {
    const h = createEnv({ analyticsEnabled: true, feedbackEnabled: true })
    h.consent.decide('granted')
    await settle()
    h.runtime.sessionConfirmed('s1', false)
    await settle()
    expect(allEvents(h.analyticsCalls).length).toBeGreaterThan(1)
    const callsBefore = h.analyticsCalls.length

    h.consent.decide('denied')
    await settle()
    expect(h.runtime.analytics?.isEnabled).toBe(false)
    expect(await readKey(h.store, 'analytics:state')).toBeUndefined()
    h.runtime.observeActivity()
    h.runtime.questionOpened()
    h.runtime.sessionConfirmed('s2', false)
    h.runtime.readingStarted('s2')
    h.runtime.syncSession(completedSession('s2', false))
    h.runtime.aiResultShown('s2')
    h.runtime.aiFailure('s2')
    h.runtime.flushAnalytics(true)
    await settle()
    expect(h.analyticsCalls).toHaveLength(callsBefore)
    expect(await readKey(h.store, 'analytics:state')).toBeUndefined()
    h.runtime.dispose()
  })

  it('keepalive 刷新透传；flushAnalytics 未允许时不发请求', async () => {
    const h = createEnv({ analyticsEnabled: true, feedbackEnabled: false })
    h.runtime.flushAnalytics(true)
    // 首次发送失败，保留队列以便后续 keepalive 刷新确实有内容可发
    h.setAnalyticsStatus({ status: 500 })
    h.consent.decide('granted')
    await settle()
    expect(h.analyticsCalls).toHaveLength(1)
    expect(h.analyticsCalls[0]?.keepalive).toBe(false)
    h.clock.now += 2000
    h.setAnalyticsStatus({ status: 204 })
    h.runtime.flushAnalytics(true)
    await settle()
    expect(h.analyticsCalls).toHaveLength(2)
    expect(h.analyticsCalls[1]?.keepalive).toBe(true)
    h.runtime.dispose()
  })
})

describe('统计生命周期监听', () => {
  function setupWithDom() {
    const fakeWindow = new FakeWindow()
    const fakeDocument = Object.assign(new EventTarget(), {
      visibilityState: 'visible' as 'visible' | 'hidden',
    }) as FakeDocument
    vi.stubGlobal('window', fakeWindow)
    vi.stubGlobal('document', fakeDocument)
    const clock = { now: T0 }
    const store = new MemoryProductStore()
    const calls: AnalyticsCall[] = []
    const consent = new ConsentController(memoryStorage())
    const runtime = createProductRuntime({
      flags: { analyticsEnabled: true, feedbackEnabled: false },
      consent,
      store,
      now: () => clock.now,
      randomId: nextId,
      analyticsTransport: {
        async send(path, body, options) {
          calls.push({
            path,
            events: (body as { events: AnalyticsEvent[] }).events,
            keepalive: options.keepalive,
          })
          return { status: 204 }
        },
      },
    })
    return { fakeWindow, fakeDocument, calls, consent, runtime, clock }
  }

  it('仅在允许后挂监听：交互记活动、隐藏/离开 keepalive 刷新、恢复可见与联网刷新', async () => {
    const h = setupWithDom()
    // 未允许时事件不产生请求
    h.fakeWindow.dispatchEvent(new Event('pointerdown'))
    await settle()
    expect(h.calls).toHaveLength(0)

    h.consent.decide('granted')
    await settle()
    expect(allEvents(h.calls).map((event) => event.name)).toEqual(['visit_started'])
    const baseline = allEvents(h.calls).length

    h.clock.now += 31 * 60 * 1000
    h.fakeWindow.dispatchEvent(new Event('pointerdown'))
    await settle()
    expect(allEvents(h.calls).length).toBe(baseline + 1)
    expect(allEvents(h.calls).at(-1)?.name).toBe('visit_started')

    h.clock.now += 31 * 60 * 1000
    h.fakeWindow.dispatchEvent(new Event('keydown'))
    await settle()
    expect(allEvents(h.calls).length).toBe(baseline + 2)

    const analytics = h.runtime.analytics
    expect(analytics).not.toBeNull()
    const flushSpy = vi.spyOn(analytics!, 'flush')
    const observeSpy = vi.spyOn(analytics!, 'observeActivity')

    // 隐藏：以 keepalive 刷新队列，不新增访问；队列已自动清空时不额外发送
    const beforeHide = h.calls.length
    flushSpy.mockClear()
    h.fakeDocument.visibilityState = 'hidden'
    h.fakeDocument.dispatchEvent(new Event('visibilitychange'))
    await Promise.resolve()
    expect(flushSpy).toHaveBeenCalledWith({ keepalive: true })
    await settle()
    expect(h.calls.length).toBe(beforeHide)
    expect(allEvents(h.calls).length).toBe(baseline + 2)
    // 隐藏时活动事件被忽略
    observeSpy.mockClear()
    h.clock.now += 31 * 60 * 1000
    h.fakeWindow.dispatchEvent(new Event('pointerdown'))
    await settle()
    expect(observeSpy).not.toHaveBeenCalled()
    expect(allEvents(h.calls).length).toBe(baseline + 2)

    // 恢复可见：观察活动
    observeSpy.mockClear()
    h.fakeDocument.visibilityState = 'visible'
    h.fakeDocument.dispatchEvent(new Event('visibilitychange'))
    await Promise.resolve()
    expect(observeSpy).toHaveBeenCalled()
    await settle()
    expect(allEvents(h.calls).at(-1)?.name).toBe('visit_started')

    // pagehide keepalive；pageshow 可见；online 非 keepalive
    flushSpy.mockClear()
    h.fakeWindow.dispatchEvent(new Event('pagehide'))
    await Promise.resolve()
    expect(flushSpy).toHaveBeenCalledWith({ keepalive: true })

    observeSpy.mockClear()
    h.fakeWindow.dispatchEvent(new Event('pageshow'))
    await Promise.resolve()
    expect(observeSpy).toHaveBeenCalled()

    flushSpy.mockClear()
    h.fakeWindow.dispatchEvent(new Event('online'))
    await Promise.resolve()
    expect(flushSpy).toHaveBeenCalledWith({ keepalive: false })
    h.runtime.dispose()
  })

  it('撤回/dispose 移除监听；之后事件不再产生请求', async () => {
    const h = setupWithDom()
    h.consent.decide('granted')
    await settle()
    h.consent.reset()
    await settle()
    const afterReset = h.calls.length
    h.clock.now += 31 * 60 * 1000
    h.fakeWindow.dispatchEvent(new Event('pointerdown'))
    h.fakeWindow.dispatchEvent(new Event('pageshow'))
    h.fakeDocument.dispatchEvent(new Event('visibilitychange'))
    await settle()
    expect(h.calls.length).toBe(afterReset)

    h.consent.decide('granted')
    await settle()
    const afterGrant = h.calls.length
    h.runtime.dispose()
    await settle()
    h.clock.now += 31 * 60 * 1000
    h.fakeWindow.dispatchEvent(new Event('pointerdown'))
    h.fakeDocument.visibilityState = 'hidden'
    h.fakeDocument.dispatchEvent(new Event('visibilitychange'))
    await settle()
    expect(h.calls.length).toBe(afterGrant)
  })
})
