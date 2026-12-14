import type { CardId } from '@/domain/tarot'
import { TAROT_ASSET_RELEASE } from './asset-release'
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

// 发布事实由 `npm run assets:build` 生成到 asset-release.ts：
// 文件内容一变 hash 就变，因此这里不需要第二个版本的"草稿哈希"。
export const DRAFT_CARD_ASSET_HASH = TAROT_ASSET_RELEASE.hash
export const DRAFT_CARD_ASSET_WIDTH = TAROT_ASSET_RELEASE.width
export const DRAFT_CARD_ASSET_HEIGHT = TAROT_ASSET_RELEASE.height
export const DRAFT_CARD_ASSET_FORMAT: CardAssetFormat = TAROT_ASSET_RELEASE.format

function encodePathSegment(value: string): string {
  return encodeURIComponent(value)
}

function encodeImageKey(imageKey: string): string {
  return imageKey.split('/').map(encodePathSegment).join('/')
}

export function normalizeAssetBaseUrl(value: string | undefined): string {
  if (!value?.trim()) return ''

  const trimmed = value.trim()

  // 站点自托管素材（默认走这里）：根相对路径随 VITE_BASE_PATH 变换，
  // 不需要也不应该写死域名。`//host` 是协议相对 URL，会被当成外站，拒绝。
  if (trimmed.startsWith('/')) {
    if (trimmed.startsWith('//')) return ''
    if (/[\\?#]/u.test(trimmed)) return ''
    if (trimmed.split('/').includes('..')) return ''

    return trimmed.replace(/\/+$/, '')
  }

  try {
    const url = new URL(trimmed)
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
