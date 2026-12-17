import {
  ReadingEngineError,
  ReadingSafetyBoundaryError,
  ReadingResultValidationError,
  TAROT_ENGINE_VERSION,
  getAvailableQuestionCategories,
  validateReadingResult,
  type CardId,
  type DrawnCard,
  type QuestionCategory,
  type ReadingEngine,
  type ReadingEngineInput,
  type ReadingResult,
  type SpreadDefinition,
  type TarotCardDefinition,
} from '@/domain/tarot'
import {
  TAROT_CARD_DEFINITIONS,
  TAROT_CONTENT_VERSION,
  TAROT_DISCLAIMER,
  TAROT_SCHEMA_VERSION,
  THREE_CARD_SPREAD,
  validateSpreadDefinition,
} from '@/content/tarot'
import {
  assessQuestionSafety,
  normalizeQuestionText,
  type QuestionSafetyAssessment,
} from './question-safety'
import {
  RuleBaselineError,
  createRuleBaseline,
  type ReadingFact,
} from '@/shared/tarot/rule-baseline'

export type RuleQuestionSafetyClassifier = (
  text: string,
) => QuestionSafetyAssessment

export interface RuleInterpretationProviderOptions {
  readonly cards?: readonly TarotCardDefinition[]
  readonly spread?: SpreadDefinition
  readonly schemaVersion?: string
  readonly contentVersion?: string
  readonly engineVersion?: string
  readonly disclaimer?: string
  readonly safetyClassifier?: RuleQuestionSafetyClassifier
}

type UnknownRecord = Record<string, unknown>

const QUESTION_CATEGORIES: readonly QuestionCategory[] = [
  'relationship',
  'career',
  'personal-growth',
  'decision',
  'general',
]

const DRAWN_CARD_KEYS = [
  'cardId',
  'orientation',
  'deckIndex',
  'drawOrder',
  'positionId',
] as const

const QUESTION_KEYS = ['category', 'text'] as const

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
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

function validateQuestionInput(input: ReadingEngineInput): void {
  if (!isRecord(input)) {
    throw new ReadingEngineError('INVALID_INPUT', '问题上下文无效')
  }
  const question = input.question
  if (
    !isRecord(question) ||
    !hasExactKeys(question, QUESTION_KEYS) ||
    !QUESTION_CATEGORIES.includes(question.category as QuestionCategory) ||
    !isNonEmptyString(question.text)
  ) {
    throw new ReadingEngineError('INVALID_INPUT', '问题上下文无效')
  }
}

function validateSpreadInput(
  input: ReadingEngineInput,
  expectedSpread: SpreadDefinition,
): void {
  if (!isRecord(input)) {
    throw new ReadingEngineError('INVALID_INPUT', '三牌阵上下文无效')
  }
  const spread = input.spread
  if (!isRecord(spread)) {
    throw new ReadingEngineError('INVALID_INPUT', '三牌阵上下文无效')
  }

  if (
    !Array.isArray(spread.positions) ||
    !Array.isArray(spread.revealOrder) ||
    typeof spread.cardCount !== 'number' ||
    !spread.positions.every(isRecord) ||
    !spread.revealOrder.every(isNonEmptyString)
  ) {
    throw new ReadingEngineError('INVALID_INPUT', '三牌阵上下文无效')
  }

  const issues = validateSpreadDefinition(spread as unknown as SpreadDefinition)
  const expectedPositionIds = expectedSpread.positions.map((position) => position.id)
  const actualPositionIds = (spread.positions as UnknownRecord[]).map(
    (position) => position.id,
  )
  const positionsMatch = (spread.positions as UnknownRecord[]).every(
    (position, index) => {
      const expectedPosition = expectedSpread.positions[index]
      return (
        expectedPosition !== undefined &&
        position.id === expectedPosition.id &&
        position.name === expectedPosition.name &&
        position.order === expectedPosition.order
      )
    },
  )
  if (
    issues.length > 0 ||
    spread.id !== expectedSpread.id ||
    spread.version !== expectedSpread.version ||
    !positionsMatch ||
    actualPositionIds.join('|') !== expectedPositionIds.join('|') ||
    spread.revealOrder.join('|') !== expectedSpread.revealOrder.join('|')
  ) {
    throw new ReadingEngineError('INVALID_INPUT', '三牌阵与当前规则内容不一致')
  }
}

/** 浏览器牌局的完整本地校验：索引、抽牌顺序、唯一性和牌位一个都不删减。 */
function validateDrawnCardsInput(
  input: ReadingEngineInput,
  spread: SpreadDefinition,
  cardsById: ReadonlyMap<CardId, TarotCardDefinition>,
  contentVersion: string,
): readonly DrawnCard[] {
  const drawnCards = input.drawnCards
  if (!Array.isArray(drawnCards) || drawnCards.length !== spread.cardCount) {
    throw new ReadingEngineError('INVALID_INPUT', '解牌必须提供三张抽牌')
  }

  const cardIds = new Set<string>()
  const positionIds = new Set<string>()
  const deckIndexes = new Set<number>()
  const validated: DrawnCard[] = []
  for (const value of drawnCards) {
    if (
      !isRecord(value) ||
      !hasExactKeys(value, DRAWN_CARD_KEYS) ||
      !isNonEmptyString(value.cardId) ||
      !['upright', 'reversed'].includes(value.orientation as string) ||
      typeof value.deckIndex !== 'number' ||
      !Number.isInteger(value.deckIndex) ||
      value.deckIndex < 0 ||
      value.deckIndex >= 78 ||
      typeof value.drawOrder !== 'number' ||
      !Number.isInteger(value.drawOrder) ||
      value.drawOrder < 1 ||
      value.drawOrder > spread.cardCount ||
      !isNonEmptyString(value.positionId)
    ) {
      throw new ReadingEngineError('INVALID_INPUT', '解牌输入中的抽牌事实无效')
    }

    const position = spread.positions.find(
      (candidate) => candidate.id === value.positionId,
    )
    const card = cardsById.get(value.cardId)
    if (!card || card.contentVersion !== contentVersion) {
      throw new ReadingEngineError('CONTENT_NOT_FOUND', '抽牌对应的牌义内容不存在')
    }
    if (
      !position ||
      position.order !== value.drawOrder ||
      cardIds.has(value.cardId) ||
      positionIds.has(value.positionId) ||
      deckIndexes.has(value.deckIndex)
    ) {
      throw new ReadingEngineError('INVALID_INPUT', '解牌输入中的抽牌事实不一致')
    }

    cardIds.add(value.cardId)
    positionIds.add(value.positionId)
    deckIndexes.add(value.deckIndex)
    validated.push(value as unknown as DrawnCard)
  }
  return validated
}

function mapBaselineError(error: RuleBaselineError): ReadingEngineError {
  if (error.code === 'CONTENT_NOT_FOUND' || error.code === 'INVALID_INPUT') {
    return new ReadingEngineError(error.code, error.message)
  }
  return new ReadingEngineError('RESULT_INVALID', error.message)
}

export class RuleInterpretationProvider implements ReadingEngine {
  private readonly cards: readonly TarotCardDefinition[]
  private readonly cardsById: ReadonlyMap<CardId, TarotCardDefinition>
  private readonly spread: SpreadDefinition
  private readonly schemaVersion: string
  private readonly contentVersion: string
  private readonly engineVersion: string
  private readonly disclaimer: string
  private readonly safetyClassifier: RuleQuestionSafetyClassifier

  constructor(options: RuleInterpretationProviderOptions = {}) {
    this.cards = options.cards ?? TAROT_CARD_DEFINITIONS
    this.cardsById = new Map(this.cards.map((card) => [card.id, card]))
    this.spread = options.spread ?? THREE_CARD_SPREAD
    this.schemaVersion = options.schemaVersion ?? TAROT_SCHEMA_VERSION
    this.contentVersion = options.contentVersion ?? TAROT_CONTENT_VERSION
    this.engineVersion = options.engineVersion ?? TAROT_ENGINE_VERSION
    this.disclaimer = options.disclaimer ?? TAROT_DISCLAIMER
    this.safetyClassifier = options.safetyClassifier ?? assessQuestionSafety
  }

  interpret(input: ReadingEngineInput): ReadingResult {
    validateQuestionInput(input)
    validateSpreadInput(input, this.spread)
    const question = input.question
    const category = question.category as QuestionCategory
    const normalizedQuestion = normalizeQuestionText(question.text)
    const safety = this.safetyClassifier(normalizedQuestion)
    if (safety.category !== 'safe' || safety.action !== 'allow') {
      throw new ReadingSafetyBoundaryError(safety)
    }

    const availableCategories = getAvailableQuestionCategories(this.cards)
    if (!availableCategories.includes(category)) {
      throw new ReadingEngineError(
        'CONTENT_NOT_FOUND',
        '当前主题的牌义内容尚未完整开放',
      )
    }

    const drawnCards = validateDrawnCardsInput(
      input,
      this.spread,
      this.cardsById,
      this.contentVersion,
    )
    // 完整牌局事实先在本地检验；共享层只看三个字段，不接触牌堆索引和抽牌顺序。
    const facts: readonly ReadingFact[] = drawnCards.map(
      ({ positionId, cardId, orientation }) => ({ positionId, cardId, orientation }),
    )

    let result: ReadingResult
    try {
      result = createRuleBaseline(
        {
          question: { category, text: normalizedQuestion },
          facts,
          spread: this.spread,
          versions: {
            schemaVersion: this.schemaVersion,
            contentVersion: this.contentVersion,
            engineVersion: this.engineVersion,
          },
        },
        {
          cards: this.cards,
          disclaimer: this.disclaimer,
          expectedSpread: this.spread,
          expectedVersions: {
            schemaVersion: this.schemaVersion,
            contentVersion: this.contentVersion,
            engineVersion: this.engineVersion,
          },
        },
      )
    } catch (error) {
      if (error instanceof RuleBaselineError) throw mapBaselineError(error)
      throw error
    }

    try {
      return validateReadingResult(result, {
        spread: this.spread,
        drawnCards,
        schemaVersion: this.schemaVersion,
        contentVersion: this.contentVersion,
        engineVersion: this.engineVersion,
        disclaimer: this.disclaimer,
        expectedSource: 'rules',
      })
    } catch (error) {
      if (error instanceof ReadingResultValidationError) {
        throw new ReadingEngineError('RESULT_INVALID', error.message)
      }
      throw error
    }
  }
}
