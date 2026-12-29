import { inject, type InjectionKey } from 'vue'
import { getCardSlug } from '../seo/card-slugs.ts'

const destinations = {
  'cards-index': 'cards',
  'guides-index': 'guides',
  about: 'about',
  faq: 'faq',
} as const

type Destination = typeof destinations[keyof typeof destinations]
export type SiteLinks = Readonly<Partial<Record<Destination, string>> & {
  byCard: Readonly<Record<string, string>>
}>

export const SITE_LINKS_KEY: InjectionKey<SiteLinks> = Symbol('site-links')
const empty: SiteLinks = Object.freeze({ byCard: Object.freeze({}) })

export function useSiteLinks(): SiteLinks {
  return inject(SITE_LINKS_KEY, empty)
}

function matchesCard(id: string, path: unknown): path is string {
  const slug = getCardSlug(id)
  return !!slug && path === `/cards/${slug}/`
}

/** 输入只取已通过发布门的页面；不向浏览器传递内容或审核材料。 */
export function buildSiteLinks(pages: readonly {
  type: string
  entityId: string
  canonicalPath: string
}[]): SiteLinks {
  const nav: Partial<Record<Destination, string>> = {}
  const byCard: Record<string, string> = {}
  for (const { type, entityId, canonicalPath } of pages) {
    if (type === 'card') {
      if (!matchesCard(entityId, canonicalPath) || Object.hasOwn(byCard, entityId)) {
        throw new Error(`牌义链接重复或路径错误：${entityId} ${canonicalPath}`)
      }
      byCard[entityId] = canonicalPath
    } else if (Object.hasOwn(destinations, type)) {
      const key = destinations[type as keyof typeof destinations]
      if (nav[key] || canonicalPath !== `/${key}/`) {
        throw new Error(`公开入口重复或路径错误：${type} ${canonicalPath}`)
      }
      nav[key] = canonicalPath
    }
  }
  return Object.freeze({ ...nav, byCard: Object.freeze(byCard) })
}

export function siteLinksAttribute(links: SiteLinks): string {
  const value = JSON.stringify(links).replaceAll('&', '&amp;').replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  return `data-site-links="${value}"`
}

/** DOM 已解码属性实体；单条异常只影响该入口，不能阻断抽牌。 */
export function parseSiteLinks(raw?: string): SiteLinks {
  if (!raw) return empty
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return empty
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return empty
  const record = data as Record<string, unknown>
  const nav: Partial<Record<Destination, string>> = {}
  for (const key of Object.values(destinations)) {
    if (record[key] === `/${key}/`) nav[key] = record[key]
  }
  const byCard: Record<string, string> = {}
  if (record.byCard && typeof record.byCard === 'object' && !Array.isArray(record.byCard)) {
    for (const [id, path] of Object.entries(record.byCard)) {
      if (matchesCard(id, path)) byCard[id] = path
    }
  }
  return Object.freeze({ ...nav, byCard: Object.freeze(byCard) })
}
