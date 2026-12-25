import { TAROT_CARD_DEFINITIONS, THREE_CARD_SPREAD } from '@/content/tarot'
import { resolveMeaningBlock } from '@/domain/tarot/meaning'
import type { CardId, Orientation, ReadingSession } from '@/domain/tarot/types'

export interface LocalReadingFact {
  readonly positionId: string
  readonly positionName: string
  readonly cardId: CardId
  readonly cardName: string
  readonly orientation: Orientation
  readonly keywords: readonly string[]
  readonly core: string
  readonly imbalance: string
  readonly practice: string
  readonly reflectionQuestion: string
}

/** 仅投影已验证牌局与静态牌义库，不生成综合、行动建议或反思文本。 */
export function buildLocalReadingFacts(
  session: ReadingSession | null,
): readonly LocalReadingFact[] {
  if (!session || session.phase !== 'completed') return []
  return THREE_CARD_SPREAD.positions.flatMap((position) => {
    const fact = session.drawnCards.find((card) => card.positionId === position.id)
    const card = TAROT_CARD_DEFINITIONS.find((entry) => entry.id === fact?.cardId)
    if (!fact || !card) return []
    const meaning =
      resolveMeaningBlock(card, session.question.category, fact.orientation) ??
      card[fact.orientation]
    return [{
      positionId: position.id,
      positionName: position.name,
      cardId: card.id,
      cardName: card.name,
      orientation: fact.orientation,
      keywords: [...card.keywords],
      core: meaning.core,
      imbalance: meaning.imbalance,
      practice: meaning.practice,
      reflectionQuestion: meaning.reflectionQuestion,
    }]
  })
}
