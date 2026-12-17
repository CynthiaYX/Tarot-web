import type { EnhancementRequest, EnhancementPosition } from '../src/domain/tarot/enhancement'
import type {
  MeaningBlock,
  MeaningThread,
  ReadingResult,
} from '../src/domain/tarot/types'
import { resolveMeaningBlock } from '../src/domain/tarot/meaning'
import {
  TAROT_CARD_DEFINITIONS,
  TAROT_READING_COPY,
  TAROT_THREAD_DEFINITIONS,
  THREE_CARD_SPREAD,
  meaningThreadLabel,
} from '../src/content/tarot'

export interface ModelThreadRef {
  readonly id: string
  readonly label: string
}

export interface ModelMeaning {
  readonly core: string
  readonly imbalance: string
  readonly practice: string
  readonly reflectionQuestion: string
  readonly threads: readonly ModelThreadRef[]
}

export interface ModelCardContext {
  readonly positionId: string
  readonly positionName: string
  readonly instruction: string
  readonly cardId: string
  readonly cardName: string
  readonly orientation: 'upright' | 'reversed'
  readonly orientationLabel: string
  readonly meaning: ModelMeaning
}

export interface ModelSharedThread {
  readonly id: string
  readonly label: string
  readonly resonance: string
  readonly participants: readonly {
    readonly positionId: string
    readonly positionName: string
  }[]
}

export interface ModelContext {
  readonly promptVersion: string
  readonly modelId: string
  readonly versions: {
    readonly contentVersion: string
    readonly engineVersion: string
    readonly spreadVersion: string
  }
  readonly question: {
    readonly category: string
    readonly topicTitle: string
    readonly text: string
  }
  readonly spread: {
    readonly id: string
    readonly name: string
    readonly version: string
    readonly positions: readonly {
      readonly id: string
      readonly name: string
      readonly instruction: string
    }[]
  }
  readonly cards: readonly ModelCardContext[]
  readonly sharedThreads: readonly ModelSharedThread[]
  readonly baseline: ReadingResult
}

interface PositionedMeaning {
  readonly fact: EnhancementRequest['cards'][number]
  readonly position: (typeof THREE_CARD_SPREAD.positions)[number]
  readonly card: (typeof TAROT_CARD_DEFINITIONS)[number]
  readonly meaning: MeaningBlock
}

export interface ModelContextInput {
  readonly request: EnhancementRequest
  readonly baseline: ReadingResult
  readonly modelId: string
  readonly promptVersion: string
}

/**
 * 只把计划 §3.2 的白名单字段放进模型上下文。
 * - 只按请求中的真实方向取当前主题牌义，绝不携带反方向牌义、整副牌或牌库元数据。
 * - 共享线索只包含实际至少两张牌命中的定义和参与牌位。
 * - 问题放在 question.text；调用方把它序列化为独立 user 数据消息，绝不拼进系统提示词。
 */
export function buildModelContext(input: ModelContextInput): ModelContext {
  const { request, baseline, modelId, promptVersion } = input
  const category = request.question.category

  const positioned: PositionedMeaning[] = THREE_CARD_SPREAD.positions.map((position) => {
    const fact = request.cards.find((entry) => entry.positionId === position.id)
    if (!fact) throw new Error('MODEL_CONTEXT_INVALID')
    const card = TAROT_CARD_DEFINITIONS.find((entry) => entry.id === fact.cardId)
    if (!card) throw new Error('MODEL_CONTEXT_INVALID')
    const meaning = resolveMeaningBlock(card, category, fact.orientation)
    if (!meaning) throw new Error('MODEL_CONTEXT_INVALID')
    return { fact, position, card, meaning }
  })

  const cards: ModelCardContext[] = positioned.map(({ fact, position, card, meaning }) => ({
    positionId: position.id,
    positionName: position.name,
    instruction: position.instruction,
    cardId: card.id,
    cardName: card.name,
    orientation: fact.orientation,
    orientationLabel: TAROT_READING_COPY.orientation[fact.orientation],
    meaning: {
      core: meaning.core,
      imbalance: meaning.imbalance,
      practice: meaning.practice,
      reflectionQuestion: meaning.reflectionQuestion,
      threads: meaning.threads.map((threadId) => ({
        id: threadId,
        label: meaningThreadLabel(threadId),
      })),
    },
  }))

  const sharedThreads: ModelSharedThread[] = []
  for (const definition of TAROT_THREAD_DEFINITIONS) {
    const participants = positioned.filter(({ meaning }) =>
      meaning.threads.includes(definition.id as MeaningThread),
    )
    if (participants.length < 2) continue
    sharedThreads.push({
      id: definition.id,
      label: definition.label,
      resonance: definition.resonance,
      participants: participants.map(({ position }) => ({
        positionId: position.id,
        positionName: position.name,
      })),
    })
  }

  const topicCopy = TAROT_READING_COPY.topics[category]
  return {
    promptVersion,
    modelId,
    versions: {
      contentVersion: request.contentVersion,
      engineVersion: request.engineVersion,
      spreadVersion: request.spreadVersion,
    },
    question: {
      category,
      topicTitle: topicCopy.title,
      text: request.question.text,
    },
    spread: {
      id: THREE_CARD_SPREAD.id,
      name: THREE_CARD_SPREAD.name,
      version: THREE_CARD_SPREAD.version,
      positions: THREE_CARD_SPREAD.positions.map((position) => ({
        id: position.id,
        name: position.name,
        instruction: position.instruction,
      })),
    },
    cards,
    sharedThreads,
    baseline,
  }
}

export type { EnhancementPosition }
