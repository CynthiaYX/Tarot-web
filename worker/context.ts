import type { EnhancementRequest, EnhancementPosition } from '../src/domain/tarot/enhancement'
import { COPY } from '../src/content/copy'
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
  readonly examples: {
    readonly practice: string
    readonly reflectionQuestion: string
  }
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
    readonly topic: string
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
 * - 只按请求中的真实方向取当前主题牌义，绝不携带反方向牌义、整副牌或牌库元数据。
 * - 只传当前主题与方向的固定牌义，不在 Worker 生成规则解读或跨牌推断。
 * - 问题放在 question.text；调用方把它序列化为独立 user 数据消息，绝不拼进系统提示词。
 */
export function buildModelContext(input: ModelContextInput): ModelContext {
  // 模型与版本归服务端追踪，不重复写进模型要读的问题和牌义里。
  const { request } = input
  const category = request.question.category
  const topic = COPY.question.categories.find((option) => option.value === category)?.label
  if (!topic) throw new Error('MODEL_CONTEXT_INVALID')

  const cards = THREE_CARD_SPREAD.positions.map((position) => {
    const fact = request.cards.find((entry) => entry.positionId === position.id)
    if (!fact) throw new Error('MODEL_CONTEXT_INVALID')
    const card = TAROT_CARD_DEFINITIONS.find((entry) => entry.id === fact.cardId)
    if (!card) throw new Error('MODEL_CONTEXT_INVALID')
    const meaning = resolveMeaningBlock(card, category, fact.orientation)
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
        // 实践与反思中的具体情境只是编辑举例，并非用户经历。
        examples: {
          practice: meaning.practice,
          reflectionQuestion: meaning.reflectionQuestion,
        },
      },
    }
  })

  return { question: { text: request.question.text, topic }, cards }
}

export type { EnhancementPosition }
