/**
 * 公开牌页使用的稳定短名。内部卡牌 ID 与素材键保持不变；显示名称和翻译
 * 只通过 cardId 关联，不能反向生成或改写这里的 slug。
 */
export interface CardSlugMapping {
  readonly cardId: string
  readonly slug: string
}

const MAJOR_CARD_SLUGS: readonly CardSlugMapping[] = [
  { cardId: 'major-00-the-fool', slug: 'the-fool' },
  { cardId: 'major-01-the-magician', slug: 'the-magician' },
  { cardId: 'major-02-the-high-priestess', slug: 'the-high-priestess' },
  { cardId: 'major-03-the-empress', slug: 'the-empress' },
  { cardId: 'major-04-the-emperor', slug: 'the-emperor' },
  { cardId: 'major-05-the-hierophant', slug: 'the-hierophant' },
  { cardId: 'major-06-the-lovers', slug: 'the-lovers' },
  { cardId: 'major-07-the-chariot', slug: 'the-chariot' },
  { cardId: 'major-08-strength', slug: 'strength' },
  { cardId: 'major-09-the-hermit', slug: 'the-hermit' },
  { cardId: 'major-10-wheel-of-fortune', slug: 'wheel-of-fortune' },
  { cardId: 'major-11-justice', slug: 'justice' },
  { cardId: 'major-12-the-hanged-man', slug: 'the-hanged-man' },
  { cardId: 'major-13-death', slug: 'death' },
  { cardId: 'major-14-temperance', slug: 'temperance' },
  { cardId: 'major-15-the-devil', slug: 'the-devil' },
  { cardId: 'major-16-the-tower', slug: 'the-tower' },
  { cardId: 'major-17-the-star', slug: 'the-star' },
  { cardId: 'major-18-the-moon', slug: 'the-moon' },
  { cardId: 'major-19-the-sun', slug: 'the-sun' },
  { cardId: 'major-20-judgement', slug: 'judgement' },
  { cardId: 'major-21-the-world', slug: 'the-world' },
]

const SUITS = ['wands', 'cups', 'swords', 'pentacles'] as const
const NUMBER_RANKS = [
  'ace',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
] as const
const COURT_RANKS = ['page', 'knight', 'queen', 'king'] as const

const MINOR_CARD_SLUGS: readonly CardSlugMapping[] = SUITS.flatMap((suit) => [
  ...NUMBER_RANKS.map((rank) => ({
    cardId: `minor-${suit}-${rank}`,
    slug: rank === 'ace' ? `ace-of-${suit}` : `${rank}-of-${suit}`,
  })),
  ...COURT_RANKS.map((rank) => ({
    cardId: `minor-${suit}-${rank}`,
    slug: `${rank}-of-${suit}`,
  })),
])

export const TAROT_CARD_SLUGS: readonly CardSlugMapping[] = Object.freeze([
  ...MAJOR_CARD_SLUGS,
  ...MINOR_CARD_SLUGS,
])

export const PUBLIC_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u

/** 不可被任何公开实体短名占用的路径段。 */
export const RESERVED_PUBLIC_SEGMENTS: readonly string[] = Object.freeze([
  'en',
  'zh-hant',
  'ja',
  'ko',
  'es',
  'pt-br',
  'pt-pt',
  'cards',
  'guides',
  'about',
  'faq',
  'daily',
  'question',
  'reading',
  'result',
  'admin',
  'api',
  'assets',
  'static',
  'brand',
  'robots',
  'sitemap',
  'favicon',
  'new',
  'edit',
  'preview',
  'private',
])

const CARD_ID_PATTERN =
  /^(?:major-\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*|minor-(?:wands|cups|swords|pentacles)-[a-z]+)$/u

export function isReservedPublicSegment(value: string): boolean {
  return RESERVED_PUBLIC_SEGMENTS.includes(value)
}

export function validateCardSlugEntries(
  entries: readonly CardSlugMapping[] = TAROT_CARD_SLUGS,
): string[] {
  const issues: string[] = []
  if (entries.length !== 78) issues.push(`必须恰好包含 78 张牌，当前为 ${entries.length} 张`)

  const seenIds = new Set<string>()
  const seenSlugs = new Set<string>()
  let majorCount = 0
  const suitCounts = new Map<string, number>()

  for (const [index, entry] of entries.entries()) {
    if (!CARD_ID_PATTERN.test(entry.cardId)) {
      issues.push(`第 ${index + 1} 项的卡牌 ID 不符合现有格式：${entry.cardId}`)
    }
    if (seenIds.has(entry.cardId)) issues.push(`卡牌 ID 重复：${entry.cardId}`)
    seenIds.add(entry.cardId)

    if (!PUBLIC_SLUG_PATTERN.test(entry.slug)) {
      issues.push(`非法牌页短名：${entry.cardId} → ${entry.slug}`)
    }
    if (isReservedPublicSegment(entry.slug)) {
      issues.push(`牌页短名占用保留字：${entry.cardId} → ${entry.slug}`)
    }
    if (seenSlugs.has(entry.slug)) issues.push(`牌页短名重复：${entry.slug}`)
    seenSlugs.add(entry.slug)

    if (entry.cardId.startsWith('major-')) {
      majorCount += 1
    } else {
      const match = entry.cardId.match(/^minor-([a-z]+)-/u)
      const suit = match?.[1] ?? 'invalid'
      suitCounts.set(suit, (suitCounts.get(suit) ?? 0) + 1)
    }
  }

  if (majorCount !== 22) issues.push(`大阿尔卡那必须恰好 22 张，当前为 ${majorCount} 张`)
  for (const suit of SUITS) {
    const count = suitCounts.get(suit) ?? 0
    if (count !== 14) issues.push(`${suit} 必须恰好 14 张，当前为 ${count} 张`)
  }
  return issues
}

export function assertValidCardSlugEntries(
  entries: readonly CardSlugMapping[] = TAROT_CARD_SLUGS,
): void {
  const issues = validateCardSlugEntries(entries)
  if (issues.length > 0) {
    throw new Error(`卡牌公开短名配置无效：\n${issues.map((issue) => `- ${issue}`).join('\n')}`)
  }
}

const SLUG_BY_CARD_ID = new Map(TAROT_CARD_SLUGS.map((entry) => [entry.cardId, entry.slug]))
const CARD_ID_BY_SLUG = new Map(TAROT_CARD_SLUGS.map((entry) => [entry.slug, entry.cardId]))

export function getCardSlug(cardId: string): string | undefined {
  return SLUG_BY_CARD_ID.get(cardId)
}

export function getCardIdBySlug(slug: string): string | undefined {
  return CARD_ID_BY_SLUG.get(slug)
}
