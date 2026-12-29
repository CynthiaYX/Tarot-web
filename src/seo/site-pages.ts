import { resolveSite, selectSiteEntries, assertResolvedSite } from '../content/site/publication.ts'
import { SITE_ORIGIN } from './locales.ts'
import { SEO_PAGES, type SeoImage, type SeoPage } from './pages.ts'

const SHARE_IMAGE: SeoImage = Object.freeze({
  url: `${SITE_ORIGIN}/brand/share-cover.png`,
  type: 'image/png',
  width: 1200,
  height: 630,
  alt: '深紫星轨背景前，灰紫色小猫皮球捧着一张紫色塔罗牌，旁边是站点名“皮球的塔罗悄悄话”。',
})

const PRIMARY_IMAGE: SeoImage = Object.freeze({
  url: `${SITE_ORIGIN}/brand/search-thumbnail.png`,
  type: 'image/png',
  width: 600,
  height: 600,
  alt: '灰紫色小猫皮球捧着一张绘有金色星光的紫色塔罗牌。',
})

/**
 * 正式构建唯一可进入 SEO 地图的内容来源。首页沿用此前已发布的配置；
 * 其他页面必须同时通过当前哈希审核、发布记录及父级入口检查。
 */
export function getReleaseSeoPages(options: {
  readonly now?: string
  readonly throwOnFatal?: boolean
} = {}): readonly SeoPage[] {
  const site = resolveSite({ mode: 'release', ...(options.now ? { now: options.now } : {}) })
  assertResolvedSite(site)
  const contentPages: SeoPage[] = selectSiteEntries(site).map((item) => ({
    type: item.entry.type,
    entityId: item.entry.entityId,
    locale: 'zh-hans',
    status: 'published',
    indexable: true,
    canonicalPath: item.entry.canonicalPath,
    title: item.entry.title,
    description: item.entry.description,
    shareImage: SHARE_IMAGE,
    primaryImage: PRIMARY_IMAGE,
  }))
  const home = SEO_PAGES.find((page) => page.type === 'home')
  if (!home) throw new Error('缺少首页 SEO 配置')
  return [home, ...contentPages]
}
