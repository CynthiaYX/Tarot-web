import { LOCALE_DEFINITIONS, SITE_ORIGIN, type SeoLocale } from './locales.ts'
import {
  assertValidSeoPages,
  getPublicIndexablePages,
  SEO_PAGES,
  type SeoImage,
  type SeoPage,
  type SeoPageType,
} from './pages.ts'

export const SEO_HEAD_PLACEHOLDER = '<!-- seo:metadata -->' as const
export const SEO_MANIFEST_FILE = 'seo-manifest.json' as const

export interface SeoManifestPage {
  readonly type: SeoPageType
  readonly entityId: string
  readonly locale: SeoLocale
  readonly canonicalPath: string
  readonly canonicalUrl: string
  readonly shareImage: SeoImage
  readonly primaryImage: SeoImage
}

export interface SeoManifest {
  readonly schemaVersion: 1
  readonly origin: typeof SITE_ORIGIN
  readonly pages: readonly SeoManifestPage[]
  readonly artifacts: {
    readonly robots: string
    readonly sitemap: string
  }
}

export interface SeoArtifacts {
  readonly robots: string
  readonly sitemap: string
  readonly manifest: string
  readonly files: Readonly<Record<string, string>>
}

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

function absoluteUrl(path: string): string {
  return `${SITE_ORIGIN}${path}`
}

export function createRobotsTxt(): string {
  return [
    '# Public Chinese homepage and rendering assets are crawlable.',
    '# Private routes use noindex and access controls; robots.txt is not access control.',
    'User-agent: *',
    'Allow: /',
    '',
    `Sitemap: ${SITE_ORIGIN}/sitemap.xml`,
    '',
  ].join('\n')
}

/**
 * 只为已发布且可索引的页面输出 URL。没有真实更新时间时不写 lastmod；
 * 只有同一主题存在多个已发布译本时才输出整组 hreflang。
 */
export function createSitemapXml(pages: readonly SeoPage[] = SEO_PAGES): string {
  assertValidSeoPages(pages)
  const indexablePages = getPublicIndexablePages(pages)
  const translations = (page: (typeof indexablePages)[number]) =>
    indexablePages.filter(
      (candidate) => candidate.type === page.type && candidate.entityId === page.entityId,
    )

  const urlEntries = indexablePages.map((page) => {
    const lines = [`    <loc>${escapeXml(absoluteUrl(page.canonicalPath))}</loc>`]
    const group = translations(page)
    if (group.length > 1) {
      for (const translation of group) {
        lines.push(
          `    <xhtml:link rel="alternate" hreflang="${escapeXml(LOCALE_DEFINITIONS[translation.locale].hreflang)}" href="${escapeXml(absoluteUrl(translation.canonicalPath))}" />`,
        )
      }
      const defaultTranslation =
        group.find((translation) => translation.locale === 'zh-hans') ?? group[0]
      if (defaultTranslation) {
        lines.push(
          `    <xhtml:link rel="alternate" hreflang="x-default" href="${escapeXml(absoluteUrl(defaultTranslation.canonicalPath))}" />`,
        )
      }
    }
    return ['  <url>', ...lines, '  </url>'].join('\n')
  })

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    ...urlEntries,
    '</urlset>',
    '',
  ].join('\n')
}

export function buildSeoArtifacts(pages: readonly SeoPage[] = SEO_PAGES): SeoArtifacts {
  assertValidSeoPages(pages)
  const robots = createRobotsTxt()
  const sitemap = createSitemapXml(pages)
  const manifest: SeoManifest = {
    schemaVersion: 1,
    origin: SITE_ORIGIN,
    pages: getPublicIndexablePages(pages).map((page) => ({
      type: page.type,
      entityId: page.entityId,
      locale: page.locale,
      canonicalPath: page.canonicalPath,
      canonicalUrl: absoluteUrl(page.canonicalPath),
      shareImage: page.shareImage,
      primaryImage: page.primaryImage,
    })),
    artifacts: { robots, sitemap },
  }
  const serializedManifest = `${JSON.stringify(manifest, null, 2)}\n`
  return {
    robots,
    sitemap,
    manifest: serializedManifest,
    files: {
      'robots.txt': robots,
      'sitemap.xml': sitemap,
      [SEO_MANIFEST_FILE]: serializedManifest,
    },
  }
}
