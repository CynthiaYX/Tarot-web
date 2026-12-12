import { describe, expect, it } from 'vitest'
import { createDeckWindow, DECK_WINDOW_BUFFER } from './deck-window'

const DECK = Array.from({ length: 78 }, (_, index) => `card-${index}`)

describe('createDeckWindow', () => {
  it('keeps every returned item mapped to its real deck index and card id', () => {
    const items = createDeckWindow(DECK, 40, [39, 41])

    expect(items).toHaveLength(DECK_WINDOW_BUFFER * 2 + 1)
    expect(items[0]).toEqual({ deckIndex: 32, cardId: 'card-32', locked: false })
    expect(items.find((item) => item.deckIndex === 39)?.locked).toBe(true)
    expect(items.find((item) => item.deckIndex === 41)?.locked).toBe(true)
    expect(items.every((item) => item.cardId === DECK[item.deckIndex])).toBe(true)
  })

  it('clamps the center and never returns indexes outside the 78-card deck', () => {
    const start = createDeckWindow(DECK, -20, [])
    const end = createDeckWindow(DECK, 100, [77])

    expect(start[0]?.deckIndex).toBe(0)
    expect(start.at(-1)?.deckIndex).toBe(DECK_WINDOW_BUFFER)
    expect(end[0]?.deckIndex).toBe(DECK.length - DECK_WINDOW_BUFFER - 1)
    expect(end.at(-1)?.deckIndex).toBe(77)
  })

  it('preserves lock identity when the visual center moves', () => {
    const locked = [0, 17, 44, 77]
    const centers = [0, 20, 50, 77]

    for (const center of centers) {
      const items = createDeckWindow(DECK, center, locked)
      expect(
        items.filter((item) => locked.includes(item.deckIndex)).every((item) => item.locked),
      ).toBe(true)
      expect(items.every((item) => item.cardId === DECK[item.deckIndex])).toBe(true)
    }
  })
})
