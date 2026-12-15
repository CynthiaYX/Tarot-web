import type {
  MeaningBlock,
  Orientation,
  QuestionCategory,
  TarotCardDefinition,
  TopicCategory,
} from './types'

/**
 * 读取已经撰写的牌义，不用通用牌义冒充主题牌义，也不在运行时扩写。
 */
export function resolveMeaningBlock(
  card: TarotCardDefinition,
  category: QuestionCategory,
  orientation: Orientation,
): MeaningBlock | undefined {
  if (category === 'general') return card[orientation]
  return card.domainMeanings.find((meaning) => meaning.category === category)?.[
    orientation
  ]
}

/** 只有每张牌都具备某主题的正逆位核心、失度、实践和反思时才可开放。 */
export function getAvailableQuestionCategories(
  cards: readonly TarotCardDefinition[],
): readonly QuestionCategory[] {
  const topics: readonly TopicCategory[] = [
    'career',
    'relationship',
    'personal-growth',
    'decision',
  ]
  return [
    'general',
    ...topics.filter((category) =>
      cards.length > 0 &&
      cards.every((card) => {
        const meaning = card.domainMeanings.find(
          (item) => item.category === category,
        )
        return [meaning?.upright, meaning?.reversed].every(
          (block) =>
            block !== undefined &&
            [
              block.core,
              block.imbalance,
              block.practice,
              block.reflectionQuestion,
            ].every((text) => text.trim().length > 0),
        )
      }),
    ),
  ]
}
