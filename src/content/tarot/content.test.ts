import { describe, expect, it } from 'vitest'
import { getAvailableQuestionCategories, resolveMeaningBlock, type TarotCardDefinition } from '@/domain/tarot'
import {
  AVAILABLE_SPREADS,
  TAROT_CARD_DEFINITIONS,
  TAROT_CONTENT_METADATA,
  TAROT_CONTENT_VERSION,
  TAROT_DISCLAIMER,
  TAROT_THREAD_DEFINITIONS,
  THREE_CARD_SPREAD,
  getTarotCardDefinition,
  validateSpreadDefinition,
  validateTarotCardDefinitions,
} from './index'

describe('tarot content registry', () => {
  it('contains a complete and valid 78-card registry', () => {
    expect(TAROT_CARD_DEFINITIONS).toHaveLength(78)
    expect(validateTarotCardDefinitions(TAROT_CARD_DEFINITIONS)).toEqual([])

    expect(
      TAROT_CARD_DEFINITIONS.filter((card) => card.arcana === 'major'),
    ).toHaveLength(22)
    expect(
      TAROT_CARD_DEFINITIONS.filter((card) => card.arcana === 'minor'),
    ).toHaveLength(56)

    for (const suit of ['wands', 'cups', 'swords', 'pentacles'] as const) {
      expect(
        TAROT_CARD_DEFINITIONS.filter(
          (card) => card.arcana === 'minor' && card.suit === suit,
        ),
      ).toHaveLength(14)
    }
    for (const card of TAROT_CARD_DEFINITIONS) {
      expect(card.contentVersion).toBe(TAROT_CONTENT_VERSION)
      expect(card.keywords.length).toBeGreaterThan(0)
      expect(getTarotCardDefinition(card.id)).toBe(card)
      expect(card.upright.threads.every((id) => id.trim().length > 0)).toBe(true)
      expect(card.reversed.threads.every((id) => id.trim().length > 0)).toBe(true)
    }
    expect(TAROT_THREAD_DEFINITIONS).toHaveLength(9)
  })

  it('provides authored topic meanings for every card, orientation and topic', () => {
    const topics = ['career', 'relationship', 'personal-growth', 'decision'] as const
    for (const card of TAROT_CARD_DEFINITIONS) {
      expect(card.domainMeanings.map((meaning) => meaning.category)).toEqual(topics)
      expect(new Set(card.domainMeanings.map((meaning) => meaning.category)).size).toBe(4)
      for (const orientation of ['upright', 'reversed'] as const) {
        const general = resolveMeaningBlock(card, 'general', orientation)
        expect(general).toBe(card[orientation])
        for (const topic of topics) {
          const meaning = resolveMeaningBlock(card, topic, orientation)
          expect(meaning).toBeDefined()
          expect(meaning).not.toBe(general)
          expect(meaning?.core.trim().length).toBeGreaterThan(10)
          expect(meaning?.imbalance.trim().length).toBeGreaterThan(10)
          expect(meaning?.practice.trim().length).toBeGreaterThan(10)
          expect(meaning?.reflectionQuestion).toMatch(/[？?]$/u)
          expect(meaning?.threads.length).toBeGreaterThan(0)
        }
      }
    }
  })

  it('opens all five topics and hides any topic missing a card or direction', () => {
    expect(getAvailableQuestionCategories(TAROT_CARD_DEFINITIONS)).toEqual([
      'general',
      'career',
      'relationship',
      'personal-growth',
      'decision',
    ])
    const incomplete = TAROT_CARD_DEFINITIONS.map((card, index) =>
      index === 0 ? { ...card, domainMeanings: [] } : card,
    )
    expect(getAvailableQuestionCategories(incomplete)).toEqual(['general'])
    expect(getAvailableQuestionCategories([])).toEqual(['general'])
    const missingOneDirection = TAROT_CARD_DEFINITIONS.map((card, index) =>
      index === 77
        ? {
            ...card,
            domainMeanings: card.domainMeanings.map((meaning) =>
              meaning.category === 'decision'
                ? { ...meaning, reversed: { ...meaning.reversed, practice: '  ' } }
                : meaning,
            ),
          }
        : card,
    )
    expect(getAvailableQuestionCategories(missingOneDirection)).not.toContain('decision')
    expect(getAvailableQuestionCategories(missingOneDirection)).toContain('relationship')
  })

  it('rejects empty text, malformed threads and duplicate domain topics', () => {
    const target = TAROT_CARD_DEFINITIONS[0]!
    const withBlankCore = {
      ...target,
      upright: { ...target.upright, core: '   ' },
    }
    expect(validateTarotCardDefinitions([withBlankCore])).toContainEqual(
      expect.objectContaining({ path: 'cards[0].upright.core' }),
    )

    const withBadThread = {
      ...target,
      reversed: {
        ...target.reversed,
        threads: ['not-a-thread', 'clarity', 'clarity'],
      },
    } as unknown as TarotCardDefinition
    const threadIssues = validateTarotCardDefinitions([withBadThread]).map(
      (issue) => issue.path,
    )
    expect(threadIssues).toContain('cards[0].reversed.threads[0]')
    expect(threadIssues).toContain('cards[0].reversed.threads[2]')

    const duplicated = {
      ...target,
      domainMeanings: [
        ...target.domainMeanings,
        ...target.domainMeanings,
      ],
    }
    expect(validateTarotCardDefinitions([duplicated])).toContainEqual(
      expect.objectContaining({ path: 'cards[0].domainMeanings[4].category' }),
    )

    const oldVersion = { ...target, contentVersion: 'tarot-content-v0.1-draft' }
    expect(validateTarotCardDefinitions([oldVersion])).toContainEqual(
      expect.objectContaining({ path: 'cards[0].contentVersion' }),
    )
  })

  it('rejects duplicated authored text across cards, directions and topics', () => {
    const [first, second, ...rest] = TAROT_CARD_DEFINITIONS
    const relationshipCore = first!.domainMeanings.find(
      (meaning) => meaning.category === 'relationship',
    )!.upright.core
    const duplicated = [
      first!,
      {
        ...second!,
        upright: { ...second!.upright, core: `  ${relationshipCore}\n` },
      },
      ...rest,
    ]
    expect(validateTarotCardDefinitions(duplicated)).toContainEqual(
      expect.objectContaining({ path: 'cards[1].upright.core' }),
    )
    const growthPractice = first!.domainMeanings.find(
      (meaning) => meaning.category === 'personal-growth',
    )!.reversed.practice
    const duplicatedTopic = TAROT_CARD_DEFINITIONS.map((card, index) =>
      index === 1
        ? {
            ...card,
            domainMeanings: card.domainMeanings.map((meaning) =>
              meaning.category === 'decision'
                ? {
                    ...meaning,
                    reversed: { ...meaning.reversed, practice: growthPractice },
                  }
                : meaning,
            ),
          }
        : card,
    )
    expect(validateTarotCardDefinitions(duplicatedTopic)).toContainEqual(
      expect.objectContaining({
        path: 'cards[1].domainMeanings[3].reversed.practice',
      }),
    )
  })

  it('rejects placeholder markers and retired fallback templates in meanings', () => {
    const target = TAROT_CARD_DEFINITIONS[0]!
    const withPlaceholder = {
      ...target,
      upright: { ...target.upright, practice: 'TODO 待补充' },
    }
    expect(validateTarotCardDefinitions([withPlaceholder])).toContainEqual(
      expect.objectContaining({ path: 'cards[0].upright.practice' }),
    )
    const withRetiredCopy = {
      ...target,
      reversed: {
        ...target.reversed,
        practice: '可以考虑：记录一个与建议牌位相关的具体观察。',
      },
    }
    expect(validateTarotCardDefinitions([withRetiredCopy])).toContainEqual(
      expect.objectContaining({ path: 'cards[0].reversed.practice' }),
    )
  })
})

describe('tarot content metadata and spread', () => {
  it('exposes new metadata and disclaimer without legacy templates', () => {
    expect(TAROT_CONTENT_METADATA.schemaVersion).toBe('tarot-schema-v1')
    expect(TAROT_CONTENT_METADATA.contentVersion).toBe('tarot-content-v0.3')
    expect(TAROT_CONTENT_METADATA.status).toBe('editorial-draft')
    expect(TAROT_DISCLAIMER).toContain('自我探索')
    expect(TAROT_DISCLAIMER).toContain('不能替代')
  })

  it('registers exactly the horizontal three-card spread', () => {
    expect(AVAILABLE_SPREADS).toEqual([THREE_CARD_SPREAD])
    expect(validateSpreadDefinition(THREE_CARD_SPREAD)).toEqual([])
    expect(THREE_CARD_SPREAD.positions.map((position) => position.id)).toEqual([
      'situation',
      'obstacle',
      'advice',
    ])
    expect(THREE_CARD_SPREAD.revealOrder).toEqual([
      'situation',
      'obstacle',
      'advice',
    ])
    expect(THREE_CARD_SPREAD.cardCount).toBe(3)
    expect(THREE_CARD_SPREAD.layout).toBe('horizontal')
  })
})
