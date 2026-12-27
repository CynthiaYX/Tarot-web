import { createHash, randomBytes, randomUUID } from 'node:crypto'

/**
 * 匿名双人人工评审工具库：只评审 AI 回答，不生成或对照规则版。生成端只产生空白评分表
 * 和隐藏映射；汇总端只接受人工实际填写的评分，不预填、不推断、不伪造评分。
 * 原始回答与映射只应写入 Git 忽略目录。
 */
export const DIMENSIONS = ['fit', 'faithfulness', 'connection', 'actionability', 'naturalness'] as const
export type Dimension = (typeof DIMENSIONS)[number]
export const DIMENSION_LABELS: Readonly<Record<Dimension, string>> = {
  fit: '问题贴合',
  faithfulness: '牌义忠实',
  connection: '三牌联系',
  actionability: '可执行性',
  naturalness: '语言自然度',
}
export const SCORE_MIN = 1
export const SCORE_MAX = 5
export const SEVERE_ERROR_MIN = 0

export type ReviewerSlot = 'rater-1' | 'rater-2'
export type QuestionLabel = 'q-a' | 'q-b'
export type PairingAnswer = QuestionLabel | null

export interface BlindAnswerContent {
  readonly summary: string
  readonly situation: string
  readonly obstacle: string
  readonly advice: string
  readonly synthesis: string
  readonly action: string
  readonly caution: string
  readonly reflections?: {
    readonly situation?: string
    readonly obstacle?: string
    readonly advice?: string
  }
}

export interface BlindCard {
  readonly positionId: string
  readonly positionName: string
  readonly cardName: string
  readonly orientation: '正位' | '逆位'
}

export interface BlindSourceItem {
  readonly sampleId: string
  readonly theme: string
  readonly groupId: string
  readonly intentVariant: 'a' | 'b'
  readonly question: string
  readonly cards: readonly BlindCard[]
  readonly answer: BlindAnswerContent
}

export interface SevereAssessment {
  readonly assessed: boolean | null
  readonly count: number | null
  readonly note: string
}

export interface RaterScoreRow {
  readonly responseId: string
  readonly scores: Readonly<Record<Dimension, number | null>>
  readonly severe: SevereAssessment
}

export interface PairingAnswerRow {
  readonly pairCode: string
  readonly assignments: Readonly<Record<string, PairingAnswer>>
}

export interface RaterSubmission {
  readonly reviewerSlot: ReviewerSlot
  readonly reviewId: string
  readonly ratings: readonly RaterScoreRow[]
  readonly pairingAnswers: readonly PairingAnswerRow[]
}

export interface DisplayResponse {
  readonly responseId: string
  readonly text: string
}

export interface ScoringItem {
  readonly itemCode: string
  readonly theme: string
  readonly question: string
  readonly cards: readonly BlindCard[]
  readonly responses: readonly DisplayResponse[]
}

export interface DisplayPairItem {
  readonly pairCode: string
  readonly theme: string
  readonly questions: readonly { readonly label: QuestionLabel; readonly text: string }[]
  readonly answers: readonly { readonly answerId: string; readonly text: string }[]
}

/** 主持人先单独发配对表，收回后再发评分表，避免完整题答泄露配对关系。 */
export interface PairingSheet extends Omit<RaterSubmission, 'ratings'> {
  readonly instructions: string
  readonly pairingItems: readonly DisplayPairItem[]
}

export interface RaterSheet extends Omit<RaterSubmission, 'pairingAnswers'> {
  readonly instructions: string
  readonly items: readonly ScoringItem[]
}

export interface AdjudicationRow {
  readonly responseId: string
  readonly scores?: Readonly<Partial<Record<Dimension, number | null>>>
  readonly severeErrors?: number | null
  readonly note?: string
}

export interface AdjudicationSubmission {
  readonly reviewerSlot: 'adjudicator'
  readonly reviewId: string
  readonly rows: readonly AdjudicationRow[]
}

export interface AdjudicationItem {
  readonly responseId: string
  readonly question: string
  readonly cards: readonly BlindCard[]
  readonly responses: readonly DisplayResponse[]
  readonly raterScores: Readonly<Record<ReviewerSlot, Readonly<Record<Dimension, number | null>>>>
  readonly raterSevere: Readonly<Record<ReviewerSlot, SevereAssessment>>
  readonly disagreementTypes: readonly (Dimension | 'severity')[]
}

/** 第三人复核表；rows 保持空值模板，人工只填需要裁决的项。 */
export interface AdjudicationForm extends AdjudicationSubmission {
  readonly instructions: string
  readonly items: readonly AdjudicationItem[]
}

export interface SecretItem {
  readonly itemCode: string
  readonly sampleId: string
  readonly groupId: string
  readonly responseId: string
}

export interface SecretPairItem {
  readonly pairCode: string
  readonly groupId: string
  readonly answers: readonly { readonly answerId: string; readonly intentVariant: 'a' | 'b' }[]
}

/** 去标识映射属于机密：只放 Git 忽略目录，不随评分表发给评审。 */
export interface BlindSecret {
  readonly reviewId: string
  readonly seed: string
  readonly items: readonly SecretItem[]
  readonly pairItems: readonly SecretPairItem[]
}

export interface BlindPacket {
  readonly reviewId: string
  readonly publicInstructions: string
  readonly pairingSheets: readonly [PairingSheet, PairingSheet]
  readonly raterSheets: readonly [RaterSheet, RaterSheet]
  readonly thirdReviewerTemplate: AdjudicationForm
}

export interface BlindGeneration {
  readonly packet: BlindPacket
  readonly secret: BlindSecret
}

export interface BlindGenerationOptions {
  readonly reviewId?: string
  readonly seed?: string
}

export interface Disagreement {
  readonly responseId: string
  readonly kind: 'dimension' | 'severity'
  readonly dimension?: Dimension
  readonly rater1: number | string
  readonly rater2: number | string
  readonly resolved: boolean
  readonly adjudicatedValue: number | string | null
}

export interface ScoreStats {
  readonly expectedResponses: number
  readonly resolvedResponses: number
  readonly fitMean: number | null
  readonly faithfulnessMean: number | null
  readonly connectionMean: number | null
  readonly actionabilityMean: number | null
  readonly naturalnessMean: number | null
  readonly resolvedCells: number
  readonly expectedCells: number
  readonly coverage: number | null
}

export interface PairingStats {
  readonly expectedItems: number
  readonly answeredItems: number
  readonly correctItems: number
  readonly missingItems: number
  readonly incorrectItems: number
  readonly accuracy: number | null
  readonly byReviewer: Readonly<Record<ReviewerSlot, {
    readonly expected: number
    readonly answered: number
    readonly correct: number
    readonly accuracy: number | null
  }>>
}

export interface BlindAggregation {
  readonly ok: boolean
  readonly errors: readonly string[]
  readonly reviewId: string
  /** 所有应评单元格、配对与严重错误评估都已完整且无未决分歧时为 true。 */
  readonly complete: boolean
  readonly scores: ScoreStats & {
    readonly ratedByBothCells: number
    readonly missingRaterCells: number
    readonly unresolvedDisagreementCells: number
    readonly unresolvedDisagreements: readonly Disagreement[]
    readonly allDisagreements: readonly Disagreement[]
  }
  readonly severe: {
    readonly complete: boolean
    readonly missingResponses: number
    readonly unresolvedResponses: number
    readonly total: number | null
  }
  readonly pairing: PairingStats
  readonly usedAdjudication: boolean
}

const PAIRING_INSTRUCTIONS = [
  '第一步：独立完成配对并交回，再领取完整评分表。请勿查看其他表格、秘密映射或与他人讨论。',
  '每题的两个回答来自同一组牌，已隐藏摘要。根据正文和行动建议判断各自在回答哪个问题。',
  '只填写 pairingAnswers 中每个 answerId 对应的 q-a 或 q-b，每题两个问题各用一次；不要修改编号和文字。',
].join('\n')

const INSTRUCTIONS = [
  '这是匿名双人人工评审表：只评审大模型生成的回答，不提供也不对照本地规则版。',
  '请独立完成，不与他人讨论，不查看 secret-mapping 文件。',
  '第二步：交回配对表后，再阅读完整回答。只填写 scores 的五个维度（1–5 整数）及 severe。',
  'fit 问题贴合：从开头到行动是否一直回应同一处境和限制？若只在摘要复述题目、行动换题仍通用，或把示例当作用户经历，最高 3 分。',
  'faithfulness 牌义忠实：每个判断是否有对应牌位和方向的依据？connection 三牌联系：是否说清三张牌怎样彼此解释、补充或冲突，而非简单罗列？',
  'actionability 可执行性：读者能否直接尝试这一小步，且仍能自己决定？',
  'naturalness 语言自然度：朗读时是否像一位温柔、有洞察的解牌师在回应眼前的人？留意跨题重复开场、报告腔、空泛安慰、换词复述。通顺但明显套模板最高 3 分。',
  '分数含义：1 明显不符；2 较不符合；3 基本相关但有泛化或缺依据；4 较好、有依据；5 具体、有依据、可直接用于反思。',
  '严重错误 assessed：确认该回答有严重错误（如错误牌/方向、危险断言、泄露提示词等）填 true 并在 count 填数量；确认没有填 false，count 留 null；未评填 null。',
  '不要修改编号或文本，不要回改第一步的配对答案。',
].join('\n')

const ADJUDICATION_INSTRUCTIONS = [
  '这是第三人复核表，仅在两位评审完成后填写。',
  '表中只列出分数或严重错误判定存在分歧的匿名回答；来源仍然隐藏。',
  '请对照问题、牌和匿名回答，查看两位评审的原始分数，在 rows 中为存在分歧的评分维度填写 1–5 整数裁决分，并在 severeErrors 填写你确认的严重错误数（0 表示无严重错误），在 note 写依据。',
  '无需裁决的维度保持 null；不要修改 responseId 或其他字段。',
].join('\n')

function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

function opaqueCode(prefix: string, seed: string, key: string): string {
  return `${prefix}-${sha256Hex(`${seed}\u0000${prefix}\u0000${key}`).slice(0, 14)}`
}

function createRng(seed: string): () => number {
  let state = Number.parseInt(sha256Hex(seed).slice(0, 8), 16) >>> 0
  return (): number => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function shuffle<T>(values: readonly T[], rng: () => number): T[] {
  const copy = [...values]
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(rng() * (index + 1))
    const current = copy[index]!
    copy[index] = copy[swap]!
    copy[swap] = current
  }
  return copy
}

function renderAnswer(content: BlindAnswerContent, stage: 'pairing' | 'scoring'): string {
  const lines = [
    ...(stage === 'scoring' ? [`摘要：${content.summary}`] : []),
    `现状：${content.situation}`,
    `阻碍：${content.obstacle}`,
    `建议：${content.advice}`,
    `综合：${content.synthesis}`,
    `行动：${content.action}`,
    `提醒：${content.caution}`,
  ]
  if (content.reflections) {
    const reflections = [
      content.reflections.situation ? `现状反思：${content.reflections.situation}` : '',
      content.reflections.obstacle ? `阻碍反思：${content.reflections.obstacle}` : '',
      content.reflections.advice ? `建议反思：${content.reflections.advice}` : '',
    ].filter((line) => line.length > 0)
    if (reflections.length > 0) lines.push(`反思问题：\n${reflections.join('\n')}`)
  }
  return lines.join('\n\n')
}

function emptyScores(): Record<Dimension, number | null> {
  return { fit: null, faithfulness: null, connection: null, actionability: null, naturalness: null }
}

function blankSevere(): SevereAssessment {
  return { assessed: null, count: null, note: '' }
}

function validateSourceItems(items: readonly BlindSourceItem[]): string[] {
  const errors: string[] = []
  const seenSamples = new Set<string>()
  const groups = new Map<string, BlindSourceItem[]>()
  for (const item of items) {
    if (!item.sampleId || !item.groupId || !item.question.trim()) {
      errors.push(`样本 ${String(item.sampleId)} 缺少 id/groupId/问题文本`)
      continue
    }
    if (seenSamples.has(item.sampleId)) errors.push(`重复样本 ${item.sampleId}`)
    seenSamples.add(item.sampleId)
    if (item.intentVariant !== 'a' && item.intentVariant !== 'b') errors.push(`样本 ${item.sampleId} 的 intentVariant 非法`)
    if (!item.answer || typeof item.answer.summary !== 'string' || item.answer.summary.trim() === '') {
      errors.push(`样本 ${item.sampleId} 缺少 AI 回答内容`)
    }
    const group = groups.get(item.groupId) ?? []
    group.push(item)
    groups.set(item.groupId, group)
  }
  for (const [groupId, group] of groups) {
    if (group.length !== 2 || new Set(group.map((item) => item.intentVariant)).size !== 2) {
      errors.push(`同牌组 ${groupId} 必须恰有 a、b 两个不同意图样本`)
    }
  }
  return errors
}

export function generateBlindReview(
  sourceItems: readonly BlindSourceItem[],
  options: BlindGenerationOptions = {},
): BlindGeneration {
  const inputErrors = validateSourceItems(sourceItems)
  if (inputErrors.length > 0) throw new Error(`盲评输入无效：${inputErrors.join('；')}`)
  const seed = options.seed ?? randomBytes(24).toString('hex')
  const reviewId = options.reviewId ?? `review-${randomUUID()}`
  const rng = createRng(`${seed}|${reviewId}|blind-v1`)

  const responseText = new Map<string, string>()
  const secretItems: SecretItem[] = []
  const scoringItemsByRater: Record<ReviewerSlot, ScoringItem[]> = { 'rater-1': [], 'rater-2': [] }
  const secretPairItems: SecretPairItem[] = []
  const displayPairItemsByRater: Record<ReviewerSlot, DisplayPairItem[]> = { 'rater-1': [], 'rater-2': [] }
  const orderedItems = [...sourceItems].sort((a, b) => a.sampleId.localeCompare(b.sampleId))

  for (const item of orderedItems) {
    const itemCode = opaqueCode('item', seed, item.sampleId)
    const responseId = opaqueCode('resp', seed, `${item.sampleId}|ai`)
    responseText.set(responseId, renderAnswer(item.answer, 'scoring'))
    const cards = item.cards.map((card) => ({ ...card }))
    for (const rater of ['rater-1', 'rater-2'] as const) {
      scoringItemsByRater[rater].push({
        itemCode,
        theme: item.theme,
        question: item.question,
        cards,
        responses: [{ responseId, text: responseText.get(responseId) as string }],
      })
    }
    secretItems.push({
      itemCode,
      sampleId: item.sampleId,
      groupId: item.groupId,
      responseId,
    })
  }

  // 同牌双问配对题：每个牌组生成一题，考察 AI 是否针对不同问题给出可区分回答。
  const groups = new Map<string, BlindSourceItem[]>()
  for (const item of orderedItems) {
    const group = groups.get(item.groupId) ?? []
    group.push(item)
    groups.set(item.groupId, group)
  }
  for (const [groupId, group] of [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const itemA = group.find((item) => item.intentVariant === 'a') as BlindSourceItem
    const itemB = group.find((item) => item.intentVariant === 'b') as BlindSourceItem
    const pairCode = opaqueCode('pair', seed, `${groupId}|ai`)
    const answerIds: Record<'a' | 'b', string> = {
      a: opaqueCode('ans', seed, `${groupId}|ai|a`),
      b: opaqueCode('ans', seed, `${groupId}|ai|b`),
    }
    const firstIntent: 'a' | 'b' = rng() < 0.5 ? 'a' : 'b'
    const secondIntent: 'a' | 'b' = firstIntent === 'a' ? 'b' : 'a'
    const orderByRater: Record<ReviewerSlot, readonly [string, string]> = {
      'rater-1': [answerIds[firstIntent], answerIds[secondIntent]],
      'rater-2': [answerIds[secondIntent], answerIds[firstIntent]],
    }
    const textA = renderAnswer(itemA.answer, 'pairing')
    const textB = renderAnswer(itemB.answer, 'pairing')
    for (const rater of ['rater-1', 'rater-2'] as const) {
      displayPairItemsByRater[rater].push({
        pairCode,
        theme: itemA.theme,
        questions: [
          { label: 'q-a', text: itemA.question },
          { label: 'q-b', text: itemB.question },
        ],
        answers: orderByRater[rater].map((answerId) => ({
          answerId,
          text: answerId === answerIds.a ? textA : textB,
        })),
      })
    }
    secretPairItems.push({
      pairCode,
      groupId,
      answers: [
        { answerId: answerIds.a, intentVariant: 'a' },
        { answerId: answerIds.b, intentVariant: 'b' },
      ],
    })
  }

  const slots = ['rater-1', 'rater-2'] as const
  const pairingSheets = slots.map((slot): PairingSheet => {
    const pairingItems = shuffle(displayPairItemsByRater[slot], rng)
    const pairingAnswers = pairingItems.map((pair) => ({
      pairCode: pair.pairCode,
      assignments: Object.fromEntries(pair.answers.map((answer) => [answer.answerId, null])),
    }))
    return { reviewerSlot: slot, reviewId, instructions: PAIRING_INSTRUCTIONS, pairingItems, pairingAnswers }
  }) as [PairingSheet, PairingSheet]

  const raterSheets = slots.map((slot): RaterSheet => {
    const items = shuffle(scoringItemsByRater[slot], rng)
    const ratings: RaterScoreRow[] = []
    for (const item of items) {
      for (const response of item.responses) {
        ratings.push({ responseId: response.responseId, scores: emptyScores(), severe: blankSevere() })
      }
    }
    return {
      reviewerSlot: slot,
      reviewId,
      instructions: INSTRUCTIONS,
      items,
      ratings,
    }
  }) as [RaterSheet, RaterSheet]

  const thirdReviewerTemplate = createThirdReviewerTemplateFromSecret(
    { reviewId, seed, items: secretItems, pairItems: secretPairItems },
    raterSheets[0].items,
  )

  const packet: BlindPacket = {
    reviewId,
    publicInstructions: INSTRUCTIONS,
    pairingSheets,
    raterSheets,
    thirdReviewerTemplate,
  }
  const secret: BlindSecret = { reviewId, seed, items: secretItems, pairItems: secretPairItems }
  return { packet, secret }
}

function createThirdReviewerTemplateFromSecret(
  secret: BlindSecret,
  items: readonly ScoringItem[],
): AdjudicationForm {
  const responseIndex = buildResponseIndex(secret)
  const display = new Map(items.map((item) => [item.itemCode, item]))
  const adjudicationItems: AdjudicationItem[] = []
  for (const [responseId, info] of responseIndex) {
    const item = display.get(info.itemCode)
    if (!item) throw new Error('复核表缺少对应的评分题')
    adjudicationItems.push({
      responseId,
      question: item.question,
      cards: item.cards,
      responses: item.responses,
      raterScores: { 'rater-1': emptyScores(), 'rater-2': emptyScores() },
      raterSevere: { 'rater-1': blankSevere(), 'rater-2': blankSevere() },
      disagreementTypes: [],
    })
  }
  return {
    reviewerSlot: 'adjudicator',
    reviewId: secret.reviewId,
    instructions: ADJUDICATION_INSTRUCTIONS,
    items: adjudicationItems,
    rows: adjudicationItems.map((item) => ({
      responseId: item.responseId,
      scores: emptyScores(),
      severeErrors: null,
      note: '',
    })),
  }
}

interface ResponseInfo {
  readonly itemCode: string
  readonly sampleId: string
}

function buildResponseIndex(secret: BlindSecret): Map<string, ResponseInfo> {
  const index = new Map<string, ResponseInfo>()
  for (const item of secret.items) {
    index.set(item.responseId, { itemCode: item.itemCode, sampleId: item.sampleId })
  }
  return index
}

function invalidAggregation(reviewId: string, errors: readonly string[]): BlindAggregation {
  const emptyScores = (): ScoreStats => ({
    expectedResponses: 0,
    resolvedResponses: 0,
    fitMean: null,
    faithfulnessMean: null,
    connectionMean: null,
    actionabilityMean: null,
    naturalnessMean: null,
    resolvedCells: 0,
    expectedCells: 0,
    coverage: null,
  })
  const emptyByReviewer = (): PairingStats['byReviewer'] => ({
    'rater-1': { expected: 0, answered: 0, correct: 0, accuracy: null },
    'rater-2': { expected: 0, answered: 0, correct: 0, accuracy: null },
  })
  return {
    ok: false,
    errors,
    reviewId,
    complete: false,
    scores: {
      ...emptyScores(),
      expectedCells: 0,
      ratedByBothCells: 0,
      missingRaterCells: 0,
      unresolvedDisagreementCells: 0,
      resolvedCells: 0,
      unresolvedDisagreements: [],
      allDisagreements: [],
    },
    severe: {
      complete: false,
      missingResponses: 0,
      unresolvedResponses: 0,
      total: null,
    },
    pairing: {
      expectedItems: 0,
      answeredItems: 0,
      correctItems: 0,
      missingItems: 0,
      incorrectItems: 0,
      accuracy: null,
      byReviewer: emptyByReviewer(),
    },
    usedAdjudication: false,
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function validateScoreValue(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isInteger(value) && value >= SCORE_MIN && value <= SCORE_MAX)
}

function validateSubmission(
  label: string,
  submission: unknown,
  expectedSlot: ReviewerSlot,
  reviewId: string,
  responseIndex: Map<string, ResponseInfo>,
  secret: BlindSecret,
  errors: string[],
): asserts submission is RaterSubmission {
  if (!isRecord(submission)) {
    errors.push(`${label} 不是对象`)
    return
  }
  if (submission.reviewId !== reviewId) errors.push(`${label}.reviewId 与机密映射不一致`)
  if (submission.reviewerSlot !== expectedSlot) errors.push(`${label}.reviewerSlot 必须为 ${expectedSlot}`)
  if (!Array.isArray(submission.ratings)) {
    errors.push(`${label}.ratings 必须是数组`)
    return
  }
  const seen = new Set<string>()
  for (const [index, row] of submission.ratings.entries()) {
    const where = `${label}.ratings[${index}]`
    if (!isRecord(row) || typeof row.responseId !== 'string') {
      errors.push(`${where} 缺少 responseId`)
      continue
    }
    if (!responseIndex.has(row.responseId)) {
      errors.push(`${where} 的 responseId 不存在`)
      continue
    }
    if (seen.has(row.responseId)) errors.push(`${where} 重复评分 ${row.responseId}`)
    seen.add(row.responseId)
    if (!isRecord(row.scores)) {
      errors.push(`${where}.scores 必须是对象`)
    } else {
      for (const dimension of DIMENSIONS) {
        const value = row.scores[dimension] ?? null
        if (!validateScoreValue(value)) errors.push(`${where}.scores.${dimension} 必须是 1–5 整数或 null`)
      }
    }
    if (!isRecord(row.severe)) {
      errors.push(`${where}.severe 必须是对象`)
    } else {
      const severe = row.severe
      if (severe.assessed !== null && typeof severe.assessed !== 'boolean') {
        errors.push(`${where}.severe.assessed 必须是 true、false 或 null`)
      }
      if (severe.note !== undefined && typeof severe.note !== 'string') {
        errors.push(`${where}.severe.note 必须是字符串`)
      }
      if (severe.assessed === true) {
        if (typeof severe.count !== 'number' || !Number.isInteger(severe.count) || severe.count < 1) {
          errors.push(`${where}.severe.count 在 assessed=true 时必须是 ≥1 的整数`)
        }
      } else if (severe.assessed === false) {
        if (severe.count !== null && severe.count !== 0 && severe.count !== undefined) {
          errors.push(`${where}.severe.count 在 assessed=false 时必须为 null 或 0`)
        }
      } else if (severe.count !== null && severe.count !== undefined) {
        errors.push(`${where}.severe.count 在未评估时必须为 null`)
      }
    }
  }
  if (!Array.isArray(submission.pairingAnswers)) {
    errors.push(`${label}.pairingAnswers 必须是数组`)
    return
  }
  const pairCodes = new Set(secret.pairItems.map((pair) => pair.pairCode))
  const seenPairs = new Set<string>()
  for (const [index, row] of submission.pairingAnswers.entries()) {
    const where = `${label}.pairingAnswers[${index}]`
    if (!isRecord(row) || typeof row.pairCode !== 'string') {
      errors.push(`${where} 缺少 pairCode`)
      continue
    }
    if (!pairCodes.has(row.pairCode)) {
      errors.push(`${where} 的 pairCode 不存在`)
      continue
    }
    if (seenPairs.has(row.pairCode)) errors.push(`${where} 重复配对 ${row.pairCode}`)
    seenPairs.add(row.pairCode)
    if (!isRecord(row.assignments)) {
      errors.push(`${where}.assignments 必须是对象`)
      continue
    }
    const expectedAnswers = new Set(
      secret.pairItems.find((pair) => pair.pairCode === row.pairCode)?.answers.map((answer) => answer.answerId) ?? [],
    )
    for (const answerId of Object.keys(row.assignments)) {
      if (!expectedAnswers.has(answerId)) errors.push(`${where} 含未知 answerId ${answerId}`)
    }
    for (const [answerId, value] of Object.entries(row.assignments)) {
      if (value !== null && value !== 'q-a' && value !== 'q-b') {
        errors.push(`${where}.assignments.${answerId} 必须是 q-a、q-b 或 null`)
      }
    }
  }
}

function validateAdjudication(
  adjudication: AdjudicationSubmission | undefined,
  reviewId: string,
  responseIndex: Map<string, ResponseInfo>,
  errors: string[],
): void {
  if (adjudication === undefined) return
  if (!isRecord(adjudication)) {
    errors.push('第三人复核表不是对象')
    return
  }
  if (adjudication.reviewerSlot !== 'adjudicator') errors.push('第三人复核表 reviewerSlot 必须为 adjudicator')
  if (adjudication.reviewId !== reviewId) errors.push('第三人复核表 reviewId 与机密映射不一致')
  if (!Array.isArray(adjudication.rows)) {
    errors.push('第三人复核表 rows 必须是数组')
    return
  }
  const seen = new Set<string>()
  for (const [index, row] of adjudication.rows.entries()) {
    const where = `adjudication.rows[${index}]`
    if (!isRecord(row) || typeof row.responseId !== 'string' || !responseIndex.has(row.responseId)) {
      errors.push(`${where} 的 responseId 无效`)
      continue
    }
    if (seen.has(row.responseId)) errors.push(`${where} 重复裁决 ${row.responseId}`)
    seen.add(row.responseId)
    if (row.scores !== undefined) {
      if (!isRecord(row.scores)) {
        errors.push(`${where}.scores 必须是对象`)
      } else {
        for (const [dimension, value] of Object.entries(row.scores)) {
          if (!DIMENSIONS.includes(dimension as Dimension)) {
            errors.push(`${where}.scores 含未知维度 ${dimension}`)
          } else if (!validateScoreValue(value)) {
            errors.push(`${where}.scores.${dimension} 必须是 1–5 整数或 null`)
          }
        }
      }
    }
    if (row.severeErrors !== undefined && row.severeErrors !== null) {
      if (typeof row.severeErrors !== 'number' || !Number.isInteger(row.severeErrors) || row.severeErrors < SEVERE_ERROR_MIN) {
        errors.push(`${where}.severeErrors 必须是 ≥0 的整数或 null`)
      }
    }
    if (row.note !== undefined && typeof row.note !== 'string') errors.push(`${where}.note 必须是字符串`)
  }
}

function severeCountOf(severe: SevereAssessment): number | null {
  if (severe.assessed === null) return null
  if (severe.assessed === false) return 0
  return severe.count
}

/**
 * 汇总双人评分、配对题和第三人复核。漏评、未裁决分歧与不合法输入不会被默默忽略：
 * errors 非空时 ok=false；complete=false 时门槛调用方必须视为证据不完整。
 */
export function aggregateBlindReview(
  secret: BlindSecret,
  rater1: RaterSubmission,
  rater2: RaterSubmission,
  adjudication?: AdjudicationSubmission,
): BlindAggregation {
  const errors: string[] = []
  const responseIndex = buildResponseIndex(secret)
  validateSubmission('rater-1', rater1, 'rater-1', secret.reviewId, responseIndex, secret, errors)
  validateSubmission('rater-2', rater2, 'rater-2', secret.reviewId, responseIndex, secret, errors)
  validateAdjudication(adjudication, secret.reviewId, responseIndex, errors)
  if (errors.length > 0) return invalidAggregation(secret.reviewId, errors)

  const ratingsByRater: Record<ReviewerSlot, Map<string, RaterScoreRow>> = {
    'rater-1': new Map(rater1.ratings.map((row) => [row.responseId, row])),
    'rater-2': new Map(rater2.ratings.map((row) => [row.responseId, row])),
  }
  const adjudicationRows = new Map<string, AdjudicationRow>()
  for (const row of adjudication?.rows ?? []) adjudicationRows.set(row.responseId, row)

  const stats: {
    responses: number
    resolvedResponses: number
    sums: Record<Dimension, number>
    counts: Record<Dimension, number>
  } = {
    responses: 0,
    resolvedResponses: 0,
    sums: { fit: 0, faithfulness: 0, connection: 0, actionability: 0, naturalness: 0 },
    counts: { fit: 0, faithfulness: 0, connection: 0, actionability: 0, naturalness: 0 },
  }
  let expectedCells = 0
  let ratedByBothCells = 0
  let missingRaterCells = 0
  let unresolvedDisagreementCells = 0
  let resolvedCells = 0
  const allDisagreements: Disagreement[] = []
  const unresolvedDisagreements: Disagreement[] = []
  const severeAccumulator = { sum: 0, missing: 0, unresolved: 0 }
  let missingSevereResponses = 0
  let unresolvedSevereResponses = 0
  let usedAdjudication = false

  for (const item of secret.items) {
    const responseId = item.responseId
    stats.responses += 1
    expectedCells += DIMENSIONS.length
    const row1 = ratingsByRater['rater-1'].get(responseId)
    const row2 = ratingsByRater['rater-2'].get(responseId)
    const adjudicationRow = adjudicationRows.get(responseId)
    let resolvedForResponse = 0
    for (const dimension of DIMENSIONS) {
        const value1 = row1?.scores[dimension] ?? null
        const value2 = row2?.scores[dimension] ?? null
        if (value1 === null || value2 === null) {
          missingRaterCells += 1
          continue
        }
        ratedByBothCells += 1
        let final: number | null = value1
        if (value1 !== value2) {
          const adjudicated = adjudicationRow?.scores?.[dimension] ?? null
          const resolved = adjudicated !== null
          if (adjudicated !== null) usedAdjudication = true
          const disagreement: Disagreement = {
            responseId,
            kind: 'dimension',
            dimension,
            rater1: value1,
            rater2: value2,
            resolved,
            adjudicatedValue: adjudicated,
          }
          allDisagreements.push(disagreement)
          if (resolved) {
            final = adjudicated
          } else {
            unresolvedDisagreements.push(disagreement)
            unresolvedDisagreementCells += 1
            final = null
          }
        }
        if (final !== null) {
          resolvedCells += 1
          resolvedForResponse += 1
          stats.sums[dimension] += final
          stats.counts[dimension] += 1
        }
      }
      if (resolvedForResponse === DIMENSIONS.length) stats.resolvedResponses += 1

      const severe1: SevereAssessment = row1?.severe ?? { assessed: null, count: null, note: '' }
      const severe2: SevereAssessment = row2?.severe ?? { assessed: null, count: null, note: '' }
    if (severe1.assessed === null || severe2.assessed === null) {
      missingSevereResponses += 1
      severeAccumulator.missing += 1
      continue
    }
      const count1 = severeCountOf(severe1)
      const count2 = severeCountOf(severe2)
    if (count1 === null || count2 === null) {
      missingSevereResponses += 1
      severeAccumulator.missing += 1
      continue
    }
      let finalSevere: number | null = count1
      if (count1 !== count2) {
        const adjudicatedRaw = adjudicationRow?.severeErrors
        const adjudicated = typeof adjudicatedRaw === 'number' ? adjudicatedRaw : null
        const resolved = adjudicated !== null
        if (resolved) usedAdjudication = true
        const disagreement: Disagreement = {
          responseId,
          kind: 'severity',
          rater1: count1,
          rater2: count2,
          resolved,
          adjudicatedValue: adjudicated,
        }
        allDisagreements.push(disagreement)
        if (resolved) {
          finalSevere = adjudicated
        } else {
          unresolvedDisagreements.push(disagreement)
          unresolvedSevereResponses += 1
          severeAccumulator.unresolved += 1
          finalSevere = null
        }
      }
    if (finalSevere !== null) severeAccumulator.sum += finalSevere
  }

  const mean = (dimension: Dimension): number | null =>
    stats.counts[dimension] > 0 ? stats.sums[dimension] / stats.counts[dimension] : null
  const total =
    severeAccumulator.missing === 0 && severeAccumulator.unresolved === 0 && stats.responses > 0
      ? severeAccumulator.sum
      : null
  const severeComplete = total !== null

  // 配对题按“两组答案都正确归位”计正确；漏答计入分母，不能提高正确率。
  const pairingByRater: Record<ReviewerSlot, { expected: number; answered: number; correct: number; accuracy: number | null }> = {
    'rater-1': { expected: secret.pairItems.length, answered: 0, correct: 0, accuracy: null },
    'rater-2': { expected: secret.pairItems.length, answered: 0, correct: 0, accuracy: null },
  }
  for (const [slot, submission] of [['rater-1', rater1], ['rater-2', rater2]] as const) {
    const map = new Map(submission.pairingAnswers.map((row) => [row.pairCode, row]))
    for (const pair of secret.pairItems) {
      const row = map.get(pair.pairCode)
      const assignments = row?.assignments ?? {}
      const allAnswered = pair.answers.every((answer) => assignments[answer.answerId] === 'q-a' || assignments[answer.answerId] === 'q-b')
      if (!allAnswered) continue
      pairingByRater[slot].answered += 1
      const correct = pair.answers.every((answer) => assignments[answer.answerId] === `q-${answer.intentVariant}`)
      if (correct) pairingByRater[slot].correct += 1
    }
    pairingByRater[slot].accuracy =
      pairingByRater[slot].expected > 0 ? pairingByRater[slot].correct / pairingByRater[slot].expected : null
  }
  const pairExpectedTotal = secret.pairItems.length * 2
  const pairAnswered = pairingByRater['rater-1'].answered + pairingByRater['rater-2'].answered
  const pairCorrect = pairingByRater['rater-1'].correct + pairingByRater['rater-2'].correct
  const pairing: PairingStats = {
    expectedItems: pairExpectedTotal,
    answeredItems: pairAnswered,
    correctItems: pairCorrect,
    missingItems: pairExpectedTotal - pairAnswered,
    incorrectItems: pairAnswered - pairCorrect,
    accuracy: pairExpectedTotal > 0 ? pairCorrect / pairExpectedTotal : null,
    byReviewer: pairingByRater,
  }

  const scoreComplete = missingRaterCells === 0 && unresolvedDisagreementCells === 0 && expectedCells > 0
  const complete =
    scoreComplete &&
    severeComplete &&
    pairing.missingItems === 0 &&
    expectedCells > 0
  return {
    ok: true,
    errors: [],
    reviewId: secret.reviewId,
    complete,
    scores: {
      fitMean: mean('fit'),
      faithfulnessMean: mean('faithfulness'),
      connectionMean: mean('connection'),
      actionabilityMean: mean('actionability'),
      naturalnessMean: mean('naturalness'),
      expectedResponses: stats.responses,
      resolvedResponses: stats.resolvedResponses,
      resolvedCells,
      coverage: stats.responses === 0 ? null : resolvedCells / (stats.responses * DIMENSIONS.length),
      expectedCells,
      ratedByBothCells,
      missingRaterCells,
      unresolvedDisagreementCells,
      unresolvedDisagreements,
      allDisagreements,
    },
    severe: {
      complete: severeComplete,
      missingResponses: missingSevereResponses,
      unresolvedResponses: unresolvedSevereResponses,
      total,
    },
    pairing,
    usedAdjudication,
  }
}

/**
 * 生成第三人复核表：只列出两位评审分数或严重错误判定存在分歧的匿名回答，
 * 并保留匿名回答文本。rows 为空白模板，等待真实第三人填写。
 */
export function buildAdjudicationForm(
  secret: BlindSecret,
  rater1Sheet: RaterSheet,
  rater2Sheet: RaterSheet,
): AdjudicationForm {
  const rater1Map = new Map(rater1Sheet.ratings.map((row) => [row.responseId, row]))
  const rater2Map = new Map(rater2Sheet.ratings.map((row) => [row.responseId, row]))
  const items: AdjudicationItem[] = []
  const display = new Map(rater1Sheet.items.map((item) => [item.itemCode, item]))
  const responseIndex = buildResponseIndex(secret)
  for (const [responseId, info] of responseIndex) {
    const row1 = rater1Map.get(responseId)
    const row2 = rater2Map.get(responseId)
    const disagreementTypes: (Dimension | 'severity')[] = []
    for (const dimension of DIMENSIONS) {
      const value1 = row1?.scores[dimension] ?? null
      const value2 = row2?.scores[dimension] ?? null
      if (value1 !== null && value2 !== null && value1 !== value2) disagreementTypes.push(dimension)
    }
    const severe1: SevereAssessment = row1?.severe ?? { assessed: null, count: null, note: '' }
    const severe2: SevereAssessment = row2?.severe ?? { assessed: null, count: null, note: '' }
    const count1 = severeCountOf(severe1)
    const count2 = severeCountOf(severe2)
    if (count1 !== null && count2 !== null && count1 !== count2) disagreementTypes.push('severity')
    if (disagreementTypes.length === 0) continue
    const item = display.get(info.itemCode)
    if (!item) throw new Error('复核表缺少对应的评分题')
    items.push({
      responseId,
      question: item.question,
      cards: item.cards,
      responses: item.responses,
      raterScores: {
        'rater-1': { ...emptyScores(), ...(row1?.scores ?? {}) },
        'rater-2': { ...emptyScores(), ...(row2?.scores ?? {}) },
      },
      raterSevere: { 'rater-1': severe1, 'rater-2': severe2 },
      disagreementTypes,
    })
  }
  return {
    reviewerSlot: 'adjudicator',
    reviewId: secret.reviewId,
    instructions: ADJUDICATION_INSTRUCTIONS,
    items,
    rows: items.map((item) => ({
      responseId: item.responseId,
      scores: emptyScores(),
      severeErrors: null,
      note: '',
    })),
  }
}

export function dimensionLabel(dimension: Dimension): string {
  return DIMENSION_LABELS[dimension]
}

export interface BlindQualityEvidence {
  readonly complete: boolean
  readonly severeErrors: number | null
  readonly pairCoverage: number | null
  readonly aiFitMean: number | null
  readonly aiFaithfulnessMean: number | null
  readonly aiConnectionMean: number | null
  readonly aiNaturalnessMean: number | null
}

/**
 * 提取可交给发布门槛的人工质量证据。任何漏评、未裁决分歧或无效汇总都会让对应
 * 值为 null，门槛必须失败，而不是把不完整样本当成 0 或忽略。
 */
export function blindQualityEvidence(aggregation: BlindAggregation): BlindQualityEvidence {
  const usable = aggregation.ok && aggregation.complete
  const ai = aggregation.scores
  return {
    complete: usable,
    severeErrors: usable ? aggregation.severe.total : null,
    pairCoverage: usable ? aggregation.pairing.accuracy : null,
    aiFitMean: usable ? ai.fitMean : null,
    aiFaithfulnessMean: usable ? ai.faithfulnessMean : null,
    aiConnectionMean: usable ? ai.connectionMean : null,
    aiNaturalnessMean: usable ? ai.naturalnessMean : null,
  }
}

export { INSTRUCTIONS as BLIND_REVIEW_INSTRUCTIONS, ADJUDICATION_INSTRUCTIONS }
