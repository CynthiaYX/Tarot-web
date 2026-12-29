import { describe, expect, it } from 'vitest'
import { assertResolvedSite, resolveSite, selectSiteEntries } from '../content/site/publication'
import { buildSiteLinks, parseSiteLinks, siteLinksAttribute } from './links'

const cards = { type: 'cards-index', entityId: 'index', canonicalPath: '/cards/' }
const fool = { type: 'card', entityId: 'major-00-the-fool', canonicalPath: '/cards/the-fool/' }

describe('公开内容链接表', () => {
  it('仅投影入口和牌义，属性值可在 DOM 解码后还原', () => {
    const pages = [cards, fool, { type: 'guide', entityId: 'test', canonicalPath: '/guides/test/' }]
    const links = buildSiteLinks(pages)
    expect(links).toEqual({ cards: '/cards/', byCard: { [fool.entityId]: fool.canonicalPath } })
    const attr = siteLinksAttribute(links)
    expect(attr).toMatch(/^data-site-links="[^"<>]+"$/u)
    expect(parseSiteLinks(attr.split('"')[1]?.replaceAll('&quot;', '"'))).toEqual(links)
    expect(siteLinksAttribute({ byCard: { x: '"><&' } })).toContain('&quot;&gt;&lt;&amp;')
  })

  it('构建拒绝重复入口、重复牌及错误路径', () => {
    expect(() => buildSiteLinks([cards, cards])).toThrow(/重复/u)
    expect(() => buildSiteLinks([fool, fool])).toThrow(/重复/u)
    expect(() => buildSiteLinks([{ ...cards, canonicalPath: '/admin/' }])).toThrow(/路径/u)
    expect(() => buildSiteLinks([{ ...fool, canonicalPath: '/cards/the-world/' }])).toThrow(/路径/u)
  })

  it('客户端忽略无效条目，不会丢弃其他有效入口', () => {
    for (const raw of [undefined, '', 'null', '[]', '{']) {
      expect(parseSiteLinks(raw)).toEqual({ byCard: {} })
    }
    expect(parseSiteLinks(JSON.stringify({
      guides: '/guides/', cards: '//example.org/', faq: '/faq/?x=1', about: 1,
      byCard: { [fool.entityId]: fool.canonicalPath, unknown: '/cards/unknown/' },
    }))).toEqual({ guides: '/guides/', byCard: { [fool.entityId]: fool.canonicalPath } })
  })

  it('正式输出排除撤回和失效内容；预览仍排除撤回页', () => {
    const now = '2026-12-29'
    const pageId = `card:${fool.entityId}`
    const bindings = resolveSite({ now }).entries
      .filter(({ entry }) => [pageId, 'cards-index', 'guides-index'].includes(entry.id))
      .map(({ entry, contentHash, metadataHash }) => ({ pageId: entry.id, contentHash, metadataHash }))
    const reviews = bindings.map((binding) => ({
      ...binding, reviewerRole: 'test', reviewedAt: now, evidence: ['fixture'],
    }))
    const publications = bindings.map((binding) => ({
      ...binding, publishedAt: now,
      contentHash: binding.pageId === 'guides-index' ? `sha256:${'0'.repeat(64)}` : binding.contentHash,
    }))
    for (const mode of ['release', 'preview'] as const) {
      const site = resolveSite({
        mode, now, reviews: { schemaVersion: 1, reviews },
        publications: { schemaVersion: 1, publications, withdrawals: [{ pageId, withdrawnAt: now, reason: 'test' }] },
      })
      assertResolvedSite(site)
      const links = buildSiteLinks(selectSiteEntries(site).map(({ entry }) => entry))
      expect(links.byCard[fool.entityId]).toBeUndefined()
      if (mode === 'release') expect(links).toEqual({ cards: '/cards/', byCard: {} })
      else expect(links.guides).toBe('/guides/')
    }
  })
})
