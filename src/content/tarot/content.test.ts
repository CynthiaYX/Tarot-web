import { describe, expect, it } from 'vitest'
import { resolveMeaningBlock } from '@/domain/tarot'
import {
  AVAILABLE_SPREADS,
  TAROT_CARD_DEFINITIONS,
  TAROT_CONTENT_METADATA,
  TAROT_DISCLAIMER,
  TAROT_READING_TEMPLATES,
  THREE_CARD_SPREAD,
  getTarotCardDefinition,
  validateSpreadDefinition,
  validateTarotCardDefinitions,
} from './index'

const QUESTION_CATEGORIES = [
  'relationship',
  'career',
  'personal-growth',
  'decision',
  'general',
] as const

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
  })

  it('provides non-empty base meanings and stable lookup by card ID', () => {
    for (const card of TAROT_CARD_DEFINITIONS) {
      expect(card.name.trim()).not.toBe('')
      expect(card.imageKey.trim()).not.toBe('')
      expect(card.keywords.length).toBeGreaterThan(0)
      expect(card.tags.length).toBeGreaterThan(0)
      expect(card.upright.core.trim()).not.toBe('')
      expect(card.reversed.core.trim()).not.toBe('')
      expect(getTarotCardDefinition(card.id)).toBe(card)
    }
    expect(getTarotCardDefinition('missing-card')).toBeUndefined()
  })

  it('uses a domain meaning when present and falls back to base meaning otherwise', () => {
    const fool = getTarotCardDefinition('major-00-the-fool')
    const magician = getTarotCardDefinition('major-01-the-magician')

    expect(fool).toBeDefined()
    expect(magician).toBeDefined()
    if (!fool || !magician) return

    expect(resolveMeaningBlock(fool, 'relationship', 'upright')).not.toBe(
      fool.upright,
    )
    expect(resolveMeaningBlock(fool, 'relationship', 'reversed')).not.toBe(
      fool.reversed,
    )

    for (const category of QUESTION_CATEGORIES) {
      expect(resolveMeaningBlock(magician, category, 'upright')).toBe(
        magician.upright,
      )
      expect(resolveMeaningBlock(magician, category, 'reversed')).toBe(
        magician.reversed,
      )
    }
  })
})

describe('tarot content metadata and spread', () => {
  it('exposes draft metadata, disclaimer, and controlled templates', () => {
    expect(TAROT_CONTENT_METADATA.schemaVersion).toBe('tarot-schema-v1')
    expect(TAROT_CONTENT_METADATA.contentVersion).toBe(
      'tarot-content-v0.1-draft',
    )
    expect(TAROT_CONTENT_METADATA.status).toBe('draft-unreviewed')
    expect(TAROT_DISCLAIMER).toContain('自我探索')
    expect(TAROT_DISCLAIMER).toContain('不能替代')

    expect(TAROT_READING_TEMPLATES).toHaveLength(6)
    for (const template of TAROT_READING_TEMPLATES) {
      expect(template.id).toBeTruthy()
      expect(template.version).toBeTruthy()
      expect(template.slots.length).toBeGreaterThan(0)
      expect(template.template).not.toContain('```')
    }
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
