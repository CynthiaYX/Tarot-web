import { describe, expect, it } from 'vitest'
import { resolveSite, selectSiteEntries } from '../content/site/publication'
import { getReleaseSeoPages } from '../seo/site-pages'
import { renderStaticPages } from './render-pages'
import { computeNotificationDigest, notificationHtml } from './notification-digest'

const context = {
  mode: 'release' as const,
  seoPages: getReleaseSeoPages(),
  stylesheetHref: '/assets/site-abc123456789.css',
}

function pageHtml(path: string): string {
  const site = resolveSite({ mode: 'release' })
  const pages = selectSiteEntries(site)
  const out = renderStaticPages(pages, context).find((page) => page.canonicalPath === path)
  if (!out) throw new Error(`missing ${path}`)
  return out.html
}

describe('IndexNow 通知指纹', () => {
  it('资源文件名哈希、构建时间与注释变化不改变指纹', () => {
    const a = '<html><head><link rel="stylesheet" href="/assets/site-111111111111.css"><script type="module" src="/assets/index-aaaaaaaa.js"></script><meta name="pi-content-digest" content="sha256:old"></head><body><!-- build 1 --><img src="/assets/puck-whispers-aaaa1111.png"><footer>© 2026</footer></body></html>'
    const b = '<html><head><link rel="stylesheet" href="/assets/site-222222222222.css"><script type="module" src="/assets/index-bbbbbbbb.js"></script><meta name="pi-content-digest" content="sha256:new"></head><body><!-- build 2 --><img src="/assets/puck-whispers-cccc2222.png"><footer>© 2027</footer></body></html>'
    expect(computeNotificationDigest(a)).toBe(computeNotificationDigest(b))
  })

  it('标题、描述、正文和可见导航链接变化会改变指纹', () => {
    const base = '<html><head><title>标题</title><meta name="description" content="摘要"><link rel="canonical" href="https://pi-tarot.link/cards/"></head><body><h1>正文</h1><nav><a href="/guides/">教程</a></nav></body></html>'
    for (const changed of [
      base.replace('标题', '标题2'),
      base.replace('摘要', '摘要2'),
      base.replace('正文', '正文2'),
      base.replace('/guides/', '/faq/'),
    ]) {
      expect(computeNotificationDigest(changed)).not.toBe(computeNotificationDigest(base))
    }
  })

  it('结构相同、空白与 JSON-LD 键顺序不同的页面得到相同指纹', () => {
    const a = '<html><head><script type="application/ld+json">{"b":1,"a":2}</script></head><body>  <p>A</p>\n<p>B</p></body></html>'
    const b = '<html><head><script type="application/ld+json">{"a":2,"b":1}</script></head><body><p>A</p> <p>B</p></body></html>'
    expect(computeNotificationDigest(a)).toBe(computeNotificationDigest(b))
    expect(notificationHtml(a)).not.toContain('pi-content-digest')
  })

  it('静态页面的通知指纹覆盖元数据且与页面 meta 一致、与审核正文哈希独立', () => {
    const html = pageHtml('/cards/')
    const meta = html.match(/<meta name="pi-content-digest" content="(sha256:[0-9a-f]{64})" \/>/u)
    expect(meta?.[1]).toBeTruthy()
    expect(computeNotificationDigest(html)).toBe(meta?.[1])
    const changed = html.replace('<title>', '<title>前缀')
    expect(computeNotificationDigest(changed)).not.toBe(meta?.[1])
    const entry = resolveSite({ mode: 'release' }).entries.find((item) => item.entry.canonicalPath === '/cards/')
    expect(meta?.[1]).not.toBe(entry?.contentHash)
  })
})
