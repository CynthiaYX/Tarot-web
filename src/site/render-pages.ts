import { getTarotCardDefinition } from '../content/tarot/cards.ts'
import { TAROT_DISCLAIMER } from '../content/tarot/metadata.ts'
import { SITE_NAME } from '../content/site/catalog.ts'
import type { ResolvedSiteEntry } from '../content/site/publication.ts'
import { renderSeoHead } from '../seo/metadata.ts'
import type { SeoPage } from '../seo/pages.ts'
import { SITE_ORIGIN } from '../seo/locales.ts'
import { computeNotificationDigest } from './notification-digest.ts'

export interface StaticRenderContext {
  readonly mode: 'release' | 'preview'
  readonly pages: readonly ResolvedSiteEntry[]
  readonly seoPages: readonly SeoPage[]
  readonly stylesheetHref: string
}

export interface StaticPageOutput {
  readonly path: string
  readonly canonicalPath: string
  readonly html: string
  readonly contentDigest: string
}

type Entry = ResolvedSiteEntry['entry']
type Rendered = ResolvedSiteEntry

const escapeHtml = (value: string): string =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')

const paragraphs = (items: readonly string[]): string =>
  items.map((text) => `<p>${escapeHtml(text)}</p>`).join('\n')

const safeJson = (value: unknown): string => JSON.stringify(value).replaceAll('<', '\\u003c')

function siteHeader(pages: readonly ResolvedSiteEntry[], currentPath: string): string {
  const has = (type: Entry['type']) => pages.some((item) => item.entry.type === type)
  const links: Array<[string, string]> = [['/', '首页']]
  if (has('cards-index')) links.push(['/cards/', '牌义图鉴'])
  if (has('guides-index')) links.push(['/guides/', '入门教程'])
  if (has('about')) links.push(['/about/', '关于'])
  if (has('faq')) links.push(['/faq/', '常见问题'])
  return [
    '<a class="skip-link" href="#main-content">跳到正文</a>',
    '<header class="site-header">',
    '  <a class="brand" href="/" aria-label="' + SITE_NAME + '，返回首页">',
    '    <span class="brand__mark" aria-hidden="true">✦</span>',
    `    <span>${SITE_NAME}</span>`,
    '  </a>',
    '  <nav class="site-nav" aria-label="主要导航">',
    ...links.map(([href, label]) =>
      `    <a href="${href}"${currentPath === href ? ' aria-current="page"' : ''}>${label}</a>`,
    ),
    '  </nav>',
    '</header>',
  ].join('\n')
}

function siteFooter(pages: readonly ResolvedSiteEntry[]): string {
  const has = (path: string) => pages.some((item) => item.entry.canonicalPath === path)
  const links: Array<[string, string]> = [['/', '返回首页'], ['/question', '开始三张牌抽牌']]
  if (has('/about/')) links.push(['/about/', '关于我们'])
  if (has('/faq/')) links.push(['/faq/', '常见问题'])
  return [
    '<footer class="site-footer">',
    '  <nav aria-label="页脚导航">',
    ...links.map(([href, label]) => `    <a href="${href}">${label}</a>`),
    '  </nav>',
    `  <p class="site-footer__disclaimer">${escapeHtml(TAROT_DISCLAIMER)}</p>`,
    `  <p class="site-footer__copyright">© ${new Date().getUTCFullYear()} ${SITE_NAME} · 把牌面当作一次温和的自我提问。</p>`,
    '</footer>',
  ].join('\n')
}

function breadcrumbHtml(
  trail: readonly { readonly label: string; readonly href?: string }[],
): string {
  return [
    '<nav class="breadcrumbs" aria-label="面包屑">',
    '  <ol>',
    ...trail.map((item, index) => {
      const current = index === trail.length - 1
      const content = item.href && !current
        ? `<a href="${escapeHtml(item.href)}">${escapeHtml(item.label)}</a>`
        : `<span${current ? ' aria-current="page"' : ''}>${escapeHtml(item.label)}</span>`
      return `    <li>${content}</li>`
    }),
    '  </ol>',
    '</nav>',
  ].join('\n')
}

function breadcrumbJsonLd(
  trail: readonly { readonly label: string; readonly href?: string }[],
): string {
  const itemListElement = trail.map((item, index) => ({
    '@type': 'ListItem',
    position: index + 1,
    name: item.label,
    item: `${SITE_ORIGIN}${item.href ?? trail[trail.length - 1]?.href ?? '/'}`,
  }))
  return safeJson({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement })
}

function availability(pages: readonly ResolvedSiteEntry[]) {
  const paths = new Set(pages.map((item) => item.entry.canonicalPath))
  const cards = new Map(
    pages
      .filter((item) => item.entry.type === 'card')
      .map((item) => [item.entry.entityId, item.entry.canonicalPath]),
  )
  const guides = new Map(
    pages
      .filter((item) => item.entry.type === 'guide')
      .map((item) => [item.entry.entityId, item.entry.canonicalPath]),
  )
  return { paths, cards, guides }
}

function renderCardBody(entry: Extract<Entry, { type: 'card' }>, rendered: Rendered, all: readonly ResolvedSiteEntry[]): string {
  const definition = getTarotCardDefinition(entry.cardId)
  if (!definition) throw new Error(`找不到牌义：${entry.cardId}`)
  const available = availability(all)
  const breadcrumbs = breadcrumbHtml([
    { label: '首页', href: '/' },
    { label: '牌义图鉴', href: available.paths.has('/cards/') ? '/cards/' : undefined },
    { label: definition.name },
  ])
  const related = entry.data.relatedCardIds
    .map((id) => ({ id, definition: getTarotCardDefinition(id), href: available.cards.get(id) }))
    .filter((item): item is { id: string; definition: NonNullable<ReturnType<typeof getTarotCardDefinition>>; href: string } => Boolean(item.definition && item.href))
  return [
    '<main id="main-content" class="site-main">',
    breadcrumbs,
    '<article class="content-page card-page">',
    `  <header class="content-page__header">`,
    '    <p class="eyebrow">塔罗大牌 · 第 ' + String(Number(definition.rank ?? 0) + 1).padStart(2, '0') + ' 张</p>',
    `    <h1>${escapeHtml(definition.name)}塔罗牌</h1>`,
    `    <p class="lead">${escapeHtml(entry.data.overview)}</p>`,
    '    <ul class="keyword-list" aria-label="关键词">',
    ...definition.keywords.map((keyword) => `      <li>${escapeHtml(keyword)}</li>`),
    '    </ul>',
    '  </header>',
    '  <div class="prose">',
    '    <section aria-labelledby="upright-heading">',
    '      <h2 id="upright-heading">正位：把牌义放回当下</h2>',
    `      <p class="meaning-lead">${escapeHtml(definition.upright.core)}</p>`,
    '      <h3>可以留意的表现</h3>',
    '      <ul>' + definition.upright.expressions.map((item) => `<li>${escapeHtml(item)}</li>`).join('') + '</ul>',
    `      <p><strong>需要留意的失衡：</strong>${escapeHtml(definition.upright.imbalance)}</p>`,
    `      <p><strong>这组张力：</strong>${escapeHtml(definition.upright.tension)}</p>`,
    '    </section>',
    '    <section aria-labelledby="reversed-heading">',
    '      <h2 id="reversed-heading">逆位：不是“坏牌”，而是提醒换个角度</h2>',
    `      <p class="meaning-lead">${escapeHtml(definition.reversed.core)}</p>`,
    '      <h3>可以留意的表现</h3>',
    '      <ul>' + definition.reversed.expressions.map((item) => `<li>${escapeHtml(item)}</li>`).join('') + '</ul>',
    `      <p><strong>需要留意的失衡：</strong>${escapeHtml(definition.reversed.imbalance)}</p>`,
    `      <p><strong>这组张力：</strong>${escapeHtml(definition.reversed.tension)}</p>`,
    '    </section>',
    '    <section aria-labelledby="positions-heading">',
    '      <h2 id="positions-heading">在三张牌里，可以这样问自己</h2>',
    '      <div class="position-grid">',
    `        <div><h3>现状</h3><p>${escapeHtml(entry.data.positionPrompts.situation)}</p></div>`,
    `        <div><h3>阻碍</h3><p>${escapeHtml(entry.data.positionPrompts.obstacle)}</p></div>`,
    `        <div><h3>建议</h3><p>${escapeHtml(entry.data.positionPrompts.advice)}</p></div>`,
    '      </div>',
    '    </section>',
    '    <section aria-labelledby="questions-heading">',
    '      <h2 id="questions-heading">带着生活里的问题来读</h2>',
    ...entry.data.lifeQuestions.map((item) =>
      `<div class="reflection"><p class="eyebrow">${escapeHtml(item.context)}</p><blockquote>${escapeHtml(item.question)}</blockquote></div>`,
    ),
    '    </section>',
    '    <section class="cta-panel" aria-labelledby="draw-heading">',
    '      <h2 id="draw-heading">把理解带进一次真实的抽牌</h2>',
    '      <p>写下一个具体的问题，抽三张牌，分别从现状、阻碍和建议读起。</p>',
    '      <a class="button-link" href="/question">开始三张牌抽牌 <span aria-hidden="true">→</span></a>',
    '      <p class="small-note">牌义是反思的线索，不是对未来的保证；你可以随时保留自己的判断。</p>',
    '    </section>',
    '  </div>',
    '</article>',
    related.length > 0
      ? [
          '<aside class="related" aria-labelledby="related-heading">',
          '  <h2 id="related-heading">继续阅读相关牌义</h2>',
          '  <ul>',
          ...related.map((item) => `    <li><a href="${item.href}"><strong>${escapeHtml(item.definition.name)}</strong><span>${escapeHtml(item.definition.keywords.join(' · '))}</span></a></li>`),
          '  </ul>',
          '</aside>',
        ].join('\n')
      : '',
    '</main>',
  ].join('\n')
}

function renderGuideBody(entry: Extract<Entry, { type: 'guide' }>, all: readonly ResolvedSiteEntry[]): string {
  const available = availability(all)
  const breadcrumbs = breadcrumbHtml([
    { label: '首页', href: '/' },
    { label: '入门教程', href: available.paths.has('/guides/') ? '/guides/' : undefined },
    { label: entry.data.title },
  ])
  const related = entry.data.relatedCardIds
    .map((id) => ({ id, definition: getTarotCardDefinition(id), href: available.cards.get(id) }))
    .filter((item): item is { id: string; definition: NonNullable<ReturnType<typeof getTarotCardDefinition>>; href: string } => Boolean(item.definition && item.href))
  return [
    '<main id="main-content" class="site-main">',
    breadcrumbs,
    '<article class="content-page guide-page">',
    '  <header class="content-page__header">',
    '    <p class="eyebrow">塔罗入门教程</p>',
    `    <h1>${escapeHtml(entry.data.title)}</h1>`,
    `    <p class="lead">${escapeHtml(entry.data.intro)}</p>`,
    `    <p class="byline">${escapeHtml(entry.data.authorRole)} · 发布 <time datetime="${entry.data.publishedDate}">${entry.data.publishedDate}</time> · 更新 <time datetime="${entry.data.updatedDate}">${entry.data.updatedDate}</time></p>`,
    '  </header>',
    '  <div class="prose">',
    ...entry.data.sections.flatMap((section) => [
      `    <section id="${escapeHtml(section.id)}" aria-labelledby="${escapeHtml(section.id)}-heading">`,
      `      <h2 id="${escapeHtml(section.id)}-heading">${escapeHtml(section.heading)}</h2>`,
      paragraphs(section.paragraphs),
      ...(section.list ? ['      <ul>' + section.list.map((item) => `<li>${escapeHtml(item)}</li>`).join('') + '</ul>'] : []),
      '    </section>',
    ]),
    '    <aside class="cta-panel" aria-label="继续实践">',
    '      <h2>读完以后，试着问一个真实的问题</h2>',
    '      <p>不需要一次就想明白所有事。先写下你已经知道的部分，再让三张牌陪你把问题看清楚一点。</p>',
    '      <a class="button-link" href="/question">开始三张牌抽牌 <span aria-hidden="true">→</span></a>',
    '    </aside>',
    '  </div>',
    '</article>',
    related.length > 0
      ? [
          '<aside class="related" aria-labelledby="related-heading">',
          '  <h2 id="related-heading">文中的牌，可以在这里继续读</h2>',
          '  <ul>',
          ...related.map((item) => `    <li><a href="${item.href}"><strong>${escapeHtml(item.definition.name)}</strong><span>${escapeHtml(item.definition.keywords.join(' · '))}</span></a></li>`),
          '  </ul>',
          '</aside>',
        ].join('\n')
      : '',
    '</main>',
  ].join('\n')
}

function renderCardsIndex(entry: Extract<Entry, { type: 'cards-index' }>, all: readonly ResolvedSiteEntry[]): string {
  const available = availability(all)
  return [
    '<main id="main-content" class="site-main">',
    breadcrumbHtml([{ label: '首页', href: '/' }, { label: '牌义图鉴' }]),
    '<header class="index-hero">',
    '  <p class="eyebrow">22 张塔罗大牌</p>',
    '  <h1>塔罗牌牌义图鉴</h1>',
    `  <p class="lead">${escapeHtml(entry.description)}</p>`,
    '</header>',
    '<section class="card-grid" aria-label="22 张大牌">',
    ...entry.data.map((card) => {
      const definition = getTarotCardDefinition(card.cardId)!
      const href = available.cards.get(card.cardId)
      const content = `<span class="card-tile__number">${String(Number(definition.rank ?? 0) + 1).padStart(2, '0')}</span><strong>${escapeHtml(definition.name)}</strong><span>${escapeHtml(definition.keywords.join(' · '))}</span>`
      return `<article class="card-tile">${href ? `<a href="${href}">${content}</a>` : content}</article>`
    }),
    '</section>',
    '<aside class="cta-panel" aria-label="开始抽牌">',
    '  <h2>牌义不是标准答案</h2>',
    '  <p>同一张牌，放在不同的问题和位置里，会照亮不同的部分。先读一读，再回到你的处境。</p>',
    '  <a class="button-link" href="/question">开始三张牌抽牌 <span aria-hidden="true">→</span></a>',
    '</aside>',
    '</main>',
  ].join('\n')
}

function renderGuidesIndex(entry: Extract<Entry, { type: 'guides-index' }>, all: readonly ResolvedSiteEntry[]): string {
  const available = availability(all)
  return [
    '<main id="main-content" class="site-main">',
    breadcrumbHtml([{ label: '首页', href: '/' }, { label: '入门教程' }]),
    '<header class="index-hero">',
    '  <p class="eyebrow">从问题开始，而不是从“预测”开始</p>',
    '  <h1>塔罗入门与解读教程</h1>',
    `  <p class="lead">${escapeHtml(entry.description)}</p>`,
    '</header>',
    '<section class="article-list" aria-label="教程列表">',
    ...entry.data.map((guide, index) => {
      const href = available.guides.get(guide.id)
      const content = [
        `<span class="article-list__number">0${index + 1}</span>`,
        `<h2>${escapeHtml(guide.title)}</h2>`,
        `<p>${escapeHtml(guide.description)}</p>`,
        `<span class="article-list__date">更新于 ${escapeHtml(guide.updatedDate)}</span>`,
      ].join('')
      return `<article class="article-card">${href ? `<a href="${href}">${content}</a>` : content}</article>`
    }),
    '</section>',
    '<aside class="cta-panel" aria-label="开始实践">',
    '  <h2>先读一张牌，再回来读一篇教程</h2>',
    '  <p>理解牌义和提出好问题可以同时练习；不需要记住所有标准答案。</p>',
    '  <a class="button-link" href="/cards/">查看牌义图鉴 <span aria-hidden="true">→</span></a>',
    '</aside>',
    '</main>',
  ].join('\n')
}

function renderAbout(entry: Extract<Entry, { type: 'about' }>): string {
  return [
    '<main id="main-content" class="site-main">',
    breadcrumbHtml([{ label: '首页', href: '/' }, { label: '关于' }]),
    '<article class="content-page">',
    '  <header class="content-page__header">',
    '    <p class="eyebrow">关于这个小站</p>',
    `    <h1>${escapeHtml(entry.data.title.replace(`｜${SITE_NAME}`, '').replace(SITE_NAME, '').replace(/[｜|]$/u, ''))}</h1>`,
    `    <p class="lead">${escapeHtml(entry.data.intro)}</p>`,
    `    <p class="byline">${escapeHtml(entry.data.authorRole)} · 更新于 <time datetime="${entry.data.updatedDate}">${entry.data.updatedDate}</time></p>`,
    '  </header>',
    '  <div class="prose">',
    ...entry.data.sections.flatMap((section) => [
      `    <section id="${escapeHtml(section.id)}" aria-labelledby="${escapeHtml(section.id)}-heading">`,
      `      <h2 id="${escapeHtml(section.id)}-heading">${escapeHtml(section.heading)}</h2>`,
      paragraphs(section.paragraphs),
      '    </section>',
    ]),
    '  </div>',
    '</article>',
    '</main>',
  ].join('\n')
}

function renderFaq(entry: Extract<Entry, { type: 'faq' }>): string {
  return [
    '<main id="main-content" class="site-main">',
    breadcrumbHtml([{ label: '首页', href: '/' }, { label: '常见问题' }]),
    '<article class="content-page faq-page">',
    '  <header class="content-page__header">',
    '    <p class="eyebrow">把疑问说清楚</p>',
    `    <h1>${escapeHtml(entry.data.title.replace(`｜${SITE_NAME}`, '').replace(SITE_NAME, '').replace(/[｜|]$/u, ''))}</h1>`,
    `    <p class="lead">${escapeHtml(entry.data.intro)}</p>`,
    `    <p class="byline">${escapeHtml(entry.data.authorRole)} · 更新于 <time datetime="${entry.data.updatedDate}">${entry.data.updatedDate}</time></p>`,
    '  </header>',
    '  <div class="faq-list">',
    ...entry.data.questions.flatMap((question) => [
      `<section id="${escapeHtml(question.id)}">`,
      `  <h2>${escapeHtml(question.question)}</h2>`,
      paragraphs(question.answer),
      '</section>',
    ]),
    '  </div>',
    '</article>',
    '</main>',
  ].join('\n')
}

function renderPreviewHead(entry: Entry): string {
  return [
    `<title>${escapeHtml(entry.title)}｜本地预览</title>`,
    `<meta name="description" content="${escapeHtml(entry.description)}" />`,
    '<meta name="robots" content="noindex, nofollow, noarchive" />',
  ].join('\n    ')
}

function extraStructuredData(entry: Entry, rendered: Rendered, all: readonly ResolvedSiteEntry[]): string | null {
  if (entry.type === 'faq') {
    const data = {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: entry.data.questions.map((item) => ({
        '@type': 'Question',
        name: item.question,
        acceptedAnswer: { '@type': 'Answer', text: item.answer.join('') },
      })),
    }
    return safeJson(data)
  }
  if (entry.type === 'guide') {
    return safeJson({
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: entry.data.title,
      description: entry.data.description,
      datePublished: entry.data.publishedDate,
      dateModified: entry.data.updatedDate,
      inLanguage: 'zh-CN',
      mainEntityOfPage: `${SITE_ORIGIN}${entry.canonicalPath}`,
      author: { '@type': 'Organization', name: entry.data.authorRole },
      publisher: { '@type': 'Organization', name: SITE_NAME },
    })
  }
  if (entry.type === 'card') {
    const trail: Array<{ label: string; href?: string }> = [
      { label: '首页', href: '/' },
      { label: '牌义图鉴', href: all.some((item) => item.entry.canonicalPath === '/cards/') ? '/cards/' : undefined },
      { label: getTarotCardDefinition(entry.cardId)?.name ?? entry.cardId },
    ]
    return breadcrumbJsonLd(trail)
  }
  return null
}

function documentHead(
  entry: Entry,
  rendered: Rendered,
  context: StaticRenderContext,
): string {
  if (context.mode === 'preview') return renderPreviewHead(entry)
  const page = context.seoPages.find((candidate) => candidate.canonicalPath === entry.canonicalPath)
  if (!page) throw new Error(`页面未进入本次公开 SEO 清单：${entry.canonicalPath}`)
  return renderSeoHead(page, context.seoPages)
}

function structuredExtras(entry: Entry, rendered: Rendered, context: StaticRenderContext): string {
  if (context.mode !== 'release') return ''
  const data = extraStructuredData(entry, rendered, context.pages)
  return data ? `\n    <script type="application/ld+json">${data}</script>` : ''
}

function renderBody(rendered: Rendered, all: readonly ResolvedSiteEntry[]): { body: string; breadcrumbs: Array<{ label: string; href?: string }> } {
  const entry = rendered.entry
  switch (entry.type) {
    case 'card':
      return {
        body: renderCardBody(entry, rendered, all),
        breadcrumbs: [
          { label: '首页', href: '/' },
          { label: '牌义图鉴', href: all.some((item) => item.entry.canonicalPath === '/cards/') ? '/cards/' : undefined },
          { label: getTarotCardDefinition(entry.cardId)?.name ?? entry.cardId },
        ],
      }
    case 'guide':
      return {
        body: renderGuideBody(entry, all),
        breadcrumbs: [
          { label: '首页', href: '/' },
          { label: '入门教程', href: all.some((item) => item.entry.canonicalPath === '/guides/') ? '/guides/' : undefined },
          { label: entry.data.title },
        ],
      }
    case 'cards-index':
      return { body: renderCardsIndex(entry, all), breadcrumbs: [{ label: '首页', href: '/' }, { label: '牌义图鉴' }] }
    case 'guides-index':
      return { body: renderGuidesIndex(entry, all), breadcrumbs: [{ label: '首页', href: '/' }, { label: '入门教程' }] }
    case 'about':
      return { body: renderAbout(entry), breadcrumbs: [{ label: '首页', href: '/' }, { label: '关于' }] }
    case 'faq':
      return { body: renderFaq(entry), breadcrumbs: [{ label: '首页', href: '/' }, { label: '常见问题' }] }
  }
}

export function renderStaticPageOutput(
  rendered: ResolvedSiteEntry,
  context: StaticRenderContext,
): { readonly html: string; readonly digest: string } {
  const entry = rendered.entry
  const { body } = renderBody(rendered, context.pages)
  const previewBanner = context.mode === 'preview'
    ? '<div class="preview-banner" role="note">本地内容预览 · 尚未获得发布批准 · 禁止索引</div>'
    : ''
  const extra = structuredExtras(entry, rendered, context)
  const document = [
    '<!doctype html>',
    '<html lang="zh-CN">',
    '<head>',
    '    <meta charset="UTF-8" />',
    '    <meta name="viewport" content="width=device-width, initial-scale=1.0" />',
    `    ${documentHead(entry, rendered, context)}${extra}`,
    `    <link rel="stylesheet" href="${escapeHtml(context.stylesheetHref)}" />`,
    '</head>',
    '<body>',
    previewBanner,
    siteHeader(context.pages, entry.canonicalPath),
    body,
    siteFooter(context.pages),
    '</body>',
    '</html>',
    '',
  ].join('\n')
  const digest = computeNotificationDigest(document)
  const html = document.replace(
    '<head>',
    `<head>\n    <meta name="pi-content-digest" content="${digest}" />`,
  )
  return { html, digest }
}

export function renderStaticPage(rendered: ResolvedSiteEntry, context: StaticRenderContext): string {
  return renderStaticPageOutput(rendered, context).html
}

export function renderStaticPages(
  renderedPages: readonly ResolvedSiteEntry[],
  context: Omit<StaticRenderContext, 'pages'>,
): StaticPageOutput[] {
  const pages = [...renderedPages].sort((a, b) => a.entry.canonicalPath.localeCompare(b.entry.canonicalPath))
  const fullContext = { ...context, pages }
  return pages.map((rendered) => {
    const output = renderStaticPageOutput(rendered, fullContext)
    return {
      path: `${rendered.entry.canonicalPath.slice(1)}index.html`,
      canonicalPath: rendered.entry.canonicalPath,
      html: output.html,
      contentDigest: output.digest,
    }
  })
}

export function renderNotFoundPage(context: { readonly stylesheetHref: string; readonly pages: readonly ResolvedSiteEntry[] }): string {
  return [
    '<!doctype html>',
    '<html lang="zh-CN">',
    '<head>',
    '  <meta charset="UTF-8" />',
    '  <meta name="viewport" content="width=device-width, initial-scale=1.0" />',
    '  <meta name="robots" content="noindex, nofollow" />',
    '  <title>页面没有找到｜皮球的塔罗悄悄话</title>',
    `  <link rel="stylesheet" href="${escapeHtml(context.stylesheetHref)}" />`,
    '</head>',
    '<body>',
    siteHeader(context.pages, '/__not-found__/'),
    '<main id="main-content" class="site-main not-found">',
    '  <p class="eyebrow">404 · 这条星轨暂时不通</p>',
    '  <h1>页面没有找到</h1>',
    '  <p class="lead">链接可能已经换了位置，或者这条内容尚未公开。</p>',
    '  <p><a class="button-link" href="/">回到首页</a></p>',
    '</main>',
    siteFooter(context.pages),
    '</body>',
    '</html>',
    '',
  ].join('\n')
}
