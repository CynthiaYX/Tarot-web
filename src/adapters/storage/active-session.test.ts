import { describe, expect, it, vi } from 'vitest'
import {
  applyReadingEvent,
  createReadingSession,
  LEGACY_SESSION_VERSIONS,
  TAROT_ENGINE_VERSION,
  type ReadingDomainContext,
  type ReadingEvent,
  type ReadingSession,
  type ReadingSessionValidationContext,
} from '@/domain/tarot'
import {
  TAROT_CARD_DEFINITIONS,
  TAROT_CONTENT_VERSION,
  TAROT_SCHEMA_VERSION,
  THREE_CARD_SPREAD,
} from '@/content/tarot'
import {
  ACTIVE_SESSION_STORAGE_KEY,
  LEGACY_SESSION_STORAGE_KEY,
  ActiveSessionRepositoryError,
  InvalidActiveSessionSnapshotError,
  LocalActiveSessionRepository,
  createDefaultActiveSessionRepository,
} from './active-session'
import type { SyncStoragePort } from './active-session'
import { AI_READING_CACHE_KEY, LEGACY_AI_CACHE_KEY, LocalAiReadingCacheRepository } from '@/features/reading/ai-reading-cache'
import { createCompletedSession, createShufflingSession, createSpreadingSession } from '@/test/component/fixtures'

const CARD_IDS = TAROT_CARD_DEFINITIONS.map((card) => card.id)

/** 端口桩：可分别模拟读、写、删失败，记录被删的键。 */
class MemoryStorage implements SyncStoragePort {
  readonly values = new Map<string, unknown>()
  readError = false
  writeError = false
  removeError = false
  readonly removedKeys: string[] = []

  getStorageSync<T = unknown>(key: string): T {
    if (this.readError) throw new Error('read unavailable')
    return this.values.get(key) as T
  }

  setStorageSync(key: string, value: unknown): void {
    if (this.writeError) throw new Error('write unavailable')
    this.values.set(key, value)
  }

  removeStorageSync(key: string): void {
    if (this.removeError) throw new Error('remove unavailable')
    this.removedKeys.push(key)
    this.values.delete(key)
  }
}

/** 真实 `localStorage` 形状的桩，用于验证默认端口。 */
interface LocalStorageStub {
  readonly storage: Storage
  readonly values: Map<string, string>
  /** 接下来多少次 `setItem` 抛 `QuotaExceededError`。 */
  failWrites: number
}

function createLocalStorageStub(): LocalStorageStub {
  const values = new Map<string, string>()
  const stub: LocalStorageStub = {
    failWrites: 0,
    values,
    storage: {
      get length() {
        return values.size
      },
      key(index: number) {
        return [...values.keys()][index] ?? null
      },
      getItem(key: string) {
        return values.get(key) ?? null
      },
      setItem(key: string, value: string) {
        if (stub.failWrites > 0) {
          stub.failWrites -= 1
          const error = new Error('The quota has been exceeded.')
          error.name = 'QuotaExceededError'
          throw error
        }
        values.set(key, value)
      },
      removeItem(key: string) {
        values.delete(key)
      },
      clear() {
        values.clear()
      },
    } as unknown as Storage,
  }

  return stub
}

function validationContext(): ReadingSessionValidationContext {
  return {
    cardIds: CARD_IDS,
    spread: THREE_CARD_SPREAD,
    schemaVersion: TAROT_SCHEMA_VERSION,
    contentVersion: TAROT_CONTENT_VERSION,
    engineVersion: TAROT_ENGINE_VERSION,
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

function createSession(): ReadingSession {
  return createReadingSession({
    sessionId: 'session-storage-1',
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
  context: ReadingDomainContext,
): ReadingSession {
  const transition = applyReadingEvent(session, event, context)
  if (!transition.ok) throw transition.error
  return transition.session
}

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

function stablePhaseSessions(): readonly ReadingSession[] {
  const context = domainContext()
  let session = createSession()
  const sessions: ReadingSession[] = [session]

  session = apply(session, { type: 'START_SHUFFLE' }, context)
  sessions.push(session)
  session = apply(session, { type: 'SHUFFLE_ANIMATION_FINISHED' }, context)
  sessions.push(session)
  session = apply(session, { type: 'CUT_CONFIRMED', cutIndex: 10 }, context)
  sessions.push(session)
  session = apply(session, { type: 'SPREAD_ANIMATION_FINISHED' }, context)
  sessions.push(session)

  for (const [index, position] of THREE_CARD_SPREAD.positions.entries()) {
    session = apply(session, { type: 'CARD_SELECTED', deckIndex: index }, context)
    session = apply(
      session,
      { type: 'CARD_PLACEMENT_FINISHED', positionId: position.id },
      context,
    )
    if (index < 2) sessions.push(session)
  }
  sessions.push(session)

  session = apply(session, { type: 'REVEAL_STARTED' }, context)
  sessions.push(session)
  session = apply(
    session,
    { type: 'CARD_REVEAL_FINISHED', positionId: 'situation' },
    context,
  )
  sessions.push(session)
  session = apply(
    session,
    { type: 'CARD_REVEAL_FINISHED', positionId: 'obstacle' },
    context,
  )
  sessions.push(session)
  session = apply(
    session,
    { type: 'CARD_REVEAL_FINISHED', positionId: 'advice' },
    context,
  )
  sessions.push(session)

  return sessions
}

function completedSession(): ReadingSession {
  const sessions = stablePhaseSessions()
  const last = sessions[sessions.length - 1]
  if (!last || last.phase !== 'completed') {
    throw new Error('fixture did not reach completed')
  }
  return last
}

function createRepositoryFixture(storage = new MemoryStorage()): {
  repository: LocalActiveSessionRepository
  storage: MemoryStorage
} {
  return {
    repository: new LocalActiveSessionRepository(validationContext(), storage),
    storage,
  }
}

function legacySnapshot(session = createCompletedSession()) {
  return {
    ...session,
    ...LEGACY_SESSION_VERSIONS,
    aiDisclosureVersion: 3,
    question: { text: session.question.text, category: 'general' },
  }
}

describe('旧局升级为无主题牌局', () => {
  it('全阶段保留进度与方向，旧主题不落盘，重复恢复不重复迁移', () => {
    for (const base of [...stablePhaseSessions(), createShufflingSession(), createSpreadingSession()]) {
      const { repository, storage } = createRepositoryFixture()
      const legacy = legacySnapshot(base)
      storage.values.set(LEGACY_SESSION_STORAGE_KEY, JSON.stringify(legacy))
      const expected = { ...base, aiDisclosureVersion: 3 }
      expect(repository.load()).toEqual(expected)
      expect(storage.values.has(LEGACY_SESSION_STORAGE_KEY)).toBe(false)
      expect(storage.values.get(ACTIVE_SESSION_STORAGE_KEY)).not.toContain('category')
      storage.writeError = true
      expect(repository.load()).toEqual(expected)
    }
  })

  it('迁移同局旧指纹的安全阻断，再清理旧键，保存新版缓存后可复读', () => {
    const { repository, storage } = createRepositoryFixture()
    const legacy = legacySnapshot()
    storage.values.set(LEGACY_SESSION_STORAGE_KEY, JSON.stringify(legacy))
    storage.values.set(LEGACY_AI_CACHE_KEY, JSON.stringify({
      version: 3, status: 'blocked', category: 'crisis', sessionId: legacy.sessionId,
      basisKey: 'facts-v3-0ebe69d3e415e1',
    }))
    const session = repository.load()!
    expect(new LocalAiReadingCacheRepository(storage).load(session)).toEqual({ status: 'blocked', category: 'crisis' })
    expect(storage.values.has(LEGACY_AI_CACHE_KEY)).toBe(false)
    expect(storage.values.get(AI_READING_CACHE_KEY)).not.toContain(session.question.text)
  })

  it.each([null, '{bad-json', ...['pending', 'failed', 'ready'].map(status => JSON.stringify({
    version: 3, sessionId: 'component-session', status, result: { summary: '旧正文' },
  }))])('缺失、损坏和普通旧缓存只写防重记录：%s', raw => {
    const { repository, storage } = createRepositoryFixture()
    storage.values.set(LEGACY_SESSION_STORAGE_KEY, JSON.stringify(legacySnapshot()))
    if (raw) storage.values.set(LEGACY_AI_CACHE_KEY, raw)
    const session = repository.load()!
    expect(new LocalAiReadingCacheRepository(storage).load(session)).toEqual({ status: 'failed', code: 'INTERRUPTED' })
    expect(storage.values.get(AI_READING_CACHE_KEY)).not.toContain('旧正文')
    expect(session.aiDisclosureVersion).toBe(3)
  })

  it('写新快照失败时原始旧局仍在，可重试迁移，清局不会复活旧局', () => {
    const { repository, storage } = createRepositoryFixture()
    const original = JSON.stringify(legacySnapshot())
    storage.values.set(LEGACY_SESSION_STORAGE_KEY, original)
    const write = vi.spyOn(storage, 'setStorageSync').mockImplementation((key, value) => {
      if (key === ACTIVE_SESSION_STORAGE_KEY) throw new Error('quota')
      storage.values.set(key, value)
    })
    expect(() => repository.load()).toThrow('迁移活动牌局失败')
    expect(storage.values.get(LEGACY_SESSION_STORAGE_KEY)).toBe(original)
    expect(storage.values.has(ACTIVE_SESSION_STORAGE_KEY)).toBe(false)
    write.mockRestore()
    expect(repository.load()?.aiDisclosureVersion).toBe(3)
    storage.values.set(LEGACY_SESSION_STORAGE_KEY, original)
    repository.clear()
    expect(repository.load()).toBeNull()
  })

  it('忽略不了写失败的防重标记，旧记录不能被新版覆盖', () => {
    const { repository, storage } = createRepositoryFixture()
    const original = JSON.stringify(legacySnapshot())
    storage.values.set(LEGACY_SESSION_STORAGE_KEY, original)
    vi.spyOn(storage, 'setStorageSync').mockImplementation(() => {})
    expect(() => repository.load()).toThrow('迁移活动牌局失败')
    expect(storage.values.get(LEGACY_SESSION_STORAGE_KEY)).toBe(original)
    expect(storage.values.has(ACTIVE_SESSION_STORAGE_KEY)).toBe(false)
  })

  it('识别未知版本并保护未来版本新增字段，无效问题或伪造授权不可迁移', () => {
    for (const invalid of [{ schemaVersion: 'future', extra: 'v5' }, { question: { text: '提问' } },
      { question: { text: '提问', category: 'unknown' } }, { aiDisclosureVersion: 4 }, { drawnCards: [] }]) {
      const { repository, storage } = createRepositoryFixture()
      storage.values.set(LEGACY_SESSION_STORAGE_KEY, JSON.stringify({ ...legacySnapshot(), ...invalid }))
      expect(() => repository.load()).toThrow(InvalidActiveSessionSnapshotError)
      expect(storage.values.has(LEGACY_SESSION_STORAGE_KEY)).toBe('schemaVersion' in invalid)
      expect(storage.values.has(ACTIVE_SESSION_STORAGE_KEY)).toBe(false)
    }
  })
})

describe('LocalActiveSessionRepository', () => {
  it('round-trips every stable phase through one versioned storage key', () => {
    const { repository, storage } = createRepositoryFixture()

    for (const session of stablePhaseSessions()) {
      repository.save(session)
      expect(repository.load()).toEqual(session)
    }

    expect([...storage.values.keys()]).toEqual([ACTIVE_SESSION_STORAGE_KEY])
    // 快照以 JSON 字符串写入，不是对象（3.4「必须保持」）。
    expect(typeof storage.values.get(ACTIVE_SESSION_STORAGE_KEY)).toBe('string')
  })

  it('回写迁移：旧 rules/hybrid/ai 结果从已完成快照丢弃，牌面事实与其他字段保留', () => {
    const base = completedSession()
    expect(base.result).toBeNull()
    for (const source of ['rules', 'hybrid', 'ai'] as const) {
      const { repository, storage } = createRepositoryFixture()
      const legacy = {
        ...base,
        result: legacyResult(source),
        updatedAt: '2026-08-28T09:00:00.000Z',
      }
      storage.values.set(ACTIVE_SESSION_STORAGE_KEY, JSON.stringify(legacy))

      const loaded = repository.load()
      expect(loaded).toEqual({
        ...base,
        updatedAt: '2026-08-28T09:00:00.000Z',
      })
      expect(loaded?.result).toBeNull()
      expect(loaded?.phase).toBe('completed')
      expect(loaded?.drawnCards).toEqual(base.drawnCards)

      const raw = JSON.parse(
        storage.values.get(ACTIVE_SESSION_STORAGE_KEY) as string,
      ) as Record<string, unknown>
      expect(raw.result).toBeNull()
      expect(raw).toEqual(loaded)
    }
  })

  it('回写迁移：历史 interpreting(result null) 转为 completed 并写回同一键', () => {
    const { repository, storage } = createRepositoryFixture()
    const base = completedSession()
    const legacy = {
      ...base,
      phase: 'interpreting',
      result: null,
      updatedAt: '2026-08-28T09:00:00.000Z',
    }
    storage.values.set(ACTIVE_SESSION_STORAGE_KEY, JSON.stringify(legacy))

    const loaded = repository.load()
    expect(loaded).toEqual({
      ...base,
      phase: 'completed',
      result: null,
      updatedAt: '2026-08-28T09:00:00.000Z',
    })
    const raw = JSON.parse(
      storage.values.get(ACTIVE_SESSION_STORAGE_KEY) as string,
    ) as Record<string, unknown>
    expect(raw.phase).toBe('completed')
    expect(raw.result).toBeNull()
    expect(raw).toEqual(loaded)
    expect(repository.load()).toEqual(loaded)
    expect([...storage.values.keys()]).toEqual([ACTIVE_SESSION_STORAGE_KEY])
  })

  it('回写迁移：历史 interpreting 携带旧结果时只丢弃结果，牌面事实保留且可再次读取', () => {
    const base = completedSession()
    for (const source of ['rules', 'hybrid', 'ai'] as const) {
      const { repository, storage } = createRepositoryFixture()
      const legacy = {
        ...base,
        phase: 'interpreting',
        result: legacyResult(source),
      }
      storage.values.set(ACTIVE_SESSION_STORAGE_KEY, JSON.stringify(legacy))

      const loaded = repository.load()
      expect(loaded).toEqual({ ...base, phase: 'interpreting', result: null })
      expect(loaded?.drawnCards).toEqual(base.drawnCards)
      const raw = JSON.parse(
        storage.values.get(ACTIVE_SESSION_STORAGE_KEY) as string,
      ) as Record<string, unknown>
      expect(raw.result).toBeNull()
      expect(raw).toEqual(loaded)
    }
  })

  it('历史授权版本 1/2/3 原样保存读取，不自动升级为当前 v4', () => {
    for (const aiDisclosureVersion of [1, 2, 3] as const) {
      const { repository, storage } = createRepositoryFixture()
      const session = { ...completedSession(), aiDisclosureVersion }
      repository.save(session)
      const loaded = repository.load()
      expect(loaded).toEqual(session)
      expect(loaded?.aiDisclosureVersion).toBe(aiDisclosureVersion)
      const raw = JSON.parse(
        storage.values.get(ACTIVE_SESSION_STORAGE_KEY) as string,
      ) as Record<string, unknown>
      expect(raw.aiDisclosureVersion).toBe(aiDisclosureVersion)
    }
  })

  it('returns null for an empty slot and clears only the active slot', () => {
    const { repository, storage } = createRepositoryFixture()
    storage.values.set('other.local.data', 'keep me')

    expect(repository.load()).toBeNull()
    repository.save(createSession())
    repository.clear()

    expect(repository.load()).toBeNull()
    expect(storage.values.get('other.local.data')).toBe('keep me')
    expect(storage.removedKeys).toEqual([ACTIVE_SESSION_STORAGE_KEY])
  })

  it.each([
    ['missing key', undefined, false],
    ['explicit undefined', undefined, true],
    ['explicit null', null, true],
    ['empty string', '', true],
  ])(
    'treats %s as an empty slot without clearing storage',
    (_label, value, shouldSetValue) => {
      const { repository, storage } = createRepositoryFixture()
      storage.values.set('other.local.data', 'keep me')
      if (shouldSetValue) {
        storage.values.set(ACTIVE_SESSION_STORAGE_KEY, value)
      }

      expect(repository.load()).toBeNull()
      expect(storage.removedKeys).toEqual([])
      expect(storage.values.get('other.local.data')).toBe('keep me')
    },
  )

  it('keeps whitespace-only storage invalid instead of treating it as empty', () => {
    const { repository, storage } = createRepositoryFixture()
    storage.values.set(ACTIVE_SESSION_STORAGE_KEY, '   ')

    let thrown: unknown
    try {
      repository.load()
    } catch (error) {
      thrown = error
    }

    expect(thrown).toBeInstanceOf(InvalidActiveSessionSnapshotError)
    expect((thrown as InvalidActiveSessionSnapshotError).reason).toBe('invalid-json')
    expect(storage.values.has(ACTIVE_SESSION_STORAGE_KEY)).toBe(false)
    expect(storage.removedKeys).toEqual([ACTIVE_SESSION_STORAGE_KEY])
  })

  it.each([
    ['object', { sessionId: 'session-storage-1' }],
    ['number', 123],
    ['array', []],
  ])(
    'discards a non-string %s snapshot as invalid-shape without deleting other keys',
    (_label, value) => {
      // 3.4 矩阵第 3 行：端口泛型可能传对象，必须判非法结构并安全清除。
      const { repository, storage } = createRepositoryFixture()
      storage.values.set('other.local.data', 'keep me')
      storage.values.set(ACTIVE_SESSION_STORAGE_KEY, value)

      let thrown: unknown
      try {
        repository.load()
      } catch (error) {
        thrown = error
      }

      expect(thrown).toBeInstanceOf(InvalidActiveSessionSnapshotError)
      expect((thrown as InvalidActiveSessionSnapshotError).reason).toBe('invalid-shape')
      expect(storage.values.has(ACTIVE_SESSION_STORAGE_KEY)).toBe(false)
      expect(storage.values.get('other.local.data')).toBe('keep me')
      expect(storage.removedKeys).toEqual([ACTIVE_SESSION_STORAGE_KEY])
    },
  )

  it('discards malformed snapshots but preserves incompatible versions', () => {
    const { repository, storage } = createRepositoryFixture()
    storage.values.set(ACTIVE_SESSION_STORAGE_KEY, '{broken json')

    expect(() => repository.load()).toThrow(InvalidActiveSessionSnapshotError)
    expect(storage.values.has(ACTIVE_SESSION_STORAGE_KEY)).toBe(false)

    const incompatible = {
      ...createSession(),
      schemaVersion: 'tarot-schema-v0',
    }
    storage.values.set(ACTIVE_SESSION_STORAGE_KEY, JSON.stringify(incompatible))

    let thrown: unknown
    try {
      repository.load()
    } catch (error) {
      thrown = error
    }
    expect(thrown).toBeInstanceOf(InvalidActiveSessionSnapshotError)
    expect((thrown as InvalidActiveSessionSnapshotError).reason).toBe('invalid-version')
    expect(storage.values.get(ACTIVE_SESSION_STORAGE_KEY)).toBe(JSON.stringify(incompatible))
  })

  it('discards a structurally invalid snapshot by its reported reason', () => {
    const { repository, storage } = createRepositoryFixture()
    const invalid = { ...createSession(), deckOrder: ['unknown-card'] }
    storage.values.set(ACTIVE_SESSION_STORAGE_KEY, JSON.stringify(invalid))

    let thrown: unknown
    try {
      repository.load()
    } catch (error) {
      thrown = error
    }
    expect(thrown).toBeInstanceOf(InvalidActiveSessionSnapshotError)
    expect((thrown as InvalidActiveSessionSnapshotError).reason).toBe('invalid-facts')
    expect(storage.values.has(ACTIVE_SESSION_STORAGE_KEY)).toBe(false)
  })

  it('does not claim a bad snapshot was cleared when removal fails', () => {
    const { repository, storage } = createRepositoryFixture()
    storage.values.set(ACTIVE_SESSION_STORAGE_KEY, '{broken json')
    storage.removeError = true

    expect(() => repository.load()).toThrow(ActiveSessionRepositoryError)
    // 删除失败时数据必须还在，否则下次启动会以为槽位已空。
    expect(storage.values.has(ACTIVE_SESSION_STORAGE_KEY)).toBe(true)
    try {
      repository.load()
    } catch (error) {
      expect((error as ActiveSessionRepositoryError).code).toBe('CLEAR_FAILED')
    }
  })

  it('surfaces read, write, and clear failures without treating them as empty data', () => {
    const { repository, storage } = createRepositoryFixture()
    storage.readError = true
    expect(() => repository.load()).toThrowError(/读取活动牌局失败/)

    storage.readError = false
    storage.writeError = true
    expect(() => repository.save(createSession())).toThrowError(/保存活动牌局失败/)

    storage.writeError = false
    storage.removeError = true
    expect(() => repository.clear()).toThrowError(/清除活动牌局失败/)
  })

  it('rejects a save before replacing an existing valid snapshot', () => {
    const { repository, storage } = createRepositoryFixture()
    const valid = createSession()
    repository.save(valid)
    const invalid = { ...valid, deckOrder: ['unknown-card'] } as unknown as ReadingSession

    expect(() => repository.save(invalid)).toThrow(InvalidActiveSessionSnapshotError)
    // 任何失败路径都不删除牌局快照（业务文档 10 章）。
    expect(repository.load()).toEqual(valid)
    expect(storage.values.size).toBe(1)
  })

  it('maps a localStorage quota failure to WRITE_FAILED through the default port', () => {
    const stub = createLocalStorageStub()
    vi.stubGlobal('localStorage', stub.storage)

    try {
      const repository = new LocalActiveSessionRepository(validationContext())

      // 空槽：getItem 返回 null，归一为 null 而不是字符串 "null"。
      expect(repository.load()).toBeNull()

      repository.save(createSession())
      const raw = stub.values.get(ACTIVE_SESSION_STORAGE_KEY)
      expect(typeof raw).toBe('string')
      expect(JSON.parse(raw as string)).toMatchObject({ sessionId: 'session-storage-1' })
      expect(repository.load()).toMatchObject({ sessionId: 'session-storage-1' })

      stub.failWrites = 1
      let thrown: unknown
      try {
        repository.save(createSession())
      } catch (error) {
        thrown = error
      }
      expect(thrown).toBeInstanceOf(ActiveSessionRepositoryError)
      expect((thrown as ActiveSessionRepositoryError).code).toBe('WRITE_FAILED')
      // 配额失败不抹掉已有的合法快照。
      expect(stub.values.has(ACTIVE_SESSION_STORAGE_KEY)).toBe(true)

      repository.clear()
      expect(stub.values.has(ACTIVE_SESSION_STORAGE_KEY)).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('reports READ_FAILED when localStorage itself is unavailable', () => {
    // node 环境没有 localStorage：端口必须把「地址不可用」归成 READ_FAILED，
    // 让异常停在这一层，不穿透到渲染层。
    vi.stubGlobal('localStorage', undefined)

    try {
      const repository = createDefaultActiveSessionRepository(validationContext())
      let thrown: unknown
      try {
        repository.load()
      } catch (error) {
        thrown = error
      }
      expect(thrown).toBeInstanceOf(ActiveSessionRepositoryError)
      expect((thrown as ActiveSessionRepositoryError).code).toBe('READ_FAILED')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
