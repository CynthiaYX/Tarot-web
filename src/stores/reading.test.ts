import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import {
  applyReadingEvent,
  createReadingSession,
  TAROT_ENGINE_VERSION,
  type ReadingDomainContext,
  type ReadingEvent,
  type ReadingSession,
} from '@/domain/tarot'
import {
  TAROT_CARD_DEFINITIONS,
  TAROT_CONTENT_VERSION,
  TAROT_SCHEMA_VERSION,
  THREE_CARD_SPREAD,
} from '@/content/tarot'
import {
  ACTIVE_SESSION_STORAGE_KEY,
  ActiveSessionRepositoryError,
  InvalidActiveSessionSnapshotError,
  type SyncStoragePort,
  LocalActiveSessionRepository,
} from '@/adapters/storage/active-session'
import {
  ReadingSessionReplacementError,
  useReadingStore,
} from './reading'
import { bootstrapReadingStore } from '@/features/reading/app-bootstrap'
import { createCompletedSession } from '@/test/component/fixtures'
import { COPY } from '@/content/copy'
import type { AiReadingCacheRepository } from '@/features/reading/ai-reading-cache'

const CARD_IDS = TAROT_CARD_DEFINITIONS.map((card) => card.id)

class MemoryStorage implements SyncStoragePort {
  readonly values = new Map<string, unknown>()
  readCount = 0
  writeCount = 0
  removeCount = 0
  readError = false
  writeError = false

  getStorageSync<T = unknown>(key: string): T {
    this.readCount += 1
    if (this.readError) throw new Error('read unavailable')
    return this.values.get(key) as T
  }

  setStorageSync(key: string, value: unknown): void {
    this.writeCount += 1
    if (this.writeError) throw new Error('write unavailable')
    this.values.set(key, value)
  }

  removeStorageSync(key: string): void {
    this.removeCount += 1
    this.values.delete(key)
  }
}

function domainContext(): ReadingDomainContext {
  return {
    cardIds: CARD_IDS,
    spread: THREE_CARD_SPREAD,
    random: {
      nextUint32: () => 0,
      nextBoolean: () => true,
    },
    now: () => '2026-08-27T16:00:00.000Z',
  }
}

function createSession(sessionId = 'session-store-1'): ReadingSession {
  return createReadingSession({
    sessionId,
    schemaVersion: TAROT_SCHEMA_VERSION,
    contentVersion: TAROT_CONTENT_VERSION,
    engineVersion: TAROT_ENGINE_VERSION,
    question: { text: '我现在可以关注什么？' },
    spread: THREE_CARD_SPREAD,
    cardIds: CARD_IDS,
    now: () => '2026-08-27T16:00:00.000Z',
  })
}

function apply(
  session: ReadingSession,
  event: ReadingEvent,
  context = domainContext(),
): ReadingSession {
  const transition = applyReadingEvent(session, event, context)
  if (!transition.ok) throw transition.error
  return transition.session
}

function createShufflingSession(): ReadingSession {
  return apply(createSession(), { type: 'START_SHUFFLE' })
}

function createSpreadingSession(): ReadingSession {
  let session = createShufflingSession()
  session = apply(session, { type: 'SHUFFLE_ANIMATION_FINISHED' })
  return apply(session, { type: 'CUT_CONFIRMED', cutIndex: 10 })
}

function createRevealedSession(): ReadingSession {
  let session = apply(
    createSpreadingSession(),
    { type: 'SPREAD_ANIMATION_FINISHED' },
  )
  for (const [index, position] of THREE_CARD_SPREAD.positions.entries()) {
    session = apply(session, { type: 'CARD_SELECTED', deckIndex: index })
    session = apply(session, {
      type: 'CARD_PLACEMENT_FINISHED',
      positionId: position.id,
    })
  }
  session = apply(session, { type: 'REVEAL_STARTED' })
  for (const positionId of THREE_CARD_SPREAD.revealOrder) {
    session = apply(session, {
      type: 'CARD_REVEAL_FINISHED',
      positionId,
    })
  }
  return session
}

/** 旧版本可能残留在本地存储中的规则/混合/AI 结果正文。 */
function legacyResult(source: 'rules' | 'hybrid' | 'ai') {
  return {
    source,
    title: '一次自我探索',
    summary: '将注意力放回可以观察和行动的部分。',
    cards: [],
    synthesis: '现状、阻碍与建议可以放在同一条观察线上。',
    actions: ['可以考虑记录一个具体观察。'],
    cautions: [],
    reflectionQuestions: ['我现在能观察到哪些事实？'],
    disclaimer: '仅用于自我探索，不替代专业意见。',
    versionMetadata: {
      schemaVersion: TAROT_SCHEMA_VERSION,
      contentVersion: TAROT_CONTENT_VERSION,
      engineVersion: TAROT_ENGINE_VERSION,
    },
  }
}

function createTestStore(aiCache?: AiReadingCacheRepository) {
  const storage = new MemoryStorage()
  const repository = new LocalActiveSessionRepository(
    {
      cardIds: CARD_IDS,
      spread: THREE_CARD_SPREAD,
      schemaVersion: TAROT_SCHEMA_VERSION,
      contentVersion: TAROT_CONTENT_VERSION,
      engineVersion: TAROT_ENGINE_VERSION,
    },
    storage,
  )
  const store = useReadingStore()
  store.configureDependencies({
    repository,
    ...(aiCache ? { aiCache } : {}),
    now: () => '2026-08-27T18:00:00.000Z',
  })
  return { store, repository, storage, aiCache }
}

describe('reading store persistence and recovery', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('commits before updating memory and exposes derived stable facts', () => {
    const { store, repository } = createTestStore()
    const nextSession = createSession()

    store.commitSession(nextSession)

    expect(store.hasActiveSession).toBe(true)
    expect(store.currentSession).toEqual(nextSession)
    expect(store.currentPhase).toBe('ready')
    expect(store.deckOrder).toEqual([])
    expect(store.cutIndex).toBeNull()
    expect(store.drawnCards).toEqual([])
    expect(store.revealedPositionIds).toEqual([])
    expect(store.currentResult).toBeNull()
    expect(store.schemaVersion).toBe(TAROT_SCHEMA_VERSION)
    expect(store.contentVersion).toBe(TAROT_CONTENT_VERSION)
    expect(store.engineVersion).toBe(TAROT_ENGINE_VERSION)
    expect(repository.load()).toEqual(nextSession)
    expect('animationFrame' in store).toBe(false)
    expect('gestureOffset' in store).toBe(false)
  })

  it('restores interrupted shuffle and spread without rerandomizing', () => {
    const first = createTestStore()
    const shuffling = createShufflingSession()
    first.repository.save(shuffling)
    const restoredShuffling = first.store.restoreActiveSession()

    expect(restoredShuffling?.phase).toBe('cutting')
    expect(restoredShuffling?.deckOrder).toEqual(shuffling.deckOrder)
    expect(restoredShuffling?.drawnCards).toEqual(shuffling.drawnCards)
    expect(first.store.recoveryStatus).toBe('restored')

    const second = createTestStore()
    const spreading = createSpreadingSession()
    second.repository.save(spreading)
    const restoredSpreading = second.store.restoreActiveSession()

    expect(restoredSpreading?.phase).toBe('selecting')
    expect(restoredSpreading?.deckOrder).toEqual(spreading.deckOrder)
    expect(restoredSpreading?.cutIndex).toBe(spreading.cutIndex)
  })

  it('restores completed and legacy interpreting snapshots to completed without interpretation or rule fallback', () => {
    const completed = createRevealedSession()
    expect(completed.phase).toBe('completed')
    expect(completed.result).toBeNull()

    const freshFixture = createTestStore()
    freshFixture.repository.save(completed)
    const restored = freshFixture.store.restoreActiveSession()
    expect(restored?.phase).toBe('completed')
    expect(restored?.result).toBeNull()
    expect(restored?.drawnCards).toEqual(completed.drawnCards)
    expect(freshFixture.store.currentResult).toBeNull()
    expect(freshFixture.store.recoveryStatus).toBe('restored')
    expect(freshFixture.store.recoveryMessage).toBeNull()

    const legacyInterpretingFixture = createTestStore()
    const legacyInterpreting = {
      ...completed,
      phase: 'interpreting',
      result: null,
    } as unknown as ReadingSession
    legacyInterpretingFixture.storage.values.set(
      ACTIVE_SESSION_STORAGE_KEY,
      JSON.stringify(legacyInterpreting),
    )
    const migrated = legacyInterpretingFixture.store.restoreActiveSession()
    expect(migrated?.phase).toBe('completed')
    expect(migrated?.result).toBeNull()
    expect(migrated?.drawnCards).toEqual(completed.drawnCards)
    expect(legacyInterpretingFixture.store.recoveryStatus).toBe('restored')
    expect(legacyInterpretingFixture.store.recoveryMessage).toBeNull()
    expect(
      JSON.parse(
        legacyInterpretingFixture.storage.values.get(ACTIVE_SESSION_STORAGE_KEY) as string,
      ),
    ).toMatchObject({
      phase: 'completed',
      result: null,
      sessionId: completed.sessionId,
    })
    expect(legacyInterpretingFixture.storage.writeCount).toBe(1)

    for (const source of ['rules', 'hybrid', 'ai'] as const) {
      const legacyFixture = createTestStore()
      legacyFixture.storage.values.set(
        ACTIVE_SESSION_STORAGE_KEY,
        JSON.stringify({ ...completed, result: legacyResult(source) }),
      )
      const restoredLegacy = legacyFixture.store.restoreActiveSession()
      expect(restoredLegacy?.phase).toBe('completed')
      expect(restoredLegacy?.result).toBeNull()
      expect(restoredLegacy?.drawnCards).toEqual(completed.drawnCards)
      expect(legacyFixture.store.currentResult).toBeNull()
      expect(legacyFixture.store.recoveryStatus).toBe('restored')
      expect(legacyFixture.store.recoveryMessage).toBeNull()
      const persisted = legacyFixture.storage.values.get(
        ACTIVE_SESSION_STORAGE_KEY,
      ) as string
      expect(JSON.parse(persisted)).toMatchObject({ phase: 'completed', result: null })
      expect(persisted).not.toContain('summary')
      expect(persisted).not.toContain('一次自我探索')
    }
  })

  it('reports and clears invalid snapshots, but preserves memory on storage failure', () => {
    const invalidFixture = createTestStore()
    invalidFixture.storage.values.set(
      ACTIVE_SESSION_STORAGE_KEY,
      JSON.stringify({ ...createSession(), phase: 'unknown' }),
    )
    expect(invalidFixture.store.restoreActiveSession()).toBeNull()
    expect(invalidFixture.store.currentSession).toBeNull()
    expect(invalidFixture.store.recoveryStatus).toBe('invalid-cleared')
    expect(invalidFixture.storage.values.has(ACTIVE_SESSION_STORAGE_KEY)).toBe(false)

    const failureFixture = createTestStore()
    const original = createSession('original')
    failureFixture.store.commitSession(original)
    failureFixture.storage.writeError = true
    const replacement = createSession('replacement')

    expect(() => failureFixture.store.commitSession(replacement)).toThrow()
    expect(failureFixture.store.currentSession).toEqual(original)
    expect(failureFixture.store.recoveryStatus).toBe('storage-failed')
  })

  it('replaces and clears one active session while keeping resource summary out of the snapshot', () => {
    const { store, repository, storage } = createTestStore()
    const first = createSession('first')
    const second = createSession('second')

    store.commitSession(first)
    store.setResourceAvailability({
      status: 'degraded',
      failedCardIds: [CARD_IDS[0]!],
    })
    store.replaceSession(second, { confirmed: true })

    expect(repository.load()?.sessionId).toBe('second')
    expect(store.resourceAvailability).toEqual({
      status: 'unknown',
      failedCardIds: [],
    })
    expect(
      JSON.parse(storage.values.get(ACTIVE_SESSION_STORAGE_KEY) as string),
    ).not.toHaveProperty('resourceAvailability')

    store.clearActiveSession()
    expect(store.currentSession).toBeNull()
    expect(store.resourceAvailability).toEqual({
      status: 'unknown',
      failedCardIds: [],
    })
    expect(repository.load()).toBeNull()
  })

  it('clears the AI cache when a different session replaces the current one or the session is cleared', () => {
    let clears = 0
    const cache: AiReadingCacheRepository = {
      load: () => null,
      save: () => {},
      clear: () => {
        clears += 1
      },
    }
    const { store, repository } = createTestStore(cache)

    store.commitSession(createSession('first'))
    expect(clears).toBe(0)
    store.commitSession(createSession('second'))
    expect(clears).toBe(1)
    expect(repository.load()?.sessionId).toBe('second')
    store.clearActiveSession()
    expect(clears).toBe(2)
    expect(repository.load()).toBeNull()
  })

  it('restores the safety block when clearing or replacing the active snapshot fails', () => {
    const block = { status: 'blocked', category: 'crisis' } as const
    const cache = { load: () => block, save: vi.fn(), clear: vi.fn() }
    const { store, repository } = createTestStore(cache)
    const original = createCompletedSession()
    store.commitSession(original)
    vi.spyOn(repository, 'clear').mockImplementation(() => { throw new Error('clear failed') })
    expect(() => store.clearActiveSession()).toThrow('clear failed')
    expect(cache.save).toHaveBeenCalledWith(original, block)
    vi.spyOn(repository, 'save').mockImplementation(() => { throw new Error('replace failed') })
    expect(() => store.commitSession(createSession('other'))).toThrow('replace failed')
    expect(cache.save).toHaveBeenCalledTimes(2)
    expect(store.currentSession).toBe(original)
  })

  it('keeps the current session when the AI cache cannot be cleared', () => {
    const cache: AiReadingCacheRepository = {
      load: () => null,
      save: () => {},
      clear: () => {
        throw new Error('cache locked')
      },
    }
    const { store, repository } = createTestStore(cache)
    const original = createSession('original')
    store.commitSession(original)

    expect(() => store.clearActiveSession()).toThrow('cache locked')
    expect(store.currentSession).toBe(original)
    expect(repository.load()?.sessionId).toBe('original')
    expect(store.recoveryStatus).toBe('storage-failed')
  })

  it('requires explicit replacement confirmation and preserves old facts on denial or failure', () => {
    const fixture = createTestStore()
    const first = createSession('first')
    const second = createSession('second')

    fixture.store.commitSession(first)
    fixture.store.restoreActiveSession()
    fixture.store.setResourceAvailability({
      status: 'degraded',
      failedCardIds: [CARD_IDS[0]!],
    })
    const oldSnapshot = fixture.storage.values.get(ACTIVE_SESSION_STORAGE_KEY)
    const writesBeforeDenial = fixture.storage.writeCount
    const removesBeforeDenial = fixture.storage.removeCount

    expect(() => fixture.store.replaceSession(second)).toThrow(
      ReadingSessionReplacementError,
    )
    expect(() =>
      fixture.store.replaceSession(second, { confirmed: false }),
    ).toThrow(ReadingSessionReplacementError)
    expect(fixture.storage.writeCount).toBe(writesBeforeDenial)
    expect(fixture.storage.removeCount).toBe(removesBeforeDenial)
    expect(fixture.storage.values.get(ACTIVE_SESSION_STORAGE_KEY)).toBe(oldSnapshot)
    expect(fixture.store.currentSession).toEqual(first)
    expect(fixture.store.resourceAvailability).toEqual({
      status: 'degraded',
      failedCardIds: [CARD_IDS[0]!],
    })
    expect(fixture.store.recoveryStatus).toBe('restored')

    fixture.store.replaceSession(second, { confirmed: true })
    expect(fixture.store.currentSession).toEqual(second)
    expect(fixture.storage.values.get(ACTIVE_SESSION_STORAGE_KEY)).not.toBe(oldSnapshot)
    expect(fixture.store.resourceAvailability).toEqual({
      status: 'unknown',
      failedCardIds: [],
    })

    const third = createSession('third')
    const stableSnapshot = fixture.storage.values.get(ACTIVE_SESSION_STORAGE_KEY)
    fixture.store.setResourceAvailability({
      status: 'degraded',
      failedCardIds: [CARD_IDS[1]!],
    })
    fixture.storage.writeError = true

    expect(() => fixture.store.replaceSession(third, { confirmed: true })).toThrow(
      ActiveSessionRepositoryError,
    )
    expect(fixture.store.currentSession).toEqual(second)
    expect(fixture.storage.values.get(ACTIVE_SESSION_STORAGE_KEY)).toBe(stableSnapshot)
    expect(fixture.store.resourceAvailability).toEqual({
      status: 'degraded',
      failedCardIds: [CARD_IDS[1]!],
    })
    expect(fixture.store.recoveryStatus).toBe('storage-failed')
  })

  it('keeps an invalid save from deleting the previous valid snapshot', () => {
    const { repository } = createTestStore()
    const valid = createSession()
    repository.save(valid)
    const invalid = {
      ...valid,
      deckOrder: ['unknown-card'],
    } as unknown as ReadingSession

    expect(() => repository.save(invalid)).toThrow(InvalidActiveSessionSnapshotError)
    expect(repository.load()).toEqual(valid)
  })

  it('checks each key once per cold start when no new snapshot exists', () => {
    const fixture = createTestStore()

    fixture.store.restoreActiveSession()

    expect(fixture.storage.readCount).toBe(2)
    expect(fixture.store.recoveryStatus).toBe('empty')

    fixture.store.restoreActiveSession()
    expect(fixture.storage.readCount).toBe(4)
  })

  it('reads the active slot once through the real bootstrap wiring', () => {
    const getItem = vi.fn(() => null)
    vi.stubGlobal('localStorage', {
      getItem,
      setItem: vi.fn(),
      removeItem: vi.fn(),
    })

    setActivePinia(createPinia())
    const store = useReadingStore()
    bootstrapReadingStore(store)

    expect(getItem).toHaveBeenCalledTimes(2)
    expect(store.recoveryStatus).toBe('empty')
    expect(store.currentSession).toBeNull()
  })

  it('maps an empty slot to the empty status', () => {
    const fixture = createTestStore()

    expect(fixture.store.restoreActiveSession()).toBeNull()
    expect(fixture.store.recoveryStatus).toBe('empty')
    expect(fixture.store.recoveryMessage).toBeNull()
  })

  it('maps a valid snapshot to the restored status', () => {
    const fixture = createTestStore()
    fixture.repository.save(createSession())

    expect(fixture.store.restoreActiveSession()?.phase).toBe('ready')
    expect(fixture.store.recoveryStatus).toBe('restored')
    expect(fixture.store.recoveryMessage).toBeNull()
  })

  it('maps an invalid snapshot to the invalid-cleared status and copy', () => {
    const fixture = createTestStore()
    fixture.storage.values.set(
      ACTIVE_SESSION_STORAGE_KEY,
      JSON.stringify({ ...createSession(), phase: 'unknown' }),
    )

    expect(fixture.store.restoreActiveSession()).toBeNull()
    expect(fixture.store.recoveryStatus).toBe('invalid-cleared')
    expect(fixture.store.recoveryMessage).toBe(
      '上次活动牌局快照已损坏，已安全清除，请重新开始。',
    )
  })

  it('maps unknown versions to version-outdated and does not overwrite them', () => {
    const fixture = createTestStore()
    fixture.storage.values.set(
      ACTIVE_SESSION_STORAGE_KEY,
      JSON.stringify({
        ...createSession(),
        schemaVersion: 'tarot-schema-v1',
        contentVersion: 'tarot-content-v0.1-draft',
        engineVersion: 'tarot-engine-v1',
      }),
    )

    expect(fixture.store.restoreActiveSession()).toBeNull()
    expect(fixture.store.currentSession).toBeNull()
    expect(fixture.store.recoveryStatus).toBe('version-outdated')
    expect(fixture.store.recoveryMessage).toBe(COPY.errors.versionOutdated)
    expect(() => fixture.store.commitSession(createSession())).toThrow('不能覆盖')
    expect(fixture.storage.values.has(ACTIVE_SESSION_STORAGE_KEY)).toBe(true)

    const oldContent = createTestStore()
    oldContent.storage.values.set(
      ACTIVE_SESSION_STORAGE_KEY,
      JSON.stringify({ ...createSession(), contentVersion: 'tarot-content-v0.1-draft' }),
    )
    expect(oldContent.store.restoreActiveSession()).toBeNull()
    expect(oldContent.store.recoveryStatus).toBe('version-outdated')
    expect(oldContent.storage.values.has(ACTIVE_SESSION_STORAGE_KEY)).toBe(true)
  })

  it('maps a legacy interpreting snapshot to restored completed facts, never interpretation-pending copy', () => {
    const fixture = createTestStore()
    fixture.storage.values.set(
      ACTIVE_SESSION_STORAGE_KEY,
      JSON.stringify({
        ...createRevealedSession(),
        phase: 'interpreting',
        result: null,
      }),
    )

    const restored = fixture.store.restoreActiveSession()
    expect(restored?.phase).toBe('completed')
    expect(restored?.result).toBeNull()
    expect(fixture.store.recoveryStatus).toBe('restored')
    expect(fixture.store.recoveryStatus).not.toBe('interpretation-pending')
    expect(fixture.store.recoveryMessage).toBeNull()
    expect(
      JSON.parse(fixture.storage.values.get(ACTIVE_SESSION_STORAGE_KEY) as string).phase,
    ).toBe('completed')
  })

  it('maps a read failure to the storage-failed status and repository message', () => {
    const fixture = createTestStore()
    fixture.storage.readError = true

    expect(fixture.store.restoreActiveSession()).toBeNull()
    expect(fixture.store.recoveryStatus).toBe('storage-failed')
    expect(fixture.store.recoveryMessage).toContain('读取活动牌局失败：')
  })

  it('marks storage failure on commit and rethrows the original error', () => {
    const fixture = createTestStore()
    const committed = createSession('committed')
    fixture.store.commitSession(committed)

    const sentinel = new ActiveSessionRepositoryError(
      'WRITE_FAILED',
      '保存活动牌局失败：磁盘已满',
    )
    vi.spyOn(fixture.repository, 'save').mockImplementation(() => {
      throw sentinel
    })

    expect(() => fixture.store.commitSession(createSession('rejected'))).toThrow(sentinel)
    expect(fixture.store.recoveryStatus).toBe('storage-failed')
    expect(fixture.store.recoveryMessage).toBe('保存活动牌局失败：磁盘已满')
    expect(fixture.store.currentSession).toEqual(committed)
    expect(fixture.storage.values.get(ACTIVE_SESSION_STORAGE_KEY)).toBe(
      JSON.stringify(committed),
    )
  })

  it('keeps an in-memory session when the restore read fails', () => {
    const fixture = createTestStore()
    const committed = createSession('kept')
    fixture.store.commitSession(committed)
    fixture.storage.readError = true

    expect(fixture.store.restoreActiveSession()).toEqual(committed)
    expect(fixture.store.currentSession).toEqual(committed)
    expect(fixture.store.recoveryStatus).toBe('storage-failed')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })
})
