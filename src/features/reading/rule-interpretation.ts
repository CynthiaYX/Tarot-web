import {
  ReadingEngineError,
  ReadingSafetyBoundaryError,
  ReadingResultValidationError,
  TAROT_ENGINE_VERSION,
  getAvailableQuestionCategories,
  resolveMeaningBlock,
  validateReadingResult,
  type CardId,
  type CardReading,
  type DrawnCard,
  type MeaningBlock,
  type MeaningThread,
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
  TAROT_READING_COPY,
  TAROT_SCHEMA_VERSION,
  TAROT_THREAD_DEFINITIONS,
  THREE_CARD_SPREAD,
  validateSpreadDefinition,
} from '@/content/tarot'
import {
  assessQuestionSafety,
  normalizeQuestionText,
  type QuestionSafetyAssessment,
} from './question-safety'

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

function questionSnippet(text: string): string {
  const normalized = normalizeQuestionText(text)
  return normalized.length > 80 ? `${normalized.slice(0, 80)}…` : normalized
}

function fill(template: string, slots: Readonly<Record<string, string>>): string {
  let output = template
  for (const [key, value] of Object.entries(slots)) {
    output = output.split(`{${key}}`).join(value)
  }
  return output
}

function withTerminalPunctuation(text: string, terminal: string): string {
  const trimmed = text.trim()
  return /[。！？.!?]$/u.test(trimmed) ? trimmed : `${trimmed}${terminal}`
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

interface PositionedCard {
  readonly drawnCard: DrawnCard
  readonly card: TarotCardDefinition
  readonly meaning: MeaningBlock
  readonly position: SpreadDefinition['positions'][number]
}

function positionCards(
  drawnCards: readonly DrawnCard[],
  spread: SpreadDefinition,
  cardsById: ReadonlyMap<CardId, TarotCardDefinition>,
  category: QuestionCategory,
): readonly PositionedCard[] {
  return spread.positions.map((position) => {
    const drawnCard = drawnCards.find(
      (candidate) => candidate.positionId === position.id,
    )
    const card = drawnCard ? cardsById.get(drawnCard.cardId) : undefined
    const meaning = card && drawnCard
      ? resolveMeaningBlock(card, category, drawnCard.orientation)
      : undefined
    if (!drawnCard || !card || !meaning) {
      throw new ReadingEngineError(
        'CONTENT_NOT_FOUND',
        '当前主题下抽牌的牌义内容不存在',
      )
    }
    return { drawnCard, card, meaning, position }
  })
}

function describeParticipant(item: PositionedCard): string {
  const orientation = TAROT_READING_COPY.orientation[item.drawnCard.orientation]
  return `${item.position.name}的${item.card.name}${orientation}`
}

function buildThreadParagraphs(cards: readonly PositionedCard[]): readonly string[] {
  const paragraphs: string[] = []
  for (const definition of TAROT_THREAD_DEFINITIONS) {
    const participants = cards.filter((item) =>
      item.meaning.threads.includes(definition.id as MeaningThread),
    )
    if (participants.length < 2) continue
    paragraphs.push(
      fill(TAROT_READING_COPY.sharedThread, {
        label: definition.label,
        participants: participants.map(describeParticipant).join('、'),
        resonance: definition.resonance,
      }),
    )
  }
  return paragraphs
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
    const positioned = positionCards(
      drawnCards,
      this.spread,
      this.cardsById,
      category,
    )

    const cardReadings: readonly CardReading[] = positioned.map(
      ({ card, drawnCard, meaning, position }) => ({
        positionId: position.id,
        positionName: position.name,
        cardId: drawnCard.cardId,
        cardName: card.name,
        orientation: drawnCard.orientation,
        keywords: [...card.keywords],
        interpretation: fill(TAROT_READING_COPY.cardLead, {
          positionName: position.name,
          cardName: card.name,
          orientation:
            TAROT_READING_COPY.orientation[drawnCard.orientation],
          core: withTerminalPunctuation(meaning.core, '。'),
        }),
      }),
    )

    const situation = positioned.find((item) => item.position.id === 'situation')
    const obstacle = positioned.find((item) => item.position.id === 'obstacle')
    const advice = positioned.find((item) => item.position.id === 'advice')
    if (!situation || !obstacle || !advice) {
      throw new ReadingEngineError('INVALID_INPUT', '三牌阵牌位映射不完整')
    }

    const topicCopy = TAROT_READING_COPY.topics[category]
    const summary = fill(topicCopy.summary, {
      question: questionSnippet(normalizedQuestion),
    })
    const threadParagraphs = buildThreadParagraphs(positioned)
    const synthesis = [
      topicCopy.synthesisOpening,
      ...(threadParagraphs.length > 0
        ? threadParagraphs
        : [TAROT_READING_COPY.noSharedThread]),
    ].join('\n\n')

    const actions = [withTerminalPunctuation(advice.meaning.practice, '。')]
    const cautions = [withTerminalPunctuation(obstacle.meaning.imbalance, '。')]
    const reflectionQuestions = positioned.map((item) =>
      withTerminalPunctuation(item.meaning.reflectionQuestion, '？'),
    )

    const result: ReadingResult = {
      source: 'rules',
      title: topicCopy.title,
      summary,
      cards: cardReadings,
      synthesis,
      actions,
      cautions,
      reflectionQuestions,
      disclaimer: this.disclaimer,
      versionMetadata: {
        schemaVersion: this.schemaVersion,
        contentVersion: this.contentVersion,
        engineVersion: this.engineVersion,
      },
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
