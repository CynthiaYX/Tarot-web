import { getCardSlug, PUBLIC_SLUG_PATTERN } from './card-slugs.ts'
import {
  LOCALE_DEFINITIONS,
  LOCALE_ORDER,
  SITE_ORIGIN,
  type SeoLocale,
} from './locales.ts'

export type SeoPageType =
  | 'home'
  | 'card'
  | 'cards-index'
  | 'guide'
  | 'guides-index'
  | 'about'
  | 'faq'

export type PublicationStatus = 'editorial-draft' | 'reviewed' | 'published' | 'withdrawn'

export interface SeoImage {
  /** 必须是本站生产域名下的绝对 HTTPS 地址。 */
  readonly url: string
  readonly type: 'image/png' | 'image/jpeg' | 'image/webp'
  readonly width: number
  readonly height: number
  readonly alt: string
}

export interface SeoPage {
  readonly type: SeoPageType
  /** 公开牌页使用内部 cardId；其他页面使用稳定实体短名。 */
  readonly entityId: string
  readonly locale: SeoLocale
  readonly status: PublicationStatus
  readonly indexable: boolean
  readonly canonicalPath: string
  readonly title: string
  readonly description: string
  /** 分享卡片图。 */
  readonly shareImage: SeoImage
  /** 页面主要图片，用于结构化数据。 */
  readonly primaryImage: SeoImage
}

export interface SeoValidationIssue {
  readonly code: string
  readonly page: string
  readonly message: string
}

export function pageKey(page: Pick<SeoPage, 'type' | 'entityId' | 'locale'>): string {
  return `${page.type}:${page.entityId}:${page.locale}`
}

export function isPublicIndexable(page: SeoPage): boolean {
  return page.status === 'published' && page.indexable
}

export function expectedCanonicalPath(
  page: Pick<SeoPage, 'type' | 'entityId' | 'locale'>,
): string | undefined {
  const prefix = LOCALE_DEFINITIONS[page.locale].pathPrefix
  switch (page.type) {
    case 'home':
      return page.entityId === 'home' ? prefix : undefined
    case 'cards-index':
      return page.entityId === 'index' ? `${prefix}cards/` : undefined
    case 'card': {
      const slug = getCardSlug(page.entityId)
      return slug ? `${prefix}cards/${slug}/` : undefined
    }
    case 'guides-index':
      return page.entityId === 'index' ? `${prefix}guides/` : undefined
    case 'guide':
      return isPublicSlug(page.entityId) ? `${prefix}guides/${page.entityId}/` : undefined
    case 'about':
      return page.entityId === 'about' ? `${prefix}about/` : undefined
    case 'faq':
      return page.entityId === 'faq' ? `${prefix}faq/` : undefined
  }
}

function isPublicSlug(value: string): boolean {
  return PUBLIC_SLUG_PATTERN.test(value)
}

function hasText(value: string): boolean {
  return value.trim().length > 0
}

function validateImage(image: SeoImage, path: string, issues: SeoValidationIssue[]): void {
  if (!hasText(image.alt)) {
    issues.push({ code: 'image-alt-missing', page: path, message: '图片替代文字不能为空' })
  }
  if (!Number.isInteger(image.width) || image.width <= 0 ||
      !Number.isInteger(image.height) || image.height <= 0) {
    issues.push({ code: 'image-size-invalid', page: path, message: '图片宽高必须为正整数' })
  }
  try {
    const url = new URL(image.url)
    if (
      url.protocol !== 'https:' ||
      url.origin !== SITE_ORIGIN ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname.includes('..') ||
      !url.pathname.startsWith('/') ||
      url.pathname.endsWith('/')
    ) {
      throw new Error('unsupported image URL')
    }
  } catch {
    issues.push({
      code: 'image-url-invalid',
      page: path,
      message: `图片必须使用本站绝对 HTTPS 文件地址：${image.url}`,
    })
  }
}

export function validateSeoPages(pages: readonly SeoPage[]): SeoValidationIssue[] {
  const issues: SeoValidationIssue[] = []
  const keys = new Set<string>()
  const paths = new Map<string, string>()
  const titles = new Map<string, string>()
  const descriptions = new Map<string, string>()

  for (const page of pages) {
    const key = pageKey(page)
    if (keys.has(key)) {
      issues.push({ code: 'page-duplicate', page: key, message: '页面类型、实体 ID 与语言的组合重复' })
    }
    keys.add(key)

    const expectedPath = expectedCanonicalPath(page)
    if (!expectedPath) {
      issues.push({ code: 'page-entity-invalid', page: key, message: '页面实体 ID 无法解析为公开路由' })
    } else if (page.canonicalPath !== expectedPath) {
      issues.push({
        code: 'canonical-path-mismatch',
        page: key,
        message: `规范路径应为 ${expectedPath}，实际为 ${page.canonicalPath}`,
      })
    }
    if (
      page.canonicalPath !== page.canonicalPath.toLowerCase() ||
      /[?#\s\\]/u.test(page.canonicalPath) ||
      !page.canonicalPath.endsWith('/')
    ) {
      issues.push({ code: 'canonical-path-format', page: key, message: '规范路径必须为小写、无参数且以斜杠结尾' })
    }
    const existingPathOwner = paths.get(page.canonicalPath)
    if (existingPathOwner) {
      issues.push({
        code: 'canonical-duplicate',
        page: key,
        message: `规范路径与 ${existingPathOwner} 重复`,
      })
    }
    paths.set(page.canonicalPath, key)

    if (page.status !== 'published' && page.indexable) {
      issues.push({
        code: 'unpublished-indexable',
        page: key,
        message: '未发布页面不得设为可索引',
      })
    }

    if (page.status === 'published' || page.indexable) {
      if (!hasText(page.title)) {
        issues.push({ code: 'title-missing', page: key, message: '已发布页面缺少标题' })
      }
      if (!hasText(page.description)) {
        issues.push({ code: 'description-missing', page: key, message: '已发布页面缺少摘要' })
      }
      if (hasText(page.title)) {
        const locale = LOCALE_DEFINITIONS[page.locale]
        const brands = [locale.siteName, ...locale.brandAliases]
        if (!brands.some((brand) => page.title.includes(brand))) {
          issues.push({
            code: 'title-brand-missing',
            page: key,
            message: `标题必须包含本语言品牌名之一：${brands.join('、')}`,
          })
        }
        const normalizedTitle = page.title.trim()
        const titleOwner = titles.get(normalizedTitle)
        if (titleOwner) {
          issues.push({ code: 'title-duplicate', page: key, message: `标题与 ${titleOwner} 重复` })
        }
        titles.set(normalizedTitle, key)
      }
      if (hasText(page.description)) {
        const normalizedDescription = page.description.trim()
        const descriptionOwner = descriptions.get(normalizedDescription)
        if (descriptionOwner) {
          issues.push({
            code: 'description-duplicate',
            page: key,
            message: `摘要与 ${descriptionOwner} 重复`,
          })
        }
        descriptions.set(normalizedDescription, key)
      }
      validateImage(page.shareImage, key, issues)
      validateImage(page.primaryImage, key, issues)
    }
  }
  return issues
}

export function assertValidSeoPages(pages: readonly SeoPage[]): void {
  const issues = validateSeoPages(pages)
  if (issues.length > 0) {
    throw new Error(
      `SEO 页面元数据无效：\n${issues.map((issue) => `- [${issue.code}] ${issue.page}: ${issue.message}`).join('\n')}`,
    )
  }
}

export function getPublicIndexablePages(pages: readonly SeoPage[]): SeoPage[] {
  return LOCALE_ORDER.flatMap((locale) =>
    pages.filter((page) => page.locale === locale && isPublicIndexable(page)),
  )
}

const HOME_DESCRIPTION =
  '心里有些放不下的事？写下你的问题，抽三张塔罗牌，从现状、阻碍与建议三个角度读懂牌面，理清思绪，找到可行动的下一步。'

const SHARE_IMAGE_ALT =
  '深紫星轨背景前，灰紫色小猫皮球捧着一张绘有金色星光的紫色塔罗牌，旁边是站点名“皮球的塔罗悄悄话”和一句“嘘，皮球把耳朵凑过来了。”'

const PRIMARY_IMAGE_ALT =
  '灰紫色小猫皮球捧着一张绘有金色星光的紫色塔罗牌，周围有金色星点'

/** 当前唯一公开且可索引的页面；其他语言和内容页须先通过审核与发布门。 */
export const SEO_PAGES: readonly SeoPage[] = Object.freeze([
  {
    type: 'home',
    entityId: 'home',
    locale: 'zh-hans',
    status: 'published',
    indexable: true,
    canonicalPath: '/',
    title: '皮球的塔罗悄悄话｜在线塔罗抽牌与牌义解读',
    description: HOME_DESCRIPTION,
    shareImage: {
      url: `${SITE_ORIGIN}/brand/share-cover.png`,
      type: 'image/png',
      width: 1200,
      height: 630,
      alt: SHARE_IMAGE_ALT,
    },
    primaryImage: {
      url: `${SITE_ORIGIN}/brand/search-thumbnail.png`,
      type: 'image/png',
      width: 600,
      height: 600,
      alt: PRIMARY_IMAGE_ALT,
    },
  },
])
