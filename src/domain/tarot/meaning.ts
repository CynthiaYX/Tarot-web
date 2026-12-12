import type {
  Orientation,
  QuestionCategory,
  MeaningBlock,
  TarotCardDefinition,
} from './types'

export function resolveMeaningBlock(
  card: TarotCardDefinition,
  category: QuestionCategory,
  orientation: Orientation,
): MeaningBlock {
  const domainMeaning = card.domainMeanings.find(
    (meaning) => meaning.category === category,
  )

  return domainMeaning?.[orientation] ?? card[orientation]
}
