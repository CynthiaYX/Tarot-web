import { describe, expect, it } from 'vitest'
import type { SyncStoragePort } from '@/adapters/storage/active-session'
import { createCompletedSession } from '@/test/component/fixtures'
import { mergeEnhancement } from '@/shared/tarot/merge-enhancement'
import {
  AI_READING_CACHE_KEY,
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
  if (!built.ok || !session.result) throw new Error('fixture is not requestable')
  const merged = mergeEnhancement({
    baseline: session.result,
    request: built.request,
    response: createEnhancementResponse(built.request),
  })
  if (!merged.ok) throw new Error('fixture response did not merge')
  return { session, value: { status: 'ready' as const, result: merged.value } }
}

describe('AI reading browser cache', () => {
  it('round-trips a validated enhanced result for the same session and basis', () => {
    const storage = new MemoryStorage()
    const repository = new LocalAiReadingCacheRepository(storage)
    const { session, value } = readyCacheValue()

    repository.save(session, value)

    expect(JSON.parse(storage.values.get(AI_READING_CACHE_KEY) as string)).toMatchObject({
      version: 1,
      sessionId: session.sessionId,
      status: 'ready',
    })
    expect(repository.load(session)).toEqual(value)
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

  it('rejects changed sessions, changed questions, unknown categories and malformed results', () => {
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

    repository.save(session, { status: 'blocked', category: 'high-risk' })
    const savedBlock = JSON.parse(storage.values.get(AI_READING_CACHE_KEY) as string)
    storage.values.set(
      AI_READING_CACHE_KEY,
      JSON.stringify({ ...savedBlock, category: 'unknown-category' }),
    )
    expect(repository.load(session)).toEqual({ status: 'failed', code: 'INTERRUPTED' })

    repository.save(session, value)
    const savedReady = JSON.parse(storage.values.get(AI_READING_CACHE_KEY) as string)
    delete savedReady.result.summary
    storage.values.set(AI_READING_CACHE_KEY, JSON.stringify(savedReady))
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

    repository.save(session, { status: 'blocked', category: 'crisis' })
    expect(storage.values.has(AI_READING_CACHE_KEY)).toBe(true)
    repository.clear()
    expect(storage.values.has(AI_READING_CACHE_KEY)).toBe(false)
  })
})
