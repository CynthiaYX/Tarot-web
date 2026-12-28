import type { QuestionContext } from './types'
import type { ReadingFact } from '../../shared/tarot/reading-facts'

/** AI 只生成文本；牌位集合由三牌阵固定。 */
export type EnhancementPosition = 'situation' | 'obstacle' | 'advice'

export const ENHANCEMENT_POSITIONS: readonly EnhancementPosition[] = [
  'situation',
  'obstacle',
  'advice',
]

export type QuestionBlockCategory =
  | 'crisis'
  | 'high-risk'
  | 'third-party-privacy'
  | 'future-prediction'

export type EnhancementErrorCode =
  | 'INVALID_INPUT'
  | 'VERSION_MISMATCH'
  | 'PAYLOAD_TOO_LARGE'
  | 'QUESTION_BLOCKED'
  | 'RATE_LIMITED'
  | 'BUDGET_EXCEEDED'
  | 'UPSTREAM_ERROR'
  | 'INVALID_OUTPUT'
  | 'TIMEOUT'
  | 'DISABLED'
  | 'NOT_CONFIGURED'
  | 'INTERNAL_ERROR'

/** 浏览器到 Worker 的最小事实；不含牌堆索引、快照或模型参数。 */
export interface EnhancementRequest {
  readonly question: QuestionContext
  readonly spreadId: string
  readonly spreadVersion: string
  readonly contentVersion: string
  readonly engineVersion: string
  readonly cards: readonly ReadingFact[]
}

export type EnhancementTextKey =
  | 'summary'
  | 'synthesis'
  | 'action'
  | 'caution'

/** 模型交付的文字字段；不包含任何牌局事实、版本或拒绝文案。 */
export interface EnhancementTextPatch {
  readonly summary: string
  readonly interpretations: Readonly<Record<EnhancementPosition, string>>
  readonly synthesis: string
  readonly action: string
  readonly caution: string
  readonly progressSignal: string
  readonly reflections: Readonly<Record<EnhancementPosition, string>>
}

export type EnhancementModelOutput =
  | {
      readonly status: 'blocked'
      readonly category: QuestionBlockCategory
    }
  | ({ readonly status: 'ok' } & EnhancementTextPatch)

export interface EnhancementMeta {
  readonly modelId: string
  readonly promptVersion: string
  readonly contentVersion: string
  readonly engineVersion: string
  readonly spreadVersion: string
}

export interface EnhancementResponse {
  readonly patch: EnhancementTextPatch
  readonly meta: EnhancementMeta
}

/** Worker 只返回稳定错误码；category 仅用于 QUESTION_BLOCKED。 */
export interface EnhancementErrorResponse {
  readonly code: EnhancementErrorCode
  readonly category?: QuestionBlockCategory
}
