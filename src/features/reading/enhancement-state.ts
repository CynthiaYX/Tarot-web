import { computed, reactive, type ComputedRef } from 'vue'
import type { ReadingEnhancer } from '@/adapters/ai/interpretation-api'
import { COPY } from '@/content/copy'
import { READING_AI_DISCLOSURE_VERSION } from '@/domain/tarot'
import type { QuestionBlockCategory } from '@/domain/tarot/enhancement'
import type { ReadingResult, ReadingSession } from '@/domain/tarot/types'
import type { QuestionSafetyAssessment } from '@/domain/tarot/interpretation'
import { assembleAiReading } from '@/shared/tarot/merge-enhancement'
import { cacheFailureCode, type AiReadingCacheRepository, type AiReadingCacheValue } from './ai-reading-cache'
import { buildEnhancementRequest } from './enhancement-request'

export type EnhancementState = 'idle' | 'offered' | 'loading' | 'ready' | 'unavailable' | 'blocked'

export interface EnhancementFailure {
  readonly code: string
  readonly message: string
}

export interface ReadingEnhancementSnapshot {
  state: EnhancementState
  /** 单调递增；每次请求、取消或失效都会前进，用于丢弃迟到响应。 */
  requestId: number
  enhancedResult: ReadingResult | null
  failure: EnhancementFailure | null
  blockCategory: QuestionBlockCategory | null
}

export interface ReadingEnhancementOptions {
  readonly enhancer: ReadingEnhancer
  readonly getSession: () => ReadingSession | null
  readonly cache?: AiReadingCacheRepository
  readonly isEnabled?: () => boolean
}

export interface ReadingEnhancementController {
  readonly state: ReadingEnhancementSnapshot
  readonly displayedResult: ComputedRef<ReadingResult | null>
  readonly blockedAssessment: ComputedRef<QuestionSafetyAssessment | null>
  /** 自动入口：同一牌局命中有效缓存时零请求；加载期间重复调用不会重发。 */
  start(): Promise<void>
  /** 升级授权后的主动确认，允许继续旧局防重标记，但不可绕过安全阻断。 */
  confirm(): Promise<void>
  /** 只恢复缓存或展示入口，不自动执行验证。 */
  prepare(): Promise<void>
  retry(): Promise<void>
  invalidate(): void
}

const BLOCKED_SAFETY: Readonly<Record<QuestionBlockCategory, QuestionSafetyAssessment>> = {
  crisis: {
    category: 'crisis',
    action: 'interrupt',
    message: COPY.safety.crisis,
    suggestedQuestion: COPY.safety.crisisSuggestion,
  },
  'high-risk': {
    category: 'high-risk',
    action: 'reframe',
    message: COPY.safety.highRisk,
    suggestedQuestion: COPY.safety.highRiskSuggestion,
  },
  'third-party-privacy': {
    category: 'third-party-privacy',
    action: 'reframe',
    message: COPY.safety.thirdParty,
    suggestedQuestion: COPY.safety.thirdPartySuggestion,
  },
  'future-prediction': {
    category: 'future-prediction',
    action: 'reframe',
    message: COPY.safety.future,
    suggestedQuestion: COPY.safety.futureSuggestion,
  },
}

export function safetyAssessmentForBlockCategory(
  category: QuestionBlockCategory,
): QuestionSafetyAssessment {
  return BLOCKED_SAFETY[category]
}

function isBlockCategory(value: unknown): value is QuestionBlockCategory {
  return value === 'crisis' || value === 'high-risk' ||
    value === 'third-party-privacy' || value === 'future-prediction'
}

export function classifyEnhancementFailure(error: unknown): {
  readonly code: string
  readonly message: string
  readonly category?: QuestionBlockCategory
} {
  let code = 'UNKNOWN'
  let category: QuestionBlockCategory | undefined
  if (typeof error === 'object' && error !== null) {
    const candidate = error as { code?: unknown; category?: unknown; name?: unknown }
    if (typeof candidate.code === 'string') code = candidate.code
    else if (candidate.name === 'AbortError') code = 'ABORTED'
    if (isBlockCategory(candidate.category)) category = candidate.category
  }
  if (code === 'QUESTION_BLOCKED' && category) {
    return { code, message: BLOCKED_SAFETY[category].message, category }
  }
  return { code, message: errorCopyForCode(code) }
}

function errorCopyForCode(code: string): string {
  switch (code) {
    case 'INTERRUPTED':
    case 'ABORTED':
      return COPY.ai.errors.interrupted
    case 'STORAGE_ERROR':
      return COPY.ai.errors.storage
    case 'CLIENT_TIMEOUT':
    case 'TIMEOUT':
      return COPY.ai.errors.timeout
    case 'NETWORK_ERROR':
      return COPY.ai.errors.network
    case 'FORBIDDEN':
      return COPY.ai.errors.verification
    case 'RATE_LIMITED':
      return COPY.ai.errors.rateLimited
    case 'BUDGET_EXCEEDED':
      return COPY.ai.errors.budget
    case 'DISABLED':
    case 'NOT_CONFIGURED':
      return COPY.ai.errors.disabled
    case 'INVALID_INPUT':
    case 'INVALID_REQUEST':
      return COPY.ai.errors.invalidInput
    case 'VERSION_MISMATCH':
      return COPY.ai.errors.version
    case 'PAYLOAD_TOO_LARGE':
      return COPY.ai.errors.tooLarge
    case 'UPSTREAM_ERROR':
      return COPY.ai.errors.upstream
    case 'INVALID_OUTPUT':
    case 'INVALID_RESPONSE':
      return COPY.ai.errors.invalidResponse
    case 'INTERNAL_ERROR':
    case 'NOT_READY':
    case 'UNKNOWN':
    default:
      return COPY.ai.errors.generic
  }
}

/**
 * 结果页的 AI 状态机。牌面与固定牌义直接来自会话，AI 正文不写回会话。
 * 每次请求绑定 sessionId、事实请求指纹与 AbortSignal；离开/清局后的迟到响应丢弃。
 */
export function useReadingEnhancement(
  options: ReadingEnhancementOptions,
): ReadingEnhancementController {
  const state = reactive<ReadingEnhancementSnapshot>({
    state: 'idle',
    requestId: 0,
    enhancedResult: null,
    failure: null,
    blockCategory: null,
  })
  let activeAbort: AbortController | null = null

  function abortActive(): void {
    if (!activeAbort) return
    const controller = activeAbort
    activeAbort = null
    controller.abort()
  }

  function reset(abort: boolean): void {
    if (abort) abortActive()
    state.requestId += 1
    state.state = 'idle'
    state.enhancedResult = null
    state.failure = null
    state.blockCategory = null
  }

  function readyWith(result: ReadingResult): void {
    state.state = 'ready'
    state.enhancedResult = result
    state.failure = null
    state.blockCategory = null
  }

  function blockedWith(category: QuestionBlockCategory): void {
    state.enhancedResult = null
    state.failure = null
    state.blockCategory = category
    state.state = 'blocked'
  }

  function failWith(code: string, category?: QuestionBlockCategory): void {
    state.enhancedResult = null
    if (code === 'QUESTION_BLOCKED' && category) {
      blockedWith(category)
      return
    }
    state.state = 'unavailable'
    state.blockCategory = null
    state.failure = { code, message: errorCopyForCode(code) }
  }

  function cachePut(session: ReadingSession, value: AiReadingCacheValue): boolean {
    try {
      options.cache?.save(session, value)
      return true
    } catch {
      // 终态写入失败时保留原 pending 标记，刷新不能自动重发。
      return false
    }
  }

  function recordFailure(session: ReadingSession, code: string, category?: QuestionBlockCategory): void {
    failWith(code, category)
    cachePut(session, code === 'QUESTION_BLOCKED' && category
      ? { status: 'blocked', category }
      : { status: 'failed', code: cacheFailureCode(code) })
  }

  async function dispatch(session: ReadingSession, request: ReturnType<typeof buildEnhancementRequest> & { ok: true }): Promise<void> {
    const requestId = state.requestId + 1
    state.requestId = requestId
    state.enhancedResult = null
    state.failure = null
    state.blockCategory = null

    const sessionId = session.sessionId
    const expectedRequest = JSON.stringify(request.request)
    const controller = new AbortController()
    activeAbort = controller
    state.state = 'loading'

    const isCurrent = (): boolean => {
      if (state.requestId !== requestId) return false
      if (controller.signal.aborted || activeAbort !== controller) return false
      const current = options.getSession()
      if (!current || current.sessionId !== sessionId || current.phase !== 'completed') return false
      const latest = buildEnhancementRequest(current)
      return latest.ok && JSON.stringify(latest.request) === expectedRequest
    }

    try {
      const response = await options.enhancer.enhance(request.request, {
        signal: controller.signal,
      })
      if (!isCurrent()) return
      const merged = assembleAiReading({
        request: request.request,
        response,
      })
      activeAbort = null
      if (!merged.ok) {
        recordFailure(session, merged.code, merged.category)
        return
      }
      readyWith(merged.value)
      cachePut(session, { status: 'ready', result: merged.value })
    } catch (error) {
      if (!isCurrent()) return
      activeAbort = null
      const failure = classifyEnhancementFailure(error)
      recordFailure(session, failure.code === 'ABORTED' ? 'INTERRUPTED' : failure.code, failure.category)
    }
  }

  async function activate(mode: 'prepare' | 'start' | 'retry' | 'confirm'): Promise<void> {
    const manual = mode === 'retry' || mode === 'confirm'
    if (state.state !== (mode === 'retry' ? 'unavailable' : 'idle') &&
      !(mode === 'start' && state.state === 'offered')) return
    const session = options.getSession()
    const built = buildEnhancementRequest(session)
    if (!built.ok || !session) {
      failWith(built.ok ? 'NOT_READY' : built.code, built.ok ? undefined : built.category)
      return
    }
    const eligible = session.aiDisclosureVersion === READING_AI_DISCLOSURE_VERSION &&
      (options.isEnabled?.() ?? true)
    let cached: AiReadingCacheValue | null
    try {
      cached = options.cache?.load(session) ?? null
    } catch {
      if (eligible) failWith('STORAGE_ERROR')
      return
    }
    // 已知的安全阻断不受配置关闭或披露版本变化影响。
    if (cached?.status === 'blocked') {
      blockedWith(cached.category)
      return
    }
    if (!eligible) return
    if (cached?.status === 'ready') {
      readyWith(cached.result)
      return
    }
    if (cached && !manual) {
      failWith(cached.status === 'failed' ? cached.code : 'INTERRUPTED')
      return
    }
    if (mode === 'prepare') {
      state.state = 'offered'
      return
    }
    if (!cachePut(session, { status: 'pending' })) {
      failWith('STORAGE_ERROR')
      return
    }
    await dispatch(session, built)
  }

  function invalidate(): void {
    reset(true)
  }

  const displayedResult = computed<ReadingResult | null>(() => {
    if (state.state === 'ready') return state.enhancedResult
    return null
  })

  const blockedAssessment = computed<QuestionSafetyAssessment | null>(() => {
    if (state.state !== 'blocked' || state.blockCategory === null) return null
    return BLOCKED_SAFETY[state.blockCategory]
  })

  return {
    state, displayedResult, blockedAssessment, invalidate,
    prepare: () => activate('prepare'),
    start: () => activate('start'),
    confirm: () => activate('confirm'),
    retry: () => activate('retry'),
  }
}
