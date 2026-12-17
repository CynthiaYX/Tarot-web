import { describe, expect, it } from 'vitest'
import {
  resolveMeaningBlock,
  type DrawnCard,
  type Orientation,
  type QuestionCategory,
  type ReadingResult,
} from '@/domain/tarot'
import {
  TAROT_CARD_DEFINITIONS,
  TAROT_READING_COPY,
  THREE_CARD_SPREAD,
} from '@/content/tarot'
import { RuleInterpretationProvider } from './rule-interpretation'

const ALL_QUESTIONS_ARE_SAFE = '我可以怎样观察此刻，并选择下一步？'

function drawn(
  cardIds: readonly [string, string, string],
  orientations: readonly [Orientation, Orientation, Orientation] = [
    'upright',
    'upright',
    'upright',
  ],
): readonly DrawnCard[] {
  return cardIds.map((cardId, index) => ({
    cardId,
    orientation: orientations[index]!,
    deckIndex: index + 7,
    drawOrder: index + 1,
    positionId: THREE_CARD_SPREAD.positions[index]!.id,
  }))
}

function interpret(
  drawnCards: readonly DrawnCard[],
  text = ALL_QUESTIONS_ARE_SAFE,
  category: QuestionCategory = 'general',
): ReadingResult {
  return new RuleInterpretationProvider().interpret({
    question: { category, text },
    spread: THREE_CARD_SPREAD,
    drawnCards,
  })
}

function withoutSummary(result: ReadingResult): Omit<ReadingResult, 'summary'> {
  const { summary, ...rest } = result
  void summary
  return rest
}

/** 从真实牌义的当前主题与方向读取线索，不把测试标题当成分类依据。 */
function sharedEdges(
  cardIds: readonly [string, string, string],
  orientations: readonly [Orientation, Orientation, Orientation],
  category: QuestionCategory = 'general',
): readonly [boolean, boolean, boolean] {
  const cards = cardIds.map((cardId) => {
    const card = TAROT_CARD_DEFINITIONS.find((candidate) => candidate.id === cardId)
    if (!card) throw new Error(`missing fixture card: ${cardId}`)
    return card
  })
  const threadSets = cards.map((card, index) => {
    const meaning = resolveMeaningBlock(card, category, orientations[index]!)
    if (!meaning) throw new Error(`missing fixture meaning: ${card.id}`)
    expect(meaning.threads.length).toBeGreaterThan(0)
    return new Set(meaning.threads)
  })
  const shares = (first: number, second: number): boolean =>
    [...threadSets[first]!].some((thread) => threadSets[second]!.has(thread))
  return [shares(0, 1), shares(0, 2), shares(1, 2)]
}

describe('规则解读回归基线（01）', () => {
  it('同牌双问仅摘要不同，重复调用逐字段一致', () => {
    const cards = drawn(
      ['major-00-the-fool', 'major-02-the-high-priestess', 'major-03-the-empress'],
      ['upright', 'upright', 'reversed'],
    )
    const first = interpret(cards, '我该怎样向主管争取更多反馈？', 'career')
    const second = interpret(cards, '我该如何适应第一次带团队？', 'career')

    expect(first).toMatchSnapshot('同牌双问-A')
    expect(second).toMatchSnapshot('同牌双问-B')
    expect(first.summary).not.toBe(second.summary)
    expect(withoutSummary(first)).toEqual(withoutSummary(second))
    expect(interpret(cards, '我该怎样向主管争取更多反馈？', 'career')).toEqual(first)
  })

  it.each<{
    label: string
    cardIds: readonly [string, string, string]
    orientations: readonly [Orientation, Orientation, Orientation]
    edges: readonly [boolean, boolean, boolean]
  }>([
    {
      label: '无共享线索',
      cardIds: ['major-00-the-fool', 'major-04-the-emperor', 'major-16-the-tower'],
      orientations: ['upright', 'upright', 'upright'],
      edges: [false, false, false],
    },
    {
      label: '仅一对共享线索',
      cardIds: ['major-00-the-fool', 'major-01-the-magician', 'major-04-the-emperor'],
      orientations: ['upright', 'upright', 'upright'],
      edges: [true, false, false],
    },
    {
      label: '三牌均参与关联',
      cardIds: ['major-00-the-fool', 'major-01-the-magician', 'major-02-the-high-priestess'],
      orientations: ['upright', 'upright', 'upright'],
      edges: [true, true, true],
    },
  ])('固定$label的真实牌义与完整基准', ({ label, cardIds, orientations, edges }) => {
    expect(sharedEdges(cardIds, orientations)).toEqual(edges)
    const result = interpret(drawn(cardIds, orientations))
    if (edges.every((edge) => !edge)) {
      expect(result.synthesis).toContain(TAROT_READING_COPY.noSharedThread)
    } else {
      expect(result.synthesis).not.toContain(TAROT_READING_COPY.noSharedThread)
    }
    expect(result).toMatchSnapshot(label)
  })

  it('固定全逆位牌面，并按牌位对齐乱序输入', () => {
    const cardIds = [
      'major-00-the-fool',
      'major-01-the-magician',
      'major-02-the-high-priestess',
    ] as const
    const orientations = ['reversed', 'reversed', 'reversed'] as const
    expect(sharedEdges(cardIds, orientations)).toEqual([true, true, true])
    const cards = drawn(cardIds, orientations)
    const canonical = interpret(cards)
    expect(canonical).toMatchSnapshot('全逆位')

    const shuffled = [cards[2]!, cards[0]!, cards[1]!]
    const before = structuredClone(shuffled)
    const reordered = interpret(shuffled)
    expect(reordered).toEqual(canonical)
    expect(shuffled).toEqual(before)
    expect(reordered.cards.map((card) => card.positionId)).toEqual([
      'situation',
      'obstacle',
      'advice',
    ])
  })

  it.each<QuestionCategory>([
    'general',
    'career',
    'relationship',
    'personal-growth',
    'decision',
  ])('保留%s主题的完整规则对象', (category) => {
    const result = interpret(
      drawn(
        ['major-03-the-empress', 'minor-wands-queen', 'major-17-the-star'],
        ['reversed', 'reversed', 'upright'],
      ),
      ALL_QUESTIONS_ARE_SAFE,
      category,
    )
    expect(result).toMatchSnapshot(`主题-${category}`)
  })
})
