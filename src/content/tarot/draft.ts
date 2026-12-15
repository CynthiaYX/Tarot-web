import type {
  DomainMeaning,
  MeaningBlock,
  MeaningThread,
  TopicCategory,
} from '@/domain/tarot'

/** 牌义条目的作者输入；核心句按正逆位分别编写。 */
export interface MeaningDraft {
  readonly core: string
  readonly imbalance: string
  readonly practice: string
  readonly reflectionQuestion: string
  readonly threads: readonly MeaningThread[]
}

export interface CardDraft {
  readonly id: string
  readonly name: string
  readonly arcana: 'major' | 'minor'
  readonly suit: 'wands' | 'cups' | 'swords' | 'pentacles' | null
  readonly rank: string | number | null
  readonly imageKey: string
  readonly keywords: readonly string[]
  readonly upright: MeaningDraft
  readonly reversed: MeaningDraft
  readonly career?: DomainMeaning
}

export function block(draft: MeaningDraft): MeaningBlock {
  return draft
}

export function career(upright: MeaningDraft, reversed: MeaningDraft): DomainMeaning {
  return domainMeaning('career', upright, reversed)
}

export function domainMeaning(
  category: TopicCategory,
  upright: MeaningDraft,
  reversed: MeaningDraft,
): DomainMeaning {
  return { category, upright: block(upright), reversed: block(reversed) }
}
