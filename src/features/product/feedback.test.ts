import { describe, expect, it } from 'vitest'
import {
  FEEDBACK_REASONS_WINDOW_MS,
  type FeedbackRateRequest,
  type FeedbackReasonsRequest,
} from '../../shared/product/contract'
import {
  FEEDBACK_ENDPOINT,
  FEEDBACK_KEY_PREFIX,
  FeedbackService,
  canSubmitReasons,
  type FeedbackSnapshot,
  type FeedbackTransportResult,
} from './feedback'
import { MemoryProductStore } from './memory-store'
import type { ProductKeyValueStore } from './store'

const T0 = Date.parse('2026-12-28T04:00:00.000Z')
const PROMPT = 'reading-zh-v5'

interface Call {
  path: string
  body: Record<string, unknown>
}

let idCounter = 0
function nextId(): string {
  idCounter += 1
  return `11111111-1111-4111-8111-${idCounter.toString(16).padStart(12, '0')}`
}

function createHarness(
  responder?: (call: Call) => FeedbackTransportResult | Promise<FeedbackTransportResult>,
  store: ProductKeyValueStore = new MemoryProductStore(),
) {
  const clock = { now: T0 }
  const calls: Call[] = []
  const service = new FeedbackService({
    store,
    transport: {
      async send(path, body) {
        const call: Call = { path, body: body as Record<string, unknown> }
        calls.push(call)
        return responder ? await responder(call) : { status: 204 }
      },
    },
    now: () => clock.now,
    randomId: nextId,
  })
  return { clock, calls, service, store }
}

async function readKey(store: ProductKeyValueStore, key: string): Promise<unknown> {
  return store.transact((tx) => tx.get(key))
}

describe('反馈基础评价', () => {
  it('点击即提交：请求只含固定标签与随机凭据，成功后本地不可更改', async () => {
    const h = createHarness()
    expect(await h.service.load('s1')).toBeNull()

    const result = await h.service.submitRating('s1', 'helpful', PROMPT)
    expect(result.outcome).toBe('rated')
    expect(h.calls).toHaveLength(1)
    expect(h.calls[0]?.path).toBe(FEEDBACK_ENDPOINT)
    const body = h.calls[0]!.body
    expect(body).toEqual({
      v: 1,
      action: 'rate',
      feedbackId: expect.any(String),
      rating: 'helpful',
      promptVersion: PROMPT,
    })
    expect(Object.keys(body).sort()).toEqual(
      ['action', 'feedbackId', 'promptVersion', 'rating', 'v'],
    )
    expect(result.snapshot).toMatchObject({
      feedbackId: body.feedbackId,
      sessionId: 's1',
      promptVersion: PROMPT,
      rating: 'helpful',
      rated: true,
      ratedAt: T0,
      reasons: [],
      reasonsSubmitted: false,
      reasonsClosed: false,
      memoryOnly: false,
    })
    expect(await readKey(h.store, `${FEEDBACK_KEY_PREFIX}s1`)).toMatchObject({
      feedbackId: body.feedbackId,
      rated: true,
    })
    // 独立于行为统计：不写 analytics 状态
    expect(await readKey(h.store, 'analytics:state')).toBeUndefined()

    // 已确认后不可修改评分，也不再次发送
    const second = await h.service.submitRating('s1', 'not_helpful', PROMPT)
    expect(second.outcome).toBe('rated')
    expect(second.snapshot?.rating).toBe('helpful')
    expect(h.calls).toHaveLength(1)

    // 新实例从持久层恢复同一状态
    const restored = new FeedbackService({
      store: h.store,
      transport: { send: async () => ({ status: 204 }) },
      now: () => h.clock.now,
      randomId: nextId,
    })
    expect(await restored.load('s1')).toMatchObject({ feedbackId: body.feedbackId, rated: true })
  })

  it('首次失败保留同一凭据与选择；重试复用 feedbackId，成功后记录 ratedAt', async () => {
    let status = 500
    const h = createHarness(() => ({ status }))
    const first = await h.service.submitRating('s1', 'partly_helpful', PROMPT)
    expect(first.outcome).toBe('retry')
    expect(first.snapshot).toMatchObject({ rated: false, ratedAt: null, rating: 'partly_helpful' })
    const feedbackId = first.snapshot?.feedbackId
    expect(feedbackId).toEqual(expect.any(String))
    expect(await readKey(h.store, `${FEEDBACK_KEY_PREFIX}s1`)).toMatchObject({
      feedbackId,
      rated: false,
    })

    // 未确认时更换评分/版本被拒绝，不产生第二条凭据
    expect((await h.service.submitRating('s1', 'not_helpful', PROMPT)).outcome).toBe('failed')
    expect((await h.service.submitRating('s1', 'partly_helpful', 'other-version')).outcome).toBe('failed')
    expect(h.calls).toHaveLength(1)

    // 同评分重试复用同一 feedbackId
    status = 204
    h.clock.now += 5000
    const retried = await h.service.submitRating('s1', 'partly_helpful', PROMPT)
    expect(retried.outcome).toBe('rated')
    expect(retried.snapshot).toMatchObject({ feedbackId, rated: true, ratedAt: h.clock.now })
    expect(h.calls).toHaveLength(2)
    expect(h.calls[1]?.body.feedbackId).toBe(feedbackId)
  })

  it('网络异常/429 视为可重试；400/403 视为失败；输入非法不发送', async () => {
    let status = 0
    const h = createHarness(() => ({ status }))
    expect((await h.service.submitRating('s-network', 'helpful', PROMPT)).outcome).toBe('retry')
    status = 429
    expect((await h.service.submitRating('s-429', 'helpful', PROMPT)).outcome).toBe('retry')
    status = 400
    expect((await h.service.submitRating('s-400', 'helpful', PROMPT)).outcome).toBe('failed')
    expect((await h.service.load('s-400'))?.rated).toBe(false)

    const callsBefore = h.calls.length
    expect((await h.service.submitRating('', 'helpful', PROMPT)).outcome).toBe('failed')
    expect((await h.service.submitRating('s-bad', 'helpful', 'bad-version')).outcome).toBe('failed')
    expect(
      (await h.service.submitRating('s-bad', 'unexpected' as never, PROMPT)).outcome,
    ).toBe('failed')
    expect(h.calls).toHaveLength(callsBefore)
  })

  it('存储不可用时降级为本页内存草稿，仍可主动提交并标记 memoryOnly', async () => {
    const broken: ProductKeyValueStore = {
      transact: async () => {
        throw new Error('IndexedDB unavailable')
      },
    }
    const h = createHarness(undefined, broken)
    const result = await h.service.submitRating('s1', 'helpful', PROMPT)
    expect(result.outcome).toBe('rated')
    expect(result.snapshot?.memoryOnly).toBe(true)
    const cached = await h.service.load('s1')
    expect(cached).toMatchObject({ rated: true, memoryOnly: true })
    // 同页再次提交不重复发
    await h.service.submitRating('s1', 'helpful', PROMPT)
    expect(h.calls).toHaveLength(1)
  })
})

describe('反馈原因补充', () => {
  async function rated() {
    const h = createHarness()
    await h.service.submitRating('s1', 'helpful', PROMPT)
    h.calls.length = 0
    return h
  }

  it('未评价不能补充原因；原因须匹配评分方向、去重后不超过 3 个', async () => {
    const h = createHarness()
    expect((await h.service.submitReasons('missing', ['new_angle'])).outcome).toBe('failed')
    expect(h.calls).toHaveLength(0)

    await h.service.submitRating('s1', 'helpful', PROMPT)
    h.calls.length = 0
    // helpful 不接受负向原因
    expect((await h.service.submitReasons('s1', ['too_generic'])).outcome).toBe('failed')
    expect((await h.service.submitReasons('s1', [])).outcome).toBe('failed')
    expect(
      (await h.service.submitReasons('s1', ['new_angle', 'clarified_thinking', 'found_omissions', 'actionable_steps'])).outcome,
    ).toBe('failed')
    expect(h.calls).toHaveLength(0)

    // 去重后提交，按契约固定顺序
    const result = await h.service.submitReasons('s1', ['other', 'new_angle', 'other'])
    expect(result.outcome).toBe('submitted')
    expect(h.calls).toHaveLength(1)
    expect(h.calls[0]?.body).toEqual({
      v: 1,
      action: 'reasons',
      feedbackId: (await h.service.load('s1'))?.feedbackId,
      reasons: ['new_angle', 'other'],
    })
    expect(result.snapshot).toMatchObject({
      reasons: ['new_angle', 'other'],
      reasonsSubmitted: true,
      reasonsClosed: false,
      rated: true,
    })
  })

  it('原因成功提交后不可改；再次点击返回 submitted 且不重复发送', async () => {
    const h = await rated()
    const first = await h.service.submitReasons('s1', ['felt_understood'])
    expect(first.outcome).toBe('submitted')
    expect(h.calls).toHaveLength(1)
    const again = await h.service.submitReasons('s1', ['new_angle'])
    expect(again.outcome).toBe('submitted')
    expect(again.snapshot?.reasons).toEqual(['felt_understood'])
    expect(h.calls).toHaveLength(1)
  })

  it('本地超过 24 小时窗口关闭原因补充，不发请求，基础评价保留', async () => {
    const h = await rated()
    h.clock.now += FEEDBACK_REASONS_WINDOW_MS + 1
    const snapshot = await h.service.load('s1')
    expect(canSubmitReasons(snapshot, h.clock.now)).toBe(false)
    const result = await h.service.submitReasons('s1', ['new_angle'])
    expect(result.outcome).toBe('expired')
    expect(result.snapshot).toMatchObject({ reasonsClosed: true, rated: true, rating: 'helpful' })
    expect(h.calls).toHaveLength(0)
    // 关闭后再次调用直接 expired
    expect((await h.service.submitReasons('s1', ['new_angle'])).outcome).toBe('expired')
    expect(await readKey(h.store, `${FEEDBACK_KEY_PREFIX}s1`)).toMatchObject({
      reasonsClosed: true,
      rated: true,
    })
  })

  it('窗口恰好 24 小时仍允许提交；canSubmitReasons 与提交一致', async () => {
    const h = await rated()
    h.clock.now += FEEDBACK_REASONS_WINDOW_MS
    const snapshot = await h.service.load('s1')
    expect(canSubmitReasons(snapshot, h.clock.now)).toBe(true)
    const result = await h.service.submitReasons('s1', ['new_angle'])
    expect(result.outcome).toBe('submitted')
    expect(h.calls).toHaveLength(1)
  })

  it('服务端 410（过期/未知凭据）或 409（另一标签页已保存）关闭原因补充，不撤销基础评价', async () => {
    for (const status of [410, 409] as const) {
      const store = new MemoryProductStore()
      const clock = { now: T0 }
      const calls: Call[] = []
      const service = new FeedbackService({
        store,
        transport: {
          async send(path, body) {
            calls.push({ path, body: body as Record<string, unknown> })
            return { status: calls.length === 1 ? 204 : status }
          },
        },
        now: () => clock.now,
        randomId: nextId,
      })
      await service.submitRating('s1', 'not_helpful', PROMPT)
      const result = await service.submitReasons('s1', ['missed_question'])
      expect(result.outcome).toBe('expired')
      expect(result.snapshot).toMatchObject({
        reasonsClosed: true,
        reasonsSubmitted: false,
        rated: true,
        rating: 'not_helpful',
      })
      expect(result.snapshot?.reasons).toEqual([])
      expect(calls).toHaveLength(2)
    }
  })

  it('临时失败保留评价与同一凭据，允许用同一组原因重试；400 仅失败不关闭', async () => {
    let status = 503
    const store = new MemoryProductStore()
    const clock = { now: T0 }
    const calls: Call[] = []
    const service = new FeedbackService({
      store,
      transport: {
        async send(path, body) {
          calls.push({ path, body: body as Record<string, unknown> })
          return { status: calls.length === 1 ? 204 : status }
        },
      },
      now: () => clock.now,
      randomId: nextId,
    })
    await service.submitRating('s1', 'helpful', PROMPT)
    const feedbackId = (await service.load('s1'))?.feedbackId

    const retry = await service.submitReasons('s1', ['new_angle', 'other'])
    expect(retry.outcome).toBe('retry')
    expect(retry.snapshot).toMatchObject({ rated: true, reasonsSubmitted: false, reasonsClosed: false })

    status = 400
    const failed = await service.submitReasons('s1', ['new_angle', 'other'])
    expect(failed.outcome).toBe('failed')
    expect(failed.snapshot).toMatchObject({ rated: true, reasonsClosed: false })

    status = 204
    const submitted = await service.submitReasons('s1', ['new_angle', 'other'])
    expect(submitted.outcome).toBe('submitted')
    expect(submitted.snapshot?.reasons).toEqual(['new_angle', 'other'])
    expect(calls).toHaveLength(4)
    const reasonsCalls = calls.slice(1).map((call) => call.body)
    for (const body of reasonsCalls) {
      expect(body).toMatchObject({
        v: 1,
        action: 'reasons',
        feedbackId,
      })
      expect(body).not.toHaveProperty('sessionId')
    }
  })

  it('clear 删除本地草稿；损坏草稿视为不存在', async () => {
    const h = createHarness()
    await h.service.submitRating('s1', 'helpful', PROMPT)
    await h.service.clear('s1')
    expect(await readKey(h.store, `${FEEDBACK_KEY_PREFIX}s1`)).toBeUndefined()
    expect(await h.service.load('s1')).toBeNull()

    await h.store.transact(async (tx) => {
      await tx.set(`${FEEDBACK_KEY_PREFIX}broken`, { version: 1, sessionId: 'broken' })
    })
    expect(await h.service.load('broken')).toBeNull()
    // 损坏记录不阻塞重新评价
    const again = await h.service.submitRating('broken', 'helpful', PROMPT)
    expect(again.outcome).toBe('rated')
  })

  it('类型与请求负载对照：客户端不发送自由文本字段', async () => {
    const h = createHarness()
    await h.service.submitRating('s1', 'not_helpful', PROMPT)
    const rateBody = h.calls[0]!.body as unknown as FeedbackRateRequest
    expect(rateBody.action).toBe('rate')
    await h.service.submitReasons('s1', ['too_generic'])
    const reasonsBody = h.calls[1]!.body as unknown as FeedbackReasonsRequest
    expect(reasonsBody.reasons).toEqual(['too_generic'])
    for (const call of h.calls) {
      expect(Object.keys(call.body).sort()).toEqual(
        call.body.action === 'rate'
          ? ['action', 'feedbackId', 'promptVersion', 'rating', 'v']
          : ['action', 'feedbackId', 'reasons', 'v'],
      )
    }
    const snapshot: FeedbackSnapshot | null = await h.service.load('s1')
    expect(snapshot?.reasonsSubmitted).toBe(true)
  })
})
