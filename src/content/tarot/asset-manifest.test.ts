import { describe, expect, it } from 'vitest'
import { TAROT_CARD_DEFINITIONS } from './cards'
import { TAROT_ASSET_FILES, TAROT_ASSET_RELEASE } from './asset-release'
import {
  DRAFT_CARD_ASSET_HASH,
  createCardAssetManifest,
  createCardAssetUrl,
  normalizeAssetBaseUrl,
} from './asset-manifest'
import { TAROT_ASSET_VERSION, TAROT_CONTENT_VERSION } from './metadata'

describe('tarot card asset manifest', () => {
  it('creates one stable draft entry for every tarot card', () => {
    const manifest = createCardAssetManifest()

    expect(manifest).toHaveLength(78)
    expect(new Set(manifest.map((entry) => entry.cardId)).size).toBe(78)
    expect(manifest.map((entry) => entry.cardId)).toEqual(
      TAROT_CARD_DEFINITIONS.map((card) => card.id),
    )

    for (const entry of manifest) {
      expect(entry.imageKey).toBe(
        TAROT_CARD_DEFINITIONS.find((card) => card.id === entry.cardId)?.imageKey,
      )
      expect(entry.contentVersion).toBe(TAROT_ASSET_VERSION)
      expect(entry.hash).toBe(DRAFT_CARD_ASSET_HASH)
      expect(entry.width).toBeGreaterThan(0)
      expect(entry.height).toBeGreaterThan(0)
      expect(entry.format).toBe('webp')
      expect(entry.url).toBe('')
    }
  })

  it('builds versioned URLs from static identifiers only', () => {
    const manifest = createCardAssetManifest(
      'https://cdn.example.com/tarot-assets/',
    )
    const fool = manifest.find((entry) => entry.cardId === 'major-00-the-fool')

    expect(fool?.url).toBe(
      `https://cdn.example.com/tarot-assets/${TAROT_ASSET_VERSION}/${DRAFT_CARD_ASSET_HASH}/tarot/major/00-the-fool.webp`,
    )
    expect(TAROT_ASSET_VERSION).not.toBe(TAROT_CONTENT_VERSION)
    expect(fool?.url).not.toContain('question')
    expect(fool?.url).not.toContain('session')
    expect(fool?.url).not.toContain('upright')
    expect(fool?.url).not.toContain('reversed')
  })

  it('serves every card from the same static paths the build wrote', () => {
    // TAROT_ASSET_FILES 是 assets:build 真正落盘的路径；manifest 拼出来的 URL
    // 必须逐张落到这些文件上，否则运行时就是 78 个 404。
    const manifest = createCardAssetManifest('/static/tarot')

    expect(manifest).toHaveLength(TAROT_ASSET_RELEASE.cardCount)
    for (const entry of manifest) {
      expect(entry.url).toBe(`/${TAROT_ASSET_FILES[entry.imageKey]}`)
      expect(entry.hash).toBe(TAROT_ASSET_RELEASE.hash)
      expect(entry.width).toBe(TAROT_ASSET_RELEASE.width)
      expect(entry.height).toBe(TAROT_ASSET_RELEASE.height)
    }
    expect(Object.keys(TAROT_ASSET_FILES)).toHaveLength(TAROT_ASSET_RELEASE.cardCount)
  })

  it('follows the site base path for self-hosted artwork', () => {
    const manifest = createCardAssetManifest('/static/tarot')
    const fool = manifest.find((entry) => entry.cardId === 'major-00-the-fool')

    expect(fool?.url).toBe(`/static/tarot/${TAROT_ASSET_VERSION}/${DRAFT_CARD_ASSET_HASH}/tarot/major/00-the-fool.webp`)
  })

  it('rejects unsafe or malformed base URLs', () => {
    expect(normalizeAssetBaseUrl('')).toBe('')
    expect(normalizeAssetBaseUrl('   ')).toBe('')
    expect(normalizeAssetBaseUrl('not a URL')).toBe('')
    expect(normalizeAssetBaseUrl('ftp://cdn.example.com')).toBe('')
    expect(normalizeAssetBaseUrl('https://user:secret@cdn.example.com')).toBe('')
    expect(normalizeAssetBaseUrl('https://cdn.example.com?token=secret')).toBe('')
    // 协议相对 URL 会指向任意主机；`..` 段能跳出素材目录 —— 都不接受。
    expect(normalizeAssetBaseUrl('//evil.example.com/tarot')).toBe('')
    expect(normalizeAssetBaseUrl('/static/../private')).toBe('')
    expect(normalizeAssetBaseUrl('/static/tarot?a=1')).toBe('')
    expect(normalizeAssetBaseUrl('/static/tarot#frag')).toBe('')
    expect(normalizeAssetBaseUrl('/static\\tarot')).toBe('')
    expect(
      createCardAssetUrl('https://cdn.example.com', {
        contentVersion: TAROT_ASSET_VERSION,
        hash: DRAFT_CARD_ASSET_HASH,
        imageKey: 'tarot/major/00-the-fool',
        format: 'webp',
      }),
    ).toContain('/tarot/major/00-the-fool.webp')
  })

  it('normalizes root-relative base URLs without dropping the prefix', () => {
    expect(normalizeAssetBaseUrl('/static/tarot')).toBe('/static/tarot')
    expect(normalizeAssetBaseUrl('/static/tarot/')).toBe('/static/tarot')
    expect(normalizeAssetBaseUrl('  /static/tarot/  ')).toBe('/static/tarot')
  })
})
