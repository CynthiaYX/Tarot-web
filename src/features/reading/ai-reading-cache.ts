import {
  validateReadingResult,
  type QuestionBlockCategory,
  type ReadingResult,
  type ReadingSession,
} from '@/domain/tarot'
import { TAROT_SCHEMA_VERSION, THREE_CARD_SPREAD } from '@/content/tarot'
import {
  createLocalStoragePort,
  type SyncStoragePort,
} from '@/adapters/storage/active-session'
import { buildEnhancementRequest } from './enhancement-request'
import type { EnhancementRequest } from '@/domain/tarot/enhancement'
import { READING_PROMPT_VERSION } from '@/shared/tarot/enhancement-contract'

export const AI_READING_CACHE_KEY = 'tarot.ai-reading-cache.v3' as const
export const AI_READING_CACHE_VERSION = 3 as const

// 不持久化任意上游错误字符串、错误详情或请求正文。
const FAILURE_CODES = [
  'CLIENT_TIMEOUT', 'TIMEOUT', 'NETWORK_ERROR', 'RATE_LIMITED', 'BUDGET_EXCEEDED',
  'DISABLED', 'NOT_CONFIGURED', 'INVALID_INPUT', 'INVALID_REQUEST', 'VERSION_MISMATCH',
  'PAYLOAD_TOO_LARGE', 'UPSTREAM_ERROR', 'INVALID_OUTPUT', 'INVALID_RESPONSE',
  'INTERNAL_ERROR', 'INTERRUPTED', 'FORBIDDEN', 'UNKNOWN',
] as const

export function cacheFailureCode(code: string): typeof FAILURE_CODES[number] {
  return FAILURE_CODES.find((known) => known === code) ?? 'UNKNOWN'
}

export type AiReadingCacheValue =
  | { readonly status: 'pending' }
  | { readonly status: 'failed'; readonly code: typeof FAILURE_CODES[number] }
  | { readonly status: 'ready'; readonly result: ReadingResult }
  | { readonly status: 'blocked'; readonly category: QuestionBlockCategory }

export type AiReadingCacheEntry = AiReadingCacheValue & {
  readonly version: typeof AI_READING_CACHE_VERSION
  readonly sessionId: string
  readonly basisKey: string
}

export interface AiReadingCacheRepository {
  load(session: ReadingSession): AiReadingCacheValue | null
  save(session: ReadingSession, value: AiReadingCacheValue): void
  clear(): void
}

const BLOCK_CATEGORIES: readonly QuestionBlockCategory[] = [
  'crisis',
  'high-risk',
  'third-party-privacy',
  'future-prediction',
]

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).length === keys.length &&
    keys.every((key) => Object.prototype.hasOwnProperty.call(value, key))
}

/** 固定键序，保证刷新前后的缓存匹配不受 JSON 属性顺序影响。 */
function stableSerialize(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableSerialize).join(',')}]`
  if (isRecord(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableSerialize(value[key])}`)
      .join(',')}}`
  }
  return JSON.stringify(value)
}

/** 仅用 53 位非加密指纹识别请求事实，不在缓存中重复存储问题原文。 */
function fingerprint(text: string): string {
  let left = 0xdeadbeef
  let right = 0x41c6ce57
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index)
    left = Math.imul(left ^ code, 2654435761)
    right = Math.imul(right ^ code, 1597334677)
  }
  left =
    Math.imul(left ^ (left >>> 16), 2246822507) ^
    Math.imul(right ^ (right >>> 13), 3266489909)
  right =
    Math.imul(right ^ (right >>> 16), 2246822507) ^
    Math.imul(left ^ (left >>> 13), 3266489909)
  return (4294967296 * (2097151 & right) + (left >>> 0))
    .toString(16)
    .padStart(14, '0')
}

function basisFor(request: EnhancementRequest, promptVersion: string = READING_PROMPT_VERSION): string {
  return `facts-v3-${fingerprint(stableSerialize({ request, promptVersion }))}`
}

function validateValue(
  entry: Record<string, unknown>,
  session: ReadingSession,
): AiReadingCacheValue | null {
  const built = buildEnhancementRequest(session)
  if (!built.ok) return null
  if (entry.version !== AI_READING_CACHE_VERSION) return null
  if (entry.sessionId !== session.sessionId) return null
  // 升级提示词后只继承同局、同事实的安全阻断，绝不沿用旧解读或自动重发。
  if (entry.basisKey !== basisFor(built.request) &&
      !(entry.status === 'blocked' && entry.basisKey === basisFor(built.request, 'reading-zh-v2'))) {
    return null
  }

  if (entry.status === 'pending' && hasExactKeys(entry, ['version', 'sessionId', 'basisKey', 'status'])) {
    return { status: 'pending' }
  }
  if (entry.status === 'failed' && hasExactKeys(entry, ['version', 'sessionId', 'basisKey', 'status', 'code']) &&
      typeof entry.code === 'string') {
    return { status: 'failed', code: cacheFailureCode(entry.code) }
  }

  if (entry.status === 'blocked') {
    if (
      !hasExactKeys(entry, ['version', 'sessionId', 'basisKey', 'status', 'category']) ||
      !BLOCK_CATEGORIES.includes(entry.category as QuestionBlockCategory)
    ) {
      return null
    }
    return {
      status: 'blocked',
      category: entry.category as QuestionBlockCategory,
    }
  }

  if (
    entry.status !== 'ready' ||
    !hasExactKeys(entry, ['version', 'sessionId', 'basisKey', 'status', 'result'])
  ) {
    return null
  }

  try {
    const result = validateReadingResult(entry.result, {
      spread: THREE_CARD_SPREAD,
      schemaVersion: TAROT_SCHEMA_VERSION,
      contentVersion: built.request.contentVersion,
      engineVersion: built.request.engineVersion,
      expectedSource: 'ai',
      facts: built.request.cards,
    })
    return { status: 'ready', result }
  } catch {
    return null
  }
}

export class LocalAiReadingCacheRepository implements AiReadingCacheRepository {
  constructor(private readonly storage: SyncStoragePort) {}

  load(session: ReadingSession): AiReadingCacheValue | null {
    // 读失败或同局记录损坏不能当成首次打开，否则刷新可能再次计费。
    const raw = this.storage.getStorageSync<string | null>(AI_READING_CACHE_KEY)
    if (raw == null) return null
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      return { status: 'failed', code: 'INTERRUPTED' }
    }
    if (isRecord(parsed)) {
      if (typeof parsed.sessionId === 'string' && parsed.sessionId !== session.sessionId) return null
      const value = validateValue(parsed, session)
      if (value) return value
    }
    return { status: 'failed', code: 'INTERRUPTED' }
  }

  save(session: ReadingSession, value: AiReadingCacheValue): void {
    const built = buildEnhancementRequest(session)
    if (!built.ok) throw new Error('当前牌局不能缓存 AI 解读')
    const basisKey = basisFor(built.request)
    const entry: AiReadingCacheEntry = {
      version: AI_READING_CACHE_VERSION,
      sessionId: session.sessionId,
      basisKey,
      ...value,
    }
    this.storage.setStorageSync(AI_READING_CACHE_KEY, JSON.stringify(entry))
  }

  clear(): void {
    this.storage.removeStorageSync(AI_READING_CACHE_KEY)
  }
}

export function createDefaultAiReadingCacheRepository(): AiReadingCacheRepository {
  return new LocalAiReadingCacheRepository(createLocalStoragePort())
}
