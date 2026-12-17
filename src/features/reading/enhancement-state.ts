import { computed, reactive, type ComputedRef } from 'vue'
import type { ReadingEnhancer } from '@/adapters/ai/interpretation-api'
import { COPY } from '@/content/copy'
import type {
  QuestionBlockCategory,
} from '@/domain/tarot/enhancement'
import type { ReadingResult, ReadingSession } from '@/domain/tarot/types'
import type { QuestionSafetyAssessment } from '@/domain/tarot/interpretation'
import { mergeEnhancement } from '@/shared/tarot/merge-enhancement'
import { buildEnhancementRequest } from './enhancement-request'

export type EnhancementState = 'idle' | 'loading' | 'ready' | 'unavailable' | 'blocked'
export type InterpretationVersion = 'base' | 'enhanced'

export interface EnhancementFailure {
  /** 稳定错误码，仅用于诊断/测试；绝不携带上游正文或原始 error.message。 */
  readonly code: string
  /** 面向用户的可理解说明，来自固定文案表。 */
  readonly message: string
}

export interface ReadingEnhancementSnapshot {
  state: EnhancementState
  /** 单调递增；每次请求、取消或失效都会前进，用于丢弃迟到响应。 */
  requestId: number
  enhancedResult: ReadingResult | null
  failure: EnhancementFailure | null
  blockCategory: QuestionBlockCategory | null
  activeVersion: InterpretationVersion
}

export interface ReadingEnhancementOptions {
  readonly enhancer: ReadingEnhancer
  /** 当前结果页绑定的牌局；清局/新局后返回新的 session 或 null。 */
  readonly getSession: () => ReadingSession | null
}

export interface ReadingEnhancementController {
  readonly state: ReadingEnhancementSnapshot
  /** blocked 时恒为 null（绝不回退展示规则版）；ready 且选增强时为合并后的结果。 */
  readonly displayedResult: ComputedRef<ReadingResult | null>
  /** 仅当状态是 blocked 时给出对应固定安全评估，供安全提示组件展示。 */
  readonly blockedAssessment: ComputedRef<QuestionSafetyAssessment | null>
  /** 用户阅读披露后主动确认；仅 idle 可用，同局连续触发不会重复请求。 */
  start(): Promise<void>
  /** 仅在技术失败 unavailable 后手动重试，会发起一个新请求。 */
  retry(): Promise<void>
  /** 用户取消当前请求或离开/清局/卸载时调用：中止并清空所有内存状态。 */
  invalidate(): void
  setVersion(version: InterpretationVersion): void
}

const BLOCKED_SAFETY: Readonly<
  Record<QuestionBlockCategory, QuestionSafetyAssessment>
> = {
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

/** 服务端 422 QUESTION_BLOCKED 的 category → 第02步固定安全提示/改写引导。 */
export function safetyAssessmentForBlockCategory(
  category: QuestionBlockCategory,
): QuestionSafetyAssessment {
  return BLOCKED_SAFETY[category]
}

function isBlockCategory(value: unknown): value is QuestionBlockCategory {
  return (
    value === 'crisis' ||
    value === 'high-risk' ||
    value === 'third-party-privacy' ||
    value === 'future-prediction'
  )
}

/**
 * 只读取稳定错误码/分类，不读取或回显上游正文。
 * 任何未知异常统一归入 generic，避免把原始响应文本带进 UI。
 */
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

  return {
    code,
    message: errorCopyForCode(code),
  }
}

function errorCopyForCode(code: string): string {
  switch (code) {
    case 'CLIENT_TIMEOUT':
    case 'TIMEOUT':
      return COPY.ai.errors.timeout
    case 'NETWORK_ERROR':
      return COPY.ai.errors.network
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
 * 结果页的增强状态机（仅内存）。不导入 Pinia，不写 session、快照或任何存储。
 * 每次请求绑定发起时的 sessionId / 规则版基准 / AbortSignal，响应回来后再核对
 * requestId、signal、当前 session 与基准身份；迟到成功或失败一律静默丢弃。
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
    activeVersion: 'base',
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
    // requestId 继续前进：旧请求即使忽略 signal 并迟到返回，也无法再匹配当前状态。
    state.requestId += 1
    state.state = 'idle'
    state.enhancedResult = null
    state.failure = null
    state.blockCategory = null
    state.activeVersion = 'base'
  }

  function failWith(code: string, category?: QuestionBlockCategory): void {
    state.enhancedResult = null
    state.activeVersion = 'base'
    if (code === 'QUESTION_BLOCKED' && category) {
      state.state = 'blocked'
      state.blockCategory = category
      state.failure = null
      return
    }
    state.state = 'unavailable'
    state.blockCategory = null
    state.failure = {
      code,
      message: errorCopyForCode(code),
    }
  }

  /**
   * 响应到达时发现已不是当前请求：若是显式取消/失效（requestId 已变或 controller 已被中止），
   * 什么都不做；若是会话/基准在未显式失效的情况下被替换，则立即清空本控制器，
   * 确保旧结果不会落在新牌局上。
   */
  function settleStale(controller: AbortController, requestId: number): void {
    if (state.requestId !== requestId) return
    if (activeAbort !== controller) return
    reset(true)
  }

  async function dispatch(): Promise<void> {
    const requestId = state.requestId + 1
    state.requestId = requestId
    state.enhancedResult = null
    state.failure = null
    state.blockCategory = null
    state.activeVersion = 'base'

    const session = options.getSession()
    const built = buildEnhancementRequest(session)
    if (!built.ok || !session || !session.result) {
      const code = built.ok ? 'NOT_READY' : built.code
      const category = built.ok ? undefined : built.category
      failWith(code, category)
      return
    }

    const baseline = session.result
    const sessionId = session.sessionId
    const request = built.request
    const controller = new AbortController()
    activeAbort = controller
    state.state = 'loading'

    const isCurrent = (): boolean => {
      if (state.requestId !== requestId) return false
      if (controller.signal.aborted || activeAbort !== controller) return false
      const current = options.getSession()
      if (!current || current.sessionId !== sessionId) return false
      if (current.phase !== 'completed') return false
      if (current.result !== baseline) return false
      return true
    }

    try {
      const response = await options.enhancer.enhance(request, {
        signal: controller.signal,
      })
      if (!isCurrent()) {
        settleStale(controller, requestId)
        return
      }

      const merged = mergeEnhancement({ baseline, request, response })
      if (!isCurrent()) {
        settleStale(controller, requestId)
        return
      }
      activeAbort = null
      if (!merged.ok) {
        failWith(merged.code, merged.category)
        return
      }
      state.state = 'ready'
      state.enhancedResult = merged.value
      state.failure = null
      state.blockCategory = null
      state.activeVersion = 'enhanced'
    } catch (error) {
      if (!isCurrent()) {
        settleStale(controller, requestId)
        return
      }
      activeAbort = null
      const failure = classifyEnhancementFailure(error)
      if (failure.code === 'ABORTED') {
        state.state = 'idle'
        state.enhancedResult = null
        state.failure = null
        state.activeVersion = 'base'
        return
      }
      failWith(failure.code, failure.category)
    }
  }

  async function start(): Promise<void> {
    if (state.state !== 'idle') return
    await dispatch()
  }

  async function retry(): Promise<void> {
    if (state.state !== 'unavailable') return
    await dispatch()
  }

  function invalidate(): void {
    reset(true)
  }

  function setVersion(version: InterpretationVersion): void {
    if (state.state !== 'ready' || state.enhancedResult === null) {
      state.activeVersion = 'base'
      return
    }
    state.activeVersion = version
  }

  const displayedResult = computed<ReadingResult | null>(() => {
    if (state.state === 'blocked') return null
    if (
      state.state === 'ready' &&
      state.activeVersion === 'enhanced' &&
      state.enhancedResult !== null
    ) {
      return state.enhancedResult
    }
    return options.getSession()?.result ?? null
  })

  const blockedAssessment = computed<QuestionSafetyAssessment | null>(() => {
    if (state.state !== 'blocked' || state.blockCategory === null) return null
    return BLOCKED_SAFETY[state.blockCategory]
  })

  return {
    state,
    displayedResult,
    blockedAssessment,
    start,
    retry,
    invalidate,
    setVersion,
  }
}
