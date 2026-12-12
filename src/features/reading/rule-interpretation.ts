import {
  ReadingEngineError,
  ReadingSafetyBoundaryError,
  ReadingResultValidationError,
  TAROT_ENGINE_VERSION,
  resolveMeaningBlock,
  validateReadingResult,
  type CardId,
  type CardReading,
  type DrawnCard,
  type MeaningBlock,
  type Orientation,
  type QuestionCategory,
  type ReadingEngine,
  type ReadingEngineInput,
  type ReadingResult,
  type SpreadDefinition,
  type TarotCardDefinition,
} from '@/domain/tarot'
import {
  TAROT_CARD_DEFINITIONS,
  TAROT_COMBINATION_TEMPLATES,
  TAROT_CONTENT_VERSION,
  TAROT_DISCLAIMER,
  TAROT_READING_TEMPLATES,
  TAROT_SCHEMA_VERSION,
  THREE_CARD_SPREAD,
  validateSpreadDefinition,
  type ReadingCombinationTemplateDefinition,
  type ReadingTemplateDefinition,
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
  readonly templates?: readonly ReadingTemplateDefinition[]
  readonly combinationTemplates?: readonly ReadingCombinationTemplateDefinition[]
  readonly schemaVersion?: string
  readonly contentVersion?: string
  readonly engineVersion?: string
  readonly disclaimer?: string
  readonly safetyClassifier?: RuleQuestionSafetyClassifier
}

export interface CombinationCardInput {
  readonly card: TarotCardDefinition
  readonly orientation: Orientation
}

export interface CombinationSignals {
  readonly majorCount: number
  readonly suitCounts: Readonly<Record<string, number>>
  readonly suitConcentration: number
  readonly courtCount: number
  readonly repeatedRanks: readonly number[]
  readonly adjacentRanks: readonly string[]
  readonly uprightCount: number
  readonly reversedCount: number
  readonly orientationRatio: number
  readonly sharedTags: readonly string[]
  readonly axes: readonly string[]
  readonly conflictingAxes: readonly string[]
  readonly templateKey: 'base' | 'support' | 'tension' | 'major-focus'
}

type TemplateSlotValue = string | number
type UnknownRecord = Record<string, unknown>

interface RenderTemplateOptions {
  readonly normalizeSentenceSlots?: boolean
}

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

const AXIS_BY_SUIT: Readonly<Record<string, string>> = {
  wands: 'action',
  cups: 'emotion',
  swords: 'cognition',
  pentacles: 'reality',
}

const AXIS_BY_TAG: readonly [RegExp, string][] = [
  [/行动|意志|创造/u, 'action'],
  [/情绪|感受|关系|连接/u, 'emotion'],
  [/认知|判断|思考|沟通/u, 'cognition'],
  [/现实|实践|资源|身体|稳定/u, 'reality'],
]

const CONFLICT_PAIRS: readonly [string, string][] = [
  ['action', 'emotion'],
  ['action', 'cognition'],
  ['action', 'reality'],
  ['emotion', 'cognition'],
  ['cognition', 'reality'],
]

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
  const expected = new Set(requiredKeys)
  const keys = Object.keys(value)
  return (
    requiredKeys.every((key) => Object.prototype.hasOwnProperty.call(value, key)) &&
    keys.every((key) => expected.has(key))
  )
}

function uniqueStrings(values: readonly string[]): readonly string[] {
  return [...new Set(values.filter((value) => value.trim().length > 0))]
}

const TRAILING_SENTENCE_PUNCTUATION = /[。！？.!?]+$/u

function normalizeTemplateSlot(value: TemplateSlotValue): string {
  const stringValue = String(value).trim()
  return typeof value === 'number'
    ? stringValue
    : stringValue.replace(TRAILING_SENTENCE_PUNCTUATION, '')
}

function renderTemplate(
  template: string,
  slots: Readonly<Record<string, TemplateSlotValue>>,
  options: RenderTemplateOptions = {},
): string {
  return template.replace(
    /\{([A-Za-z][A-Za-z0-9]*)\}/g,
    (_match, key: string) =>
      Object.prototype.hasOwnProperty.call(slots, key)
        ? options.normalizeSentenceSlots
          ? normalizeTemplateSlot(slots[key] as TemplateSlotValue)
          : String(slots[key])
        : '',
  )
}

function findTemplate<T extends { readonly id: string }>(
  templates: readonly T[],
  id: T['id'],
): T {
  const template = templates.find((candidate) => candidate.id === id)
  if (!template) {
    throw new ReadingEngineError('CONTENT_NOT_FOUND', `缺少受控模板 ${id}`)
  }
  return template
}

function addAxisFromText(axes: Set<string>, text: string): void {
  for (const [pattern, axis] of AXIS_BY_TAG) {
    if (pattern.test(text)) axes.add(axis)
  }
}

function axesForCard(card: TarotCardDefinition): readonly string[] {
  const axes = new Set<string>()
  if (card.suit) axes.add(AXIS_BY_SUIT[card.suit] ?? '')
  for (const value of [...card.tags, ...card.keywords]) {
    addAxisFromText(axes, value)
  }
  axes.delete('')
  return [...axes]
}

function countValues(values: readonly string[]): Readonly<Record<string, number>> {
  const counts: Record<string, number> = {}
  for (const value of values) counts[value] = (counts[value] ?? 0) + 1
  return counts
}

function hasConflict(axes: readonly string[]): readonly string[] {
  const conflicts: string[] = []
  for (const [left, right] of CONFLICT_PAIRS) {
    if (axes.includes(left) && axes.includes(right)) {
      conflicts.push(`${left}-${right}`)
    }
  }
  return conflicts
}

export function analyzeCombinationSignals(
  cards: readonly CombinationCardInput[],
): CombinationSignals {
  const majorCount = cards.filter((item) => item.card.arcana === 'major').length
  const suits = cards
    .map((item) => item.card.suit)
    .filter((suit): suit is Exclude<TarotCardDefinition['suit'], null> => suit !== null)
  const suitCounts = countValues(suits)
  const suitConcentration = suits.length
    ? Math.max(...Object.values(suitCounts)) / suits.length
    : 0
  const courtCount = cards.filter((item) =>
    ['page', 'knight', 'queen', 'king'].includes(String(item.card.rank)),
  ).length
  const numericRanks = cards
    .map((item) => item.card.rank)
    .filter((rank): rank is number => typeof rank === 'number')
  const rankCounts = countValues(numericRanks.map(String))
  const repeatedRanks = numericRanks
    .filter((rank, index) =>
      (rankCounts[String(rank)] ?? 0) > 1 && numericRanks.indexOf(rank) === index,
    )
    .sort((left, right) => left - right)
  const sortedRanks = [...new Set(numericRanks)].sort((left, right) => left - right)
  const adjacentRanks: string[] = []
  for (let index = 1; index < sortedRanks.length; index += 1) {
    // 循环从 index = 1 起、上界为 length，且 sortedRanks 至少两元素才进入循环体。
    const previous = sortedRanks[index - 1] as number
    const current = sortedRanks[index] as number
    if (current - previous === 1) adjacentRanks.push(`${previous}-${current}`)
  }
  const uprightCount = cards.filter((item) => item.orientation === 'upright').length
  const reversedCount = cards.length - uprightCount
  const orientationRatio = cards.length ? reversedCount / cards.length : 0
  const tagCounts = countValues(
    cards.flatMap((item) => item.card.tags).filter((tag) => tag.trim().length > 0),
  )
  const sharedTags = Object.entries(tagCounts)
    .filter(([, count]) => count >= 2)
    .map(([tag]) => tag)
  const axes = uniqueStrings(cards.flatMap((item) => axesForCard(item.card)))
  const conflictingAxes = hasConflict(axes)
  const templateKey = conflictingAxes.length
    ? 'tension'
    : sharedTags.length
      ? 'support'
      : majorCount >= 2
        ? 'major-focus'
        : 'base'

  return {
    majorCount,
    suitCounts,
    suitConcentration,
    courtCount,
    repeatedRanks,
    adjacentRanks,
    uprightCount,
    reversedCount,
    orientationRatio,
    sharedTags,
    axes,
    conflictingAxes,
    templateKey,
  }
}

function neutralizeDeterminism(text: string): string {
  const neutralized = text
    .replace(/一定会|必然|注定|保证/g, '可以观察变化')
    .replace(/你必须|必须/g, '可以考虑')
    .replace(/绝对不能/g, '不妨留意')
    .replace(
      /(?:死亡|破产|灾祸|灾难)(?:预示|意味着|代表)?/g,
      '需要谨慎观察的风险，并考虑寻求专业帮助',
    )

  if (/一定会|必然|注定|保证|你必须|绝对不能|死亡|破产|灾祸|灾难/.test(neutralized)) {
    return '可以先回到可观察的事实、个人边界和能够调整的下一步。'
  }
  return neutralized
}

function safeOutput(text: string): string {
  const normalized = normalizeQuestionText(text)
  return neutralizeDeterminism(normalized)
}

function safeList(values: readonly string[]): readonly string[] {
  return uniqueStrings(values.map(safeOutput))
}

function questionSnippet(text: string): string {
  const normalized = normalizeQuestionText(text)
  return normalized.length > 80 ? `${normalized.slice(0, 80)}…` : normalized
}

function titleForCategory(category: QuestionCategory): string {
  switch (category) {
    case 'relationship':
      return '关系中的自我探索'
    case 'career':
      return '事业方向的自我探索'
    case 'personal-growth':
      return '个人成长的自我探索'
    case 'decision':
      return '选择中的自我探索'
    case 'general':
      return '一次自我探索'
  }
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

function positionCards(
  drawnCards: readonly DrawnCard[],
  spread: SpreadDefinition,
  cardsById: ReadonlyMap<CardId, TarotCardDefinition>,
  category: QuestionCategory,
): readonly {
  drawnCard: DrawnCard
  card: TarotCardDefinition
  meaning: MeaningBlock
  position: SpreadDefinition['positions'][number]
}[] {
  return [...drawnCards]
    .sort((left, right) => left.drawOrder - right.drawOrder)
    .map((drawnCard) => {
      const card = cardsById.get(drawnCard.cardId)
      const position = spread.positions.find(
        (candidate) => candidate.id === drawnCard.positionId,
      )
      if (!card || !position) {
        throw new ReadingEngineError(
          'CONTENT_NOT_FOUND',
          '抽牌或牌位的内容定义不存在',
        )
      }
      return {
        drawnCard,
        card,
        meaning: resolveMeaningBlock(card, category, drawnCard.orientation),
        position,
      }
    })
}

export class RuleInterpretationProvider implements ReadingEngine {
  private readonly cards: readonly TarotCardDefinition[]
  private readonly cardsById: ReadonlyMap<CardId, TarotCardDefinition>
  private readonly spread: SpreadDefinition
  private readonly templates: readonly ReadingTemplateDefinition[]
  private readonly combinationTemplates: readonly ReadingCombinationTemplateDefinition[]
  private readonly schemaVersion: string
  private readonly contentVersion: string
  private readonly engineVersion: string
  private readonly disclaimer: string
  private readonly safetyClassifier: RuleQuestionSafetyClassifier

  constructor(options: RuleInterpretationProviderOptions = {}) {
    this.cards = options.cards ?? TAROT_CARD_DEFINITIONS
    this.cardsById = new Map(this.cards.map((card) => [card.id, card]))
    this.spread = options.spread ?? THREE_CARD_SPREAD
    this.templates = options.templates ?? TAROT_READING_TEMPLATES
    this.combinationTemplates =
      options.combinationTemplates ?? TAROT_COMBINATION_TEMPLATES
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
    const normalizedQuestion = normalizeQuestionText(question.text)
    const safety = this.safetyClassifier(normalizedQuestion)
    if (safety.category !== 'safe' || safety.action !== 'allow') {
      throw new ReadingSafetyBoundaryError(safety)
    }

    const drawnCards = validateDrawnCardsInput(
      input,
      this.spread,
      this.cardsById,
      this.contentVersion,
    )
    const cards = positionCards(
      drawnCards,
      this.spread,
      this.cardsById,
      question.category,
    )
    const combination = analyzeCombinationSignals(
      cards.map((item) => ({ card: item.card, orientation: item.drawnCard.orientation })),
    )
    const cardTemplate = findTemplate(this.templates, 'card-position')
    const summaryTemplate = findTemplate(this.templates, 'summary')
    const actionTemplate = findTemplate(this.templates, 'action')
    const reflectionTemplate = findTemplate(this.templates, 'reflection')
    const combinationTemplate = findTemplate(
      this.combinationTemplates,
      combination.templateKey,
    )

    const cardReadings: readonly CardReading[] = cards.map(
      ({ card, drawnCard, meaning, position }) => {
        const interpretation = renderTemplate(cardTemplate.template, {
          positionInstruction: position.instruction,
          positionName: position.name,
          cardName: card.name,
          orientation: drawnCard.orientation === 'upright' ? '正位' : '逆位',
          core: meaning.core,
        }, { normalizeSentenceSlots: true })
        const suggestion = meaning.suggestions[0]
        return {
          positionId: position.id,
          positionName: position.name,
          cardId: drawnCard.cardId,
          cardName: card.name,
          orientation: drawnCard.orientation,
          keywords: uniqueStrings([...card.keywords, ...meaning.keywords]),
          interpretation: safeOutput(
            suggestion
              ? `${interpretation} 可以考虑：${suggestion}`
              : interpretation,
          ),
        }
      },
    )

    const situation = cards.find((item) => item.position.id === 'situation')
    const obstacle = cards.find((item) => item.position.id === 'obstacle')
    const advice = cards.find((item) => item.position.id === 'advice')
    if (!situation || !obstacle || !advice) {
      throw new ReadingEngineError('INVALID_INPUT', '三牌阵牌位映射不完整')
    }

    const synthesis = renderTemplate(combinationTemplate.template, {
      situation: situation.meaning.core,
      obstacle: obstacle.meaning.core,
      advice: advice.meaning.core,
      sharedTag: combination.sharedTags[0] ?? '共同观察',
      majorCount: combination.majorCount,
    }, { normalizeSentenceSlots: true })
    const focus =
      combination.templateKey === 'tension'
        ? `不同关注轴线之间的张力（${combination.conflictingAxes.join('、')}）`
        : combination.templateKey === 'support'
          ? `牌面共享的“${combination.sharedTags[0]}”线索`
          : combination.templateKey === 'major-focus'
            ? '较长期的主题、结构和可调整的方向'
            : '三张牌各自的位置重点和可观察事实'
    const summary = renderTemplate(summaryTemplate.template, {
      question: questionSnippet(normalizedQuestion),
      focus,
    })

    const actions = safeList([
      ...advice.meaning.suggestions.map((suggestion) =>
        renderTemplate(actionTemplate.template, { suggestion }, {
          normalizeSentenceSlots: true,
        }),
      ),
      renderTemplate(actionTemplate.template, {
        suggestion: '记录一个与建议牌位相关的具体观察。',
      }, {
        normalizeSentenceSlots: true,
      }),
    ])
    const cautions = safeList(
      obstacle.meaning.shadows.map((shadow) => `不妨观察：${shadow}`),
    )
    const reflectionQuestions = safeList(
      uniqueStrings(
        cards.flatMap((item) => item.meaning.reflectionQuestions),
      ).map((questionText) =>
        renderTemplate(reflectionTemplate.template, { question: questionText }, {
          normalizeSentenceSlots: true,
        }),
      ),
    )

    const result: ReadingResult = {
      source: 'rules',
      title: safeOutput(titleForCategory(question.category)),
      summary: safeOutput(summary),
      cards: cardReadings,
      synthesis: safeOutput(synthesis),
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
