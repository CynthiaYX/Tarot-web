import type { DomainMeaning, TarotCardDefinition } from '@/domain/tarot'
import { TAROT_CONTENT_VERSION } from './metadata'
import type { CardDraft } from './draft'
import { MAJOR_CARDS_01 } from './major-cards-01'
import { MAJOR_CARDS_02 } from './major-cards-02'
import { MAJOR_CARDS_03 } from './major-cards-03'
import { WANDS_CARDS } from './minor-wands-cards'
import { CUPS_CARDS } from './minor-cups-cards'
import { SWORDS_CARDS } from './minor-swords-cards'
import { PENTACLES_CARDS } from './minor-pentacles-cards'
import { RELATIONSHIP_MEANINGS } from './meanings/relationship'
import { PERSONAL_GROWTH_MEANINGS } from './meanings/personal-growth'
import { DECISION_MEANINGS } from './meanings/decision'

function createCard(draft: CardDraft): TarotCardDefinition {
  return {
    ...draft,
    domainMeanings: [
      draft.career,
      RELATIONSHIP_MEANINGS[draft.id],
      PERSONAL_GROWTH_MEANINGS[draft.id],
      DECISION_MEANINGS[draft.id],
    ].filter((meaning): meaning is DomainMeaning => meaning !== undefined),
    contentVersion: TAROT_CONTENT_VERSION,
  }
}

/** 离线人工编辑牌义；没有等级模板或运行时语义扩写。 */
export const TAROT_CARD_DEFINITIONS: readonly TarotCardDefinition[] = [
  ...MAJOR_CARDS_01,
  ...MAJOR_CARDS_02,
  ...MAJOR_CARDS_03,
  ...WANDS_CARDS,
  ...CUPS_CARDS,
  ...SWORDS_CARDS,
  ...PENTACLES_CARDS,
].map(createCard)

export function getTarotCardDefinition(
  cardId: string,
): TarotCardDefinition | undefined {
  return TAROT_CARD_DEFINITIONS.find((card) => card.id === cardId)
}
