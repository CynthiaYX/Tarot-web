import { describe, expect, it } from 'vitest'
import {
  RandomSourceError,
  SeededRandomSource,
  randomInt,
  rotateDeck,
  shuffleDeck,
  type RandomSource,
} from './index'

class SequenceRandomSource implements RandomSource {
  calls = 0

  constructor(private readonly values: readonly number[]) {}

  nextUint32(): number {
    const value = this.values[
      Math.min(this.calls, this.values.length - 1)
    ] as number
    this.calls += 1
    return value
  }

  nextBoolean(): boolean {
    return (this.nextUint32() & 1) === 1
  }
}

describe('tarot random domain functions', () => {
  it('reproduces the same uint32 sequence and shuffle for a fixed seed', () => {
    const first = new SeededRandomSource(20260827)
    const second = new SeededRandomSource(20260827)
    const firstSequence = Array.from({ length: 5 }, () => first.nextUint32())
    const secondSequence = Array.from({ length: 5 }, () => second.nextUint32())
    const cardIds = ['a', 'b', 'c', 'd', 'e', 'f']

    expect(firstSequence).toEqual(secondSequence)
    expect(shuffleDeck(cardIds, new SeededRandomSource(20260827))).toEqual(
      shuffleDeck(cardIds, new SeededRandomSource(20260827)),
    )
    expect(firstSequence.every((value) => value >= 0 && value < 0x100000000)).toBe(
      true,
    )
    expect(new SeededRandomSource(0).nextUint32()).not.toBe(0)
  })

  it('uses rejection sampling and validates its random bounds', () => {
    const random = new SequenceRandomSource([0xffffffff, 5])

    expect(randomInt(3, random)).toBe(2)
    expect(random.calls).toBe(2)
    expect(() => randomInt(0, random)).toThrow(RandomSourceError)
    expect(() => randomInt(0x100000001, random)).toThrow(RandomSourceError)
    expect(() => new SeededRandomSource(-1)).toThrow(RandomSourceError)
  })

  it('does not mutate the input deck and rejects invalid decks', () => {
    const cardIds = ['a', 'b', 'c', 'd']
    const original = [...cardIds]
    const shuffled = shuffleDeck(cardIds, new SeededRandomSource(7))

    expect(cardIds).toEqual(original)
    expect(new Set(shuffled)).toEqual(new Set(cardIds))
    expect(() => shuffleDeck([], new SeededRandomSource(7))).toThrow(
      RandomSourceError,
    )
    expect(() => shuffleDeck(['a', 'a'], new SeededRandomSource(7))).toThrow(
      RandomSourceError,
    )
  })

  it('rotates a deck at legal internal cut points', () => {
    const deck = ['a', 'b', 'c', 'd']

    expect(rotateDeck(deck, 1)).toEqual(['b', 'c', 'd', 'a'])
    expect(rotateDeck(deck, 3)).toEqual(['d', 'a', 'b', 'c'])
    expect(deck).toEqual(['a', 'b', 'c', 'd'])
    expect(() => rotateDeck(deck, 0)).toThrow(RandomSourceError)
    expect(() => rotateDeck(deck, -1)).toThrow(RandomSourceError)
    expect(() => rotateDeck(deck, 4)).toThrow(RandomSourceError)
    expect(() => rotateDeck(deck, 1.5)).toThrow(RandomSourceError)
  })
})
