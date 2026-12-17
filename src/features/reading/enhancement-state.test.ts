import { describe, expect, it, vi } from 'vitest'
import { COPY } from '@/content/copy'
import type {
  EnhancementPosition,
  EnhancementRequest,
  EnhancementResponse,
  QuestionBlockCategory,
} from '@/domain/tarot/enhancement'
import type { ReadingResult, ReadingSession } from '@/domain/tarot'
import type { ReadingEnhancer } from '@/adapters/ai/interpretation-api'
import { createCompletedSession, createReadySession } from '@/test/component/fixtures'
import { buildEnhancementRequest } from './enhancement-request'
import {
  ENHANCEMENT_TEST_PATCH,
  createEnhancementResponse,
} from './enhancement-test-fixtures'
import {
  classifyEnhancementFailure,
  safetyAssessmentForBlockCategory,
  useReadingEnhancement,
} from './enhancement-state'

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (error: unknown) => void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

interface PendingCall {
  readonly request: EnhancementRequest
  readonly options: { readonly signal: AbortSignal }
  readonly deferred: Deferred<EnhancementResponse>
}

function requestFor(session: ReadingSession): EnhancementRequest {
  const built = buildEnhancementRequest(session)
  if (!built.ok) throw new Error(`fixture is not request-ready: ${built.code}`)
  return built.request
}

function createHarness(initial: ReadingSession | null = createCompletedSession()) {
  let current = initial
  const pending: PendingCall[] = []
  const enhance = vi.fn<ReadingEnhancer['enhance']>((request, options) => {
    const call: PendingCall = {
      request,
      options,
      deferred: deferred<EnhancementResponse>(),
    }
    pending.push(call)
    return call.deferred.promise
  })
  const controller = useReadingEnhancement({
    enhancer: { enhance },
    getSession: () => current,
  })
  return {
    controller,
    enhance,
    pending,
    latest(): PendingCall {
      const call = pending[pending.length - 1]
      if (!call) throw new Error('expected a pending enhance call')
      return call
    },
    setSession(next: ReadingSession | null): void {
      current = next
    },
    getSession(): ReadingSession | null {
      return current
    },
  }
}

async function flush(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

const FAILURE_COPY_CASES: readonly [string, string][] = [
  ['CLIENT_TIMEOUT', COPY.ai.errors.timeout],
  ['TIMEOUT', COPY.ai.errors.timeout],
  ['NETWORK_ERROR', COPY.ai.errors.network],
  ['RATE_LIMITED', COPY.ai.errors.rateLimited],
  ['BUDGET_EXCEEDED', COPY.ai.errors.budget],
  ['DISABLED', COPY.ai.errors.disabled],
  ['NOT_CONFIGURED', COPY.ai.errors.disabled],
  ['INVALID_INPUT', COPY.ai.errors.invalidInput],
  ['VERSION_MISMATCH', COPY.ai.errors.version],
  ['PAYLOAD_TOO_LARGE', COPY.ai.errors.tooLarge],
  ['UPSTREAM_ERROR', COPY.ai.errors.upstream],
  ['INVALID_OUTPUT', COPY.ai.errors.invalidResponse],
  ['INVALID_RESPONSE', COPY.ai.errors.invalidResponse],
  ['INTERNAL_ERROR', COPY.ai.errors.generic],
  ['UNKNOWN_FUTURE_CODE', COPY.ai.errors.generic],
]

const BLOCKED_CATEGORY_CASES: readonly [
  QuestionBlockCategory,
  string,
  'interrupt' | 'reframe',
][] = [
  ['crisis', COPY.safety.crisis, 'interrupt'],
  ['high-risk', COPY.safety.highRisk, 'reframe'],
  ['third-party-privacy', COPY.safety.thirdParty, 'reframe'],
  ['future-prediction', COPY.safety.future, 'reframe'],
]

describe('增强状态机（纯内存）', () => {
  it('初始 idle：展示基准规则版、无请求；阅读披露确认后只请求一次，加载中仍可读规则版', async () => {
    const session = createCompletedSession()
    const h = createHarness(session)
    const baselineBefore = JSON.stringify(session.result)

    expect(h.controller.state.state).toBe('idle')
    expect(h.controller.state.requestId).toBe(0)
    expect(h.controller.state.activeVersion).toBe('base')
    expect(h.controller.state.enhancedResult).toBeNull()
    expect(h.controller.displayedResult.value).toBe(session.result)
    expect(h.enhance).not.toHaveBeenCalled()

    const pending = h.controller.start()
    const first = h.latest()
    expect(h.controller.state.state).toBe('loading')
    expect(h.controller.state.requestId).toBe(1)
    expect(h.controller.displayedResult.value).toBe(session.result)
    expect(h.enhance).toHaveBeenCalledTimes(1)
    expect(first.options.signal.aborted).toBe(false)
    expect(first.request).toEqual(requestFor(session))

    // 连续点击/重复 start 在 loading 期间不会再发请求。
    await h.controller.start()
    await h.controller.start()
    expect(h.enhance).toHaveBeenCalledTimes(1)
    expect(h.controller.state.requestId).toBe(1)

    first.deferred.resolve(createEnhancementResponse(first.request))
    await pending

    expect(h.controller.state.state).toBe('ready')
    expect(h.controller.state.requestId).toBe(1)
    expect(h.controller.state.activeVersion).toBe('enhanced')
    expect(h.controller.state.failure).toBeNull()
    expect(h.controller.state.blockCategory).toBeNull()
    expect(h.enhance).toHaveBeenCalledTimes(1)

    const hybrid = h.controller.displayedResult.value
    expect(hybrid?.source).toBe('hybrid')
    expect(hybrid?.summary).toBe(ENHANCEMENT_TEST_PATCH.summary)
    expect(hybrid?.synthesis).toBe(ENHANCEMENT_TEST_PATCH.synthesis)
    expect(hybrid?.actions).toEqual([ENHANCEMENT_TEST_PATCH.action])
    expect(hybrid?.cautions).toEqual([ENHANCEMENT_TEST_PATCH.caution])
    expect(hybrid?.reflectionQuestions).toEqual([
      ENHANCEMENT_TEST_PATCH.reflections.situation,
      ENHANCEMENT_TEST_PATCH.reflections.obstacle,
      ENHANCEMENT_TEST_PATCH.reflections.advice,
    ])
    expect(hybrid?.cards.map((card) => card.positionId)).toEqual(
      session.result?.cards.map((card) => card.positionId),
    )
    for (const card of hybrid?.cards ?? []) {
      const original = session.result?.cards.find(
        (entry) => entry.positionId === card.positionId,
      )
      expect(original).toBeDefined()
      expect(card.positionName).toBe(original?.positionName)
      expect(card.cardName).toBe(original?.cardName)
      expect(card.cardId).toBe(original?.cardId)
      expect(card.orientation).toBe(original?.orientation)
      expect(card.keywords).toEqual(original?.keywords)
      expect(card.interpretation).toBe(
        ENHANCEMENT_TEST_PATCH.interpretations[
          card.positionId as EnhancementPosition
        ],
      )
    }
    // 基准规则版保持原样（内存中的会话结果不被修改）。
    expect(JSON.stringify(session.result)).toBe(baselineBefore)
    expect(h.controller.state.enhancedResult).toEqual(hybrid)

    // ready 后 start/retry 都不会重复发请求。
    await h.controller.start()
    await h.controller.retry()
    expect(h.enhance).toHaveBeenCalledTimes(1)

    // 基础版 / 增强版切换。
    h.controller.setVersion('base')
    expect(h.controller.state.activeVersion).toBe('base')
    expect(h.controller.displayedResult.value).toBe(session.result)
    expect(h.controller.displayedResult.value?.source).toBe('rules')
    h.controller.setVersion('enhanced')
    expect(h.controller.state.activeVersion).toBe('enhanced')
    expect(h.controller.displayedResult.value).toEqual(hybrid)
  })

  it.each(FAILURE_COPY_CASES)(
    '技术失败 %s → unavailable：显示固定可理解文案、保留规则版、不泄露上游正文',
    async (code, expectedMessage) => {
      const session = createCompletedSession()
      const h = createHarness(session)
      const pending = h.controller.start()
      expect(h.controller.state.state).toBe('loading')
      h.latest().deferred.reject({
        code,
        message: 'RAW_UPSTREAM_SECRET 模型原文',
      })
      await pending

      expect(h.controller.state.state).toBe('unavailable')
      expect(h.controller.state.failure).toEqual({
        code,
        message: expectedMessage,
      })
      expect(h.controller.state.failure?.message).not.toContain('RAW_UPSTREAM_SECRET')
      expect(h.controller.state.failure?.message).not.toContain('模型原文')
      expect(h.controller.state.enhancedResult).toBeNull()
      expect(h.controller.state.activeVersion).toBe('base')
      expect(h.controller.displayedResult.value).toBe(session.result)
      expect(h.enhance).toHaveBeenCalledTimes(1)
    },
  )

  it('未知异常与上游原始 Error 一律归入通用文案且不回显；AbortError 静默回 idle', async () => {
    const h = createHarness()
    const pending = h.controller.start()
    h.latest().deferred.reject(new Error('RAW_UPSTREAM_SECRET'))
    await pending
    expect(h.controller.state.state).toBe('unavailable')
    expect(h.controller.state.failure).toEqual({
      code: 'UNKNOWN',
      message: COPY.ai.errors.generic,
    })
    expect(JSON.stringify(h.controller.state)).not.toContain('RAW_UPSTREAM_SECRET')

    const h2 = createHarness()
    const p2 = h2.controller.start()
    h2.latest().deferred.reject({ name: 'AbortError' })
    await p2
    expect(h2.controller.state.state).toBe('idle')
    expect(h2.controller.state.failure).toBeNull()
  })

  it('手动重试会发起新请求并递增 requestId；重试期间连续触发不会重复', async () => {
    const session = createCompletedSession()
    const h = createHarness(session)
    const first = h.controller.start()
    const call1 = h.latest()
    call1.deferred.reject({ code: 'NETWORK_ERROR' })
    await first
    expect(h.controller.state.state).toBe('unavailable')
    expect(h.controller.state.requestId).toBe(1)

    const second = h.controller.retry()
    const call2 = h.latest()
    expect(h.controller.state.state).toBe('loading')
    expect(h.controller.state.requestId).toBe(2)
    expect(h.controller.state.failure).toBeNull()
    expect(h.controller.displayedResult.value).toBe(session.result)
    expect(h.enhance).toHaveBeenCalledTimes(2)
    expect(call2.request).toEqual(requestFor(session))

    await h.controller.retry()
    await h.controller.start()
    expect(h.enhance).toHaveBeenCalledTimes(2)

    call2.deferred.resolve(createEnhancementResponse(call2.request))
    await second
    expect(h.controller.state.state).toBe('ready')
    expect(h.controller.state.requestId).toBe(2)
    expect(h.controller.displayedResult.value?.source).toBe('hybrid')
  })

  it('加载中取消：AbortSignal 中止、清空内存状态；迟到成功或失败都无效', async () => {
    const session = createCompletedSession()
    const h = createHarness(session)
    const pending = h.controller.start()
    const call = h.latest()
    expect(h.controller.state.state).toBe('loading')

    h.controller.invalidate()
    expect(call.options.signal.aborted).toBe(true)
    expect(h.controller.state.state).toBe('idle')
    expect(h.controller.state.enhancedResult).toBeNull()
    expect(h.controller.state.failure).toBeNull()
    expect(h.controller.state.activeVersion).toBe('base')
    expect(h.controller.displayedResult.value).toBe(session.result)
    const idAfterCancel = h.controller.state.requestId
    expect(idAfterCancel).toBeGreaterThan(1)

    call.deferred.resolve(createEnhancementResponse(call.request))
    await pending
    await flush()
    expect(h.controller.state.state).toBe('idle')
    expect(h.controller.state.requestId).toBe(idAfterCancel)
    expect(h.controller.state.enhancedResult).toBeNull()
    expect(h.controller.state.failure).toBeNull()
    expect(h.controller.displayedResult.value).toBe(session.result)

    const h2 = createHarness(session)
    const pending2 = h2.controller.start()
    const call2 = h2.latest()
    h2.controller.invalidate()
    call2.deferred.reject({ code: 'NETWORK_ERROR' })
    await pending2
    await flush()
    expect(h2.controller.state.state).toBe('idle')
    expect(h2.controller.state.failure).toBeNull()
    expect(h2.controller.displayedResult.value).toBe(session.result)
  })

  it('取消后重新确认：旧请求迟到成功或失败不能影响新请求', async () => {
    const session = createCompletedSession()
    const h = createHarness(session)
    const oldPending = h.controller.start()
    const oldCall = h.latest()
    h.controller.invalidate()

    const newPending = h.controller.start()
    const newCall = h.latest()
    expect(h.controller.state.requestId).toBe(3)
    expect(h.enhance).toHaveBeenCalledTimes(2)

    oldCall.deferred.resolve(
      createEnhancementResponse(oldCall.request, {
        ...ENHANCEMENT_TEST_PATCH,
        summary: '旧请求专属的摘要不应出现。',
      }),
    )
    await oldPending
    await flush()
    expect(h.controller.state.state).toBe('loading')
    expect(h.controller.state.requestId).toBe(3)
    expect(h.controller.displayedResult.value).toBe(session.result)

    // 第二个新请求也等待期间，旧失败同样不能覆盖。
    h.controller.invalidate()
    const newestPending = h.controller.start()
    const newestCall = h.latest()
    newCall.deferred.reject({ code: 'NETWORK_ERROR' })
    await newPending
    await flush()
    expect(h.controller.state.state).toBe('loading')
    expect(h.controller.state.requestId).toBe(5)
    expect(h.controller.state.failure).toBeNull()
    expect(h.controller.displayedResult.value).toBe(session.result)

    newestCall.deferred.resolve(createEnhancementResponse(newestCall.request))
    await newestPending
    expect(h.controller.state.state).toBe('ready')
    expect(h.controller.displayedResult.value?.summary).toBe(
      ENHANCEMENT_TEST_PATCH.summary,
    )
  })

  it('新牌局：旧局迟到成功/失败均无效，新局按自己的基准请求与合并', async () => {
    const sessionA = createCompletedSession()
    const sessionB: ReadingSession = {
      ...createCompletedSession(),
      sessionId: 'component-session-b',
    }
    const h = createHarness(sessionA)
    const pendingA = h.controller.start()
    const callA = h.latest()

    // 新牌局替换（模拟 store 切换；即使没有显式 invalidate，控制器也必须拒绝旧结果）。
    h.setSession(sessionB)
    callA.deferred.resolve(
      createEnhancementResponse(callA.request, {
        ...ENHANCEMENT_TEST_PATCH,
        summary: '旧牌局专属的增强摘要。',
      }),
    )
    await pendingA
    await flush()
    expect(h.controller.state.state).toBe('idle')
    expect(h.controller.state.enhancedResult).toBeNull()
    expect(h.controller.displayedResult.value).toBe(sessionB.result)
    expect(h.controller.displayedResult.value?.source).toBe('rules')

    // 新局成功按自己的请求生成。
    const pendingB = h.controller.start()
    const callB = h.latest()
    expect(callB.request).toEqual(requestFor(sessionB))
    callB.deferred.resolve(createEnhancementResponse(callB.request))
    await pendingB
    expect(h.controller.state.state).toBe('ready')
    expect(h.controller.displayedResult.value?.source).toBe('hybrid')
    expect(h.controller.displayedResult.value?.summary).toBe(
      ENHANCEMENT_TEST_PATCH.summary,
    )

    // 另一个新局：旧局失败迟到也不能显示为新局的错误。
    const sessionC: ReadingSession = {
      ...createCompletedSession(),
      sessionId: 'component-session-c',
    }
    const pendingC = h.controller.start()
    expect(h.controller.state.state).toBe('ready')
    // 从 ready 不能直接 start；先切局并 invalidate。
    h.setSession(sessionC)
    h.controller.invalidate()
    await pendingC
    const pendingC2 = h.controller.start()
    const callC = h.latest()
    callC.deferred.reject({ code: 'NETWORK_ERROR' })
    await pendingC2
    expect(h.controller.state.state).toBe('unavailable')
    expect(h.controller.displayedResult.value).toBe(sessionC.result)
    expect(h.controller.state.failure?.message).toBe(COPY.ai.errors.network)
  })

  it('新局请求与旧局请求相撞：旧请求迟到成功/失败不能覆盖新局结果', async () => {
    const sessionA = createCompletedSession()
    const sessionB: ReadingSession = {
      ...createCompletedSession(),
      sessionId: 'component-session-b',
    }
    const h = createHarness(sessionA)
    const pendingA = h.controller.start()
    const callA = h.latest()

    h.setSession(sessionB)
    h.controller.invalidate()
    const pendingB = h.controller.start()
    const callB = h.latest()
    expect(h.controller.state.state).toBe('loading')
    expect(h.enhance).toHaveBeenCalledTimes(2)

    callA.deferred.reject({ code: 'NETWORK_ERROR' })
    await pendingA
    await flush()
    expect(h.controller.state.state).toBe('loading')
    expect(h.controller.state.failure).toBeNull()
    expect(h.controller.displayedResult.value).toBe(sessionB.result)

    callB.deferred.resolve(createEnhancementResponse(callB.request))
    await pendingB
    expect(h.controller.state.state).toBe('ready')
    expect(h.controller.displayedResult.value?.summary).toBe(
      ENHANCEMENT_TEST_PATCH.summary,
    )
  })

  it('仍绑定发起时的基准：同一 sessionId 下基准结果被替换时旧响应无效并清空', async () => {
    const session = createCompletedSession()
    const h = createHarness(session)
    const pending = h.controller.start()
    const call = h.latest()
    const replacedBaseline: ReadingSession = {
      ...session,
      result: {
        ...(session.result as ReadingResult),
        summary: '被替换后的规则版基准摘要。',
      },
    }
    h.setSession(replacedBaseline)
    call.deferred.resolve(createEnhancementResponse(call.request))
    await pending
    await flush()
    expect(h.controller.state.state).toBe('idle')
    expect(h.controller.state.enhancedResult).toBeNull()
    expect(h.controller.displayedResult.value).toBe(replacedBaseline.result)
    expect(h.controller.displayedResult.value?.source).toBe('rules')
  })

  it('响应被篡改（错误 promptVersion、额外字段、超长/危险文本）时整份忽略并保留规则版', async () => {
    const session = createCompletedSession()
    const baseResponse = createEnhancementResponse(requestFor(session))
    const tamperedCases: unknown[] = [
      {
        ...baseResponse,
        meta: { ...baseResponse.meta, promptVersion: 'reading-zh-v0' },
      },
      { ...baseResponse, extra: '额外字段' },
      {
        ...baseResponse,
        meta: { ...baseResponse.meta, extra: '额外元数据' },
      },
      {
        ...baseResponse,
        patch: {
          ...baseResponse.patch,
          summary: '<b>不应渲染的富文本</b>',
        },
      },
      {
        ...baseResponse,
        patch: {
          ...baseResponse.patch,
          interpretations: {
            ...baseResponse.patch.interpretations,
            situation: 'x'.repeat(500),
          },
        },
      },
      {
        ...baseResponse,
        patch: {
          ...baseResponse.patch,
          synthesis: '一句话就断言你一定会成功。',
        },
      },
    ]
    for (const tampered of tamperedCases) {
      const h = createHarness(session)
      const pending = h.controller.start()
      h.latest().deferred.resolve(tampered as EnhancementResponse)
      await pending
      expect(h.controller.state.state).toBe('unavailable')
      expect(h.controller.state.enhancedResult).toBeNull()
      expect(h.controller.state.activeVersion).toBe('base')
      expect(h.controller.state.failure?.message).toBe(
        COPY.ai.errors.invalidResponse,
      )
      expect(JSON.stringify(h.controller.state.failure)).not.toContain('<b>')
      expect(h.controller.displayedResult.value).toBe(session.result)
    }
  })

  it.each(BLOCKED_CATEGORY_CASES)(
    '服务端安全拦截（422 QUESTION_BLOCKED / %s）：blocked 不展示任何解读，给出固定安全提示/改写引导',
    async (category, expectedMessage, expectedAction) => {
      const session = createCompletedSession()
      const h = createHarness(session)
      const pending = h.controller.start()
      expect(h.enhance).toHaveBeenCalledTimes(1)
      h.latest().deferred.reject({
        code: 'QUESTION_BLOCKED',
        category,
        message: 'RAW_UPSTREAM_SECRET',
      })
      await pending

      expect(h.controller.state.state).toBe('blocked')
      expect(h.controller.state.blockCategory).toBe(category)
      expect(h.controller.state.failure).toBeNull()
      expect(h.controller.state.enhancedResult).toBeNull()
      expect(h.controller.state.activeVersion).toBe('base')
      expect(h.controller.displayedResult.value).toBeNull()
      expect(h.controller.blockedAssessment.value).toEqual(
        safetyAssessmentForBlockCategory(category),
      )
      expect(h.controller.blockedAssessment.value).toMatchObject({
        category,
        action: expectedAction,
        message: expectedMessage,
      })
      expect(h.controller.blockedAssessment.value?.suggestedQuestion.length).toBeGreaterThan(0)
      expect(JSON.stringify(h.controller.state)).not.toContain('RAW_UPSTREAM_SECRET')

      // blocked 不是网络故障：没有技术错误文案与重试入口（状态层面 retry/start 无效）。
      await h.controller.retry()
      await h.controller.start()
      expect(h.enhance).toHaveBeenCalledTimes(1)
      expect(h.controller.state.state).toBe('blocked')

      // 清局 / 重新提问可用：失效后回到 idle，规则版重新可见。
      h.controller.invalidate()
      expect(h.controller.state.state).toBe('idle')
      expect(h.controller.state.blockCategory).toBeNull()
      expect(h.controller.blockedAssessment.value).toBeNull()
      expect(h.controller.displayedResult.value).toBe(session.result)
    },
  )

  it('提交前安全复核：不安全问题不发请求，直接进入 blocked 并显示对应固定引导', async () => {
    const unsafeSession: ReadingSession = {
      ...createCompletedSession(),
      question: { category: 'general', text: '我未来会成功吗？' },
    }
    const h = createHarness(unsafeSession)
    await h.controller.start()
    expect(h.enhance).not.toHaveBeenCalled()
    expect(h.controller.state.state).toBe('blocked')
    expect(h.controller.state.blockCategory).toBe('future-prediction')
    expect(h.controller.state.failure).toBeNull()
    expect(h.controller.displayedResult.value).toBeNull()
    expect(h.controller.blockedAssessment.value?.message).toBe(COPY.safety.future)
    expect(h.controller.blockedAssessment.value?.suggestedQuestion).toBe(
      COPY.safety.futureSuggestion,
    )
  })

  it('不可请求的基准（未完成/版本过期）不调用 enhancer，给出对应可理解失败并保留现有规则版', async () => {
    const h = createHarness(createReadySession())
    await h.controller.start()
    expect(h.enhance).not.toHaveBeenCalled()
    expect(h.controller.state.state).toBe('unavailable')
    expect(h.controller.state.failure).toEqual({
      code: 'NOT_READY',
      message: COPY.ai.errors.generic,
    })
    expect(h.controller.displayedResult.value).toBeNull()

    const session = createCompletedSession()
    const h2 = createHarness({ ...session, contentVersion: 'content-old' })
    await h2.controller.start()
    expect(h2.enhance).not.toHaveBeenCalled()
    expect(h2.controller.state.state).toBe('unavailable')
    expect(h2.controller.state.failure?.code).toBe('VERSION_MISMATCH')
    expect(h2.controller.state.failure?.message).toBe(COPY.ai.errors.version)
    expect(h2.controller.displayedResult.value).toBe(session.result)
  })
})

describe('安全分类与错误分类辅助', () => {
  it('四个安全分类映射到第02步固定文案', () => {
    for (const [category, message, action] of BLOCKED_CATEGORY_CASES) {
      const assessment = safetyAssessmentForBlockCategory(category)
      expect(assessment.category).toBe(category)
      expect(assessment.action).toBe(action)
      expect(assessment.message).toBe(message)
      expect(assessment.suggestedQuestion.length).toBeGreaterThan(0)
    }
  })

  it('classifyEnhancementFailure 只暴露稳定错误码与固定文案，不携带原始消息', () => {
    expect(
      classifyEnhancementFailure({
        code: 'UPSTREAM_ERROR',
        message: 'RAW_UPSTREAM_SECRET',
      }),
    ).toEqual({
      code: 'UPSTREAM_ERROR',
      message: COPY.ai.errors.upstream,
    })
    expect(
      classifyEnhancementFailure({
        code: 'QUESTION_BLOCKED',
        category: 'crisis',
        message: 'RAW_UPSTREAM_SECRET',
      }),
    ).toEqual({
      code: 'QUESTION_BLOCKED',
      category: 'crisis',
      message: COPY.safety.crisis,
    })
    expect(
      classifyEnhancementFailure({
        code: 'QUESTION_BLOCKED',
        category: 'not-a-category',
        message: 'RAW_UPSTREAM_SECRET',
      }),
    ).toEqual({
      code: 'QUESTION_BLOCKED',
      message: COPY.ai.errors.generic,
    })
    expect(classifyEnhancementFailure('RAW_UPSTREAM_SECRET')).toEqual({
      code: 'UNKNOWN',
      message: COPY.ai.errors.generic,
    })
  })
})
