import { describe, expect, it } from 'vitest'
import type { CardId } from '@/domain/tarot'
import { TAROT_CARD_DEFINITIONS } from './cards'
import {
  CARD_FACE_FRAMINGS,
  DEFAULT_CARD_FACE_FRAMING,
  getCardFaceFraming,
} from './card-face-framing'

describe('card face framing calibration', () => {
  it('provides a finite tightened framing entry for each of the 78 cards', () => {
    const cardIds = TAROT_CARD_DEFINITIONS.map((card) => card.id)

    expect(Object.keys(CARD_FACE_FRAMINGS)).toHaveLength(78)
    expect(new Set(Object.keys(CARD_FACE_FRAMINGS))).toEqual(new Set(cardIds))

    for (const cardId of cardIds) {
      const framing = getCardFaceFraming(cardId)
      expect(framing).toBe(CARD_FACE_FRAMINGS[cardId])
      expect(Number.isFinite(framing.scale)).toBe(true)
      expect(framing.scale).toBeGreaterThan(1)
      expect(framing.scale).toBeLessThan(1.1)
      expect(Number.isFinite(framing.x)).toBe(true)
      expect(Math.abs(framing.x)).toBeLessThan(4)
      expect(Number.isFinite(framing.y)).toBe(true)
      expect(Math.abs(framing.y)).toBeLessThan(4)
    }
  })

  it('falls back to the neutral framing for an unknown asset key', () => {
    expect(DEFAULT_CARD_FACE_FRAMING).toEqual({ scale: 1, x: 0, y: 0 })
    expect(getCardFaceFraming('not-a-card' as CardId)).toBe(DEFAULT_CARD_FACE_FRAMING)
  })
})
