import type {
  CardId,
  CardReading,
  DrawnCard,
  Orientation,
  ReadingResult,
  SpreadDefinition,
  SpreadPositionId,
} from './types'

export interface ReadingResultValidationContext {
  readonly spread: SpreadDefinition
  readonly drawnCards: readonly DrawnCard[]
  readonly schemaVersion: string
  readonly contentVersion: string
  readonly engineVersion: string
  readonly disclaimer?: string
  readonly expectedSource?: 'rules'
}

export type ReadingResultValidationReason =
  | 'invalid-shape'
  | 'invalid-version'
  | 'invalid-facts'

export class ReadingResultValidationError extends Error {
  readonly reason: ReadingResultValidationReason

  constructor(reason: ReadingResultValidationReason, message: string) {
    super(message)
    this.name = 'ReadingResultValidationError'
    this.reason = reason
  }
}

type UnknownRecord = Record<string, unknown>

const CARD_READING_KEYS = [
  'positionId',
  'positionName',
  'cardId',
  'cardName',
  'orientation',
  'keywords',
  'interpretation',
] as const

const VERSION_METADATA_KEYS = [
  'schemaVersion',
  'contentVersion',
  'engineVersion',
] as const

const VERSION_METADATA_OPTIONAL_KEYS = ['promptVersion', 'modelId'] as const

const RESULT_KEYS = [
  'source',
  'title',
  'summary',
  'cards',
  'synthesis',
  'actions',
  'cautions',
  'reflectionQuestions',
  'disclaimer',
  'versionMetadata',
] as const

const ORIENTATIONS: readonly Orientation[] = ['upright', 'reversed']

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function isStringArray(value: unknown, allowEmpty = true): value is string[] {
  return (
    Array.isArray(value) &&
    (allowEmpty || value.length > 0) &&
    value.every((item) => isNonEmptyString(item))
  )
}

function hasExactKeys(
  value: UnknownRecord,
  requiredKeys: readonly string[],
  optionalKeys: readonly string[] = [],
): boolean {
  const allowedKeys = new Set([...requiredKeys, ...optionalKeys])
  const keys = Object.keys(value)
  return (
    requiredKeys.every((key) => Object.prototype.hasOwnProperty.call(value, key)) &&
    keys.every((key) => allowedKeys.has(key))
  )
}

function invalid(
  reason: ReadingResultValidationReason,
  message: string,
): never {
  throw new ReadingResultValidationError(reason, message)
}

function validateStringList(value: unknown, field: string, allowEmpty = true): void {
  if (!isStringArray(value, allowEmpty)) {
    invalid('invalid-shape', `解牌结果字段 ${field} 无效`)
  }
}

function validateCardReading(
  value: unknown,
  context: ReadingResultValidationContext,
  positionIds: Set<SpreadPositionId>,
  cardIds: Set<CardId>,
): CardReading {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, CARD_READING_KEYS) ||
    !isNonEmptyString(value.positionId) ||
    !isNonEmptyString(value.positionName) ||
    !isNonEmptyString(value.cardId) ||
    !isNonEmptyString(value.cardName) ||
    !ORIENTATIONS.includes(value.orientation as Orientation) ||
    !isStringArray(value.keywords, false) ||
    !isNonEmptyString(value.interpretation)
  ) {
    invalid('invalid-shape', '逐牌解读结构无效')
  }

  const expectedPosition = context.spread.positions.find(
    (position) => position.id === value.positionId,
  )
  const drawnCard = context.drawnCards.find(
    (candidate) => candidate.positionId === value.positionId,
  )

  if (
    !expectedPosition ||
    positionIds.has(value.positionId) ||
    cardIds.has(value.cardId) ||
    !drawnCard ||
    drawnCard.cardId !== value.cardId ||
    drawnCard.orientation !== value.orientation
  ) {
    invalid('invalid-facts', '解牌结果与已抽牌事实不一致')
  }

  positionIds.add(value.positionId)
  cardIds.add(value.cardId)
  return value as unknown as CardReading
}

function validateVersionMetadata(
  value: unknown,
  context: ReadingResultValidationContext,
): void {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, VERSION_METADATA_KEYS, VERSION_METADATA_OPTIONAL_KEYS)
  ) {
    invalid('invalid-shape', '解牌结果版本元数据无效')
  }

  for (const key of VERSION_METADATA_KEYS) {
    if (!isNonEmptyString(value[key])) {
      invalid('invalid-shape', `解牌结果版本字段 ${key} 无效`)
    }
  }

  for (const key of VERSION_METADATA_OPTIONAL_KEYS) {
    if (
      Object.prototype.hasOwnProperty.call(value, key) &&
      !isNonEmptyString(value[key])
    ) {
      invalid('invalid-shape', `解牌结果版本字段 ${key} 无效`)
    }
  }

  if (
    value.schemaVersion !== context.schemaVersion ||
    value.contentVersion !== context.contentVersion ||
    value.engineVersion !== context.engineVersion
  ) {
    invalid('invalid-version', '解牌结果版本与活动牌局不一致')
  }
}

function validateSpreadAndDrawnCards(
  context: ReadingResultValidationContext,
): void {
  const positionIds = context.spread.positions.map((position) => position.id)
  if (
    context.spread.cardCount !== 3 ||
    context.spread.positions.length !== 3 ||
    new Set(positionIds).size !== 3 ||
    context.drawnCards.length !== 3
  ) {
    invalid('invalid-facts', '解牌结果必须对应完整的三牌阵牌局')
  }

  const drawnCardIds = new Set<string>()
  const drawnPositionIds = new Set<string>()
  const drawnOrders = new Set<number>()
  for (const drawnCard of context.drawnCards) {
    const expectedPosition = context.spread.positions.find(
      (position) => position.id === drawnCard.positionId,
    )
    if (
      !isNonEmptyString(drawnCard.cardId) ||
      !ORIENTATIONS.includes(drawnCard.orientation) ||
      !Number.isInteger(drawnCard.deckIndex) ||
      drawnCard.deckIndex < 0 ||
      drawnCard.deckIndex >= 78 ||
      !Number.isInteger(drawnCard.drawOrder) ||
      !isNonEmptyString(drawnCard.positionId) ||
      drawnCard.drawOrder < 1 ||
      drawnCard.drawOrder > 3 ||
      !expectedPosition ||
      expectedPosition.order !== drawnCard.drawOrder ||
      drawnCardIds.has(drawnCard.cardId) ||
      drawnPositionIds.has(drawnCard.positionId) ||
      drawnOrders.has(drawnCard.drawOrder) ||
      !positionIds.includes(drawnCard.positionId)
    ) {
      invalid('invalid-facts', '解牌输入中的抽牌事实无效')
    }
    drawnCardIds.add(drawnCard.cardId)
    drawnPositionIds.add(drawnCard.positionId)
    drawnOrders.add(drawnCard.drawOrder)
  }

  if (drawnPositionIds.size !== 3) {
    invalid('invalid-facts', '解牌输入没有完整覆盖三牌阵牌位')
  }
}

export function validateReadingResult(
  value: unknown,
  context: ReadingResultValidationContext,
): ReadingResult {
  validateSpreadAndDrawnCards(context)

  if (
    !isRecord(value) ||
    !hasExactKeys(value, RESULT_KEYS) ||
    value.source !== (context.expectedSource ?? 'rules') ||
    !isNonEmptyString(value.title) ||
    !isNonEmptyString(value.summary) ||
    !Array.isArray(value.cards) ||
    value.cards.length !== 3 ||
    !isNonEmptyString(value.synthesis) ||
    !isNonEmptyString(value.disclaimer) ||
    !isRecord(value.versionMetadata)
  ) {
    invalid('invalid-shape', '结构化解牌结果无效')
  }

  validateStringList(value.actions, 'actions', false)
  validateStringList(value.cautions, 'cautions')
  validateStringList(value.reflectionQuestions, 'reflectionQuestions', false)
  validateVersionMetadata(value.versionMetadata, context)

  if (
    context.disclaimer !== undefined &&
    value.disclaimer !== context.disclaimer
  ) {
    invalid('invalid-facts', '解牌结果免责声明与当前版本不一致')
  }

  const positionIds = new Set<SpreadPositionId>()
  const cardIds = new Set<CardId>()
  value.cards.forEach((card) =>
    validateCardReading(card, context, positionIds, cardIds),
  )

  const expectedPositionIds = new Set(
    context.spread.positions.map((position) => position.id),
  )
  if (
    positionIds.size !== 3 ||
    [...expectedPositionIds].some((positionId) => !positionIds.has(positionId))
  ) {
    invalid('invalid-facts', '解牌结果没有完整覆盖三张牌的牌位')
  }

  const synthesis = value.synthesis as string
  const referencedPositionCount = context.spread.positions.filter((position) =>
    synthesis.includes(position.name),
  ).length
  if (referencedPositionCount < 2) {
    invalid('invalid-facts', '综合解读必须至少引用两个牌位')
  }

  return value as unknown as ReadingResult
}
