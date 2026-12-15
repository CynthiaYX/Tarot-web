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

  it('provides authored career meanings for every card and keeps general separate', () => {
    for (const card of TAROT_CARD_DEFINITIONS) {
      expect(card.domainMeanings.map((meaning) => meaning.category)).toEqual([
        'career',
      ])
      for (const orientation of ['upright', 'reversed'] as const) {
        const general = resolveMeaningBlock(card, 'general', orientation)
        const career = resolveMeaningBlock(card, 'career', orientation)
        expect(general).toBe(card[orientation])
        expect(career).toBeDefined()
        expect(career).not.toBe(general)
        for (const meaning of [general, career]) {
          expect(meaning).toBeDefined()
          expect(meaning?.core.trim().length).toBeGreaterThan(10)
          expect(meaning?.imbalance.trim().length).toBeGreaterThan(10)
          expect(meaning?.practice.trim().length).toBeGreaterThan(10)
          expect(meaning?.reflectionQuestion).toMatch(/[？?]$/u)
          expect(meaning?.threads.length).toBeGreaterThan(0)
        }
      }
      expect(resolveMeaningBlock(card, 'relationship', 'upright')).toBeUndefined()
      expect(resolveMeaningBlock(card, 'personal-growth', 'reversed')).toBeUndefined()
      expect(resolveMeaningBlock(card, 'decision', 'upright')).toBeUndefined()
    }
  })

  it('opens only fully covered topics', () => {
    expect(getAvailableQuestionCategories(TAROT_CARD_DEFINITIONS)).toEqual([
      'general',
      'career',
    ])
    const incomplete = TAROT_CARD_DEFINITIONS.map((card, index) =>
      index === 0 ? { ...card, domainMeanings: [] } : card,
    )
    expect(getAvailableQuestionCategories(incomplete)).toEqual(['general'])
    expect(getAvailableQuestionCategories([])).toEqual(['general'])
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
      expect.objectContaining({ path: 'cards[0].domainMeanings[1].category' }),
    )

    const oldVersion = { ...target, contentVersion: 'tarot-content-v0.1-draft' }
    expect(validateTarotCardDefinitions([oldVersion])).toContainEqual(
      expect.objectContaining({ path: 'cards[0].contentVersion' }),
    )
  })

  it('rejects duplicated authored text across cards and directions', () => {
    const [first, second, ...rest] = TAROT_CARD_DEFINITIONS
    const careerCore = first!.domainMeanings[0]!.upright.core
    const duplicated = [
      first!,
      {
        ...second!,
        reversed: { ...second!.reversed, core: `  ${careerCore}\n` },
      },
      ...rest,
    ]
    expect(validateTarotCardDefinitions(duplicated)).toContainEqual(
      expect.objectContaining({ path: 'cards[1].reversed.core' }),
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
    expect(TAROT_CONTENT_METADATA.contentVersion).toBe('tarot-content-v0.2')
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
