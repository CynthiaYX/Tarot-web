import {
  LEGACY_SESSION_VERSIONS,
  validateReadingResult,
  type QuestionBlockCategory,
  type ReadingResult,
  type ReadingSession,
} from '@/domain/tarot'
import { TAROT_SCHEMA_VERSION, THREE_CARD_SPREAD } from '@/content/tarot'
import {
  createLocalStoragePort,
  type SyncStoragePort,
} from '@/adapters/storage/storage-port'
import { buildEnhancementRequest } from './enhancement-request'
import type { EnhancementRequest } from '@/domain/tarot/enhancement'
import { READING_PROMPT_VERSION } from '@/shared/tarot/enhancement-contract'

export const LEGACY_AI_CACHE_KEY = 'tarot.ai-reading-cache.v3' as const
const PREVIOUS_AI_CACHE_KEY = 'tarot.ai-reading-cache.v4' as const
export const AI_READING_CACHE_KEY = 'tarot.ai-reading-cache.v5' as const
export const AI_READING_CACHE_VERSION = 5 as const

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

function basisFor(request: EnhancementRequest): string {
  return `facts-v5-${fingerprint(stableSerialize({ request, promptVersion: READING_PROMPT_VERSION }))}`
}

/** 按旧请求核对同局阻断，不接受其他状态、附加字段或任意旧正文。 */
function legacyBlock(
  raw: unknown, sessionId: string, current: EnhancementRequest, category: string,
): QuestionBlockCategory | null {
  if (typeof raw !== 'string') return null
  let entry: unknown
  try { entry = JSON.parse(raw) } catch { return null }
  if (!isRecord(entry) || !hasExactKeys(entry, ['version', 'sessionId', 'basisKey', 'status', 'category']) ||
      entry.version !== 3 || entry.sessionId !== sessionId || entry.status !== 'blocked' ||
      !BLOCK_CATEGORIES.includes(entry.category as QuestionBlockCategory)) return null
  const request = {
    ...current,
    question: { ...current.question, category },
    contentVersion: LEGACY_SESSION_VERSIONS.contentVersion,
    engineVersion: LEGACY_SESSION_VERSIONS.engineVersion,
  }
  const matches = ['reading-zh-v2', 'reading-zh-v3'].some((promptVersion) =>
    entry.basisKey === `facts-v3-${fingerprint(stableSerialize({ request, promptVersion }))}`)
  return matches ? entry.category as QuestionBlockCategory : null
}

function validateValue(
  entry: Record<string, unknown>,
  session: ReadingSession,
): AiReadingCacheValue | null {
  const built = buildEnhancementRequest(session)
  if (!built.ok) return null
  if (entry.version !== AI_READING_CACHE_VERSION) return null
  if (entry.sessionId !== session.sessionId) return null
  if (entry.basisKey !== basisFor(built.request)) return null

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

  /** 在迁移快照落盘之前完成。旧局绝不作为首次请求，旧缓存正文永不复用。 */
  migrateLegacy(session: ReadingSession, category: string): void {
    if (session.phase !== 'completed') return
    const built = buildEnhancementRequest(session)
    // 本地策略已拦截的问题在结果页直接显示安全引导、不会请求模型。
    if (!built.ok) {
      if (built.code === 'QUESTION_BLOCKED') return
      throw new Error('旧牌局无法校验请求事实')
    }
    const previous = this.storage.getStorageSync(LEGACY_AI_CACHE_KEY)
    const block = legacyBlock(previous, session.sessionId, built.request, category)
    const marker: AiReadingCacheValue = block
      ? { status: 'blocked', category: block }
      : { status: 'failed', code: 'INTERRUPTED' }
    this.save(session, marker)
    const restored = this.load(session)
    if (restored?.status !== marker.status ||
        (marker.status === 'blocked' && (restored.status !== 'blocked' || restored.category !== marker.category))) {
      throw new Error('迁移安全记录失败')
    }
  }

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
    const serialized = JSON.stringify(entry)
    this.storage.setStorageSync(AI_READING_CACHE_KEY, serialized)
    if (this.storage.getStorageSync(AI_READING_CACHE_KEY) !== serialized) {
      throw new Error('AI 状态未能保存')
    }
  }

  clear(): void {
    this.storage.removeStorageSync(LEGACY_AI_CACHE_KEY)
    this.storage.removeStorageSync(PREVIOUS_AI_CACHE_KEY)
    this.storage.removeStorageSync(AI_READING_CACHE_KEY)
  }
}

export function createDefaultAiReadingCacheRepository(): AiReadingCacheRepository {
  return new LocalAiReadingCacheRepository(createLocalStoragePort())
}
