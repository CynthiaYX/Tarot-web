import type { EnhancementRequest, EnhancementPosition } from '../src/domain/tarot/enhancement'
import { resolveMeaningBlock } from '../src/domain/tarot/meaning'
import {
  TAROT_CARD_DEFINITIONS,
  TAROT_READING_COPY,
  THREE_CARD_SPREAD,
  meaningThreadLabel,
} from '../src/content/tarot'

export interface ModelMeaning {
  readonly core: string
  readonly imbalance: string
  readonly threads: readonly string[]
  readonly expressions: readonly string[]
  readonly tension: string
}

export interface ModelCardContext {
  readonly positionId: string
  readonly positionName: string
  readonly instruction: string
  readonly cardName: string
  readonly orientationLabel: string
  readonly meaning: ModelMeaning
}

export interface ModelContext {
  readonly question: {
    readonly text: string
  }
  readonly cards: readonly ModelCardContext[]
}

export interface ModelContextInput {
  readonly request: EnhancementRequest
  readonly modelId: string
  readonly promptVersion: string
}

/**
 * 只把计划 §3.2 的白名单字段放进模型上下文。
 * - 只按请求中的牌 ID 与方向查找基础牌义，不携带反方向、整副牌或预写场景。
 * - 不在 Worker 分类问题、生成规则解读或跨牌推断。
 * - 问题放在 question.text；调用方把它序列化为独立 user 数据消息，绝不拼进系统提示词。
 */
export function buildModelContext(input: ModelContextInput): ModelContext {
  // 模型与版本归服务端追踪，不重复写进模型要读的问题和牌义里。
  const { request } = input

  const cards = THREE_CARD_SPREAD.positions.map((position) => {
    const fact = request.cards.find((entry) => entry.positionId === position.id)
    if (!fact) throw new Error('MODEL_CONTEXT_INVALID')
    const card = TAROT_CARD_DEFINITIONS.find((entry) => entry.id === fact.cardId)
    if (!card) throw new Error('MODEL_CONTEXT_INVALID')
    const meaning = resolveMeaningBlock(card, fact.orientation)
    if (!meaning) throw new Error('MODEL_CONTEXT_INVALID')
    return {
      positionId: position.id,
      positionName: position.name,
      instruction: position.instruction,
      cardName: card.name,
      orientationLabel: TAROT_READING_COPY.orientation[fact.orientation],
      meaning: {
        core: meaning.core,
        imbalance: meaning.imbalance,
        threads: meaning.threads.map(meaningThreadLabel),
        expressions: meaning.expressions,
        tension: meaning.tension,
      },
    }
  })

  return { question: { text: request.question.text }, cards }
}

export type { EnhancementPosition }
