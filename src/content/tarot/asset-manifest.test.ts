import { describe, expect, it } from 'vitest'
import { TAROT_CARD_DEFINITIONS } from './cards'
import {
  DRAFT_CARD_ASSET_HASH,
  createCardAssetManifest,
  createCardAssetUrl,
  normalizeAssetBaseUrl,
} from './asset-manifest'
import { TAROT_CONTENT_VERSION } from './metadata'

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
      expect(entry.contentVersion).toBe(TAROT_CONTENT_VERSION)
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
      'https://cdn.example.com/tarot-assets/tarot-content-v0.1-draft/draft-unreviewed/tarot/major/00-the-fool.webp',
    )
    expect(fool?.url).not.toContain('question')
    expect(fool?.url).not.toContain('session')
    expect(fool?.url).not.toContain('upright')
    expect(fool?.url).not.toContain('reversed')
  })

  it('rejects unsafe or malformed base URLs', () => {
    expect(normalizeAssetBaseUrl('')).toBe('')
    expect(normalizeAssetBaseUrl('not a URL')).toBe('')
    expect(normalizeAssetBaseUrl('ftp://cdn.example.com')).toBe('')
    expect(normalizeAssetBaseUrl('https://user:secret@cdn.example.com')).toBe('')
    expect(normalizeAssetBaseUrl('https://cdn.example.com?token=secret')).toBe('')
    expect(
      createCardAssetUrl('https://cdn.example.com', {
        contentVersion: TAROT_CONTENT_VERSION,
        hash: DRAFT_CARD_ASSET_HASH,
        imageKey: 'tarot/major/00-the-fool',
        format: 'webp',
      }),
    ).toContain('/tarot/major/00-the-fool.webp')
  })
})
