import type {
  EnhancementRequest,
  QuestionBlockCategory,
} from '@/domain/tarot/enhancement'
import type { ReadingSession } from '@/domain/tarot/types'
import { THREE_CARD_SPREAD } from '@/content/tarot/spreads'
import { validateEnhancementRequest } from '@/shared/tarot/enhancement-contract'

export type BuildEnhancementRequestFailureCode =
  | 'NOT_READY'
  | 'QUESTION_BLOCKED'
  | 'INVALID_INPUT'
  | 'VERSION_MISMATCH'
  | 'PAYLOAD_TOO_LARGE'

export type BuildEnhancementRequestResult =
  | { readonly ok: true; readonly request: EnhancementRequest }
  | {
      readonly ok: false
      readonly code: BuildEnhancementRequestFailureCode
      readonly category?: QuestionBlockCategory
    }

/**
 * 把已完成的规则版牌局投影成增强请求：只含规范化问题、主题、牌位/牌名/正逆位
 * 与版本字段。绝不携带 deckOrder、cutIndex、drawOrder、deckIndex（牌堆索引）、
 * sessionId、result、密钥或模型参数；最后再经共享契约白名单校验一次。
 */
export function buildEnhancementRequest(
  session: ReadingSession | null,
): BuildEnhancementRequestResult {
  if (
    !session ||
    session.phase !== 'completed' ||
    !session.result ||
    session.result.source !== 'rules'
  ) {
    return { ok: false, code: 'NOT_READY' }
  }

  const candidate: EnhancementRequest = {
    question: {
      category: session.question.category,
      text: session.question.text,
    },
    spreadId: session.spreadId,
    spreadVersion: THREE_CARD_SPREAD.version,
    contentVersion: session.contentVersion,
    engineVersion: session.engineVersion,
    cards: session.drawnCards.map(({ positionId, cardId, orientation }) => ({
      positionId,
      cardId,
      orientation,
    })),
  }

  const validated = validateEnhancementRequest(candidate)
  if (!validated.ok) {
    if (validated.code === 'QUESTION_BLOCKED' && validated.category) {
      return {
        ok: false,
        code: 'QUESTION_BLOCKED',
        category: validated.category,
      }
    }
    if (
      validated.code === 'INVALID_INPUT' ||
      validated.code === 'VERSION_MISMATCH' ||
      validated.code === 'PAYLOAD_TOO_LARGE'
    ) {
      return { ok: false, code: validated.code }
    }
    return { ok: false, code: 'INVALID_INPUT' }
  }
  return { ok: true, request: validated.value }
}
