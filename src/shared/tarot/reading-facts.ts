import type {
  CardReading,
  DrawnCard,
  QuestionCategory,
  SpreadDefinition,
  TarotCardDefinition,
} from '@/domain/tarot'
import { getAvailableQuestionCategories } from '../../domain/tarot/meaning'

/**
 * 服务端未来只接收、本地在完整校验后只投影这三个事实。
 * deckIndex / drawOrder 属于浏览器牌局，不进入共享解读契约。
 */
export type ReadingFact = Pick<DrawnCard, 'positionId' | 'cardId' | 'orientation'>

export const READING_FACT_KEYS = ['positionId', 'cardId', 'orientation'] as const

export interface ReadingFactsValidationOptions {
  readonly cards: readonly TarotCardDefinition[]
  readonly spread: SpreadDefinition
  readonly category: QuestionCategory
  readonly contentVersion: string
}

export type ReadingFactsValidationResult =
  | { readonly ok: true; readonly facts: readonly ReadingFact[] }
  | {
      readonly ok: false
      readonly code: 'INVALID_INPUT' | 'CONTENT_NOT_FOUND'
      readonly message: string
    }

type UnknownRecord = Record<string, unknown>

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function hasExactKeys(
  value: UnknownRecord,
  requiredKeys: readonly string[],
): boolean {
  const allowed = new Set(requiredKeys)
  const keys = Object.keys(value)
  return (
    keys.length === allowed.size &&
    keys.every((key) => allowed.has(key)) &&
    requiredKeys.every((key) => Object.prototype.hasOwnProperty.call(value, key))
  )
}

function invalid(message: string): ReadingFactsValidationResult {
  return { ok: false, code: 'INVALID_INPUT', message }
}

function missingContent(message: string): ReadingFactsValidationResult {
  return { ok: false, code: 'CONTENT_NOT_FOUND', message }
}

/**
 * 只验证服务端生成所需的最小事实。不读取、不补齐、不声称验证随机索引或抽牌顺序。
 * 接受乱序数组；牌位覆盖按集合检查，排序交给纯基准函数。
 */
export function validateReadingFacts(
  value: unknown,
  options: ReadingFactsValidationOptions,
): ReadingFactsValidationResult {
  const { cards, spread, category, contentVersion } = options
  if (
    !Array.isArray(value) ||
    !Array.isArray(spread.positions) ||
    spread.positions.length === 0 ||
    value.length !== spread.positions.length ||
    spread.cardCount !== value.length
  ) {
    return invalid('解读事实必须完整覆盖牌阵牌位')
  }

  const cardIds = new Set<string>()
  const positionIds = new Set<string>()
  const facts: ReadingFact[] = []
  for (const entry of value) {
    if (
      !isRecord(entry) ||
      !hasExactKeys(entry, READING_FACT_KEYS) ||
      !isNonEmptyString(entry.positionId) ||
      !isNonEmptyString(entry.cardId) ||
      !['upright', 'reversed'].includes(entry.orientation as string)
    ) {
      return invalid('解读事实字段无效')
    }
    if (
      cardIds.has(entry.cardId) ||
      positionIds.has(entry.positionId) ||
      !spread.positions.some((position) => position.id === entry.positionId)
    ) {
      return invalid('解读事实包含重复或无效的牌位')
    }
    cardIds.add(entry.cardId)
    positionIds.add(entry.positionId)
    facts.push({
      positionId: entry.positionId,
      cardId: entry.cardId,
      orientation: entry.orientation as ReadingFact['orientation'],
    })
  }
  if (
    spread.positions.some((position) => !positionIds.has(position.id))
  ) {
    return invalid('解读事实必须完整覆盖牌阵牌位')
  }

  const cardsById = new Map(cards.map((card) => [card.id, card]))
  for (const fact of facts) {
    const card = cardsById.get(fact.cardId)
    if (!card || card.contentVersion !== contentVersion) {
      return missingContent('抽牌对应的牌义内容不存在')
    }
  }

  const available = getAvailableQuestionCategories(cards).includes(category)
  if (!available) {
    return missingContent('当前主题的牌义内容尚未完整开放')
  }

  return { ok: true, facts }
}

export type ReadingResultFactsValidation =
  | { readonly ok: true }
  | {
      readonly ok: false
      readonly message: string
    }

/**
 * 从完整持久结果校验与未来合并校验共用的牌面事实核对。
 * 比较牌 ID、方向和牌位，并拒绝重复或缺失的牌位/牌 ID。
 */
export function validateReadingResultFacts(
  cards: readonly Pick<CardReading, 'positionId' | 'cardId' | 'orientation'>[] | unknown,
  facts: readonly ReadingFact[],
  spread: SpreadDefinition,
): ReadingResultFactsValidation {
  if (
    !Array.isArray(cards) ||
    cards.length !== spread.positions.length ||
    facts.length !== spread.positions.length
  ) {
    return { ok: false, message: '解牌结果没有完整覆盖三张牌的牌位' }
  }

  const seenPositions = new Set<string>()
  const seenCardIds = new Set<string>()
  for (const reading of cards) {
    if (
      !isRecord(reading) ||
      !isNonEmptyString(reading.positionId) ||
      !isNonEmptyString(reading.cardId) ||
      !['upright', 'reversed'].includes(reading.orientation as string)
    ) {
      return { ok: false, message: '解牌结果与已抽牌事实不一致' }
    }
    const positionId = reading.positionId
    const fact = facts.find((entry) => entry.positionId === positionId)
    const expectedPosition = spread.positions.find(
      (position) => position.id === positionId,
    )
    if (
      !fact ||
      !expectedPosition ||
      fact.cardId !== reading.cardId ||
      fact.orientation !== reading.orientation ||
      seenPositions.has(positionId) ||
      seenCardIds.has(reading.cardId)
    ) {
      return { ok: false, message: '解牌结果与已抽牌事实不一致' }
    }
    seenPositions.add(positionId)
    seenCardIds.add(reading.cardId)
  }

  if (
    spread.positions.some((position) => !seenPositions.has(position.id))
  ) {
    return { ok: false, message: '解牌结果没有完整覆盖三张牌的牌位' }
  }
  return { ok: true }
}

