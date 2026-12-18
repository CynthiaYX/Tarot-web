import { describe, expect, it, vi } from 'vitest'
import { COPY } from '@/content/copy'
import type {
  EnhancementRequest,
  EnhancementResponse,
  QuestionBlockCategory,
} from '@/domain/tarot/enhancement'
import { READING_AI_DISCLOSURE_VERSION, type ReadingSession } from '@/domain/tarot'
import type { ReadingEnhancer } from '@/adapters/ai/interpretation-api'
import { createCompletedSession } from '@/test/component/fixtures'
import type { AiReadingCacheRepository, AiReadingCacheValue } from './ai-reading-cache'
import { createEnhancementResponse } from './enhancement-test-fixtures'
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
  it('start 同步进入 loading 并保持规则正文可读，只发一次；成功展示校验后的增强结果', async () => {
    const baseline = eligibleSession()
    const h = createHarness({ initial: baseline })

    const first = h.controller.start()
    expect(h.controller.state.state).toBe('loading')
    expect(h.controller.displayedResult.value).toBe(baseline.result)
    expect(h.enhance).toHaveBeenCalledTimes(1)
    expect(h.latest().request.question.text).toBe(baseline.question.text)

    await h.controller.start()
    expect(h.enhance).toHaveBeenCalledTimes(1)

    h.latest().resolve(createEnhancementResponse(h.latest().request))
    await first
    expect(h.controller.state.state).toBe('ready')
    expect(h.controller.displayedResult.value?.source).toBe('hybrid')
    expect(h.controller.displayedResult.value?.summary).not.toBe(baseline.result?.summary)

    await h.controller.start()
    expect(h.enhance).toHaveBeenCalledTimes(1)
  })

  it.each(FAILURE_COPY_CASES)('失败码 %s 只回退到规则版，不自动重试', async (code, message) => {
    const h = createHarness()
    const baseline = h.controller.displayedResult.value
    const pending = h.controller.start()
    h.latest().reject(Object.assign(new Error('raw provider detail'), { code }))
    await pending

    expect(h.controller.state.state).toBe('unavailable')
    expect(h.controller.state.failure).toEqual({ code, message })
    expect(h.controller.displayedResult.value).toBe(baseline)
    expect(h.enhance).toHaveBeenCalledTimes(1)
    await h.controller.start()
    expect(h.enhance).toHaveBeenCalledTimes(1)
  })

  it('拒绝结构无效的响应（整份忽略），不覆盖基准', async () => {
    const h = createHarness()
    const baseline = h.controller.displayedResult.value
    const pending = h.controller.start()
    const response = createEnhancementResponse(h.latest().request)
    h.latest().resolve({ ...response, patch: { ...response.patch, summary: '' } })
    await pending

    expect(h.controller.state.state).toBe('unavailable')
    expect(h.controller.state.failure?.code).toBe('INVALID_OUTPUT')
    expect(h.controller.displayedResult.value).toBe(baseline)
  })

  it.each([
    'crisis',
    'high-risk',
    'third-party-privacy',
    'future-prediction',
  ] as const)('服务端安全阻断 %s 不展示任何牌义，并给出对应支持方向', async (category) => {
    const h = createHarness()
    const pending = h.controller.start()
    h.latest().reject(Object.assign(new Error('blocked'), {
      code: 'QUESTION_BLOCKED',
      category,
    }))
    await pending

    expect(h.controller.state.state).toBe('blocked')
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
    const baseline = h.controller.displayedResult.value
    const first = h.controller.start()
    const firstCall = h.latest()
    expect(firstCall.signal.aborted).toBe(false)

    h.controller.invalidate()
    expect(firstCall.signal.aborted).toBe(true)
    expect(h.controller.state.state).toBe('idle')
    expect(h.controller.displayedResult.value).toBe(baseline)
    const requestId = h.controller.state.requestId

    firstCall.resolve(createEnhancementResponse(firstCall.request))
    await first
    expect(h.controller.state.requestId).toBe(requestId)
    expect(h.controller.state.state).toBe('idle')
    expect(h.controller.displayedResult.value).toBe(baseline)

    const second = h.controller.start()
    const secondCall = h.latest()
    h.controller.invalidate()
    secondCall.reject({ code: 'QUESTION_BLOCKED', category: 'crisis' })
    await second
    expect(h.controller.state.state).toBe('idle')
    expect(h.controller.displayedResult.value).toBe(baseline)
  })

  it('请求返回前切到另一局，或同一引用被写入新基准，旧结果都丢弃', async () => {
    const h = createHarness()
    const pending = h.controller.start()
    const call = h.latest()
    const other = { ...eligibleSession(), sessionId: 'another-session' }
    h.setSession(other)
    call.resolve(createEnhancementResponse(call.request))
    await pending
    expect(h.controller.state.state).toBe('loading')
    expect(h.controller.displayedResult.value).toBe(other.result)

    h.controller.invalidate()
    const baseline = h.getSession()
    const second = h.controller.start()
    if (baseline) {
      ;(baseline as unknown as { result: ReadingSession['result'] }).result = {
        ...baseline.result!,
      }
    }
    h.latest().resolve(createEnhancementResponse(h.latest().request))
    await second
    expect(h.controller.state.state).toBe('loading')
    expect(h.controller.state.enhancedResult).toBeNull()
    expect(h.controller.displayedResult.value).toBe(baseline?.result)
  })
})

describe('AI 解读缓存衔接', () => {
  it('命中 ready 缓存时零请求且立即可见', async () => {
    const cache = new MemoryCache()
    const seeded = createHarness({ cache })
    const pending = seeded.controller.start()
    seeded.latest().resolve(createEnhancementResponse(seeded.latest().request))
    await pending
    expect(cache.saves.map((v) => v.status)).toEqual(['pending', 'ready'])

    const refreshed = createHarness({ cache })
    await refreshed.controller.start()
    expect(refreshed.controller.state.state).toBe('ready')
    expect(refreshed.controller.displayedResult.value?.source).toBe('hybrid')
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
  })

  it('服务端阻断也写入独立缓存', async () => {
    const cache = new MemoryCache()
    const h = createHarness({ cache })
    const pending = h.controller.start()
    h.latest().reject({ code: 'QUESTION_BLOCKED', category: 'future-prediction' })
    await pending
    expect(cache.saves).toEqual([{ status: 'pending' }, { status: 'blocked', category: 'future-prediction' }])
  })

  it('缓存读写异常不自动发送；恢复后可手动重试；写终态失败仍展示已校验结果', async () => {
    const cache = new MemoryCache()
    cache.loadsToThrow = true
    cache.savesToThrow = true
    const h = createHarness({ cache })
    await h.controller.start()
    expect(h.controller.state.failure?.message).toBe(COPY.ai.errors.storage)
    cache.loadsToThrow = false
    await h.controller.retry()
    expect(h.enhance).not.toHaveBeenCalled()
    cache.savesToThrow = false
    const pending = h.controller.retry()
    cache.savesToThrow = true
    expect(h.enhance).toHaveBeenCalledTimes(1)
    h.latest().resolve(createEnhancementResponse(h.latest().request))
    await pending
    expect(h.controller.state.state).toBe('ready')
    expect(h.controller.displayedResult.value?.source).toBe('hybrid')
    expect(cache.value).toEqual({ status: 'pending' })
  })

  it('不缓存未知错误文本；重试前重新检查是否已有安全阻断', async () => {
    const cache = new MemoryCache()
    const h = createHarness({ cache })
    const pending = h.controller.start()
    h.latest().reject({ code: 'upstream private message' })
    await pending
    expect(cache.value).toEqual({ status: 'failed', code: 'UNKNOWN' })
    cache.value = { status: 'blocked', category: 'crisis' }
    await h.controller.retry()
    expect(h.enhance).toHaveBeenCalledTimes(1)
    expect(h.controller.displayedResult.value).toBeNull()
  })

  it('无会话或规则基准缺失时不会发送请求', async () => {
    const h = createHarness({ initial: null })
    await h.controller.start()
    expect(h.enhance).not.toHaveBeenCalled()
    expect(h.controller.state.state).toBe('unavailable')
    expect(h.controller.displayedResult.value).toBeNull()
  })
})

describe('纯映射', () => {
  it('未知异常与原始服务商文案不会直接暴露给用户', () => {
    const result = classifyEnhancementFailure(new Error('secret upstream response'))
    expect(result.code).toBe('UNKNOWN')
    expect(result.message).toBe(COPY.ai.errors.generic)
    expect(result.message).not.toContain('secret')
  })

  it('请求构造器可以读取可增强完成的会话', () => {
    expect(buildEnhancementRequest(createCompletedSession()).ok).toBe(true)
  })
})
