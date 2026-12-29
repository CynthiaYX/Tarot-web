import { describe, expect, it } from 'vitest'
import { TAROT_CARD_DEFINITIONS } from '@/content/tarot/cards'
import {
  assertValidCardSlugEntries,
  getCardIdBySlug,
  getCardSlug,
  RESERVED_PUBLIC_SEGMENTS,
  TAROT_CARD_SLUGS,
  validateCardSlugEntries,
  type CardSlugMapping,
} from './card-slugs'
import {
  buildSeoArtifacts,
  createRobotsTxt,
  createSitemapXml,
} from './artifacts'
import {
  getPublishedTranslations,
  renderLanguageSwitch,
  renderSeoHead,
} from './metadata'
import {
  assertValidSeoPages,
  expectedCanonicalPath,
  getPublicIndexablePages,
  SEO_PAGES,
  validateSeoPages,
  type SeoPage,
} from './pages'

const SHARE_IMAGE = {
  url: 'https://pi-tarot.link/brand/share-cover.png',
  type: 'image/png' as const,
  width: 1200,
  height: 630,
  alt: '分享封面',
}

const PRIMARY_IMAGE = {
  url: 'https://pi-tarot.link/brand/search-thumbnail.png',
  type: 'image/png' as const,
  width: 600,
  height: 600,
  alt: '搜索方图',
}

function fixturePage(overrides: Partial<SeoPage>): SeoPage {
  return {
    type: 'card',
    entityId: 'major-00-the-fool',
    locale: 'en',
    status: 'published',
    indexable: true,
    canonicalPath: '/en/cards/the-fool/',
    title: 'The Fool | Pi Tarot',
    description: 'An English page about The Fool.',
    shareImage: SHARE_IMAGE,
    primaryImage: PRIMARY_IMAGE,
    ...overrides,
  }
}

describe('P0-02 / P0-03 卡牌稳定标识映射', () => {
  it('78 张牌映射有效且逐项对应现有卡牌和素材所属记录', () => {
    expect(validateCardSlugEntries()).toEqual([])
    expect(() => assertValidCardSlugEntries()).not.toThrow()
    expect(TAROT_CARD_SLUGS).toHaveLength(78)
    expect(TAROT_CARD_SLUGS.map((entry) => entry.cardId)).toEqual(
      TAROT_CARD_DEFINITIONS.map((card) => card.id),
    )
    expect(new Set(TAROT_CARD_SLUGS.map((entry) => entry.slug)).size).toBe(78)
    for (const entry of TAROT_CARD_SLUGS) {
      expect(getCardSlug(entry.cardId)).toBe(entry.slug)
      expect(getCardIdBySlug(entry.slug)).toBe(entry.cardId)
      expect(entry.slug).not.toMatch(/[A-Z\s/]/u)
      expect(RESERVED_PUBLIC_SEGMENTS).not.toContain(entry.slug)
    }
    expect(getCardSlug('major-00-the-fool')).toBe('the-fool')
    expect(getCardSlug('major-01-the-magician')).toBe('the-magician')
    expect(getCardSlug('major-08-strength')).toBe('strength')
    expect(getCardSlug('major-20-judgement')).toBe('judgement')
    expect(getCardSlug('minor-cups-ace')).toBe('ace-of-cups')
    expect(getCardSlug('minor-swords-three')).toBe('three-of-swords')
    expect(getCardSlug('minor-wands-page')).toBe('page-of-wands')
    expect(getCardSlug('minor-pentacles-king')).toBe('king-of-pentacles')
    expect(getCardSlug('missing-card')).toBeUndefined()
    expect(getCardIdBySlug('missing-slug')).toBeUndefined()
  })

  it.each([
    ['缺项', TAROT_CARD_SLUGS.slice(0, 77), '78'],
    ['重复短名', TAROT_CARD_SLUGS.map((entry, index) => index === 1 ? { ...entry, slug: 'the-fool' } : entry), '重复'],
    ['重复 ID', TAROT_CARD_SLUGS.map((entry, index) => index === 1 ? { ...entry, cardId: 'major-00-the-fool' } : entry), '重复'],
    ['大写', TAROT_CARD_SLUGS.map((entry, index) => index === 0 ? { ...entry, slug: 'The-Fool' } : entry), '非法'],
    ['空白', TAROT_CARD_SLUGS.map((entry, index) => index === 0 ? { ...entry, slug: 'the fool' } : entry), '非法'],
    ['保留词', TAROT_CARD_SLUGS.map((entry, index) => index === 0 ? { ...entry, slug: 'cards' } : entry), '保留字'],
    ['斜杠', TAROT_CARD_SLUGS.map((entry, index) => index === 0 ? { ...entry, slug: 'the/fool' } : entry), '非法'],
  ])('%s 使配置校验失败', (_name, entries, expectedMessage) => {
    const mapping: readonly CardSlugMapping[] = entries
    expect(validateCardSlugEntries(mapping).join('\n')).toContain(expectedMessage)
    expect(() => assertValidCardSlugEntries(mapping)).toThrow()
  })

  it('预留语言前缀与公开路径段，未发布语言没有页配置', () => {
    for (const segment of ['en', 'zh-hant', 'ja', 'ko', 'es', 'cards', 'guides', 'about', 'faq']) {
      expect(RESERVED_PUBLIC_SEGMENTS).toContain(segment)
    }
    expect(SEO_PAGES.map((page) => page.locale)).toEqual(['zh-hans'])
    expect(SEO_PAGES.map((page) => page.canonicalPath)).toEqual(['/'])
  })

  it('按页面类型、内部卡牌 ID、语言解析公开路径', () => {
    expect(expectedCanonicalPath({ type: 'home', entityId: 'home', locale: 'zh-hans' })).toBe('/')
    expect(expectedCanonicalPath({ type: 'home', entityId: 'home', locale: 'en' })).toBe('/en/')
    expect(expectedCanonicalPath({ type: 'card', entityId: 'major-00-the-fool', locale: 'zh-hans' })).toBe('/cards/the-fool/')
    expect(expectedCanonicalPath({ type: 'card', entityId: 'minor-cups-ace', locale: 'zh-hant' })).toBe('/zh-hant/cards/ace-of-cups/')
    expect(expectedCanonicalPath({ type: 'card', entityId: 'the-fool', locale: 'en' })).toBeUndefined()
    expect(expectedCanonicalPath({ type: 'guide', entityId: 'three-card-spread', locale: 'en' })).toBe('/en/guides/three-card-spread/')
    expect(expectedCanonicalPath({ type: 'guide', entityId: 'Bad Slug', locale: 'en' })).toBeUndefined()
    expect(expectedCanonicalPath({ type: 'about', entityId: 'about', locale: 'zh-hans' })).toBe('/about/')
    expect(expectedCanonicalPath({ type: 'faq', entityId: 'faq', locale: 'en' })).toBe('/en/faq/')
  })
})

describe('P0-04 / P0-09 页面元数据与发布门', () => {
  it('当前配置仅发布简体中文首页，字段通过校验', () => {
    expect(validateSeoPages(SEO_PAGES)).toEqual([])
    expect(() => assertValidSeoPages(SEO_PAGES)).not.toThrow()
    const [home] = SEO_PAGES
    expect(home?.canonicalPath).toBe('/')
    expect(home?.status).toBe('published')
    expect(home?.indexable).toBe(true)
    expect(home?.title).toBe('皮球的塔罗悄悄话｜在线塔罗抽牌与牌义解读')
    expect(home?.description).toContain('三张塔罗牌')
    expect(home?.description).toContain('现状、阻碍与建议')
    expect(home?.title).not.toContain('AI')
    expect(home?.description).not.toContain('统计')
  })

  it('拒绝缺字段、无品牌、重复标题摘要、错误路径与非法图片', () => {
    const home = SEO_PAGES[0]!
    const english = fixturePage({})
    const missing = fixturePage({ title: ' ', description: '' })
    const noBrand = fixturePage({ title: 'The Fool' })
    const duplicateTitle = fixturePage({ type: 'about', entityId: 'about', canonicalPath: '/en/about/', title: english.title })
    const duplicateDescription = fixturePage({ type: 'faq', entityId: 'faq', canonicalPath: '/en/faq/', description: english.description })
    const wrongPath = fixturePage({ canonicalPath: '/en/' })
    const insecureImage = fixturePage({ shareImage: { ...SHARE_IMAGE, url: 'http://pi-tarot.link/brand/share-cover.png' } })
    const badImage = fixturePage({ primaryImage: { ...PRIMARY_IMAGE, width: 0, alt: '' } })
    expect(validateSeoPages([missing]).map((issue) => issue.code)).toEqual(
      expect.arrayContaining(['title-missing', 'description-missing']),
    )
    expect(validateSeoPages([noBrand]).map((issue) => issue.code)).toContain('title-brand-missing')
    expect(validateSeoPages([home, english, duplicateTitle]).map((issue) => issue.code)).toContain('title-duplicate')
    expect(validateSeoPages([home, english, duplicateDescription]).map((issue) => issue.code)).toContain('description-duplicate')
    expect(validateSeoPages([wrongPath]).map((issue) => issue.code)).toContain('canonical-path-mismatch')
    expect(validateSeoPages([insecureImage]).map((issue) => issue.code)).toContain('image-url-invalid')
    expect(validateSeoPages([badImage]).map((issue) => issue.code)).toEqual(
      expect.arrayContaining(['image-size-invalid', 'image-alt-missing']),
    )
    expect(validateSeoPages([fixturePage({ canonicalPath: '/en/cards/the-fool/?lang=en' })]).map((issue) => issue.code)).toContain('canonical-path-mismatch')
    expect(validateSeoPages([fixturePage({ canonicalPath: '/EN/cards/the-fool/' })]).map((issue) => issue.code)).toEqual(
      expect.arrayContaining(['canonical-path-mismatch', 'canonical-path-format']),
    )
  })

  it('草稿不能设为可索引，也不能因缺少英文翻译自动公开', () => {
    const draft = fixturePage({
      status: 'editorial-draft',
      indexable: true,
    })
    expect(validateSeoPages([draft]).map((issue) => issue.code)).toContain('unpublished-indexable')
    const safeDraft = fixturePage({ status: 'editorial-draft', indexable: false, title: '', description: '' })
    expect(validateSeoPages([...SEO_PAGES, safeDraft])).toEqual([])
    expect(getPublicIndexablePages([...SEO_PAGES, safeDraft]).map((page) => page.locale)).toEqual(['zh-hans'])
    expect(() => renderSeoHead(safeDraft, [safeDraft])).toThrow('拒绝为未发布或不可索引页面生成公开元数据')
    const publishedNoindex = fixturePage({ indexable: false })
    expect(getPublicIndexablePages([publishedNoindex])).toEqual([])
    expect(validateSeoPages([publishedNoindex])).toEqual([])
  })

  it('首页只输出一份标题摘要与事实型结构化数据', () => {
    const html = renderSeoHead(SEO_PAGES[0]!, SEO_PAGES)
    expect(html).toBe(renderSeoHead(SEO_PAGES[0]!, SEO_PAGES))
    expect(html.match(/<title>/gu)).toHaveLength(1)
    expect(html.match(/<meta\s+name="description"/gu)).toHaveLength(1)
    expect(html.match(/<link\s+rel="canonical"/gu)).toHaveLength(1)
    expect(html).toContain('<link rel="canonical" href="https://pi-tarot.link/" />')
    expect(html).toContain('<meta property="og:locale" content="zh_CN" />')
    expect(html).not.toContain('hreflang=')
    expect(html).toContain('property="og:image:width" content="1200"')
    expect(html).toContain('property="og:image:height" content="630"')
    expect(html).toContain('name="twitter:image" content="https://pi-tarot.link/brand/share-cover.png"')
    const script = html.match(/<script type="application\/ld\+json">\n([\s\S]*?)\n\s*<\/script>/u)?.[1]
    expect(script).toBeTruthy()
    const data = JSON.parse(script!) as {
      '@graph': Array<Record<string, unknown> & { primaryImageOfPage?: Record<string, unknown> }>
    }
    expect(data['@graph'][0]).toMatchObject({
      '@type': 'WebSite',
      name: '皮球的塔罗悄悄话',
      alternateName: 'Pi Tarot',
      inLanguage: 'zh-Hans',
    })
    expect(data['@graph'][1]).toMatchObject({
      '@type': 'WebPage',
      name: SEO_PAGES[0]!.title,
      description: SEO_PAGES[0]!.description,
      inLanguage: 'zh-Hans',
    })
    expect(data['@graph'][1]?.primaryImageOfPage).toMatchObject({
      url: 'https://pi-tarot.link/brand/search-thumbnail.png',
      width: 600,
      height: 600,
      encodingFormat: 'image/png',
    })
    expect(html).not.toMatch(/AggregateRating|aggregateRating|"Review"|"Offer"|FAQPage/u)
  })

  it('元数据输出转义标题与结构化数据，避免注入第二个标题或脚本', () => {
    const page = fixturePage({
      title: 'Pi Tarot </title><script>alert("x")</script>',
      description: 'Quote " & <tag>',
    })
    const html = renderSeoHead(page, [page])
    expect(html.match(/<title>/gu)).toHaveLength(1)
    expect(html).toContain('&lt;/title&gt;&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;')
    expect(html).not.toContain('<script>alert')
    const script = html.match(/<script type="application\/ld\+json">\n([\s\S]*?)\n\s*<\/script>/u)?.[1]
    expect(script).not.toContain('<')
    expect(JSON.parse(script!)['@graph'][1].name).toBe(page.title)
  })

  it('一对已发布译本双向自指，包含 x-default；草稿不参与互指', () => {
    const zh = fixturePage({
      type: 'card',
      entityId: 'major-00-the-fool',
      locale: 'zh-hans',
      canonicalPath: '/cards/the-fool/',
      title: '愚者牌义｜皮球的塔罗悄悄话',
      description: '简体中文愚者页面说明。',
    })
    const en = fixturePage({})
    const pages = [zh, en]
    expect(validateSeoPages(pages)).toEqual([])
    expect(getPublishedTranslations(zh, pages)).toHaveLength(2)
    for (const page of pages) {
      const html = renderSeoHead(page, pages)
      expect(html.match(/rel="alternate"/gu)).toHaveLength(3)
      expect(html).toContain(`rel="canonical" href="https://pi-tarot.link${page.canonicalPath}"`)
      expect(html).toContain('<link rel="alternate" hreflang="zh-Hans" href="https://pi-tarot.link/cards/the-fool/" />')
      expect(html).toContain('<link rel="alternate" hreflang="en" href="https://pi-tarot.link/en/cards/the-fool/" />')
      expect(html).toContain('<link rel="alternate" hreflang="x-default" href="https://pi-tarot.link/cards/the-fool/" />')
      expect(html).not.toContain('hreflang="ja"')
    }
    expect(renderSeoHead(zh, [zh])).not.toContain('rel="alternate"')
    const draftEn = fixturePage({ status: 'editorial-draft', indexable: false })
    expect(renderSeoHead(zh, [zh, draftEn])).not.toContain('rel="alternate"')
    expect(renderLanguageSwitch(zh, [zh])).toBe('')
    const zhSwitch = renderLanguageSwitch(zh, pages)
    expect(zhSwitch).toContain('<a href="/en/cards/the-fool/" hreflang="en" lang="en">')
    expect(zhSwitch).not.toContain('href="/cards/the-fool/"')
    const enSwitch = renderLanguageSwitch(en, pages)
    expect(enSwitch).toContain('<a href="/cards/the-fool/" hreflang="zh-Hans" lang="zh-Hans">')
    expect(enSwitch).not.toContain('<script')
    expect(renderLanguageSwitch(zh, [zh, draftEn])).toBe('')
  })
})

describe('P0-05 真实抓取文件生成', () => {
  it('robots 允许公开渲染资源并声明地图，不冒充访问控制', () => {
    const robots = createRobotsTxt()
    expect(robots).toContain('User-agent: *\nAllow: /')
    expect(robots).toContain('Sitemap: https://pi-tarot.link/sitemap.xml')
    expect(robots).not.toContain('Disallow: /assets')
    expect(robots).not.toContain('<html')
  })

  it('首版地图仅包含验证过的首页，不写虚假更新时间和外语链接', () => {
    const sitemap = createSitemapXml(SEO_PAGES)
    expect(sitemap.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true)
    expect(sitemap).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">')
    expect(sitemap.match(/<loc>/gu)).toHaveLength(1)
    expect(sitemap).toContain('<loc>https://pi-tarot.link/</loc>')
    expect(sitemap).not.toContain('lastmod')
    expect(sitemap).not.toContain('hreflang=')
    expect(sitemap).not.toContain('/en/')
    expect(sitemap).not.toMatch(/question|reading|result|admin|cards|guides/u)
  })

  it('地图只为多语言都已发布同主题页面输出双向互指，排除草稿与私有路由', () => {
    const zh = fixturePage({
      type: 'card',
      entityId: 'major-00-the-fool',
      locale: 'zh-hans',
      canonicalPath: '/cards/the-fool/',
      title: '愚者牌义｜皮球的塔罗悄悄话',
      description: '简体中文愚者页面说明。',
    })
    const en = fixturePage({})
    const draftGuide = fixturePage({
      type: 'guide',
      entityId: 'three-card-spread',
      canonicalPath: '/en/guides/three-card-spread/',
      title: 'Three Card Spread | Pi Tarot',
      description: 'Draft English guide.',
      status: 'editorial-draft',
      indexable: false,
    })
    const sitemap = createSitemapXml([zh, en, draftGuide])
    expect(sitemap.match(/<loc>/gu)).toHaveLength(2)
    expect(sitemap).toContain('<loc>https://pi-tarot.link/cards/the-fool/</loc>')
    expect(sitemap).toContain('<loc>https://pi-tarot.link/en/cards/the-fool/</loc>')
    expect(sitemap).not.toContain('three-card-spread')
    expect(sitemap).toContain('<xhtml:link rel="alternate" hreflang="zh-Hans" href="https://pi-tarot.link/cards/the-fool/" />')
    expect(sitemap).toContain('<xhtml:link rel="alternate" hreflang="en" href="https://pi-tarot.link/en/cards/the-fool/" />')
    expect(sitemap.match(/hreflang="x-default"/gu)).toHaveLength(2)
    expect(sitemap).toContain('hreflang="x-default" href="https://pi-tarot.link/cards/the-fool/"')
    expect(sitemap).not.toContain('/ja/')
  })

  it('清单、robots 与地图来自同一构建结果，无效配置直接阻断', () => {
    const artifacts = buildSeoArtifacts()
    const manifest = JSON.parse(artifacts.manifest) as {
      schemaVersion: number
      origin: string
      pages: Array<{ canonicalUrl: string }>
      artifacts: { robots: string; sitemap: string }
    }
    expect(manifest.schemaVersion).toBe(1)
    expect(manifest.origin).toBe('https://pi-tarot.link')
    expect(manifest.pages.map((page) => page.canonicalUrl)).toEqual(['https://pi-tarot.link/'])
    expect(manifest.artifacts.robots).toBe(artifacts.robots)
    expect(manifest.artifacts.sitemap).toBe(artifacts.sitemap)
    expect(artifacts.files['robots.txt']).toBe(artifacts.robots)
    expect(artifacts.files['sitemap.xml']).toBe(artifacts.sitemap)
    expect(artifacts.files['seo-manifest.json']).toBe(artifacts.manifest)
    expect(() => buildSeoArtifacts([fixturePage({ canonicalPath: '/wrong/' })]))
      .toThrow('SEO 页面元数据无效')
  })
})
