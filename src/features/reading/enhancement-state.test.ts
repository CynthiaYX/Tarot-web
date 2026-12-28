import { describe, expect, it, vi } from 'vitest'
import { COPY, TAROT_DISCLAIMER } from '@/content/copy'
import type {
  EnhancementRequest,
  EnhancementResponse,
  QuestionBlockCategory,
} from '@/domain/tarot/enhancement'
import { READING_AI_DISCLOSURE_VERSION, type ReadingSession } from '@/domain/tarot'
import type { ReadingEnhancer } from '@/adapters/ai/interpretation-api'
import { createCompletedSession, createReadySession } from '@/test/component/fixtures'
import type { AiReadingCacheRepository, AiReadingCacheValue } from './ai-reading-cache'
import {
  createEnhancementResponse,
  ENHANCEMENT_TEST_PATCH,
} from './enhancement-test-fixtures'
import {
  classifyEnhancementFailure,
  safetyAssessmentForBlockCategory,
  useReadingEnhancement,
} from './enhancement-state'
import { buildEnhancementRequest } from './enhancement-request'

interface PendingCall {
  readonly request: EnhancementRequest
  readonly signal: AbortSignal
  readonly resolve: (response: EnhancementResponse) => void
  readonly reject: (error: unknown) => void
}

function eligibleSession(): ReadingSession {
  return { ...createCompletedSession(), aiDisclosureVersion: READING_AI_DISCLOSURE_VERSION }
}

function createHarness(options: {
  initial?: ReadingSession | null
  cache?: AiReadingCacheRepository
  isEnabled?: () => boolean
} = {}) {
  let current = options.initial === undefined ? eligibleSession() : options.initial
  const pending: PendingCall[] = []
  const enhance = vi.fn<ReadingEnhancer['enhance']>((request, requestOptions) =>
    new Promise<EnhancementResponse>((resolve, reject) => {
      pending.push({ request, signal: requestOptions.signal, resolve, reject })
    }),
  )
  const controller = useReadingEnhancement({
    enhancer: { enhance },
    getSession: () => current,
    ...(options.cache ? { cache: options.cache } : {}),
    ...(options.isEnabled ? { isEnabled: options.isEnabled } : {}),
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

class MemoryCache implements AiReadingCacheRepository {
  value: AiReadingCacheValue | null = null
  loads = 0
  saves: AiReadingCacheValue[] = []
  loadsToThrow = false
  savesToThrow = false

  load(): AiReadingCacheValue | null {
    this.loads += 1
    if (this.loadsToThrow) throw new Error('read failed')
    return this.value
  }

  save(_session: ReadingSession, value: AiReadingCacheValue): void {
    if (this.savesToThrow) throw new Error('quota exceeded')
    this.saves.push(value)
    this.value = value
  }

  clear(): void {
    this.value = null
  }
}

const FAILURE_COPY_CASES: readonly [string, string][] = [
  ['CLIENT_TIMEOUT', COPY.ai.errors.timeout],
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
  ['INTERNAL_ERROR', COPY.ai.errors.generic],
  ['UNKNOWN_FUTURE_CODE', COPY.ai.errors.generic],
]

describe('自动增强状态与迟到响应', () => {
  it('completed 无 result 也可自动 start：同步 loading、只发一次，成功只展示完整 AI 文本', async () => {
    const baseline = eligibleSession()
    expect(baseline.result).toBeNull()
    const h = createHarness({ initial: baseline })

    const first = h.controller.start()
    expect(h.controller.state.state).toBe('loading')
    expect(h.controller.state.enhancedResult).toBeNull()
    expect(h.controller.displayedResult.value).toBeNull()
    expect(h.enhance).toHaveBeenCalledTimes(1)
    expect(h.latest().request.question.text).toBe(baseline.question.text)
    expect(h.latest().request.cards).toHaveLength(3)

    await h.controller.start()
    expect(h.enhance).toHaveBeenCalledTimes(1)

    h.latest().resolve(createEnhancementResponse(h.latest().request))
    await first
    expect(h.controller.state.state).toBe('ready')
    expect(h.controller.state.failure).toBeNull()
    const result = h.controller.displayedResult.value
    expect(result).not.toBeNull()
    if (!result) return
    expect(result.source).toBe('ai')
    expect(result).toBe(h.controller.state.enhancedResult)
    expect(result.title.trim().length).toBeGreaterThan(0)
    expect(result.summary).toBe(ENHANCEMENT_TEST_PATCH.summary)
    expect(result.synthesis).toBe(ENHANCEMENT_TEST_PATCH.synthesis)
    expect(result.actions).toEqual([ENHANCEMENT_TEST_PATCH.action])
    expect(result.cautions).toEqual([ENHANCEMENT_TEST_PATCH.caution])
    expect(result.reflectionQuestions).toEqual([
      ENHANCEMENT_TEST_PATCH.reflections.situation,
      ENHANCEMENT_TEST_PATCH.reflections.obstacle,
      ENHANCEMENT_TEST_PATCH.reflections.advice,
    ])
    expect(result.cards.map((card) => card.interpretation)).toEqual([
      ENHANCEMENT_TEST_PATCH.interpretations.situation,
      ENHANCEMENT_TEST_PATCH.interpretations.obstacle,
      ENHANCEMENT_TEST_PATCH.interpretations.advice,
    ])
    expect(result.cards.map((card) => card.positionId)).toEqual(
      h.latest().request.cards.map((card) => card.positionId),
    )
    for (const card of result.cards) {
      expect(card.cardName.trim().length).toBeGreaterThan(0)
      expect(card.keywords.length).toBeGreaterThan(0)
    }
    expect(result.disclaimer).toBe(TAROT_DISCLAIMER)

    await h.controller.start()
    expect(h.enhance).toHaveBeenCalledTimes(1)
  })

  it.each(FAILURE_COPY_CASES)('失败码 %s 只隐藏 AI 正文、不回退规则结果也不自动重试', async (code, message) => {
    const h = createHarness()
    const pending = h.controller.start()
    h.latest().reject(Object.assign(new Error('raw provider detail'), { code }))
    await pending

    expect(h.controller.state.state).toBe('unavailable')
    expect(h.controller.state.failure).toEqual({ code, message })
    expect(h.controller.state.enhancedResult).toBeNull()
    expect(h.controller.displayedResult.value).toBeNull()
    expect(h.enhance).toHaveBeenCalledTimes(1)

    await h.controller.start()
    expect(h.enhance).toHaveBeenCalledTimes(1)
    expect(h.controller.state.state).toBe('unavailable')

    const retry = h.controller.retry()
    expect(h.enhance).toHaveBeenCalledTimes(2)
    expect(h.controller.state.state).toBe('loading')
    h.latest().resolve(createEnhancementResponse(h.latest().request))
    await retry
    expect(h.controller.state.state).toBe('ready')
    expect(h.controller.displayedResult.value?.source).toBe('ai')
  })

  it('拒绝结构无效的响应（整份忽略），不展示任何 AI 正文', async () => {
    const h = createHarness()
    const pending = h.controller.start()
    const response = createEnhancementResponse(h.latest().request)
    h.latest().resolve({ ...response, patch: { ...response.patch, summary: '' } })
    await pending

    expect(h.controller.state.state).toBe('unavailable')
    expect(h.controller.state.failure?.code).toBe('INVALID_OUTPUT')
    expect(h.controller.state.enhancedResult).toBeNull()
    expect(h.controller.displayedResult.value).toBeNull()
  })

  it.each([
    'crisis',
    'high-risk',
    'third-party-privacy',
    'future-prediction',
  ] as const)('服务端安全阻断 %s 不展示任何解读正文，并给出对应支持方向', async (category) => {
    const h = createHarness()
    const pending = h.controller.start()
    h.latest().reject(Object.assign(new Error('blocked'), {
      code: 'QUESTION_BLOCKED',
      category,
    }))
    await pending

    expect(h.controller.state.state).toBe('blocked')
    expect(h.controller.state.enhancedResult).toBeNull()
    expect(h.controller.displayedResult.value).toBeNull()
    expect(h.controller.blockedAssessment.value).toEqual(
      safetyAssessmentForBlockCategory(category as QuestionBlockCategory),
    )
    expect(h.controller.blockedAssessment.value?.message).toBe(
      classifyEnhancementFailure({ code: 'QUESTION_BLOCKED', category }).message,
    )
  })

  it('invalidate 立即中止请求并重置；迟到成功和迟到阻断都不能影响当前', async () => {
    const h = createHarness()
    const first = h.controller.start()
    const firstCall = h.latest()
    expect(firstCall.signal.aborted).toBe(false)

    h.controller.invalidate()
    expect(firstCall.signal.aborted).toBe(true)
    expect(h.controller.state.state).toBe('idle')
    expect(h.controller.displayedResult.value).toBeNull()
    expect(h.controller.state.enhancedResult).toBeNull()
    const requestId = h.controller.state.requestId

    firstCall.resolve(createEnhancementResponse(firstCall.request))
    await first
    expect(h.controller.state.requestId).toBe(requestId)
    expect(h.controller.state.state).toBe('idle')
    expect(h.controller.displayedResult.value).toBeNull()
    expect(h.controller.state.enhancedResult).toBeNull()

    const second = h.controller.start()
    const secondCall = h.latest()
    h.controller.invalidate()
    secondCall.reject({ code: 'QUESTION_BLOCKED', category: 'crisis' })
    await second
    expect(h.controller.state.state).toBe('idle')
    expect(h.controller.state.blockCategory).toBeNull()
    expect(h.controller.blockedAssessment.value).toBeNull()
    expect(h.controller.displayedResult.value).toBeNull()
  })

  it('请求返回前切到另一局或同引用牌面事实变化，旧结果都丢弃', async () => {
    const h = createHarness()
    const pending = h.controller.start()
    const call = h.latest()
    const other = { ...eligibleSession(), sessionId: 'another-session' }
    h.setSession(other)
    call.resolve(createEnhancementResponse(call.request))
    await pending
    expect(h.controller.state.state).toBe('loading')
    expect(h.controller.state.enhancedResult).toBeNull()
    expect(h.controller.displayedResult.value).toBeNull()

    h.controller.invalidate()
    expect(h.controller.state.state).toBe('idle')
    const second = h.controller.start()
    const secondCall = h.latest()
    const current = h.getSession()
    if (!current) throw new Error('expected a session')
    const tampered: ReadingSession = {
      ...current,
      drawnCards: current.drawnCards.map((card, index) =>
        index === 0
          ? { ...card, orientation: card.orientation === 'upright' ? 'reversed' : 'upright' }
          : card,
      ),
    }
    h.setSession(tampered)
    // 响应仍对应派发时的旧请求指纹，必须被丢弃。
    secondCall.resolve(createEnhancementResponse(secondCall.request))
    await second
    expect(h.controller.state.state).toBe('loading')
    expect(h.controller.state.enhancedResult).toBeNull()
    expect(h.controller.state.failure).toBeNull()
    expect(h.controller.displayedResult.value).toBeNull()
  })

  it('prepare 只展示入口不发送请求，start 才真正发起', async () => {
    const h = createHarness()
    await h.controller.prepare()
    expect(h.controller.state.state).toBe('offered')
    expect(h.enhance).not.toHaveBeenCalled()
    expect(h.controller.displayedResult.value).toBeNull()

    const pending = h.controller.start()
    expect(h.enhance).toHaveBeenCalledTimes(1)
    expect(h.controller.state.state).toBe('loading')
    h.latest().resolve(createEnhancementResponse(h.latest().request))
    await pending
    expect(h.controller.state.state).toBe('ready')
  })

  it('旧授权 1/2、缺失授权或开关关闭时不展示 ready 缓存也不发请求', async () => {
    const cache = new MemoryCache()
    const seeded = createHarness({ cache })
    const pending = seeded.controller.start()
    seeded.latest().resolve(createEnhancementResponse(seeded.latest().request))
    await pending
    expect(cache.value?.status).toBe('ready')

    const withoutDisclosure = { ...eligibleSession() }
    Reflect.deleteProperty(withoutDisclosure, 'aiDisclosureVersion')
    const unauthorized: ReadingSession[] = [
      withoutDisclosure,
      { ...eligibleSession(), aiDisclosureVersion: 1 },
      { ...eligibleSession(), aiDisclosureVersion: 2 },
      { ...eligibleSession(), aiDisclosureVersion: 3 },
    ]
    for (const initial of unauthorized) {
      const h = createHarness({ initial, cache })
      const loadsBefore = cache.loads
      await h.controller.start()
      expect(h.controller.state.state).toBe('idle')
      expect(h.controller.displayedResult.value).toBeNull()
      expect(h.enhance).not.toHaveBeenCalled()
      // 仍可读取缓存以识别已知安全阻断，但 ready 结果对未授权会话无效。
      expect(cache.loads).toBe(loadsBefore + 1)
      expect(cache.saves).toHaveLength(2)
    }

    const disabled = createHarness({ cache, isEnabled: () => false })
    const loadsBefore = cache.loads
    await disabled.controller.start()
    expect(disabled.controller.state.state).toBe('idle')
    expect(disabled.controller.displayedResult.value).toBeNull()
    expect(disabled.enhance).not.toHaveBeenCalled()
    expect(cache.loads).toBe(loadsBefore + 1)
  })
})

describe('AI 解读缓存衔接', () => {
  it('命中 ready 缓存时零请求且立即可见完整 AI 文本', async () => {
    const cache = new MemoryCache()
    const seeded = createHarness({ cache })
    const pending = seeded.controller.start()
    seeded.latest().resolve(createEnhancementResponse(seeded.latest().request))
    await pending
    expect(cache.saves.map((v) => v.status)).toEqual(['pending', 'ready'])
    const cachedResult = cache.value?.status === 'ready' ? cache.value.result : null
    expect(cachedResult?.source).toBe('ai')

    const refreshed = createHarness({ cache })
    await refreshed.controller.start()
    expect(refreshed.controller.state.state).toBe('ready')
    expect(refreshed.controller.displayedResult.value?.source).toBe('ai')
    expect(refreshed.controller.displayedResult.value?.summary).toBe(
      ENHANCEMENT_TEST_PATCH.summary,
    )
    expect(refreshed.controller.displayedResult.value).toEqual(cachedResult)
    expect(refreshed.enhance).not.toHaveBeenCalled()
    expect(cache.loads).toBeGreaterThan(0)
  })

  it('命中 blocked 缓存时零请求，仍隐藏正文并展示安全指引', async () => {
    const cache = new MemoryCache()
    cache.value = { status: 'blocked', category: 'high-risk' }
    const h = createHarness({ cache })
    await h.controller.start()

    expect(h.controller.state.state).toBe('blocked')
    expect(h.controller.blockedAssessment.value?.category).toBe('high-risk')
    expect(h.controller.displayedResult.value).toBeNull()
    expect(h.enhance).not.toHaveBeenCalled()
    expect(cache.saves).toEqual([])
  })

  it('已知安全阻断缓存不受旧授权影响，仍隐藏正文并展示安全指引', async () => {
    const cache = new MemoryCache()
    cache.value = { status: 'blocked', category: 'crisis' }
    const h = createHarness({
      initial: { ...eligibleSession(), aiDisclosureVersion: 1 },
      cache,
    })
    await h.controller.start()

    expect(h.controller.state.state).toBe('blocked')
    expect(h.controller.blockedAssessment.value?.category).toBe('crisis')
    expect(h.controller.displayedResult.value).toBeNull()
    expect(h.enhance).not.toHaveBeenCalled()
    expect(cache.saves).toEqual([])
  })

  it('服务端阻断也写入独立缓存', async () => {
    const cache = new MemoryCache()
    const h = createHarness({ cache })
    const pending = h.controller.start()
    h.latest().reject({ code: 'QUESTION_BLOCKED', category: 'future-prediction' })
    await pending
    expect(cache.saves).toEqual([
      { status: 'pending' },
      { status: 'blocked', category: 'future-prediction' },
    ])
    expect(h.controller.state.state).toBe('blocked')
    expect(h.controller.displayedResult.value).toBeNull()
  })

  it('缓存读或写 pending 异常时不发送请求并回到可重试；写终态失败仍展示已校验 AI 结果', async () => {
    const cache = new MemoryCache()
    cache.loadsToThrow = true
    cache.savesToThrow = true
    const h = createHarness({ cache })
    await h.controller.start()
    expect(h.controller.state.state).toBe('unavailable')
    expect(h.controller.state.failure).toEqual({
      code: 'STORAGE_ERROR',
      message: COPY.ai.errors.storage,
    })
    expect(h.controller.displayedResult.value).toBeNull()
    expect(h.enhance).not.toHaveBeenCalled()
    expect(cache.saves).toEqual([])

    cache.loadsToThrow = false
    await h.controller.retry()
    expect(h.enhance).not.toHaveBeenCalled()
    expect(h.controller.state.state).toBe('unavailable')
    expect(h.controller.state.failure?.code).toBe('STORAGE_ERROR')

    cache.savesToThrow = false
    const pending = h.controller.retry()
    cache.savesToThrow = true
    expect(h.enhance).toHaveBeenCalledTimes(1)
    h.latest().resolve(createEnhancementResponse(h.latest().request))
    await pending
    expect(h.controller.state.state).toBe('ready')
    expect(h.controller.displayedResult.value?.source).toBe('ai')
    expect(h.controller.displayedResult.value?.summary).toBe(
      ENHANCEMENT_TEST_PATCH.summary,
    )
    expect(cache.value).toEqual({ status: 'pending' })
  })

  it('缓存为 pending 或 failed 时 start 不自动重发，只有显式 retry 才发起请求', async () => {
    const cases: readonly [AiReadingCacheValue, string, string][] = [
      [{ status: 'pending' }, 'INTERRUPTED', COPY.ai.errors.interrupted],
      [{ status: 'failed', code: 'RATE_LIMITED' }, 'RATE_LIMITED', COPY.ai.errors.rateLimited],
    ]
    for (const [cached, code, message] of cases) {
      const cache = new MemoryCache()
      cache.value = cached
      const h = createHarness({ cache })
      await h.controller.start()
      expect(h.controller.state.state).toBe('unavailable')
      expect(h.controller.state.failure).toEqual({ code, message })
      expect(h.controller.displayedResult.value).toBeNull()
      expect(h.enhance).not.toHaveBeenCalled()
      expect(cache.value).toEqual(cached)

      const pending = h.controller.retry()
      expect(h.enhance).toHaveBeenCalledTimes(1)
      expect(h.controller.state.state).toBe('loading')
      expect(cache.value).toEqual({ status: 'pending' })
      h.latest().resolve(createEnhancementResponse(h.latest().request))
      await pending
      expect(h.controller.state.state).toBe('ready')
      expect(h.controller.displayedResult.value?.summary).toBe(
        ENHANCEMENT_TEST_PATCH.summary,
      )
      expect(cache.value?.status).toBe('ready')
    }
  })

  it('不缓存未知错误文本；重试前重新检查是否已有安全阻断', async () => {
    const cache = new MemoryCache()
    const h = createHarness({ cache })
    const pending = h.controller.start()
    h.latest().reject({ code: 'upstream private message' })
    await pending
    expect(h.controller.state.failure).toEqual({
      code: 'upstream private message',
      message: COPY.ai.errors.generic,
    })
    expect(h.controller.displayedResult.value).toBeNull()
    expect(cache.value).toEqual({ status: 'failed', code: 'UNKNOWN' })
    cache.value = { status: 'blocked', category: 'crisis' }
    await h.controller.retry()
    expect(h.enhance).toHaveBeenCalledTimes(1)
    expect(h.controller.state.state).toBe('blocked')
    expect(h.controller.blockedAssessment.value?.category).toBe('crisis')
    expect(h.controller.displayedResult.value).toBeNull()
    expect(cache.value).toEqual({ status: 'blocked', category: 'crisis' })
  })

  it('无会话或未完成牌局时不会发送请求，也不展示任何结果', async () => {
    const h = createHarness({ initial: null })
    await h.controller.start()
    expect(h.enhance).not.toHaveBeenCalled()
    expect(h.controller.state.state).toBe('unavailable')
    expect(h.controller.state.failure?.code).toBe('NOT_READY')
    expect(h.controller.displayedResult.value).toBeNull()

    const notCompleted = createHarness({ initial: createReadySession() })
    await notCompleted.controller.start()
    expect(notCompleted.enhance).not.toHaveBeenCalled()
    expect(notCompleted.controller.state.state).toBe('unavailable')
    expect(notCompleted.controller.state.failure?.code).toBe('NOT_READY')
    expect(notCompleted.controller.displayedResult.value).toBeNull()
  })
})

describe('纯映射', () => {
  it('未知异常与原始服务商文案不会直接暴露给用户', () => {
    const result = classifyEnhancementFailure(new Error('secret upstream response'))
    expect(result.code).toBe('UNKNOWN')
    expect(result.message).toBe(COPY.ai.errors.generic)
    expect(result.message).not.toContain('secret')
  })

  it('请求构造器可以读取无 result 的已完成会话', () => {
    const session = createCompletedSession()
    expect(session.result).toBeNull()
    expect(buildEnhancementRequest(session).ok).toBe(true)
  })
})
