import type {
  CardReading,
  MeaningBlock,
  MeaningThread,
  QuestionCategory,
  QuestionContext,
  ReadingResult,
  SpreadDefinition,
  TarotCardDefinition,
} from '../../domain/tarot/types'
import { resolveMeaningBlock } from '../../domain/tarot/meaning'
import { TAROT_ENGINE_VERSION } from '../../domain/tarot/versions'
import {
  TAROT_CARD_DEFINITIONS,
  TAROT_CONTENT_VERSION,
  TAROT_DISCLAIMER,
  TAROT_READING_COPY,
  TAROT_SCHEMA_VERSION,
  TAROT_THREAD_DEFINITIONS,
  THREE_CARD_SPREAD,
  validateSpreadDefinition,
} from '../../content/tarot'
import { normalizeQuestionText } from './question-policy'
import {
  validateReadingFacts,
  validateReadingResultFacts,
  type ReadingFact,
} from './reading-facts'
export type { ReadingFact } from './reading-facts'

export interface RuleBaselineVersions {
  readonly schemaVersion: string
  readonly contentVersion: string
  readonly engineVersion: string
}

export interface RuleBaselineBuildInput {
  readonly question: QuestionContext
  readonly facts: readonly ReadingFact[]
  readonly spread: SpreadDefinition
  readonly versions: RuleBaselineVersions
}

export interface RuleBaselineBuildOptions {
  readonly cards?: readonly TarotCardDefinition[]
  readonly disclaimer?: string
  /** 服务端用自己信任的版本核对请求；省略时使用当前发布版本。 */
  readonly expectedVersions?: RuleBaselineVersions
  /** 省略时使用当前三牌阵；传入后仍会核对牌阵结构一致。 */
  readonly expectedSpread?: SpreadDefinition
}

export type RuleBaselineErrorCode =
  | 'INVALID_INPUT'
  | 'CONTENT_NOT_FOUND'
  | 'VERSION_MISMATCH'
  | 'RESULT_INVALID'

export class RuleBaselineError extends Error {
  readonly code: RuleBaselineErrorCode

  constructor(code: RuleBaselineErrorCode, message: string) {
    super(message)
    this.code = code
    this.name = 'RuleBaselineError'
  }
}

type UnknownRecord = Record<string, unknown>

const QUESTION_CATEGORIES: readonly QuestionCategory[] = [
  'relationship',
  'career',
  'personal-growth',
  'decision',
  'general',
]
const INPUT_KEYS = ['question', 'facts', 'spread', 'versions'] as const
const QUESTION_KEYS = ['category', 'text'] as const
const VERSION_KEYS = ['schemaVersion', 'contentVersion', 'engineVersion'] as const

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
  const allowed = new Set([...requiredKeys, ...optionalKeys])
  const keys = Object.keys(value)
  return (
    requiredKeys.every((key) => Object.prototype.hasOwnProperty.call(value, key)) &&
    keys.every((key) => allowed.has(key))
  )
}

function fail(code: RuleBaselineErrorCode, message: string): never {
  throw new RuleBaselineError(code, message)
}

function readVersions(value: unknown): RuleBaselineVersions {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, VERSION_KEYS) ||
    !VERSION_KEYS.every((key) => isNonEmptyString(value[key]))
  ) {
    fail('INVALID_INPUT', '解读基准的版本元数据无效')
  }
  return {
    schemaVersion: value.schemaVersion as string,
    contentVersion: value.contentVersion as string,
    engineVersion: value.engineVersion as string,
  }
}

function assertVersions(
  actual: RuleBaselineVersions,
  expected: RuleBaselineVersions,
): void {
  if (
    actual.schemaVersion !== expected.schemaVersion ||
    actual.contentVersion !== expected.contentVersion ||
    actual.engineVersion !== expected.engineVersion
  ) {
    fail('VERSION_MISMATCH', '解读基准版本与当前规则内容不一致')
  }
}

function assertQuestion(value: unknown): QuestionContext {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, QUESTION_KEYS) ||
    !QUESTION_CATEGORIES.includes(value.category as QuestionCategory) ||
    !isNonEmptyString(value.text)
  ) {
    fail('INVALID_INPUT', '问题上下文无效')
  }
  return value as unknown as QuestionContext
}

/** 与本地 Provider 现有牌阵校验同样严格，返回服务端信任的牌阵对象。 */
function resolveExpectedSpread(
  value: unknown,
  expectedSpread: SpreadDefinition,
): SpreadDefinition {
  if (!isRecord(value)) fail('INVALID_INPUT', '三牌阵上下文无效')
  const spread = value
  if (
    !Array.isArray(spread.positions) ||
    !Array.isArray(spread.revealOrder) ||
    typeof spread.cardCount !== 'number' ||
    !spread.positions.every(isRecord) ||
    !spread.revealOrder.every(isNonEmptyString)
  ) {
    fail('INVALID_INPUT', '三牌阵上下文无效')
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
    fail('INVALID_INPUT', '三牌阵与当前规则内容不一致')
  }
  return expectedSpread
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

interface PositionedFact {
  readonly fact: ReadingFact
  readonly card: TarotCardDefinition
  readonly meaning: MeaningBlock
  readonly position: SpreadDefinition['positions'][number]
}

function describeParticipant(item: PositionedFact): string {
  const orientation = TAROT_READING_COPY.orientation[item.fact.orientation]
  return `${item.position.name}的${item.card.name}${orientation}`
}

function buildThreadParagraphs(cards: readonly PositionedFact[]): readonly string[] {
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

/**
 * 用已核对的当前版本与最小事实拼装同步规则基准。
 * 不读取时间、随机数、存储、DOM、网络或任何客户端提交的文本/参数。
 */
export function createRuleBaseline(
  input: RuleBaselineBuildInput,
  options: RuleBaselineBuildOptions = {},
): ReadingResult {
  if (
    !isRecord(input) ||
    !hasExactKeys(input, INPUT_KEYS) ||
    !isRecord(input.spread)
  ) {
    fail('INVALID_INPUT', '解读基准输入无效')
  }
  const question = assertQuestion(input.question)

  const cards = options.cards ?? TAROT_CARD_DEFINITIONS
  const expectedSpread = options.expectedSpread ?? THREE_CARD_SPREAD
  const disclaimer = options.disclaimer ?? TAROT_DISCLAIMER
  const expectedVersions: RuleBaselineVersions = options.expectedVersions ?? {
    schemaVersion: TAROT_SCHEMA_VERSION,
    contentVersion: TAROT_CONTENT_VERSION,
    engineVersion: TAROT_ENGINE_VERSION,
  }
  const spread = resolveExpectedSpread(input.spread, expectedSpread)
  const versions = readVersions(input.versions)
  assertVersions(versions, expectedVersions)

  const validated = validateReadingFacts(input.facts, {
    cards,
    spread,
    category: question.category,
    contentVersion: versions.contentVersion,
  })
  if (!validated.ok) fail(validated.code, validated.message)
  const facts = validated.facts
  const cardsById = new Map(cards.map((card) => [card.id, card]))

  const positioned: readonly PositionedFact[] = spread.positions.map((position) => {
    const fact = facts.find((entry) => entry.positionId === position.id)
    const card = fact ? cardsById.get(fact.cardId) : undefined
    const meaning = card && fact
      ? resolveMeaningBlock(card, question.category, fact.orientation)
      : undefined
    if (!fact || !card || !meaning) {
      fail('CONTENT_NOT_FOUND', '当前主题下抽牌的牌义内容不存在')
    }
    return { fact, card, meaning, position }
  })

  const cardReadings: readonly CardReading[] = positioned.map(
    ({ card, fact, meaning, position }) => ({
      positionId: position.id,
      positionName: position.name,
      cardId: fact.cardId,
      cardName: card.name,
      orientation: fact.orientation,
      keywords: [...card.keywords],
      interpretation: fill(TAROT_READING_COPY.cardLead, {
        positionName: position.name,
        cardName: card.name,
        orientation: TAROT_READING_COPY.orientation[fact.orientation],
        core: withTerminalPunctuation(meaning.core, '。'),
      }),
    }),
  )

  const situation = positioned.find((item) => item.position.id === 'situation')
  const obstacle = positioned.find((item) => item.position.id === 'obstacle')
  const advice = positioned.find((item) => item.position.id === 'advice')
  if (!situation || !obstacle || !advice) {
    fail('INVALID_INPUT', '三牌阵牌位映射不完整')
  }

  const normalizedQuestion = normalizeQuestionText(question.text)
  const topicCopy = TAROT_READING_COPY.topics[question.category]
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
    disclaimer,
    versionMetadata: {
      schemaVersion: versions.schemaVersion,
      contentVersion: versions.contentVersion,
      engineVersion: versions.engineVersion,
    },
  }

  const resultFacts = validateReadingResultFacts(result.cards, facts, spread)
  if (!resultFacts.ok) fail('RESULT_INVALID', resultFacts.message)
  return result
}
