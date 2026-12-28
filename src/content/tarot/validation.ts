import type {
  MeaningBlock,
  SpreadDefinition,
  TarotCardDefinition,
} from '@/domain/tarot'
import { TAROT_CONTENT_VERSION } from './metadata'
import { TAROT_THREAD_DEFINITIONS } from './threads'

export interface ContentValidationIssue {
  readonly path: string
  readonly message: string
}

const MEANING_TEXT_FIELDS = ['core', 'imbalance', 'tension'] as const
const MEANING_FIELDS = new Set<string>([...MEANING_TEXT_FIELDS, 'expressions', 'threads'])

const THREAD_IDS = new Set<string>(
  TAROT_THREAD_DEFINITIONS.map((thread) => thread.id),
)

const QUALITY_MARKERS: readonly RegExp[] = [
  /\b(?:TODO|TBD|FIXME)\b/iu,
  /\blorem ipsum\b/iu,
  /待补充|待完善|待填写|此处填写|占位文本|示例牌义/u,
  /记录一个与建议牌位相关的具体观察|可以先回到可观察的事实、个人边界和能够调整的下一步|可以考虑：/u,
]

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0

function normalizeMeaningText(text: string): string {
  return text.trim().replace(/\s+/gu, ' ')
}

function validateMeaningBlock(
  meaning: MeaningBlock,
  path: string,
  seenMeaningTexts: Map<string, string>,
): ContentValidationIssue[] {
  const issues: ContentValidationIssue[] = []

  if (!meaning || typeof meaning !== 'object' || Array.isArray(meaning)) {
    return [{ path, message: '牌义必须是对象' }]
  }

  for (const field of Object.keys(meaning)) {
    if (!MEANING_FIELDS.has(field)) {
      issues.push({ path: `${path}.${field}`, message: '基础牌义不应包含额外字段' })
    }
  }

  function checkText(text: unknown, fieldPath: string): void {
    if (!isNonEmptyString(text)) {
      issues.push({ path: fieldPath, message: '必须是非空字符串' })
      return
    }
    if (QUALITY_MARKERS.some((marker) => marker.test(text))) {
      issues.push({ path: fieldPath, message: '牌义正文不能包含占位标记或已退役的模板套话' })
    }
    const normalized = normalizeMeaningText(text)
    const firstPath = seenMeaningTexts.get(normalized)
    if (firstPath) {
      issues.push({ path: fieldPath, message: `牌义文本不能与其他条目重复（首次出现于 ${firstPath}）` })
    } else {
      seenMeaningTexts.set(normalized, fieldPath)
    }
  }

  for (const field of MEANING_TEXT_FIELDS) checkText(meaning[field], `${path}.${field}`)
  if (!Array.isArray(meaning.expressions) || ![2, 3].includes(meaning.expressions.length)) {
    issues.push({ path: `${path}.expressions`, message: '必须有 2–3 个可观察的表现' })
  } else {
    for (const [index, text] of meaning.expressions.entries()) {
      checkText(text, `${path}.expressions[${index}]`)
    }
  }

  if (!Array.isArray(meaning.threads) || meaning.threads.length < 1 || meaning.threads.length > 3) {
    issues.push({ path: `${path}.threads`, message: '必须有 1–3 条语义线索' })
  } else {
    const seen = new Set<string>()
    for (const [index, thread] of meaning.threads.entries()) {
      const threadPath = `${path}.threads[${index}]`
      if (typeof thread !== 'string' || !THREAD_IDS.has(thread)) {
        issues.push({ path: threadPath, message: '必须是受控语义线索之一' })
      } else if (seen.has(thread)) {
        issues.push({ path: threadPath, message: '语义线索不能重复' })
      } else {
        seen.add(thread)
      }
    }
  }

  return issues
}

export function validateTarotCardDefinitions(
  cards: readonly TarotCardDefinition[],
): readonly ContentValidationIssue[] {
  const issues: ContentValidationIssue[] = []
  const ids = new Set<string>()
  const imageKeys = new Set<string>()
  const seenMeaningTexts = new Map<string, string>()

  if (cards.length !== 78) {
    issues.push({ path: 'cards', message: '必须恰好包含 78 张牌' })
  }

  const majorCount = cards.filter((card) => card.arcana === 'major').length
  if (majorCount !== 22) {
    issues.push({ path: 'cards.major', message: '大阿卡纳必须包含 22 张牌' })
  }

  const minorCount = cards.filter((card) => card.arcana === 'minor').length
  if (minorCount !== 56) {
    issues.push({ path: 'cards.minor', message: '小阿卡纳必须包含 56 张牌' })
  }

  for (const suit of ['wands', 'cups', 'swords', 'pentacles'] as const) {
    const suitCount = cards.filter(
      (card) => card.arcana === 'minor' && card.suit === suit,
    ).length
    if (suitCount !== 14) {
      issues.push({
        path: `cards.suits.${suit}`,
        message: '每种花色必须包含 14 张牌',
      })
    }
  }

  cards.forEach((card, index) => {
    const path = `cards[${index}]`

    if (!isNonEmptyString(card.id)) {
      issues.push({ path: `${path}.id`, message: '必须是非空字符串' })
    } else if (ids.has(card.id)) {
      issues.push({ path: `${path}.id`, message: 'cardId 不能重复' })
    } else {
      ids.add(card.id)
    }

    if (!isNonEmptyString(card.name)) {
      issues.push({ path: `${path}.name`, message: '必须是非空字符串' })
    }
    if (!isNonEmptyString(card.imageKey)) {
      issues.push({ path: `${path}.imageKey`, message: '必须是非空字符串' })
    } else if (imageKeys.has(card.imageKey)) {
      issues.push({ path: `${path}.imageKey`, message: 'imageKey 不能重复' })
    } else {
      imageKeys.add(card.imageKey)
    }
    if (
      !Array.isArray(card.keywords) ||
      card.keywords.length === 0 ||
      card.keywords.some((keyword) => !isNonEmptyString(keyword))
    ) {
      issues.push({ path: `${path}.keywords`, message: '必须是非空字符串数组' })
    }
    if (!isNonEmptyString(card.contentVersion)) {
      issues.push({
        path: `${path}.contentVersion`,
        message: '必须是非空字符串',
      })
    } else if (card.contentVersion !== TAROT_CONTENT_VERSION) {
      issues.push({
        path: `${path}.contentVersion`,
        message: '牌义版本必须与当前内容版本一致',
      })
    }

    if (card.arcana === 'major' && card.suit !== null) {
      issues.push({ path: `${path}.suit`, message: '大阿卡纳不能有花色' })
    }
    if (
      card.arcana === 'minor' &&
      !['wands', 'cups', 'swords', 'pentacles'].includes(card.suit as string)
    ) {
      issues.push({ path: `${path}.suit`, message: '小阿卡纳必须指定花色' })
    }

    for (const oldField of ['career', 'domainMeanings']) {
      if (oldField in card) {
        issues.push({ path: `${path}.${oldField}`, message: '牌库不能包含旧主题牌义' })
      }
    }
    issues.push(...validateMeaningBlock(card.upright, `${path}.upright`, seenMeaningTexts))
    issues.push(...validateMeaningBlock(card.reversed, `${path}.reversed`, seenMeaningTexts))
  })

  return issues
}

export function validateSpreadDefinition(
  spread: SpreadDefinition,
): readonly ContentValidationIssue[] {
  const issues: ContentValidationIssue[] = []
  const positionIds = spread.positions.map((position) => position.id)
  const revealOrder = [...spread.revealOrder]

  if (spread.cardCount !== 3 || spread.positions.length !== 3) {
    issues.push({ path: 'spread.cardCount', message: '首版牌阵必须恰好包含三张牌' })
  }
  if (new Set(positionIds).size !== positionIds.length) {
    issues.push({ path: 'spread.positions', message: '牌位 ID 不能重复' })
  }
  if (new Set(revealOrder).size !== revealOrder.length) {
    issues.push({ path: 'spread.revealOrder', message: 'revealOrder 不能重复' })
  }
  if (
    positionIds.length !== revealOrder.length ||
    positionIds.some((positionId) => !revealOrder.includes(positionId)) ||
    revealOrder.some((positionId) => !positionIds.includes(positionId))
  ) {
    issues.push({
      path: 'spread.revealOrder',
      message: 'revealOrder 必须完整覆盖所有牌位',
    })
  }
  if (spread.layout !== 'horizontal') {
    issues.push({ path: 'spread.layout', message: '首版三牌阵必须使用 horizontal 布局' })
  }
  if (!isNonEmptyString(spread.id) || !isNonEmptyString(spread.name)) {
    issues.push({ path: 'spread', message: '牌阵 ID 和名称必须非空' })
  }
  if (!isNonEmptyString(spread.version)) {
    issues.push({ path: 'spread.version', message: '牌阵版本必须非空' })
  }

  spread.positions.forEach((position, index) => {
    const path = `spread.positions[${index}]`
    if (!isNonEmptyString(position.id)) {
      issues.push({ path: `${path}.id`, message: '牌位 ID 必须非空' })
    }
    if (!isNonEmptyString(position.name)) {
      issues.push({ path: `${path}.name`, message: '牌位名称必须非空' })
    }
    if (!isNonEmptyString(position.instruction)) {
      issues.push({ path: `${path}.instruction`, message: '牌位指令必须非空' })
    }
    if (![position.x, position.y, position.rotation].every(Number.isFinite)) {
      issues.push({ path, message: '牌位坐标和旋转角度必须是有限数字' })
    }
  })

  return issues
}
