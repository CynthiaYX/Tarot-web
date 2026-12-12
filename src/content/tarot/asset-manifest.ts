import type { CardId } from '@/domain/tarot'
import { TAROT_CARD_DEFINITIONS } from './cards'
import { TAROT_CONTENT_VERSION } from './metadata'

export type CardAssetFormat = 'webp' | 'png' | 'jpg'

export interface CardAssetManifestEntry {
  readonly cardId: CardId
  readonly imageKey: string
  readonly contentVersion: string
  readonly hash: string
  readonly width: number
  readonly height: number
  readonly format: CardAssetFormat
  readonly url: string
}

export const TAROT_ASSET_MANIFEST_VERSION =
  'tarot-assets-v0.1-draft' as const

// These values describe the draft CDN contract, not a claim that formal
// artwork or production hashes have already been approved.
export const DRAFT_CARD_ASSET_HASH = 'draft-unreviewed' as const
export const DRAFT_CARD_ASSET_WIDTH = 640 as const
export const DRAFT_CARD_ASSET_HEIGHT = 1024 as const
export const DRAFT_CARD_ASSET_FORMAT: CardAssetFormat = 'webp'

function encodePathSegment(value: string): string {
  return encodeURIComponent(value)
}

function encodeImageKey(imageKey: string): string {
  return imageKey.split('/').map(encodePathSegment).join('/')
}

export function normalizeAssetBaseUrl(value: string | undefined): string {
  if (!value?.trim()) return ''

  try {
    const url = new URL(value.trim())
    if (
      (url.protocol !== 'https:' && url.protocol !== 'http:') ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    ) {
      return ''
    }

    return url.toString().replace(/\/$/, '')
  } catch {
    return ''
  }
}

export function createCardAssetUrl(
  baseUrl: string | undefined,
  definition: {
    readonly contentVersion: string
    readonly hash: string
    readonly imageKey: string
    readonly format: CardAssetFormat
  },
): string {
  const normalizedBaseUrl = normalizeAssetBaseUrl(baseUrl)
  if (!normalizedBaseUrl) return ''

  return [
    normalizedBaseUrl,
    encodePathSegment(definition.contentVersion),
    encodePathSegment(definition.hash),
    `${encodeImageKey(definition.imageKey)}.${definition.format}`,
  ].join('/')
}

export function createCardAssetManifest(
  baseUrl?: string,
): readonly CardAssetManifestEntry[] {
  return TAROT_CARD_DEFINITIONS.map((card) => {
    const entry = {
      cardId: card.id,
      contentVersion: TAROT_CONTENT_VERSION,
      hash: DRAFT_CARD_ASSET_HASH,
      width: DRAFT_CARD_ASSET_WIDTH,
      height: DRAFT_CARD_ASSET_HEIGHT,
      format: DRAFT_CARD_ASSET_FORMAT,
      imageKey: card.imageKey,
    }

    return {
      cardId: entry.cardId,
      imageKey: entry.imageKey,
      contentVersion: entry.contentVersion,
      hash: entry.hash,
      width: entry.width,
      height: entry.height,
      format: entry.format,
      url: createCardAssetUrl(baseUrl, entry),
    }
  })
}

export const DRAFT_CARD_ASSET_MANIFEST = createCardAssetManifest()
