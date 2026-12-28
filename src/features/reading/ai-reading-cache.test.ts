import { describe, expect, it } from 'vitest'
import type { SyncStoragePort } from '@/adapters/storage/active-session'
import { TAROT_CARD_DEFINITIONS } from '@/content/tarot'
import { createCompletedSession, createReadySession } from '@/test/component/fixtures'
import { assembleAiReading } from '@/shared/tarot/merge-enhancement'
import {
  AI_READING_CACHE_KEY,
  AI_READING_CACHE_VERSION,
  LEGACY_AI_CACHE_KEY,
  LocalAiReadingCacheRepository,
} from './ai-reading-cache'
import { buildEnhancementRequest } from './enhancement-request'
import { createEnhancementResponse } from './enhancement-test-fixtures'

class MemoryStorage implements SyncStoragePort {
  readonly values = new Map<string, unknown>()
  readError = false

  getStorageSync<T = unknown>(key: string): T {
    if (this.readError) throw new Error('storage unavailable')
    return this.values.get(key) as T
  }

  setStorageSync(key: string, value: unknown): void {
    this.values.set(key, value)
  }

  removeStorageSync(key: string): void {
    this.values.delete(key)
  }
}

function readyCacheValue() {
  const session = createCompletedSession()
  const built = buildEnhancementRequest(session)
  if (!built.ok) throw new Error('fixture is not requestable')
  const assembled = assembleAiReading({
    request: built.request,
    response: createEnhancementResponse(built.request),
  })
  if (!assembled.ok) throw new Error('fixture response could not be assembled')
  return { session, value: { status: 'ready' as const, result: assembled.value } }
}

describe('AI reading browser cache', () => {
  it('uses the v5 cache key/version and round-trips a validated AI-only result', () => {
    expect(AI_READING_CACHE_KEY).toBe('tarot.ai-reading-cache.v5')
    expect(AI_READING_CACHE_VERSION).toBe(5)

    const storage = new MemoryStorage()
    const repository = new LocalAiReadingCacheRepository(storage)
    const { session, value } = readyCacheValue()
    expect(value.result.source).toBe('ai')
    expect(session.result).toBeNull()

    repository.save(session, value)

    expect(JSON.parse(storage.values.get(AI_READING_CACHE_KEY) as string)).toMatchObject({
      version: 5,
      sessionId: session.sessionId,
      status: 'ready',
      result: { source: 'ai' },
    })
    expect(repository.load(session)).toEqual(value)
    const loaded = repository.load(session)
    if (loaded?.status !== 'ready') throw new Error('expected a ready cache value')
    expect(loaded.result.source).toBe('ai')
    expect(loaded.result.cards.map((card) => card.cardId)).toEqual(
      value.result.cards.map((card) => card.cardId),
    )
  })

  it('ignores legacy v2/v4 keys and invalidates entries with an old version', () => {
    const storage = new MemoryStorage()
    const repository = new LocalAiReadingCacheRepository(storage)
    const { session, value } = readyCacheValue()

    // 旧版本缓存写在旧 key 下，新仓库完全不读取它，视为未命中。
    storage.values.set('tarot.ai-reading-cache.v2', JSON.stringify({
      version: 2,
      sessionId: session.sessionId,
      basisKey: 'rules-baseline',
      status: 'ready',
      result: { ...value.result, source: 'rules' },
    }))
    expect(repository.load(session)).toBeNull()

    storage.values.set('tarot.ai-reading-cache.v4', JSON.stringify({
      version: 4,
      sessionId: session.sessionId,
      basisKey: 'facts-v4-legacy',
      status: 'ready',
      result: { ...value.result, progressSignal: '' },
    }))
    expect(repository.load(session)).toBeNull()

    // 即使旧条目被复制到新 key，版本不符也不能当成有效缓存。
    repository.save(session, value)
    const saved = JSON.parse(storage.values.get(AI_READING_CACHE_KEY) as string)
    storage.values.set(AI_READING_CACHE_KEY, JSON.stringify({ ...saved, version: 2 }))
    expect(repository.load(session)).toEqual({ status: 'failed', code: 'INTERRUPTED' })
    storage.values.set(AI_READING_CACHE_KEY, JSON.stringify({ ...saved, version: 1 }))
    expect(repository.load(session)).toEqual({ status: 'failed', code: 'INTERRUPTED' })
  })

  it('keeps only a same-session, same-facts reading-zh-v2 block after the prompt upgrade', () => {
    const storage = new MemoryStorage()
    const repository = new LocalAiReadingCacheRepository(storage)
    const { session, value } = readyCacheValue()
    // 由 reading-zh-v2 的旧仓库对 createCompletedSession() 实际写出的指纹。
    const legacy = { version: 3, sessionId: 'component-session', basisKey: 'facts-v3-0ebe69d3e415e1' }
    const block = { status: 'blocked', category: 'crisis' }
    storage.values.set(LEGACY_AI_CACHE_KEY, JSON.stringify({ ...legacy, ...block }))
    repository.migrateLegacy(session, 'general')
    expect(repository.load(session)).toEqual(block)
    expect(repository.load({ ...session, sessionId: 'other' })).toBeNull()
    const interrupted = { status: 'failed', code: 'INTERRUPTED' }
    expect(repository.load({ ...session, question: { ...session.question, text: '我该怎样开口？' } })).toEqual(interrupted)
    repository.migrateLegacy(session, 'career')
    expect(repository.load(session)).toEqual(interrupted)
    const other = { ...session, sessionId: 'other' }
    repository.migrateLegacy(other, 'general')
    expect(repository.load(other)).toEqual(interrupted)
    for (const previous of [value, { status: 'pending' }, { status: 'failed', code: 'TIMEOUT' },
      { ...block, category: 'unknown' }, { ...block, result: value.result }]) {
      storage.values.set(LEGACY_AI_CACHE_KEY, JSON.stringify({ ...legacy, ...previous }))
      repository.migrateLegacy(session, 'general')
      expect(repository.load(session)).toEqual(interrupted)
    }
  })

  it('round-trips a natural synthesis, but rejects old prose with a current cache fingerprint', () => {
    const repository = new LocalAiReadingCacheRepository(new MemoryStorage())
    const { session, value } = readyCacheValue()
    const result = { ...value.result, synthesis: '想一次排好所有事，很容易忘了给自己留出喘口气的时间。不妨先留一个空着的晚上。' }
    expect(result.versionMetadata.promptVersion).toBe('reading-zh-v5')
    repository.save(session, { status: 'ready', result })
    expect(repository.load(session)).toEqual({ status: 'ready', result })
    repository.save(session, {
      status: 'ready',
      result: { ...result, versionMetadata: { ...result.versionMetadata, promptVersion: 'reading-zh-v2' } },
    })
    expect(repository.load(session)).toEqual({ status: 'failed', code: 'INTERRUPTED' })
  })

  it('invalidates a previous-prompt or missing-progress ready entry without sending it back', () => {
    const repository = new LocalAiReadingCacheRepository(new MemoryStorage())
    const { session, value } = readyCacheValue()
    const oldV4 = {
      ...value.result,
      versionMetadata: { ...value.result.versionMetadata, promptVersion: 'reading-zh-v4' },
    }
    repository.save(session, { status: 'ready', result: oldV4 })
    expect(repository.load(session)).toEqual({ status: 'failed', code: 'INTERRUPTED' })

    repository.save(session, {
      status: 'ready',
      result: { ...value.result, progressSignal: '' },
    })
    expect(repository.load(session)).toEqual({ status: 'failed', code: 'INTERRUPTED' })
  })

  it('round-trips a server safety block without storing interpretation text', () => {
    const storage = new MemoryStorage()
    const repository = new LocalAiReadingCacheRepository(storage)
    const { session } = readyCacheValue()

    repository.save(session, { status: 'blocked', category: 'high-risk' })

    const raw = storage.values.get(AI_READING_CACHE_KEY) as string
    expect(repository.load(session)).toEqual({
      status: 'blocked',
      category: 'high-risk',
    })
    expect(raw).not.toContain('summary')
    expect(raw).not.toContain(session.question.text)
    expect(raw).not.toContain(session.result?.summary ?? 'never')
  })

  it.each([{ status: 'pending' }, { status: 'failed', code: 'NETWORK_ERROR' }] as const)('stores only a minimal $status marker', (value) => {
    const storage = new MemoryStorage()
    const repository = new LocalAiReadingCacheRepository(storage)
    const { session } = readyCacheValue()
    repository.save(session, value)
    expect(repository.load(session)).toEqual(value)
    const raw = storage.values.get(AI_READING_CACHE_KEY) as string
    expect(raw).not.toContain(session.question.text)
    expect(raw).not.toContain('summary')
  })

  it('normalizes unknown persisted failure codes to UNKNOWN', () => {
    const storage = new MemoryStorage()
    const repository = new LocalAiReadingCacheRepository(storage)
    const { session, value } = readyCacheValue()
    repository.save(session, value)

    const saved = JSON.parse(storage.values.get(AI_READING_CACHE_KEY) as string)
    storage.values.set(
      AI_READING_CACHE_KEY,
      JSON.stringify({ ...saved, status: 'failed', code: 'UPSTREAM_SECRET_DETAIL', result: undefined }),
    )
    // result: undefined 会被 JSON.stringify 丢弃，留下恰好五个字段。
    expect(repository.load(session)).toEqual({ status: 'failed', code: 'UNKNOWN' })
  })

  it('rejects changed sessions, changed questions, old rule results, unknown categories and malformed results', () => {
    const storage = new MemoryStorage()
    const repository = new LocalAiReadingCacheRepository(storage)
    const { session, value } = readyCacheValue()
    repository.save(session, value)

    expect(repository.load({ ...session, sessionId: 'another-session' })).toBeNull()
    expect(
      repository.load({
        ...session,
        question: { ...session.question, text: `${session.question.text}？` },
      }),
    ).toEqual({ status: 'failed', code: 'INTERRUPTED' })

    const savedReady = JSON.parse(storage.values.get(AI_READING_CACHE_KEY) as string)
    // 旧规则/混合结果即便结构与 AI 文本一致，也不能作为新缓存的 ready 文本展示。
    for (const source of ['rules', 'hybrid'] as const) {
      storage.values.set(
        AI_READING_CACHE_KEY,
        JSON.stringify({ ...savedReady, result: { ...savedReady.result, source } }),
      )
      expect(repository.load(session)).toEqual({ status: 'failed', code: 'INTERRUPTED' })
    }

    // AI 文本必须与抽牌事实一致；篡改牌面事实后缓存失效。
    const firstCardId = savedReady.result.cards[0].cardId as string
    const differentCardId = TAROT_CARD_DEFINITIONS.find(
      (card) => card.id !== firstCardId,
    )!.id
    storage.values.set(
      AI_READING_CACHE_KEY,
      JSON.stringify({
        ...savedReady,
        result: {
          ...savedReady.result,
          cards: savedReady.result.cards.map((card: { cardId: string }, index: number) =>
            index === 0 ? { ...card, cardId: differentCardId } : card,
          ),
        },
      }),
    )
    expect(repository.load(session)).toEqual({ status: 'failed', code: 'INTERRUPTED' })

    repository.save(session, { status: 'blocked', category: 'high-risk' })
    const savedBlock = JSON.parse(storage.values.get(AI_READING_CACHE_KEY) as string)
    storage.values.set(
      AI_READING_CACHE_KEY,
      JSON.stringify({ ...savedBlock, category: 'unknown-category' }),
    )
    expect(repository.load(session)).toEqual({ status: 'failed', code: 'INTERRUPTED' })

    repository.save(session, value)
    const savedReadyAgain = JSON.parse(storage.values.get(AI_READING_CACHE_KEY) as string)
    delete savedReadyAgain.result.summary
    storage.values.set(AI_READING_CACHE_KEY, JSON.stringify(savedReadyAgain))
    expect(repository.load(session)).toEqual({ status: 'failed', code: 'INTERRUPTED' })
  })

  it('does not treat malformed or unreadable storage as a miss and clears the cache key', () => {
    const storage = new MemoryStorage()
    const repository = new LocalAiReadingCacheRepository(storage)
    const { session } = readyCacheValue()

    storage.values.set(AI_READING_CACHE_KEY, '{not-json')
    expect(repository.load(session)).toEqual({ status: 'failed', code: 'INTERRUPTED' })
    storage.readError = true
    expect(() => repository.load(session)).toThrow('storage unavailable')
    expect(() => repository.save(session, { status: 'pending' })).toThrow('storage unavailable')
    storage.readError = false

    repository.save(session, { status: 'blocked', category: 'crisis' })
    expect(repository.load(session)).toEqual({ status: 'blocked', category: 'crisis' })
    storage.values.set('tarot.ai-reading-cache.v4', '{"version":4}')
    expect(storage.values.has(AI_READING_CACHE_KEY)).toBe(true)
    repository.clear()
    expect(storage.values.has(AI_READING_CACHE_KEY)).toBe(false)
    expect(storage.values.has('tarot.ai-reading-cache.v4')).toBe(false)
  })

  it('refuses to cache a session that is not completed', () => {
    const storage = new MemoryStorage()
    const repository = new LocalAiReadingCacheRepository(storage)
    const ready = createReadySession()
    expect(() => repository.save(ready, { status: 'pending' })).toThrow(
      '当前牌局不能缓存 AI 解读',
    )
    expect(storage.values.has(AI_READING_CACHE_KEY)).toBe(false)
    expect(repository.load(ready)).toBeNull()
  })
})
