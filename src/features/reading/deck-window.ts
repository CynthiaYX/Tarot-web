import type { CardId } from '@/domain/tarot'

export const DECK_WINDOW_BUFFER = 8 as const

export interface DeckWindowItem {
  readonly deckIndex: number
  readonly cardId: CardId
  readonly locked: boolean
}

export function createDeckWindow(
  deckOrder: readonly CardId[],
  centerIndex: number,
  lockedDeckIndexes: readonly number[],
): readonly DeckWindowItem[] {
  if (deckOrder.length === 0) return []

  const safeCenter = Math.min(
    Math.max(Number.isInteger(centerIndex) ? centerIndex : 0, 0),
    deckOrder.length - 1,
  )
  const start = Math.max(0, safeCenter - DECK_WINDOW_BUFFER)
  const end = Math.min(
    deckOrder.length - 1,
    safeCenter + DECK_WINDOW_BUFFER,
  )
  const locked = new Set(lockedDeckIndexes)

  return deckOrder.slice(start, end + 1).map((cardId, offset) => ({
    deckIndex: start + offset,
    cardId,
    locked: locked.has(start + offset),
  }))
}

