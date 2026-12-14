import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'

/**
 * 牌面素材的「牌序 ↔ Commons 文件名」映射规则。
 *
 * 这一份规则被 `fetch-tarot-assets.mjs`、`build-tarot-assets.mjs` 与
 * `overview-tarot-assets.mjs` 共用，避免三处各写一遍而慢慢漂移。
 *
 * 为什么按规则推、不写 78 行对照表：
 *   Commons 上 `File:RWS Tarot 1910 - ` 前缀的文件名是机械命名的 ——
 *   大牌 `NN 英文名`、小牌 `花色 NN`、宫廷牌 `花色 NN (Page|Knight|Queen|King)`。
 *   规则能同时完成「解析」与「校验」：解析出的 78 个 imageKey 必须与
 *   [cards.ts](../src/content/tarot/cards.ts) 的牌库完全一致，多一张少一张都算失败。
 */

/** 大阿卡纳 slug，下标即牌序（与 `cards.ts` 的 `MAJOR_CARDS` 逐位对应）。 */
export const MAJOR_SLUGS = [
  'the-fool',
  'the-magician',
  'the-high-priestess',
  'the-empress',
  'the-emperor',
  'the-hierophant',
  'the-lovers',
  'the-chariot',
  'strength',
  'the-hermit',
  'wheel-of-fortune',
  'justice',
  'the-hanged-man',
  'death',
  'temperance',
  'the-devil',
  'the-tower',
  'the-star',
  'the-moon',
  'the-sun',
  'judgement',
  'the-world',
]

/** 小阿卡纳花色：`id` 是牌库里的 id 段，`commons` 是文件名里的英文花色。 */
export const MINOR_SUITS = [
  { id: 'cups', commons: 'Cups' },
  { id: 'pentacles', commons: 'Pentacles' },
  { id: 'swords', commons: 'Swords' },
  { id: 'wands', commons: 'Wands' },
]

/** 小阿卡纳点数：`number` 是 Commons 文件名里的两位编号，`kind` 是括号里的宫廷牌名。 */
export const MINOR_RANKS = [
  { id: 'ace', number: 1, kind: 'Ace' },
  { id: 'two', number: 2, kind: null },
  { id: 'three', number: 3, kind: null },
  { id: 'four', number: 4, kind: null },
  { id: 'five', number: 5, kind: null },
  { id: 'six', number: 6, kind: null },
  { id: 'seven', number: 7, kind: null },
  { id: 'eight', number: 8, kind: null },
  { id: 'nine', number: 9, kind: null },
  { id: 'ten', number: 10, kind: null },
  { id: 'page', number: 11, kind: 'Page' },
  { id: 'knight', number: 12, kind: 'Knight' },
  { id: 'queen', number: 13, kind: 'Queen' },
  { id: 'king', number: 14, kind: 'King' },
]

export const COMMONS_CATEGORY = 'Category:Rider-Waite tarot deck'
export const COMMONS_FILE_PREFIX = 'File:RWS Tarot 1910 - '
export const COMMONS_SOURCE_PAGE =
  'https://commons.wikimedia.org/wiki/Category:Rider-Waite_tarot_deck'

/** 站点画布：与 `asset-manifest.ts` 的宽高、`CardAssetView` 的竖版比例一致。 */
export const TARGET_WIDTH = 640
export const TARGET_HEIGHT = 1024
/** 垫边色：实测牌面底色均值，肉眼看不出拼接缝。 */
export const MATTE_RGB = { r: 250, g: 247, b: 239 }
export const WEBP_QUALITY = 80

function pad2(value) {
  return String(value).padStart(2, '0')
}

export function majorImageKey(rank) {
  return `tarot/major/${pad2(rank)}-${MAJOR_SLUGS[rank]}`
}

export function minorImageKey(suitId, rankId) {
  return `tarot/minor/${suitId}/${rankId}`
}

/**
 * 牌库期望的 78 个 imageKey（顺序与 `cards.ts` 一致：22 张大牌 + 4 花色 × 14 张）。
 */
export function expectedImageKeys() {
  const keys = []
  for (let rank = 0; rank < MAJOR_SLUGS.length; rank += 1) {
    keys.push(majorImageKey(rank))
  }
  for (const suit of MINOR_SUITS) {
    for (const rank of MINOR_RANKS) {
      keys.push(minorImageKey(suit.id, rank.id))
    }
  }
  return keys
}

/**
 * 解析一个 Commons 文件标题，返回 `{ imageKey, kind, ... }`；不认识就返回 `null`
 * 而不是猜——猜错的代价是「愚者显示成魔术师」这种最难人工发现的错配。
 */
export function parseCommonsTitle(title) {
  if (!title.startsWith(COMMONS_FILE_PREFIX) || !title.endsWith('.png')) {
    return null
  }
  const rest = title.slice(COMMONS_FILE_PREFIX.length, -'.png'.length)

  const majorMatch = /^(\d{2}) .+$/u.exec(rest)
  if (majorMatch) {
    const rank = Number(majorMatch[1])
    if (!Number.isInteger(rank) || rank < 0 || rank >= MAJOR_SLUGS.length) {
      return null
    }
    return { imageKey: majorImageKey(rank), kind: 'major', rank }
  }

  const minorMatch = /^(Cups|Pentacles|Swords|Wands) (\d{2})(?: \(([A-Za-z]+)\))?$/u.exec(rest)
  if (!minorMatch) return null

  const suit = MINOR_SUITS.find((item) => item.commons === minorMatch[1])
  if (!suit) return null

  const number = Number(minorMatch[2])
  const kind = minorMatch[3] ?? null
  const rank = MINOR_RANKS.find(
    (item) => item.number === number && (item.kind ?? null) === kind,
  )
  if (!rank) return null

  return {
    imageKey: minorImageKey(suit.id, rank.id),
    kind: 'minor',
    suit: suit.id,
    rank: rank.id,
  }
}

/** 从内容层读取内容版本，避免脚本里再抄一份字符串。 */
export async function readContentVersion(root = process.cwd()) {
  const path = join(root, 'src', 'content', 'tarot', 'metadata.ts')
  const source = await readFile(path, 'utf8')
  const match = /TAROT_CONTENT_VERSION = '([^']+)'/u.exec(source)
  if (!match?.[1]) {
    throw new Error(`无法从 ${path} 读取 TAROT_CONTENT_VERSION`)
  }
  return match[1]
}

/** 去掉 extmetadata 里回传的 HTML 标签，只留文字。 */
export function stripHtml(value) {
  if (typeof value !== 'string') return ''
  return value
    .replace(/<[^>]*>/gu, ' ')
    .replace(/&amp;/gu, '&')
    .replace(/&quot;/gu, '"')
    .replace(/&#0?39;/gu, "'")
    .replace(/&nbsp;/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
}
