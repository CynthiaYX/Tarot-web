import { LOCALE_DEFINITIONS, SITE_ORIGIN } from './locales.ts'
import {
  getPublicIndexablePages,
  isPublicIndexable,
  pageKey,
  type SeoPage,
} from './pages.ts'

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function absoluteUrl(path: string): string {
  return `${SITE_ORIGIN}${path}`
}

function serializeJsonLd(value: unknown): string {
  return JSON.stringify(value, null, 2)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029')
}

/** 同一页面类型和实体 ID 的全部已发布、可索引译本。 */
export function getPublishedTranslations(
  page: Pick<SeoPage, 'type' | 'entityId'>,
  pages: readonly SeoPage[],
): SeoPage[] {
  return getPublicIndexablePages(pages).filter(
    (candidate) => candidate.type === page.type && candidate.entityId === page.entityId,
  )
}

function renderAlternateLinks(page: SeoPage, pages: readonly SeoPage[]): string[] {
  const translations = getPublishedTranslations(page, pages)
  if (translations.length < 2) return []

  const links = translations.map((translation) => {
    const locale = LOCALE_DEFINITIONS[translation.locale]
    return `<link rel="alternate" hreflang="${escapeHtml(locale.hreflang)}" href="${escapeHtml(absoluteUrl(translation.canonicalPath))}" />`
  })
  const defaultTranslation =
    translations.find((translation) => translation.locale === 'zh-hans') ?? translations[0]
  if (defaultTranslation) {
    links.push(
      `<link rel="alternate" hreflang="x-default" href="${escapeHtml(absoluteUrl(defaultTranslation.canonicalPath))}" />`,
    )
  }
  return links
}

function structuredData(page: SeoPage) {
  const locale = LOCALE_DEFINITIONS[page.locale]
  const canonicalUrl = absoluteUrl(page.canonicalPath)
  const websiteUrl = `${SITE_ORIGIN}${locale.pathPrefix}`
  const websiteId = `${websiteUrl}#website`
  const website: Record<string, unknown> = {
    '@type': 'WebSite',
    '@id': websiteId,
    url: websiteUrl,
    name: locale.siteName,
    inLanguage: locale.hreflang,
  }
  if (locale.brandAliases.length === 1) website.alternateName = locale.brandAliases[0]
  else if (locale.brandAliases.length > 1) website.alternateName = [...locale.brandAliases]

  return {
    '@context': 'https://schema.org',
    '@graph': [
      website,
      {
        '@type': 'WebPage',
        '@id': `${canonicalUrl}#webpage`,
        url: canonicalUrl,
        name: page.title,
        description: page.description,
        inLanguage: locale.hreflang,
        isPartOf: { '@id': websiteId },
        primaryImageOfPage: {
          '@type': 'ImageObject',
          url: page.primaryImage.url,
          width: page.primaryImage.width,
          height: page.primaryImage.height,
          encodingFormat: page.primaryImage.type,
          caption: page.primaryImage.alt,
        },
      },
    ],
  }
}

/**
 * 输出唯一一份页面标题、摘要、规范网址、分享信息与可见事实结构化数据。
 * 调用方必须先通过页面配置校验，且只能为已发布、可索引页面渲染。
 */
export function renderSeoHead(page: SeoPage, pages: readonly SeoPage[]): string {
  if (!isPublicIndexable(page)) {
    throw new Error(`拒绝为未发布或不可索引页面生成公开元数据：${pageKey(page)}`)
  }
  const locale = LOCALE_DEFINITIONS[page.locale]
  const canonicalUrl = absoluteUrl(page.canonicalPath)
  const alternateLinks = renderAlternateLinks(page, pages)
  const lines = [
    `<title>${escapeHtml(page.title)}</title>`,
    `<meta name="description" content="${escapeHtml(page.description)}" />`,
    '<meta name="robots" content="index, follow, max-image-preview:large" />',
    `<link rel="canonical" href="${escapeHtml(canonicalUrl)}" />`,
    ...alternateLinks,
    '<meta property="og:type" content="website" />',
    `<meta property="og:locale" content="${escapeHtml(locale.ogLocale)}" />`,
    `<meta property="og:site_name" content="${escapeHtml(locale.siteName)}" />`,
    `<meta property="og:title" content="${escapeHtml(page.title)}" />`,
    `<meta property="og:description" content="${escapeHtml(page.description)}" />`,
    `<meta property="og:url" content="${escapeHtml(canonicalUrl)}" />`,
    `<meta property="og:image" content="${escapeHtml(page.shareImage.url)}" />`,
    `<meta property="og:image:type" content="${escapeHtml(page.shareImage.type)}" />`,
    `<meta property="og:image:width" content="${page.shareImage.width}" />`,
    `<meta property="og:image:height" content="${page.shareImage.height}" />`,
    `<meta property="og:image:alt" content="${escapeHtml(page.shareImage.alt)}" />`,
    '<meta name="twitter:card" content="summary_large_image" />',
    `<meta name="twitter:title" content="${escapeHtml(page.title)}" />`,
    `<meta name="twitter:description" content="${escapeHtml(page.description)}" />`,
    `<meta name="twitter:image" content="${escapeHtml(page.shareImage.url)}" />`,
    `<meta name="twitter:image:alt" content="${escapeHtml(page.shareImage.alt)}" />`,
    `<script type="application/ld+json">\n${serializeJsonLd(structuredData(page))}\n    </script>`,
  ]
  return lines.join('\n    ')
}

/**
 * 对应页面的普通语言链接，不依赖 JavaScript。只提供已发布译本；
 * 没有其他译本时返回空字符串，避免公开页面出现不可用的空切换器。
 */
export function renderLanguageSwitch(page: SeoPage, pages: readonly SeoPage[]): string {
  if (!isPublicIndexable(page)) return ''
  const translations = getPublishedTranslations(page, pages).filter(
    (translation) => translation.locale !== page.locale,
  )
  if (translations.length === 0) return ''

  const links = translations.map((translation) => {
    const locale = LOCALE_DEFINITIONS[translation.locale]
    return `<a href="${escapeHtml(translation.canonicalPath)}" hreflang="${escapeHtml(locale.hreflang)}" lang="${escapeHtml(locale.htmlLang)}">${escapeHtml(locale.siteName)}</a>`
  })
  return `<nav aria-label="语言切换">${links.join('')}</nav>`
}
