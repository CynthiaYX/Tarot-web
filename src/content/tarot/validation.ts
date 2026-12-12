import type {
  MeaningBlock,
  QuestionCategory,
  SpreadDefinition,
  TarotCardDefinition,
} from '@/domain/tarot'

export interface ContentValidationIssue {
  readonly path: string
  readonly message: string
}

const QUESTION_CATEGORIES: readonly QuestionCategory[] = [
  'relationship',
  'career',
  'personal-growth',
  'decision',
  'general',
]

const MEANING_FIELDS: readonly (keyof MeaningBlock)[] = [
  'keywords',
  'core',
  'emotions',
  'opportunities',
  'shadows',
  'suggestions',
  'reflectionQuestions',
]

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0

function validateMeaningBlock(
  meaning: MeaningBlock,
  path: string,
): ContentValidationIssue[] {
  const issues: ContentValidationIssue[] = []

  for (const field of MEANING_FIELDS) {
    const value = meaning[field]
    if (typeof value === 'string') {
      if (!isNonEmptyString(value)) {
        issues.push({ path: `${path}.${field}`, message: '必须是非空字符串' })
      }
      continue
    }

    if (
      !Array.isArray(value) ||
      value.length === 0 ||
      value.some((item) => !isNonEmptyString(item))
    ) {
      issues.push({
        path: `${path}.${field}`,
        message: '必须是非空字符串数组',
      })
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
  const contentVersions = new Set<string>()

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
    if (!Array.isArray(card.keywords) || card.keywords.length === 0) {
      issues.push({ path: `${path}.keywords`, message: '必须是非空数组' })
    }
    if (!Array.isArray(card.tags) || card.tags.length === 0) {
      issues.push({ path: `${path}.tags`, message: '必须是非空数组' })
    }
    if (!isNonEmptyString(card.contentVersion)) {
      issues.push({
        path: `${path}.contentVersion`,
        message: '必须是非空字符串',
      })
    } else {
      contentVersions.add(card.contentVersion)
    }

    issues.push(...validateMeaningBlock(card.upright, `${path}.upright`))
    issues.push(...validateMeaningBlock(card.reversed, `${path}.reversed`))

    const domainCategories = new Set<QuestionCategory>()
    card.domainMeanings.forEach((domainMeaning, domainIndex) => {
      const domainPath = `${path}.domainMeanings[${domainIndex}]`
      if (!QUESTION_CATEGORIES.includes(domainMeaning.category)) {
        issues.push({
          path: `${domainPath}.category`,
          message: '主题必须是首版五种问题主题之一',
        })
      }
      if (domainCategories.has(domainMeaning.category)) {
        issues.push({
          path: `${domainPath}.category`,
          message: '同一张牌的主题不能重复',
        })
      }
      domainCategories.add(domainMeaning.category)
      issues.push(...validateMeaningBlock(domainMeaning.upright, `${domainPath}.upright`))
      issues.push(...validateMeaningBlock(domainMeaning.reversed, `${domainPath}.reversed`))
    })
  })

  if (contentVersions.size > 1) {
    issues.push({
      path: 'cards.contentVersion',
      message: '所有牌必须使用同一内容版本',
    })
  }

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
