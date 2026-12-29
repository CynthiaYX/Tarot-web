import { getTarotCardDefinition } from '../tarot/cards.ts'
import { TAROT_CONTENT_VERSION } from '../tarot/metadata.ts'
import { getCardSlug } from '../../seo/card-slugs.ts'
import { ABOUT_PAGE, FAQ_PAGE } from './about-faq.ts'
import { MAJOR_SITE_CARDS } from './cards.ts'
import { GUIDES } from './guides.ts'
import type { CardSiteEntry, FaqSiteEntry, GuideSiteEntry, StaticSitePageEntry } from './types.ts'

export const SITE_NAME = '皮球的塔罗悄悄话' as const
export const SITE_CONTENT_UPDATED_DATE = '2026-12-29' as const

export type SitePageType = 'card' | 'cards-index' | 'guide' | 'guides-index' | 'about' | 'faq'

interface CatalogBase {
  readonly id: string
  readonly entityId: string
  readonly type: SitePageType
  readonly canonicalPath: string
  readonly title: string
  readonly description: string
  readonly updatedDate: string
  readonly authorRole: string
  /** 审核与 IndexNow 内容指纹的对象；不包含生成时间或资源哈希。 */
  readonly body: unknown
}

export type SiteCatalogEntry =
  | (CatalogBase & { readonly type: 'card'; readonly data: CardSiteEntry; readonly cardId: string })
  | (CatalogBase & { readonly type: 'cards-index'; readonly data: readonly CardSiteEntry[] })
  | (CatalogBase & { readonly type: 'guide'; readonly data: GuideSiteEntry })
  | (CatalogBase & { readonly type: 'guides-index'; readonly data: readonly GuideSiteEntry[] })
  | (CatalogBase & { readonly type: 'about'; readonly data: StaticSitePageEntry })
  | (CatalogBase & { readonly type: 'faq'; readonly data: FaqSiteEntry })

function withBrand(title: string): string {
  return title.includes(SITE_NAME) ? title : `${title}｜${SITE_NAME}`
}

function cardRecord(entry: CardSiteEntry): SiteCatalogEntry {
  const definition = getTarotCardDefinition(entry.cardId)
  const slug = getCardSlug(entry.cardId)
  if (!definition || !slug) throw new Error(`公开牌义引用了不存在的实体牌：${entry.cardId}`)
  return {
    id: `card:${entry.cardId}`,
    entityId: entry.cardId,
    type: 'card',
    cardId: entry.cardId,
    canonicalPath: `/cards/${slug}/`,
    title: withBrand(entry.title),
    description: entry.description,
    updatedDate: SITE_CONTENT_UPDATED_DATE,
    authorRole: '皮球内容编辑组',
    body: {
      schema: 'card-site-v1',
      entry,
      fixedMeaning: {
        version: TAROT_CONTENT_VERSION,
        id: definition.id,
        name: definition.name,
        keywords: definition.keywords,
        upright: definition.upright,
        reversed: definition.reversed,
      },
    },
    data: entry,
  }
}

function guideRecord(entry: GuideSiteEntry): SiteCatalogEntry {
  return {
    id: `guide:${entry.id}`,
    entityId: entry.id,
    type: 'guide',
    canonicalPath: `/guides/${entry.id}/`,
    title: withBrand(entry.title),
    description: entry.description,
    updatedDate: entry.updatedDate,
    authorRole: entry.authorRole,
    body: { schema: 'guide-site-v1', entry },
    data: entry,
  }
}

const cards = Object.freeze([...MAJOR_SITE_CARDS].sort((a, b) => a.cardId.localeCompare(b.cardId)))
const guides = Object.freeze([...GUIDES])

const CARD_INDEX_TITLE = '塔罗牌牌义图鉴：22张大牌正逆位与牌阵解读'
const CARD_INDEX_DESCRIPTION =
  '从愚者到世界，逐张阅读22张塔罗大牌的正逆位提醒、三张牌位置思路与自我反思问题。把牌义当作理解处境的线索，而不是确定的预言。'
const GUIDE_INDEX_TITLE = '塔罗牌入门与解读教程'
const GUIDE_INDEX_DESCRIPTION =
  '从如何提出一个好问题，到读懂三张牌的位置关系，再到理解正逆位，用清楚的步骤和例子建立自己的塔罗解读思路。'

const cardsIndex: SiteCatalogEntry = {
  id: 'cards-index',
  entityId: 'index',
  type: 'cards-index',
  canonicalPath: '/cards/',
  title: withBrand(CARD_INDEX_TITLE),
  description: CARD_INDEX_DESCRIPTION,
  updatedDate: SITE_CONTENT_UPDATED_DATE,
  authorRole: '皮球内容编辑组',
  body: {
    schema: 'cards-index-v1',
    title: CARD_INDEX_TITLE,
    description: CARD_INDEX_DESCRIPTION,
    entries: cards.map((entry) => ({
      cardId: entry.cardId,
      name: getTarotCardDefinition(entry.cardId)?.name,
      slug: getCardSlug(entry.cardId),
      title: entry.title,
      description: entry.description,
    })),
  },
  data: cards,
}

const guidesIndex: SiteCatalogEntry = {
  id: 'guides-index',
  entityId: 'index',
  type: 'guides-index',
  canonicalPath: '/guides/',
  title: withBrand(GUIDE_INDEX_TITLE),
  description: GUIDE_INDEX_DESCRIPTION,
  updatedDate: SITE_CONTENT_UPDATED_DATE,
  authorRole: '皮球内容编辑组',
  body: {
    schema: 'guides-index-v1',
    title: GUIDE_INDEX_TITLE,
    description: GUIDE_INDEX_DESCRIPTION,
    entries: guides.map((entry) => ({
      id: entry.id,
      title: entry.title,
      description: entry.description,
      publishedDate: entry.publishedDate,
      updatedDate: entry.updatedDate,
    })),
  },
  data: guides,
}

const about: SiteCatalogEntry = {
  id: 'about',
  entityId: 'about',
  type: 'about',
  canonicalPath: '/about/',
  title: ABOUT_PAGE.title,
  description: ABOUT_PAGE.description,
  updatedDate: ABOUT_PAGE.updatedDate,
  authorRole: ABOUT_PAGE.authorRole,
  body: { schema: 'about-site-v1', entry: { ...ABOUT_PAGE, title: withBrand(ABOUT_PAGE.title) } },
  data: ABOUT_PAGE,
}

const faq: SiteCatalogEntry = {
  id: 'faq',
  entityId: 'faq',
  type: 'faq',
  canonicalPath: '/faq/',
  title: withBrand(FAQ_PAGE.title),
  description: FAQ_PAGE.description,
  updatedDate: FAQ_PAGE.updatedDate,
  authorRole: FAQ_PAGE.authorRole,
  body: { schema: 'faq-site-v1', entry: FAQ_PAGE },
  data: FAQ_PAGE,
}

/** 顺序也是导航顺序；每项都有稳定 id，供审核与发布记录引用。 */
export const SITE_CATALOG: readonly SiteCatalogEntry[] = Object.freeze([
  cardsIndex,
  ...cards.map(cardRecord),
  guidesIndex,
  ...guides.map(guideRecord),
  about,
  faq,
])

export interface SiteContentIssue {
  readonly code: string
  readonly pageId: string
  readonly message: string
}

export function validateSiteCatalog(entries: readonly SiteCatalogEntry[] = SITE_CATALOG): SiteContentIssue[] {
  const issues: SiteContentIssue[] = []
  const ids = new Set<string>()
  const paths = new Set<string>()
  const titles = new Map<string, string>()
  const descriptions = new Map<string, string>()
  const cardIds = new Set(entries.filter((entry) => entry.type === 'card').map((entry) => entry.cardId))
  const guideIds = new Set(entries.filter((entry) => entry.type === 'guide').map((entry) => entry.entityId))

  for (const entry of entries) {
    const add = (code: string, message: string) => issues.push({ code, pageId: entry.id, message })
    if (ids.has(entry.id)) add('duplicate-id', `重复页面 id：${entry.id}`)
    ids.add(entry.id)
    if (paths.has(entry.canonicalPath)) add('duplicate-path', `重复规范路径：${entry.canonicalPath}`)
    paths.add(entry.canonicalPath)
    if (!entry.canonicalPath.endsWith('/')) add('path-trailing-slash', '公开路径必须以 / 结尾')
    if (!entry.title.includes(SITE_NAME)) add('title-brand', '标题必须含站点名')
    if (entry.description.length < 30 || entry.description.length > 180) {
      add('description-length', '摘要应有 30–180 个字符')
    }
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(entry.updatedDate)) {
      add('date-format', '更新时间必须是 YYYY-MM-DD')
    }
    const titleOwner = titles.get(entry.title)
    if (titleOwner) add('title-duplicate', `标题与 ${titleOwner} 重复`)
    titles.set(entry.title, entry.id)
    const descriptionOwner = descriptions.get(entry.description)
    if (descriptionOwner) add('description-duplicate', `摘要与 ${descriptionOwner} 重复`)
    descriptions.set(entry.description, entry.id)

    if (entry.type === 'card') {
      if (entry.data.cardId !== entry.cardId) add('card-id', '卡牌数据与目录 id 不一致')
      if (entry.data.relatedCardIds.length < 1) add('card-related-empty', '至少提供一个相关牌义入口')
      for (const related of entry.data.relatedCardIds) {
        if (related === entry.cardId) add('card-related-self', '相关牌不能指向自身')
        if (!cardIds.has(related)) add('card-related-missing', `相关牌不存在：${related}`)
      }
      if (entry.data.lifeQuestions.length < 2) add('card-questions', '至少提供两个反思问题')
    }
    if (entry.type === 'guide') {
      if (!/^[\da-z]+(?:-[\da-z]+)*$/u.test(entry.entityId)) add('guide-slug', '教程 slug 无效')
      if (entry.data.sections.length < 3) add('guide-sections', '教程至少三节')
      if (entry.data.publishedDate > entry.data.updatedDate) add('guide-date-order', '发布日期不能晚于更新时间')
      for (const related of entry.data.relatedCardIds) {
        if (!cardIds.has(related)) add('guide-related-missing', `相关牌不存在：${related}`)
      }
    }
    if (entry.type === 'guides-index') {
      const idsInIndex = new Set(entry.data.map((guide) => guide.id))
      for (const id of guideIds) if (!idsInIndex.has(id)) add('guides-index-missing', `教程索引缺少 ${id}`)
    }
  }

  const cardsIndexEntry = entries.find((entry) => entry.type === 'cards-index')
  if (cardsIndexEntry && cardsIndexEntry.type === 'cards-index') {
    const indexed = new Set(cardsIndexEntry.data.map((card) => card.cardId))
    for (const id of cardIds) if (!indexed.has(id)) issues.push({ code: 'cards-index-missing', pageId: cardsIndexEntry.id, message: `牌义索引缺少 ${id}` })
  }
  return issues
}
