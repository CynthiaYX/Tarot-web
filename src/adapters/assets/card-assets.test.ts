import { describe, expect, it } from 'vitest'
import { TAROT_CARD_DEFINITIONS } from '@/content/tarot'
import {
  CardAssetAdapter,
  CardAssetLoadError,
  BUNDLED_TAROT_ASSET_PATHS,
  type CardAssetCache,
  type CardAssetCacheEntry,
  type CardAssetLoader,
  type CardAssetManifestEntry,
} from './card-assets'
import { createCardAssetManifest } from '@/content/tarot/asset-manifest'

const manifest = createCardAssetManifest('https://cdn.example.com/tarot-assets')
const firstCardId = TAROT_CARD_DEFINITIONS[0]?.id ?? ''
const secondCardId = TAROT_CARD_DEFINITIONS[1]?.id ?? ''

class FakeLoader implements CardAssetLoader {
  readonly calls: string[] = []
  mode: 'success' | 'not-found' | 'timeout' | 'offline' = 'success'
  delayMs = 0

  async load(
    entry: CardAssetManifestEntry,
  ): Promise<{ readonly path: string }> {
    this.calls.push(entry.cardId)
    if (this.delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.delayMs))
    }
    if (this.mode !== 'success') {
      const code =
        this.mode === 'not-found'
          ? 'NOT_FOUND'
          : this.mode === 'timeout'
            ? 'TIMEOUT'
            : 'OFFLINE'
      throw new CardAssetLoadError(code, this.mode)
    }
    return { path: `https://cdn.example.com/cache/${entry.cardId}.webp` }
  }
}

class MemoryCache implements CardAssetCache {
  readonly values = new Map<string, CardAssetCacheEntry>()
  readonly removed: string[] = []
  failGet = false
  failSet = false
  failRemove = false

  async get(key: string): Promise<CardAssetCacheEntry | null> {
    if (this.failGet) throw new Error('cache read failed')
    return this.values.get(key) ?? null
  }

  async set(key: string, entry: CardAssetCacheEntry): Promise<void> {
    if (this.failSet) throw new Error('cache write failed')
    this.values.set(key, entry)
  }

  async remove(key: string): Promise<void> {
    this.removed.push(key)
    if (this.failRemove) throw new Error('cache remove failed')
    this.values.delete(key)
  }
}

function createAdapter(loader = new FakeLoader(), cache = new MemoryCache()) {
  return {
    adapter: new CardAssetAdapter({ manifest, loader, cache }),
    loader,
    cache,
  }
}

describe('CardAssetAdapter', () => {
  it('uses the bundled PNG for the card back', () => {
    expect(BUNDLED_TAROT_ASSET_PATHS.cardBack).toBe('/static/tarot/card-back.png')
  })

  it('uses the bundled placeholder without making a request when CDN is unconfigured', async () => {
    const loader = new FakeLoader()
    const adapter = new CardAssetAdapter({
      manifest: createCardAssetManifest(),
      loader,
    })

    const state = (await adapter.preload([firstCardId]))[0]

    expect(state?.status).toBe('fallback')
    expect(state?.source).toBe('bundled-placeholder')
    expect(state?.failureReason).toBe('unconfigured')
    expect(state?.retryable).toBe(false)
    expect(loader.calls).toEqual([])
    expect(adapter.getSummary([firstCardId])).toEqual({
      status: 'degraded',
      failedCardIds: [firstCardId],
    })
  })

  it('loads successful assets and reports a ready summary', async () => {
    const { adapter, loader, cache } = createAdapter()

    const states = await adapter.preload([firstCardId, secondCardId])

    expect(states.every((state) => state.status === 'ready')).toBe(true)
    expect(loader.calls).toEqual([firstCardId, secondCardId])
    expect(cache.values.size).toBe(2)
    expect(adapter.getSummary([firstCardId, secondCardId])).toEqual({
      status: 'ready',
      failedCardIds: [],
    })
  })

  it.each([
    ['not-found', 'not-found'],
    ['timeout', 'timeout'],
    ['offline', 'offline'],
  ] as const)('converts %s failures into retryable error placeholders', async (mode, reason) => {
    const loader = new FakeLoader()
    loader.mode = mode
    const { adapter } = createAdapter(loader)

    const state = (await adapter.preload([firstCardId]))[0]

    expect(state?.status).toBe('failed')
    expect(state?.source).toBe('error-placeholder')
    expect(state?.failureReason).toBe(reason)
    expect(state?.retryable).toBe(true)
  })

  it('clears invalid cache data before falling back to the CDN', async () => {
    const { adapter, cache, loader } = createAdapter()
    const entry = manifest.find((item) => item.cardId === firstCardId)
    expect(entry).toBeDefined()
    const key = `${entry?.contentVersion}:${entry?.hash}:${firstCardId}`
    cache.values.set(key, {
      key,
      cardId: firstCardId,
      contentVersion: 'old-content',
      hash: 'old-hash',
      path: '/invalid/path.webp',
      size: 10,
      accessedAt: '2026-08-28T00:00:00.000Z',
      valid: true,
    })

    const state = (await adapter.preload([firstCardId]))[0]

    expect(state?.status).toBe('ready')
    expect(loader.calls).toEqual([firstCardId])
    expect(cache.removed).toEqual([key])
  })

  it('does not turn a cache write failure into a card failure', async () => {
    const { adapter, cache } = createAdapter()
    cache.failSet = true

    const state = (await adapter.preload([firstCardId]))[0]

    expect(state?.status).toBe('ready')
    expect(adapter.getSummary([firstCardId]).status).toBe('ready')
  })

  it('deduplicates concurrent loads for the same card', async () => {
    const loader = new FakeLoader()
    loader.delayMs = 5
    const { adapter } = createAdapter(loader)

    await Promise.all([
      adapter.preload([firstCardId]),
      adapter.preload([firstCardId, firstCardId]),
    ])

    expect(loader.calls).toEqual([firstCardId])
  })

  it('retries only the requested card and leaves the other card state unchanged', async () => {
    const loader = new FakeLoader()
    loader.mode = 'offline'
    const { adapter, cache } = createAdapter(loader)
    await adapter.preload([firstCardId, secondCardId])
    const secondStateBefore = adapter.getState(secondCardId)

    loader.mode = 'success'
    const retried = await adapter.retry(firstCardId)

    expect(retried.status).toBe('ready')
    expect(adapter.getState(secondCardId)).toEqual(secondStateBefore)
    expect(cache.removed).toHaveLength(1)
  })
})
