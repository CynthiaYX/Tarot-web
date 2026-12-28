import { READING_AI_DISCLOSURE_VERSION } from './types'
import type {
  CardId,
  DrawnCard,
  Orientation,
  ReadingPhase,
  ReadingResult,
  ReadingSession,
  SpreadDefinition,
  SpreadPositionId,
} from './types'

export interface ReadingSessionValidationContext {
  readonly cardIds: readonly CardId[]
  readonly spread: SpreadDefinition
  readonly schemaVersion: string
  readonly contentVersion: string
  readonly engineVersion: string
  readonly disclaimer?: string
}

export type ReadingSessionValidationReason =
  | 'invalid-json'
  | 'invalid-shape'
  | 'invalid-version'
  | 'invalid-facts'

export class ReadingSessionValidationError extends Error {
  readonly reason: ReadingSessionValidationReason

  constructor(reason: ReadingSessionValidationReason, message: string) {
    super(message)
    this.name = 'ReadingSessionValidationError'
    this.reason = reason
  }
}

export interface ReadingSessionRecoveryOptions {
  readonly now: () => string
}

export interface ReadingSessionRecoveryResult {
  readonly session: ReadingSession
  readonly changed: boolean
  readonly interpretationPending: boolean
}

const READING_PHASES: readonly ReadingPhase[] = [
  'question',
  'ready',
  'shuffling',
  'cutting',
  'spreading',
  'selecting',
  'placed',
  'revealing',
  'interpreting',
  'completed',
]

const LEGACY_CATEGORIES: readonly string[] = [
  'relationship',
  'career',
  'personal-growth',
  'decision',
  'general',
]

const ORIENTATIONS: readonly Orientation[] = ['upright', 'reversed']

const SESSION_KEYS = [
  'sessionId',
  'schemaVersion',
  'contentVersion',
  'engineVersion',
  'phase',
  'question',
  'spreadId',
  'deckOrder',
  'cutIndex',
  'drawnCards',
  'revealedPositionIds',
  'result',
  'createdAt',
  'updatedAt',
] as const
const SESSION_OPTIONAL_KEYS = ['aiDisclosureVersion'] as const

const QUESTION_KEYS = ['text'] as const
const DRAWN_CARD_KEYS = [
  'cardId',
  'orientation',
  'deckIndex',
  'drawOrder',
  'positionId',
] as const

type UnknownRecord = Record<string, unknown>

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function isFiniteInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && Number.isFinite(value)
}

function isFiniteTimestamp(value: unknown): value is string {
  return isNonEmptyString(value) && Number.isFinite(Date.parse(value))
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
  reason: ReadingSessionValidationReason,
  message: string,
): never {
  throw new ReadingSessionValidationError(reason, message)
}

function validateSpreadContext(
  spread: SpreadDefinition,
): readonly SpreadPositionId[] {
  const positionIds = spread.positions.map((position) => position.id)
  if (
    spread.cardCount !== 3 ||
    spread.positions.length !== 3 ||
    spread.layout !== 'horizontal' ||
    new Set(positionIds).size !== positionIds.length ||
    spread.revealOrder.length !== 3 ||
    new Set(spread.revealOrder).size !== spread.revealOrder.length ||
    positionIds.some((positionId) => !spread.revealOrder.includes(positionId)) ||
    spread.revealOrder.some((positionId) => !positionIds.includes(positionId))
  ) {
    invalid('invalid-facts', '活动牌局使用了无效的三牌阵上下文')
  }
  return spread.revealOrder
}

function validateVersions(
  value: UnknownRecord,
  context: ReadingSessionValidationContext,
): void {
  if (
    value.schemaVersion !== context.schemaVersion ||
    value.contentVersion !== context.contentVersion ||
    value.engineVersion !== context.engineVersion
  ) {
    invalid('invalid-version', '活动牌局版本与当前应用不兼容')
  }
}

function validateDeckOrder(
  value: unknown,
  cardIds: readonly CardId[],
): readonly CardId[] {
  if (!Array.isArray(value) || value.length !== cardIds.length) {
    invalid('invalid-facts', '活动牌局牌序必须包含完整的 78 张牌')
  }

  const availableCardIds = new Set(cardIds)
  if (
    value.some((cardId) => !isNonEmptyString(cardId) || !availableCardIds.has(cardId)) ||
    new Set(value).size !== value.length
  ) {
    invalid('invalid-facts', '活动牌局牌序必须是当前 78 张牌的唯一排列')
  }

  return value as CardId[]
}

function validateCutIndex(
  value: unknown,
  deckOrder: readonly CardId[],
): number {
  if (
    !isFiniteInteger(value) ||
    value <= 0 ||
    value >= deckOrder.length
  ) {
    invalid('invalid-facts', '活动牌局切点无效')
  }
  return value
}

function validateQuestion(value: unknown): void {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, QUESTION_KEYS) ||
    !isNonEmptyString(value.text)
  ) {
    invalid('invalid-shape', '活动牌局问题上下文无效')
  }
}

function validateDrawnCards(
  value: unknown,
  deckOrder: readonly CardId[],
  spread: SpreadDefinition,
): readonly DrawnCard[] {
  if (!Array.isArray(value) || value.length > spread.cardCount) {
    invalid('invalid-facts', '活动牌局已抽牌数量无效')
  }

  const cardIds = new Set<string>()
  const deckIndexes = new Set<number>()
  const positionIds = new Set<SpreadPositionId>()

  value.forEach((item, index) => {
    if (
      !isRecord(item) ||
      !hasExactKeys(item, DRAWN_CARD_KEYS) ||
      !isNonEmptyString(item.cardId) ||
      !ORIENTATIONS.includes(item.orientation as Orientation) ||
      !isFiniteInteger(item.deckIndex) ||
      item.deckIndex < 0 ||
      item.deckIndex >= deckOrder.length ||
      !isFiniteInteger(item.drawOrder) ||
      item.drawOrder !== index + 1 ||
      !isNonEmptyString(item.positionId)
    ) {
      invalid('invalid-facts', '活动牌局抽牌事实无效')
    }

    const expectedPosition = spread.positions.find(
      (position) => position.order === index + 1,
    )
    if (
      !expectedPosition ||
      item.positionId !== expectedPosition.id ||
      item.cardId !== deckOrder[item.deckIndex]
    ) {
      invalid('invalid-facts', '活动牌局抽牌与牌位或牌序不一致')
    }

    if (
      cardIds.has(item.cardId) ||
      deckIndexes.has(item.deckIndex) ||
      positionIds.has(item.positionId)
    ) {
      invalid('invalid-facts', '活动牌局不能重复抽取卡牌或牌位')
    }
    cardIds.add(item.cardId)
    deckIndexes.add(item.deckIndex)
    positionIds.add(item.positionId)
  })

  return value as DrawnCard[]
}

function validateRevealedPositions(
  value: unknown,
  spread: SpreadDefinition,
): readonly SpreadPositionId[] {
  if (!Array.isArray(value) || value.length > spread.cardCount) {
    invalid('invalid-facts', '已翻牌位置数量无效')
  }

  value.forEach((positionId, index) => {
    if (
      positionId !== spread.revealOrder[index] ||
      !isNonEmptyString(positionId)
    ) {
      invalid('invalid-facts', '已翻牌位置必须是牌阵翻牌顺序的前缀')
    }
  })

  if (new Set(value).size !== value.length) {
    invalid('invalid-facts', '已翻牌位置不能重复')
  }

  return value as SpreadPositionId[]
}

function validatePhaseFacts(
  phase: ReadingPhase,
  deckOrder: readonly CardId[],
  cutIndex: number | null,
  drawnCards: readonly DrawnCard[],
  revealedPositionIds: readonly SpreadPositionId[],
  result: ReadingResult | null,
  spread: SpreadDefinition,
): void {
  const hasDeck = deckOrder.length === 78
  const hasCut = cutIndex !== null
  const noDrawnCards = drawnCards.length === 0
  const noRevealedCards = revealedPositionIds.length === 0

  if (phase === 'question' || phase === 'ready') {
    if (!(!hasDeck && cutIndex === null && noDrawnCards && noRevealedCards && result === null)) {
      invalid('invalid-facts', '问题或 ready 阶段不应包含已生成的牌局事实')
    }
    return
  }

  if (phase === 'shuffling' || phase === 'cutting') {
    if (!(hasDeck && cutIndex === null && noDrawnCards && noRevealedCards && result === null)) {
      invalid('invalid-facts', '洗牌或切牌阶段的牌局事实不完整')
    }
    return
  }

  if (phase === 'spreading') {
    if (!(hasDeck && hasCut && noDrawnCards && noRevealedCards && result === null)) {
      invalid('invalid-facts', '铺牌阶段的牌局事实不完整')
    }
    return
  }

  if (phase === 'selecting') {
    if (!(hasDeck && hasCut && drawnCards.length <= 2 && noRevealedCards && result === null)) {
      invalid('invalid-facts', '选牌阶段的牌局事实不完整')
    }
    return
  }

  if (phase === 'placed') {
    if (!(hasDeck && hasCut && drawnCards.length === spread.cardCount && noRevealedCards && result === null)) {
      invalid('invalid-facts', '落位阶段的牌局事实不完整')
    }
    return
  }

  if (phase === 'revealing') {
    if (!(hasDeck && hasCut && drawnCards.length === spread.cardCount && revealedPositionIds.length < spread.cardCount && result === null)) {
      invalid('invalid-facts', '翻牌阶段的牌局事实不完整')
    }
    return
  }

  if (phase === 'interpreting') {
    if (!(hasDeck && hasCut && drawnCards.length === spread.cardCount && revealedPositionIds.length === spread.cardCount && result === null)) {
      invalid('invalid-facts', '解牌阶段的牌局事实不完整')
    }
    return
  }

  if (phase === 'completed') {
    if (!(hasDeck && hasCut && drawnCards.length === spread.cardCount && revealedPositionIds.length === spread.cardCount && result === null)) {
      invalid('invalid-facts', '已完成牌局的牌面事实不完整')
    }
  }
}

export function validateReadingSessionSnapshot(
  value: unknown,
  context: ReadingSessionValidationContext,
): ReadingSession {
  // 未来版本可能新增字段；不能先按当前结构误判为损坏并清除。
  if (isRecord(value) && isNonEmptyString(value.schemaVersion) &&
      isNonEmptyString(value.contentVersion) && isNonEmptyString(value.engineVersion)) {
    validateVersions(value, context)
  }
  if (
    !isRecord(value) ||
    !hasExactKeys(value, SESSION_KEYS, SESSION_OPTIONAL_KEYS)
  ) {
    invalid('invalid-shape', '活动牌局快照字段不完整或包含未知字段')
  }

  if (
    !isNonEmptyString(value.sessionId) ||
    !isNonEmptyString(value.schemaVersion) ||
    !isNonEmptyString(value.contentVersion) ||
    !isNonEmptyString(value.engineVersion) ||
    !READING_PHASES.includes(value.phase as ReadingPhase) ||
    !isFiniteTimestamp(value.createdAt) ||
    !isFiniteTimestamp(value.updatedAt)
  ) {
    invalid('invalid-shape', '活动牌局基础字段无效')
  }
  if (
    Object.prototype.hasOwnProperty.call(value, 'aiDisclosureVersion') &&
    value.aiDisclosureVersion !== 1 &&
    value.aiDisclosureVersion !== 2 &&
    value.aiDisclosureVersion !== 3 &&
    value.aiDisclosureVersion !== READING_AI_DISCLOSURE_VERSION
  ) {
    invalid('invalid-shape', '活动牌局 AI 说明版本无效')
  }

  validateSpreadContext(context.spread)
  validateQuestion(value.question)

  if (value.spreadId !== context.spread.id) {
    invalid('invalid-facts', '活动牌局牌阵与当前牌阵不一致')
  }

  const phase = value.phase as ReadingPhase
  const deckOrder =
    phase === 'question' || phase === 'ready'
      ? (() => {
          if (!Array.isArray(value.deckOrder) || value.deckOrder.length !== 0) {
            invalid('invalid-facts', '当前阶段不应存在牌序')
          }
          return [] as readonly CardId[]
        })()
      : validateDeckOrder(value.deckOrder, context.cardIds)

  const cutIndex =
    value.cutIndex === null
      ? null
      : validateCutIndex(value.cutIndex, deckOrder)

  if (value.cutIndex !== null && (phase === 'shuffling' || phase === 'cutting')) {
    invalid('invalid-facts', '洗牌或切牌阶段不应保存切点')
  }

  const drawnCards = validateDrawnCards(value.drawnCards, deckOrder, context.spread)
  const revealedPositionIds = validateRevealedPositions(
    value.revealedPositionIds,
    context.spread,
  )
  if (value.result !== null) {
    invalid('invalid-facts', '活动牌局不应保存解读正文')
  }

  validatePhaseFacts(
    phase,
    deckOrder,
    cutIndex,
    drawnCards,
    revealedPositionIds,
    null,
    context.spread,
  )

  return value as unknown as ReadingSession
}

/**
 * 将旧版已完成/待解读快照转换为“仅保存三牌事实”的形态。
 * 结果正文不被迁移；转换后仍须经过完整快照校验，事实有误的快照不会被保留。
 */
export function migrateReadingSessionSnapshot(value: unknown): {
  readonly value: unknown
  readonly changed: boolean
} {
  if (!isRecord(value)) return { value, changed: false }
  const oldResult = value.result
  const validResult =
    isRecord(oldResult) &&
    (oldResult.source === 'rules' || oldResult.source === 'hybrid' || oldResult.source === 'ai')
  const pendingFacts = value.phase === 'interpreting' && oldResult === null
  if (!validResult && !pendingFacts) return { value, changed: false }
  return {
    value: {
      ...value,
      result: null,
      ...(pendingFacts ? { phase: 'completed' } : {}),
    },
    changed: true,
  }
}

export const LEGACY_SESSION_VERSIONS = {
  schemaVersion: 'tarot-schema-v1',
  contentVersion: 'tarot-content-v0.3',
  engineVersion: 'tarot-engine-v2',
} as const

/** 只接受旧键下已知的完整版本组合；旧主题只供一次性核对缓存指纹。 */
export function upgradeLegacySession(
  value: unknown,
  context: ReadingSessionValidationContext,
): { session: ReadingSession; legacyCategory: string } {
  if (!isRecord(value)) invalid('invalid-shape', '旧牌局不是对象')
  const legacyContext = { ...context, ...LEGACY_SESSION_VERSIONS }
  validateVersions(value, legacyContext)
  const question = value.question
  if (!isRecord(question) || !hasExactKeys(question, ['category', 'text']) ||
      typeof question.category !== 'string' || !LEGACY_CATEGORIES.includes(question.category) ||
      !isNonEmptyString(question.text) || value.aiDisclosureVersion === READING_AI_DISCLOSURE_VERSION) {
    invalid('invalid-shape', '旧牌局问题或授权无效')
  }
  // 旧问题已经独立校验，其余字段与旧版共用事实校验；不得把授权自动改成新版。
  const normalized = migrateReadingSessionSnapshot({ ...value, question: { text: question.text } })
  const previous = validateReadingSessionSnapshot(normalized.value, legacyContext)
  const session = validateReadingSessionSnapshot({
    ...previous,
    schemaVersion: context.schemaVersion,
    contentVersion: context.contentVersion,
    engineVersion: context.engineVersion,
  }, context)
  return { session, legacyCategory: question.category }
}

export function recoverReadingSession(
  session: ReadingSession,
  options: ReadingSessionRecoveryOptions,
): ReadingSessionRecoveryResult {
  if (session.phase === 'shuffling') {
    return {
      session: {
        ...session,
        phase: 'cutting',
        updatedAt: options.now(),
      },
      changed: true,
      interpretationPending: false,
    }
  }

  if (session.phase === 'spreading') {
    return {
      session: {
        ...session,
        phase: 'selecting',
        updatedAt: options.now(),
      },
      changed: true,
      interpretationPending: false,
    }
  }

  if (session.phase === 'interpreting') {
    return {
      session: {
        ...session,
        phase: 'completed',
        result: null,
        updatedAt: options.now(),
      },
      changed: true,
      interpretationPending: false,
    }
  }

  return { session, changed: false, interpretationPending: false }
}
