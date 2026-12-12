import type { CardId } from './types'

export interface RandomSource {
  nextUint32(): number
  nextBoolean(): boolean
}

export type RandomSourceErrorCode =
  | 'INVALID_SEED'
  | 'INVALID_BOUND'
  | 'INVALID_RANDOM_VALUE'
  | 'INVALID_DECK'
  | 'INVALID_CUT_INDEX'

export class RandomSourceError extends Error {
  readonly code: RandomSourceErrorCode

  constructor(code: RandomSourceErrorCode, message: string) {
    super(message)
    this.name = 'RandomSourceError'
    this.code = code
  }
}

const UINT32_SPACE = 0x100000000
const ZERO_SEED_FALLBACK = 0x6d2b79f5

function assertUint32(value: number): number {
  if (!Number.isInteger(value) || value < 0 || value >= UINT32_SPACE) {
    throw new RandomSourceError(
      'INVALID_RANDOM_VALUE',
      '随机源必须返回 0 至 2^32 - 1 的无符号整数',
    )
  }
  return value
}

export class SeededRandomSource implements RandomSource {
  private state: number

  constructor(seed: number) {
    if (!Number.isInteger(seed) || seed < 0 || seed >= UINT32_SPACE) {
      throw new RandomSourceError(
        'INVALID_SEED',
        '固定种子必须是 0 至 2^32 - 1 的整数',
      )
    }
    this.state = (seed >>> 0) || ZERO_SEED_FALLBACK
  }

  nextUint32(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0
    let value = this.state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return (value ^ (value >>> 14)) >>> 0
  }

  nextBoolean(): boolean {
    return (this.nextUint32() & 1) === 1
  }
}

export function randomInt(
  maxExclusive: number,
  randomSource: RandomSource,
): number {
  if (
    !Number.isInteger(maxExclusive) ||
    maxExclusive <= 0 ||
    maxExclusive > UINT32_SPACE
  ) {
    throw new RandomSourceError(
      'INVALID_BOUND',
      '随机索引上界必须是 1 至 2^32 的整数',
    )
  }

  const limit = Math.floor(UINT32_SPACE / maxExclusive) * maxExclusive
  let value = assertUint32(randomSource.nextUint32())
  while (value >= limit) {
    value = assertUint32(randomSource.nextUint32())
  }
  return value % maxExclusive
}

function assertUniqueDeck(cardIds: readonly CardId[]): void {
  if (cardIds.length === 0) {
    throw new RandomSourceError('INVALID_DECK', '牌组不能是空数组')
  }

  if (
    cardIds.some(
      (cardId) => typeof cardId !== 'string' || cardId.trim().length === 0,
    )
  ) {
    throw new RandomSourceError('INVALID_DECK', '牌组不能包含空卡牌 ID')
  }

  if (new Set(cardIds).size !== cardIds.length) {
    throw new RandomSourceError('INVALID_DECK', '牌组不能包含重复卡牌 ID')
  }
}

export function shuffleDeck(
  cardIds: readonly CardId[],
  randomSource: RandomSource,
): readonly CardId[] {
  assertUniqueDeck(cardIds)
  const shuffled = [...cardIds]

  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swapIndex = randomInt(index + 1, randomSource)
    // index 由循环条件 `> 0` 保证在界内，swapIndex 由 `randomInt(index + 1, …)`
    // 保证落在 [0, index]；此处的断言不掩盖越界，只是告知 TS 这一点。
    const currentCard = shuffled[index] as CardId
    shuffled[index] = shuffled[swapIndex] as CardId
    shuffled[swapIndex] = currentCard
  }

  return shuffled
}

export function rotateDeck(
  deckOrder: readonly CardId[],
  cutIndex: number,
): readonly CardId[] {
  if (
    deckOrder.length === 0 ||
    !Number.isInteger(cutIndex) ||
    cutIndex <= 0 ||
    cutIndex >= deckOrder.length
  ) {
    throw new RandomSourceError(
      'INVALID_CUT_INDEX',
      '切点必须是牌组内部的正整数索引',
    )
  }

  return [...deckOrder.slice(cutIndex), ...deckOrder.slice(0, cutIndex)]
}
