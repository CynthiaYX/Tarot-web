import type { CardId } from '@/domain/tarot'
import {
  DRAFT_CARD_ASSET_MANIFEST,
  type CardAssetManifestEntry,
} from '@/content/tarot/asset-manifest'

export type { CardAssetManifestEntry } from '@/content/tarot/asset-manifest'

export const BUNDLED_TAROT_ASSET_PATHS = {
  cardBack: '/static/tarot/card-back.png',
  cardSkeleton: '/static/tarot/card-skeleton.svg',
  cardError: '/static/tarot/card-error.svg',
} as const

export type CardAssetFailureReason =
  | 'unconfigured'
  | 'not-found'
  | 'timeout'
  | 'offline'
  | 'invalid-cache'
  | 'storage-failed'

export type CardAssetStatus =
  | 'idle'
  | 'loading'
  | 'ready'
  | 'fallback'
  | 'failed'

export type CardAssetSource =
  | 'cdn'
  | 'bundled-placeholder'
  | 'error-placeholder'

export interface CardAssetState {
  readonly cardId: CardId
  readonly status: CardAssetStatus
  readonly source: CardAssetSource
  readonly src: string
  readonly failureReason: CardAssetFailureReason | null
  readonly retryable: boolean
}

export interface CardAssetCacheEntry {
  readonly key: string
  readonly cardId: CardId
  readonly contentVersion: string
  readonly hash: string
  readonly path: string
  readonly size: number
  readonly accessedAt: string
  readonly valid: boolean
}

export interface CardAssetCache {
  get(key: string): Promise<CardAssetCacheEntry | null>
  set(key: string, entry: CardAssetCacheEntry): Promise<void>
  remove(key: string): Promise<void>
}

export interface CardAssetLoadResult {
  readonly path: string
  readonly width?: number
  readonly height?: number
}

export type CardAssetLoadErrorCode =
  | 'NOT_FOUND'
  | 'TIMEOUT'
  | 'OFFLINE'
  | 'INVALID_CACHE'
  | 'STORAGE_FAILED'
  | 'UNKNOWN'

export class CardAssetLoadError extends Error {
  readonly code: CardAssetLoadErrorCode

  constructor(code: CardAssetLoadErrorCode, message: string) {
    super(message)
    this.name = 'CardAssetLoadError'
    this.code = code
  }
}

export interface CardAssetLoader {
  load(
    entry: CardAssetManifestEntry,
    options: { readonly timeoutMs: number },
  ): Promise<CardAssetLoadResult>
}

export interface CardAssetAdapterOptions {
  readonly manifest?: readonly CardAssetManifestEntry[]
  readonly cache?: CardAssetCache
  readonly loader: CardAssetLoader
  readonly timeoutMs?: number
}

export interface CardAssetSummary {
  readonly status: 'unknown' | 'ready' | 'degraded'
  readonly failedCardIds: readonly CardId[]
}

export type CardAssetStateListener = (state: CardAssetState) => void

export class NoopCardAssetCache implements CardAssetCache {
  async get(): Promise<CardAssetCacheEntry | null> {
    return null
  }

  async set(): Promise<void> {}

  async remove(): Promise<void> {}
}

function initialState(cardId: CardId): CardAssetState {
  return {
    cardId,
    status: 'idle',
    source: 'bundled-placeholder',
    src: BUNDLED_TAROT_ASSET_PATHS.cardSkeleton,
    failureReason: null,
    retryable: true,
  }
}

function fallbackState(
  cardId: CardId,
  reason: CardAssetFailureReason,
): CardAssetState {
  return {
    cardId,
    status: reason === 'unconfigured' ? 'fallback' : 'failed',
    source:
      reason === 'unconfigured'
        ? 'bundled-placeholder'
        : 'error-placeholder',
    src:
      reason === 'unconfigured'
        ? BUNDLED_TAROT_ASSET_PATHS.cardSkeleton
        : BUNDLED_TAROT_ASSET_PATHS.cardError,
    failureReason: reason,
    retryable: reason !== 'unconfigured',
  }
}

function loadingState(cardId: CardId): CardAssetState {
  return {
    cardId,
    status: 'loading',
    source: 'bundled-placeholder',
    src: BUNDLED_TAROT_ASSET_PATHS.cardSkeleton,
    failureReason: null,
    retryable: false,
  }
}

function readyState(cardId: CardId, path: string): CardAssetState {
  return {
    cardId,
    status: 'ready',
    source: 'cdn',
    src: path,
    failureReason: null,
    retryable: true,
  }
}

function cacheKey(entry: CardAssetManifestEntry): string {
  return `${entry.contentVersion}:${entry.hash}:${entry.cardId}`
}

function failureReasonFromCode(
  code: CardAssetLoadErrorCode,
): CardAssetFailureReason {
  switch (code) {
    case 'NOT_FOUND':
      return 'not-found'
    case 'TIMEOUT':
      return 'timeout'
    case 'OFFLINE':
      return 'offline'
    case 'INVALID_CACHE':
      return 'invalid-cache'
    case 'STORAGE_FAILED':
      return 'storage-failed'
    default:
      return 'offline'
  }
}

function isUsableCacheEntry(
  entry: CardAssetCacheEntry,
  manifestEntry: CardAssetManifestEntry,
  key: string,
): boolean {
  return (
    entry.key === key &&
    entry.cardId === manifestEntry.cardId &&
    entry.contentVersion === manifestEntry.contentVersion &&
    entry.hash === manifestEntry.hash &&
    entry.valid &&
    entry.path.trim().length > 0
  )
}

export class CardAssetAdapter {
  private readonly manifest: readonly CardAssetManifestEntry[]
  private readonly manifestByCardId: ReadonlyMap<CardId, CardAssetManifestEntry>
  private readonly cache: CardAssetCache
  private readonly loader: CardAssetLoader
  private readonly timeoutMs: number
  private readonly states = new Map<CardId, CardAssetState>()
  private readonly inFlight = new Map<
    CardId,
    Promise<CardAssetState>
  >()
  private readonly listeners = new Set<CardAssetStateListener>()

  constructor(options: CardAssetAdapterOptions) {
    this.manifest = options.manifest ?? DRAFT_CARD_ASSET_MANIFEST
    this.manifestByCardId = new Map(
      this.manifest.map((entry) => [entry.cardId, entry] as const),
    )
    this.cache = options.cache ?? new NoopCardAssetCache()
    this.loader = options.loader
    this.timeoutMs = options.timeoutMs ?? 8000
  }

  getState(cardId: CardId): CardAssetState {
    return this.states.get(cardId) ?? initialState(cardId)
  }

  getStates(cardIds: readonly CardId[]): readonly CardAssetState[] {
    return cardIds.map((cardId) => this.getState(cardId))
  }

  getSummary(cardIds: readonly CardId[]): CardAssetSummary {
    if (cardIds.length === 0) {
      return { status: 'unknown', failedCardIds: [] }
    }

    const states = this.getStates(cardIds)
    const failedCardIds = states
      .filter((state) => state.status !== 'ready')
      .map((state) => state.cardId)

    return {
      status: failedCardIds.length === 0 ? 'ready' : 'degraded',
      failedCardIds,
    }
  }

  subscribe(listener: CardAssetStateListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  async preload(cardIds: readonly CardId[]): Promise<readonly CardAssetState[]> {
    const uniqueCardIds = [...new Set(cardIds)]
    await Promise.all(uniqueCardIds.map((cardId) => this.load(cardId)))
    return this.getStates(uniqueCardIds)
  }

  async retry(cardId: CardId): Promise<CardAssetState> {
    const entry = this.manifestByCardId.get(cardId)
    if (entry) {
      try {
        await this.cache.remove(cacheKey(entry))
      } catch {
        // A cache cleanup failure must not prevent the direct CDN retry.
      }
    }
    return this.load(cardId)
  }

  markFailed(cardId: CardId, reason: CardAssetFailureReason): void {
    this.publish(fallbackState(cardId, reason))
  }

  private load(cardId: CardId): Promise<CardAssetState> {
    const existing = this.inFlight.get(cardId)
    if (existing) return existing

    const request = this.loadCard(cardId).finally(() => {
      this.inFlight.delete(cardId)
    })
    this.inFlight.set(cardId, request)
    return request
  }

  private async loadCard(cardId: CardId): Promise<CardAssetState> {
    const entry = this.manifestByCardId.get(cardId)
    if (!entry) {
      const state = fallbackState(cardId, 'not-found')
      this.publish(state)
      return state
    }

    this.publish(loadingState(cardId))
    const key = cacheKey(entry)
    let cacheFailure: CardAssetFailureReason | null = null

    try {
      const cached = await this.cache.get(key)
      if (cached && isUsableCacheEntry(cached, entry, key)) {
        const state = readyState(cardId, cached.path)
        this.publish(state)
        return state
      }

      if (cached) {
        cacheFailure = 'invalid-cache'
        try {
          await this.cache.remove(key)
        } catch {
          cacheFailure = 'storage-failed'
        }
      }
    } catch {
      cacheFailure = 'storage-failed'
    }

    if (!entry.url) {
      const state = fallbackState(cardId, 'unconfigured')
      this.publish(state)
      return state
    }

    try {
      const loaded = await this.loader.load(entry, { timeoutMs: this.timeoutMs })
      const state = readyState(cardId, loaded.path)
      try {
        await this.cache.set(key, {
          key,
          cardId,
          contentVersion: entry.contentVersion,
          hash: entry.hash,
          path: loaded.path,
          size: 0,
          accessedAt: new Date().toISOString(),
          valid: true,
        })
      } catch {
        // A successful network load remains usable when only cache writing fails.
      }
      this.publish(state)
      return state
    } catch (error) {
      const reason =
        error instanceof CardAssetLoadError
          ? failureReasonFromCode(error.code)
          : cacheFailure ?? 'offline'
      const state = fallbackState(cardId, reason)
      this.publish(state)
      return state
    }
  }

  private publish(state: CardAssetState): void {
    this.states.set(state.cardId, state)
    for (const listener of this.listeners) listener(state)
  }
}
