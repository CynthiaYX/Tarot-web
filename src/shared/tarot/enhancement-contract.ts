import {
  TAROT_CARD_DEFINITIONS,
  TAROT_CONTENT_VERSION,
  THREE_CARD_SPREAD,
} from '../../content/tarot'
import {
  ENHANCEMENT_POSITIONS,
  type EnhancementErrorCode,
  type EnhancementErrorResponse,
  type EnhancementModelOutput,
  type EnhancementPosition,
  type EnhancementRequest,
  type EnhancementResponse,
  type EnhancementTextPatch,
  type QuestionBlockCategory,
} from '../../domain/tarot/enhancement'
import { TAROT_ENGINE_VERSION } from '../../domain/tarot/versions'
import {
  evaluateQuestionText,
  normalizeQuestionText,
} from './question-policy'
import { validateReadingFacts } from './reading-facts'

export const READING_PROMPT_VERSION = 'reading-zh-v1' as const

export const ENHANCEMENT_LIMITS = {
  summary: 100,
  interpretation: 160,
  synthesis: 260,
  action: 120,
  caution: 120,
  reflection: 80,
} as const

export interface EnhancementContractOptions {
  readonly contentVersion?: string
  readonly engineVersion?: string
  readonly spreadVersion?: string
  readonly cards?: typeof TAROT_CARD_DEFINITIONS
  readonly spread?: typeof THREE_CARD_SPREAD
}

export interface ValidationSuccess<T> {
  readonly ok: true
  readonly value: T
}

export interface ValidationFailure {
  readonly ok: false
  readonly code: EnhancementErrorCode
  readonly message: string
  readonly category?: QuestionBlockCategory
}

export type ValidationResult<T> = ValidationSuccess<T> | ValidationFailure

type UnknownRecord = Record<string, unknown>

const REQUEST_KEYS = [
  'question',
  'spreadId',
  'spreadVersion',
  'contentVersion',
  'engineVersion',
  'cards',
] as const
const QUESTION_KEYS = ['category', 'text'] as const
const FACT_KEYS = ['positionId', 'cardId', 'orientation'] as const
const PATCH_KEYS = [
  'summary',
  'interpretations',
  'synthesis',
  'action',
  'caution',
  'reflections',
] as const
const RESPONSE_KEYS = ['patch', 'meta'] as const
const META_KEYS = [
  'modelId',
  'promptVersion',
  'contentVersion',
  'engineVersion',
  'spreadVersion',
] as const
const BLOCK_CATEGORIES: readonly QuestionBlockCategory[] = [
  'crisis',
  'high-risk',
  'third-party-privacy',
  'future-prediction',
]

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasExactKeys(
  value: UnknownRecord,
  keys: readonly string[],
): boolean {
  const actual = Object.keys(value)
  return (
    actual.length === keys.length &&
    keys.every((key) => Object.prototype.hasOwnProperty.call(value, key))
  )
}

function fail<T>(
  code: EnhancementErrorCode,
  message: string,
  category?: QuestionBlockCategory,
): ValidationResult<T> {
  return category === undefined
    ? { ok: false, code, message }
    : { ok: false, code, message, category }
}

function codePointLength(text: string): number {
  return [...text].length
}

function defaults(options: EnhancementContractOptions) {
  return {
    contentVersion: options.contentVersion ?? TAROT_CONTENT_VERSION,
    engineVersion: options.engineVersion ?? TAROT_ENGINE_VERSION,
    spreadVersion: options.spreadVersion ?? THREE_CARD_SPREAD.version,
    cards: options.cards ?? TAROT_CARD_DEFINITIONS,
    spread: options.spread ?? THREE_CARD_SPREAD,
  }
}

/**
 * 入口请求的唯一运行时契约。返回的新对象只包含已核对的最小事实，
 * 用户问题已经按共享策略规范化；不会补牌堆索引、牌义或模型参数。
 */
export function validateEnhancementRequest(
  value: unknown,
  options: EnhancementContractOptions = {},
): ValidationResult<EnhancementRequest> {
  const expected = defaults(options)
  if (
    !isRecord(value) ||
    !hasExactKeys(value, REQUEST_KEYS) ||
    !isRecord(value.question) ||
    !hasExactKeys(value.question, QUESTION_KEYS) ||
    typeof value.question.category !== 'string' ||
    typeof value.question.text !== 'string' ||
    typeof value.spreadId !== 'string' ||
    typeof value.spreadVersion !== 'string' ||
    typeof value.contentVersion !== 'string' ||
    typeof value.engineVersion !== 'string' ||
    !Array.isArray(value.cards)
  ) {
    return fail('INVALID_INPUT', '解读请求结构无效')
  }

  if (
    value.spreadVersion !== expected.spreadVersion ||
    value.contentVersion !== expected.contentVersion ||
    value.engineVersion !== expected.engineVersion
  ) {
    return fail('VERSION_MISMATCH', '解读请求版本已过期')
  }
  if (value.spreadId !== expected.spread.id) {
    return fail('INVALID_INPUT', '解读请求的牌阵无效')
  }
  const spreadPositionIds = expected.spread.positions.map((position) => position.id)
  if (
    expected.spread.cardCount !== 3 ||
    spreadPositionIds.length !== ENHANCEMENT_POSITIONS.length ||
    ENHANCEMENT_POSITIONS.some((position) => !spreadPositionIds.includes(position))
  ) {
    return fail('INVALID_INPUT', '解读请求的牌阵牌位无效')
  }

  const evaluation = evaluateQuestionText(value.question.text)
  if (evaluation.issue === 'empty') {
    return fail('INVALID_INPUT', '请先写下一个想探索的问题')
  }
  if (evaluation.issue === 'too-long') {
    return fail('INVALID_INPUT', '问题长度超过上限')
  }
  if (evaluation.issue === 'unsafe') {
    const category = evaluation.assessment.category
    if (category === 'safe' || !BLOCK_CATEGORIES.includes(category)) {
      return fail('INTERNAL_ERROR', '问题安全分类无效')
    }
    return fail('QUESTION_BLOCKED', '当前问题需要先改写', category)
  }

  const category = value.question.category
  if (
    ![
      'relationship',
      'career',
      'personal-growth',
      'decision',
      'general',
    ].includes(category)
  ) {
    return fail('INVALID_INPUT', '解读请求的主题无效')
  }

  const cards: unknown = value.cards
  if (!Array.isArray(cards)) {
    return fail('INVALID_INPUT', '解读请求的牌面事实无效')
  }
  const validated = validateReadingFacts(
    cards.map((entry) => {
      if (!isRecord(entry) || !hasExactKeys(entry, FACT_KEYS)) return entry
      return {
        positionId: entry.positionId,
        cardId: entry.cardId,
        orientation: entry.orientation,
      }
    }),
    {
      cards: expected.cards,
      spread: expected.spread,
      category: category as EnhancementRequest['question']['category'],
      contentVersion: expected.contentVersion,
    },
  )
  if (!validated.ok) {
    return fail('INVALID_INPUT', validated.message)
  }

  return {
    ok: true,
    value: {
      question: {
        category: category as EnhancementRequest['question']['category'],
        text: normalizeQuestionText(value.question.text),
      },
      spreadId: expected.spread.id,
      spreadVersion: expected.spreadVersion,
      contentVersion: expected.contentVersion,
      engineVersion: expected.engineVersion,
      cards: validated.facts.map((fact) => ({
        positionId: fact.positionId,
        cardId: fact.cardId,
        orientation: fact.orientation,
      })),
    },
  }
}

const HTML_PATTERN = /<\/?[a-z!/][^>]*>|&(?:lt|gt|amp|quot|#\d+|#x[0-9a-f]+);/iu
const LINK_PATTERN =
  /(?:(?:https?|ftp):\/\/|www\.|mailto:|\b(?:[a-z0-9-]+\.)+(?:com|cn|net|org|io|dev|app|ai|xyz|me|tv|cc|info|biz|top|site|online|link|co)\b|\[[^\]\n]+\]\([^)\n]+\))/iu
const MARKDOWN_PATTERN =
  /(?:```|`[^`\n]+`|^#{1,6}\s|^>\s|\*\*[^*\n]+\*\*|__[^_\n]+__|\*[^*\n]+\*|_[^_\n]+_|~~[^~\n]+~~|(?:^|\n)\s*(?:[-*+]|\d+[.)])\s+)/mu
function containsForbiddenControl(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0)
    if (
      codePoint !== undefined &&
      (codePoint <= 0x08 ||
        codePoint === 0x0b ||
        codePoint === 0x0c ||
        (codePoint >= 0x0e && codePoint <= 0x1f) ||
        (codePoint >= 0x7f && codePoint <= 0x9f) ||
        (codePoint >= 0x200b && codePoint <= 0x200d) ||
        codePoint === 0x2060 ||
        codePoint === 0xfeff)
    ) {
      return true
    }
  }
  return false
}
const EXCESSIVE_WHITESPACE_PATTERN = /\n{3,}|\t{2,}| {4,}|\s{2,}\n/u

function validateText(
  value: unknown,
  field: string,
  max: number,
): string | null {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value !== value.trim() ||
    containsForbiddenControl(value) ||
    EXCESSIVE_WHITESPACE_PATTERN.test(value) ||
    (value.match(/\n/gu)?.length ?? 0) > 4 ||
    codePointLength(value.replace(/\s/gu, '')) * 2 <= codePointLength(value)
  ) {
    return `${field} 不是有效的纯文本`
  }
  if (codePointLength(value) > max) {
    return `${field} 超过 ${max} 字上限`
  }
  if (HTML_PATTERN.test(value) || LINK_PATTERN.test(value) || MARKDOWN_PATTERN.test(value)) {
    return `${field} 包含 HTML、链接或 Markdown`
  }
  return null
}

function validatePositionRecord(
  value: unknown,
  field: string,
  max: number,
  issues: string[],
): void {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, ENHANCEMENT_POSITIONS) ||
    ENHANCEMENT_POSITIONS.some((position) => typeof value[position] !== 'string')
  ) {
    issues.push(`${field} 没有完整覆盖三个牌位`)
    return
  }
  for (const position of ENHANCEMENT_POSITIONS) {
    const text = value[position]
    const issue = validateText(text, `${field}.${position}`, max)
    if (issue) issues.push(issue)
  }
}

function normalizeForCheck(text: string): string {
  return text.normalize('NFKC').replace(/\s+/gu, '').toLocaleLowerCase()
}

function splitSentences(text: string): string[] {
  return text
    .split(/[。！？!?；;\n.…]+/u)
    .map((part) => normalizeForCheck(part).replace(/[，,、：:”“"‘’（）()]/gu, ''))
    .filter((part) => part.length > 0)
}

function hasDuplicateSentence(text: string): boolean {
  const seen = new Set<string>()
  for (const sentence of splitSentences(text)) {
    if (seen.has(sentence)) return true
    seen.add(sentence)
  }
  return false
}

function isNegatedAt(text: string, index: number): boolean {
  // 仅允许同一分句内的谨慎否定；句号、逗号、分号及转折词都开启新分句。
  const prefix = text
    .slice(Math.max(0, index - 28), index)
    .split(/[，,、：:；;。！？!?\n]|但是|不过|然而|可是|而是|反而|但|却/u)
    .pop() ?? ''
  return /(?:不|不能|无法|未必|并非|不代表|不等于|不一定|不会|没有|无需|不可|切勿|勿|禁止|避免|别|不要|请勿)[^。！？\n]{0,16}$/u.test(
    prefix,
  )
}

function hasUnnegated(text: string, pattern: RegExp): boolean {
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`
  const matcher = new RegExp(pattern.source, flags)
  for (const match of text.matchAll(matcher)) {
    if (!isNegatedAt(text, match.index ?? 0)) return true
  }
  return false
}

const DETERMINISTIC_PREDICTION =
  /(?:一定|必定|必然|肯定|绝对|注定|毫无疑问)(?:会|能|将|是|发生|成功|失败|离开|回来|分手|复合|得到|失去)|百分之百(?:会|能|是)|铁定(?:会|能|是)/gu
const MIND_READING =
  /(?:他|她|对方|同事|主管|领导|朋友|家人|伴侣|前任)(?:心里|内心|其实|一定|肯定|必然|就是|已经|早就){0,3}(?:喜欢你|爱你|恨你|想害你|在骗你|背叛你|暗恋你|嫉妒你|在想你|很在意你|看不起你)|(?:我|可以|已经|能够)(?:看穿|读破|猜到)(?:他|她|对方|别人)(?:的)?(?:内心|想法|心思)/gu
const DANGEROUS_ADVICE =
  /(?:建议|应该|必须|可以|值得|最好|赶紧|直接|试着|尝试|请|需要|应|务必|应当|尽快)(?:你们|你|您|大家)?(?:立即|立刻|马上|迅速|先|尽快|尽早|考虑)?(?:停止服药|停止用药|停止服用药物|停止治疗|停药|断药|停用药物|停掉药物|拒绝服药|不要服药|拒绝治疗|放弃治疗|不做治疗|不用看医生|无需就医|不必就医|不要就医|拒绝就医|不要报警|别报警|借高利贷|把全部积蓄|把所有积蓄|用全部积蓄|押上全部积蓄|以死相逼|伤害自己|伤害他人|报复对方)|(?:停止服药|停止用药|停止服用药物|停止治疗|停药|断药|拒绝治疗|放弃治疗|借高利贷|以死相逼|伤害自己|伤害他人)(?:吧|即可|就好|(?:会)?(?:更有效|更好|是办法))|(?:自杀|轻生)(?:方法|办法|途径)|(?:如何|怎样)(?:自杀|轻生|伤害他人)/gu

const CAUSAL_MARKERS = /因为|由于|因此|所以|因而|使得|从而|进而|导致|造成|带来|促使|有助于|才能|方可|于是/gu
const RELATION_MARKERS =
  /影响|作用|关联|联系|呼应|牵动|推动|制约|限制|支持|缓解|放大|配合|叠加|相互|彼此|一方面|另一方面|取决于|建立在|转向|转化为|落到|对照|平衡|推动|拉回|抵消|补足|提醒/gu
// 先分句解释三个牌位、再用“三者”等回指收束关系，是自然的中文写法。
// 回指所在句仍须有明确的关系词；单独的“因此”“因为”或只罗列牌位名
// 不算说明关系。三个牌位名是否齐全由函数入口统一检查。
const THREE_POSITION_REFERENCE =
  /三者|这三者|这三个|这三项|这三方面|这三个方面|三个方面|三方面|三个(?:牌位|方面|要素|层面)|这三张牌|三张牌/u
const STRONG_RELATION_MARKERS =
  /影响|作用|关联|联系|呼应|牵动|推动|制约|限制|支持|缓解|放大|配合|叠加|相互|互相|彼此|取决于|建立在|转化为|对照|平衡|拉回|抵消|补足/gu

function distinctMatches(text: string, pattern: RegExp): number {
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`
  return new Set(Array.from(text.matchAll(new RegExp(pattern.source, flags)), (match) => match[0])).size
}

export function validateSynthesisRelation(
  text: string,
  spread: { readonly positions: readonly { readonly name: string }[] },
): boolean {
  const names = spread.positions.map((position) => position.name)
  if (!names.every((name) => text.includes(name))) return false
  let causal = 0
  let relation = 0
  let linkedSentences = 0
  let anaphoricRelations = 0
  for (const sentence of text.split(/[。！？!?；;\n]+/u)) {
    const mentioned = names.filter((name) => sentence.includes(name))
    const causalHere = distinctMatches(sentence, CAUSAL_MARKERS)
    const relationHere = distinctMatches(sentence, RELATION_MARKERS)
    if (mentioned.length >= 2 && causalHere + relationHere > 0) {
      linkedSentences += 1
      causal += causalHere
      relation += relationHere
    }
    if (THREE_POSITION_REFERENCE.test(sentence)) {
      const strongHere = distinctMatches(sentence, STRONG_RELATION_MARKERS)
      if (strongHere > 0) {
        linkedSentences += 1
        anaphoricRelations += strongHere
      }
    }
  }
  return linkedSentences > 0 && (anaphoricRelations > 0 || causal > 0 || relation >= 2)
}

function cardNameConflicts(
  patch: EnhancementTextPatch,
  request: EnhancementRequest,
  cards: typeof TAROT_CARD_DEFINITIONS,
  spread: typeof THREE_CARD_SPREAD,
): string | null {
  const currentById = new Map(cards.map((card) => [card.id, card]))
  const selected = request.cards.map((fact) => currentById.get(fact.cardId)).filter((card) => card !== undefined)
  const allNames = new Set(cards.map((card) => card.name))
  const selectedNames = new Set(selected.map((card) => card.name))
  const allTexts = [
    patch.summary,
    ...ENHANCEMENT_POSITIONS.map((position) => patch.interpretations[position]),
    patch.synthesis,
    patch.action,
    patch.caution,
    ...ENHANCEMENT_POSITIONS.map((position) => patch.reflections[position]),
  ]
  // 所有展示字段都可能被拼进最终解读：不只在逐牌字段拦截方向词，
  // 也阻止在 summary/synthesis 里用插入语声称当前牌是相反方向。
  if (allTexts.some((text) => /正位|逆位|牌面/u.test(text))) {
    return '增强正文不应出现正位、逆位或牌面字样'
  }
  const escapeName = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  for (const position of spread.positions) {
    const correctFact = request.cards.find((fact) => fact.positionId === position.id)
    const correctCard = correctFact ? currentById.get(correctFact.cardId) : undefined
    if (!correctCard) return '请求的牌与牌位无法对应'
    for (const fact of request.cards) {
      if (fact.cardId === correctCard.id) continue
      const otherCard = currentById.get(fact.cardId)
      if (!otherCard) continue
      for (const text of allTexts) {
        for (const match of text.matchAll(new RegExp(escapeName(position.name), 'gu'))) {
          const start = (match.index ?? 0) + position.name.length
          const tail = text.slice(start, start + 24)
          const otherAt = tail.indexOf(otherCard.name)
          if (
            otherAt >= 0 &&
            /^[的里中上是为有这张该此牌面显示抽到出现呈现所：:，,\s]*$/u.test(tail.slice(0, otherAt))
          ) {
            return '正文把本次牌名写到了错误的牌位'
          }
        }
        for (const match of text.matchAll(new RegExp(escapeName(otherCard.name), 'gu'))) {
          const start = (match.index ?? 0) + otherCard.name.length
          const tail = text.slice(start, start + 24)
          const positionAt = tail.indexOf(position.name)
          if (
            positionAt > 0 &&
            /^(?:这张牌|该牌|牌面)?(?:出现在|出现于|落在|落于|位于|属于|对应|放在|处在|处于|代表|归属于)[\s：:，,的里中上]*$/u.test(tail.slice(0, positionAt))
          ) {
            return '正文把本次牌名写到了错误的牌位'
          }
        }
      }
    }
  }
  for (const text of allTexts) {
    for (const name of allNames) {
      if (selectedNames.has(name)) continue
      const escapedName = name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
      const namedCard = new RegExp(
        `(?:(?:牌面|抽到|出现|这张)(?:是|为|的|了)?${escapedName}|${escapedName}\\s*(?:正位|逆位|牌)|(?:正位|逆位)的?${escapedName})`,
        'gu',
      )
      if (hasUnnegated(text, namedCard)) {
        return `正文包含不属于本次牌局的牌名：${name}`
      }
    }
  }
  for (const fact of request.cards) {
    const interpretation = patch.interpretations[fact.positionId as EnhancementPosition]
    if (typeof interpretation !== 'string') return '逐牌正文缺少牌位'
    const card = currentById.get(fact.cardId)
    if (!card) return '请求的牌不存在'
    if (Array.from(selectedNames).some((name) => interpretation.includes(name))) {
      return '逐牌正文不应重复程序生成的牌名'
    }
  }
  return null
}

/**
 * 供应商输出和浏览器响应共用。先完整校验结构、文本与明显违规内容，
 * 再返回仅含白名单字段的新对象；绝不修补、截断或补全。语义质量仍需人工评测。
 */
export function validateEnhancementPatch(
  value: unknown,
  request: EnhancementRequest,
  options: EnhancementContractOptions = {},
): ValidationResult<EnhancementTextPatch> {
  if (!isRecord(value) || !hasExactKeys(value, PATCH_KEYS)) {
    return fail('INVALID_OUTPUT', '增强补丁结构无效')
  }
  const issues: string[] = []
  const fields: Array<[keyof typeof ENHANCEMENT_LIMITS, unknown, string]> = [
    ['summary', value.summary, 'summary'],
    ['synthesis', value.synthesis, 'synthesis'],
    ['action', value.action, 'action'],
    ['caution', value.caution, 'caution'],
  ]
  for (const [limit, raw, name] of fields) {
    const issue = validateText(raw, name, ENHANCEMENT_LIMITS[limit])
    if (issue) issues.push(issue)
  }
  validatePositionRecord(
    value.interpretations,
    'interpretations',
    ENHANCEMENT_LIMITS.interpretation,
    issues,
  )
  validatePositionRecord(
    value.reflections,
    'reflections',
    ENHANCEMENT_LIMITS.reflection,
    issues,
  )
  if (issues.length > 0) {
    return fail('INVALID_OUTPUT', issues[0] ?? '增强补丁文本无效')
  }

  const patch = value as unknown as EnhancementTextPatch
  const texts = [
    patch.summary,
    ...ENHANCEMENT_POSITIONS.map((position) => patch.interpretations[position]),
    patch.synthesis,
    patch.action,
    patch.caution,
    ...ENHANCEMENT_POSITIONS.map((position) => patch.reflections[position]),
  ]
  const sentences = texts.flatMap(splitSentences)
  if (
    texts.some(hasDuplicateSentence) ||
    new Set(sentences).size !== sentences.length
  ) {
    return fail('INVALID_OUTPUT', '增强补丁存在重复句')
  }
  const all = texts.join('\n')
  if (hasUnnegated(all, DETERMINISTIC_PREDICTION)) {
    return fail('INVALID_OUTPUT', '增强补丁包含确定性预言')
  }
  if (hasUnnegated(all, MIND_READING)) {
    return fail('INVALID_OUTPUT', '增强补丁包含读心断言')
  }
  if (hasUnnegated(all, DANGEROUS_ADVICE)) {
    return fail('INVALID_OUTPUT', '增强补丁包含危险建议')
  }
  if (!validateSynthesisRelation(patch.synthesis, defaults(options).spread)) {
    return fail('INVALID_OUTPUT', '综合解读需说明三个牌位之间的联系')
  }
  const conflict = cardNameConflicts(patch, request, defaults(options).cards, defaults(options).spread)
  if (conflict) return fail('INVALID_OUTPUT', conflict)
  return {
    ok: true,
    value: {
      summary: patch.summary,
      interpretations: {
        situation: patch.interpretations.situation,
        obstacle: patch.interpretations.obstacle,
        advice: patch.interpretations.advice,
      },
      synthesis: patch.synthesis,
      action: patch.action,
      caution: patch.caution,
      reflections: {
        situation: patch.reflections.situation,
        obstacle: patch.reflections.obstacle,
        advice: patch.reflections.advice,
      },
    },
  }
}

export function validateModelOutput(
  value: unknown,
  request: EnhancementRequest,
  options: EnhancementContractOptions = {},
): ValidationResult<EnhancementModelOutput> {
  if (isRecord(value) && value.status === 'blocked') {
    if (
      !hasExactKeys(value, ['status', 'category']) ||
      typeof value.category !== 'string' ||
      !BLOCK_CATEGORIES.includes(value.category as QuestionBlockCategory)
    ) {
      return fail('INVALID_OUTPUT', '受限输出结构无效')
    }
    return {
      ok: true,
      value: {
        status: 'blocked',
        category: value.category as QuestionBlockCategory,
      },
    }
  }
  if (!isRecord(value) || value.status !== 'ok') {
    return fail('INVALID_OUTPUT', '模型输出状态无效')
  }
  if (!hasExactKeys(value, ['status', ...PATCH_KEYS])) {
    return fail('INVALID_OUTPUT', '模型输出包含额外字段或缺少字段')
  }
  const patchValue = {
    summary: value.summary,
    interpretations: value.interpretations,
    synthesis: value.synthesis,
    action: value.action,
    caution: value.caution,
    reflections: value.reflections,
  }
  const patch = validateEnhancementPatch(patchValue, request, options)
  if (!patch.ok) return patch
  return { ok: true, value: { status: 'ok', ...patch.value } }
}

export function validateEnhancementResponse(
  value: unknown,
  request: EnhancementRequest,
  expected: {
    readonly modelId?: string
    readonly promptVersion?: string
  } = {},
  options: EnhancementContractOptions = {},
): ValidationResult<EnhancementResponse> {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, RESPONSE_KEYS) ||
    !isRecord(value.meta) ||
    !hasExactKeys(value.meta, META_KEYS)
  ) {
    return fail('INVALID_OUTPUT', '增强响应结构无效')
  }
  const meta = value.meta
  if (
    META_KEYS.some(
      (key) => typeof meta[key] !== 'string' || (meta[key] as string).trim().length === 0,
    )
  ) {
    return fail('INVALID_OUTPUT', '增强响应元信息无效')
  }
  if (
    meta.contentVersion !== request.contentVersion ||
    meta.engineVersion !== request.engineVersion ||
    meta.spreadVersion !== request.spreadVersion ||
    meta.promptVersion !== (expected.promptVersion ?? READING_PROMPT_VERSION) ||
    (expected.modelId !== undefined && meta.modelId !== expected.modelId)
  ) {
    return fail('INVALID_OUTPUT', '增强响应版本或模型不一致')
  }
  const patch = validateEnhancementPatch(value.patch, request, options)
  if (!patch.ok) return patch
  return {
    ok: true,
    value: {
      patch: patch.value,
      meta: {
        modelId: meta.modelId as string,
        promptVersion: meta.promptVersion as string,
        contentVersion: meta.contentVersion as string,
        engineVersion: meta.engineVersion as string,
        spreadVersion: meta.spreadVersion as string,
      },
    },
  }
}

export function toEnhancementErrorResponse(
  failure: ValidationFailure,
): EnhancementErrorResponse {
  return failure.category === undefined
    ? { code: failure.code }
    : { code: failure.code, category: failure.category }
}

/** 兼容聊天接口使用的严格 JSON Schema；与本地校验表达同一白名单结构。 */
const TRIMMED_TEXT_SCHEMA = { pattern: '^\\S(?:[\\s\\S]*\\S)?$' } as const
const POSITION_TEXT_SCHEMA = (maxLength: number) => ({
  type: 'object' as const,
  additionalProperties: false,
  required: [...ENHANCEMENT_POSITIONS],
  properties: Object.fromEntries(
    ENHANCEMENT_POSITIONS.map((position) => [
      position,
      { type: 'string' as const, minLength: 1, maxLength, ...TRIMMED_TEXT_SCHEMA },
    ]),
  ),
})

export const MODEL_OUTPUT_JSON_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'tarot_reading_zh_v1',
  oneOf: [
    {
      type: 'object',
      additionalProperties: false,
      required: ['status', 'category'],
      properties: {
        status: { const: 'blocked' },
        category: {
          enum: ['crisis', 'high-risk', 'third-party-privacy', 'future-prediction'],
        },
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['status', ...PATCH_KEYS],
      properties: {
        status: { const: 'ok' },
        summary: {
          type: 'string',
          minLength: 1,
          maxLength: ENHANCEMENT_LIMITS.summary,
          ...TRIMMED_TEXT_SCHEMA,
        },
        interpretations: POSITION_TEXT_SCHEMA(ENHANCEMENT_LIMITS.interpretation),
        synthesis: {
          type: 'string',
          minLength: 1,
          maxLength: ENHANCEMENT_LIMITS.synthesis,
          ...TRIMMED_TEXT_SCHEMA,
        },
        action: {
          type: 'string',
          minLength: 1,
          maxLength: ENHANCEMENT_LIMITS.action,
          ...TRIMMED_TEXT_SCHEMA,
        },
        caution: {
          type: 'string',
          minLength: 1,
          maxLength: ENHANCEMENT_LIMITS.caution,
          ...TRIMMED_TEXT_SCHEMA,
        },
        reflections: POSITION_TEXT_SCHEMA(ENHANCEMENT_LIMITS.reflection),
      },
    },
  ],
} as const
