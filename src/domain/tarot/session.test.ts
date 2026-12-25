import { describe, expect, it } from 'vitest'
import {
  applyReadingEvent,
  createReadingSession,
  migrateReadingSessionSnapshot,
  recoverReadingSession,
  READING_AI_DISCLOSURE_VERSION,
  TAROT_ENGINE_VERSION,
  type ReadingDomainContext,
  type ReadingSession,
  type ReadingSessionValidationContext,
} from './index'
import {
  TAROT_CARD_DEFINITIONS,
  TAROT_CONTENT_VERSION,
  TAROT_SCHEMA_VERSION,
  THREE_CARD_SPREAD,
} from '@/content/tarot'
import { validateReadingSessionSnapshot } from './session'

const CARD_IDS = TAROT_CARD_DEFINITIONS.map((card) => card.id)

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
  let tick = 0
  return {
    cardIds: CARD_IDS,
    spread: THREE_CARD_SPREAD,
    random: {
      nextUint32: () => 42,
      nextBoolean: () => true,
    },
    now: () => `2026-08-27T16:00:0${tick++}.000Z`,
  }
}

function createSession(): ReadingSession {
  return createReadingSession({
    sessionId: 'session-validation-1',
    schemaVersion: TAROT_SCHEMA_VERSION,
    contentVersion: TAROT_CONTENT_VERSION,
    engineVersion: TAROT_ENGINE_VERSION,
    question: { category: 'general', text: '我现在可以关注什么？' },
    spread: THREE_CARD_SPREAD,
    cardIds: CARD_IDS,
    now: () => '2026-08-27T16:00:00.000Z',
  })
}

function apply(
  session: ReadingSession,
  event: Parameters<typeof applyReadingEvent>[1],
  context: ReadingDomainContext,
): ReadingSession {
  const transition = applyReadingEvent(session, event, context)
  if (!transition.ok) throw transition.error
  return transition.session
}

function sessionAtSpreading(): ReadingSession {
  const context = domainContext()
  let session = createSession()
  session = apply(session, { type: 'START_SHUFFLE' }, context)
  session = apply(session, { type: 'SHUFFLE_ANIMATION_FINISHED' }, context)
  return apply(session, { type: 'CUT_CONFIRMED', cutIndex: 10 }, context)
}

function sessionAtSelecting(): ReadingSession {
  const context = domainContext()
  return apply(
    sessionAtSpreading(),
    { type: 'SPREAD_ANIMATION_FINISHED' },
    context,
  )
}

function sessionAtCompleted(): ReadingSession {
  const context = domainContext()
  let session = sessionAtSelecting()
  for (const [index, position] of THREE_CARD_SPREAD.positions.entries()) {
    session = apply(session, { type: 'CARD_SELECTED', deckIndex: index }, context)
    session = apply(
      session,
      { type: 'CARD_PLACEMENT_FINISHED', positionId: position.id },
      context,
    )
  }
  session = apply(session, { type: 'REVEAL_STARTED' }, context)
  for (const positionId of THREE_CARD_SPREAD.revealOrder) {
    session = apply(session, { type: 'CARD_REVEAL_FINISHED', positionId }, context)
  }
  return session
}

/** 历史版本可能写入过结果的旧快照正文（当前 domain 不再生成）。 */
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

/** 历史快照里可能残留的 interpreting 阶段（当前状态机不再产出）。 */
function legacyInterpreting(result: unknown): ReadingSession {
  return {
    ...sessionAtCompleted(),
    phase: 'interpreting',
    result,
  } as unknown as ReadingSession
}

describe('reading session snapshot validation', () => {
  it.each([1, 2, READING_AI_DISCLOSURE_VERSION])(
    'preserves AI disclosure version %i without upgrading on recovery',
    (aiDisclosureVersion) => {
      const validated = validateReadingSessionSnapshot(
        { ...sessionAtSpreading(), aiDisclosureVersion }, validationContext(),
      )
      const recovered = recoverReadingSession(validated, { now: () => '2026-08-27T17:00:00.000Z' })
      expect(recovered.session.aiDisclosureVersion).toBe(aiDisclosureVersion)
    },
  )

  it.each([0, 4, '2', true, null])('rejects invalid AI disclosure version %j', (aiDisclosureVersion) => {
    expect(() => validateReadingSessionSnapshot(
      { ...createSession(), aiDisclosureVersion }, validationContext(),
    )).toThrow('活动牌局 AI 说明版本无效')
  })

  it('accepts stable phase snapshots and preserves their facts', () => {
    const selecting = sessionAtSelecting()
    const validated = validateReadingSessionSnapshot(selecting, validationContext())

    expect(validated).toBe(selecting)
    expect(validated.deckOrder).toEqual(selecting.deckOrder)
    expect(validated.cutIndex).toBe(selecting.cutIndex)
    expect(validated.drawnCards).toEqual(selecting.drawnCards)
  })

  it('第三张翻牌直接产出 completed 且 result 为 null，且快照可校验', () => {
    const placed = sessionAtSelecting()
    const context = domainContext()
    let session = placed
    for (const [index, position] of THREE_CARD_SPREAD.positions.entries()) {
      session = apply(session, { type: 'CARD_SELECTED', deckIndex: index }, context)
      session = apply(
        session,
        { type: 'CARD_PLACEMENT_FINISHED', positionId: position.id },
        context,
      )
    }
    expect(session.phase).toBe('placed')
    session = apply(session, { type: 'REVEAL_STARTED' }, context)
    expect(session.phase).toBe('revealing')
    session = apply(session, { type: 'CARD_REVEAL_FINISHED', positionId: 'situation' }, context)
    session = apply(session, { type: 'CARD_REVEAL_FINISHED', positionId: 'obstacle' }, context)
    expect(session.phase).toBe('revealing')
    expect(session.result).toBeNull()
    session = apply(session, { type: 'CARD_REVEAL_FINISHED', positionId: 'advice' }, context)
    expect(session.phase).toBe('completed')
    expect(session.result).toBeNull()
    expect(session.revealedPositionIds).toEqual(THREE_CARD_SPREAD.revealOrder)
    expect(Object.prototype.hasOwnProperty.call(session, 'result')).toBe(true)
    expect(validateReadingSessionSnapshot(session, validationContext())).toBe(session)
    // 第三张翻牌后的重复翻牌事件不再改变稳定状态。
    const duplicate = apply(session, { type: 'CARD_REVEAL_FINISHED', positionId: 'advice' }, context)
    expect(duplicate).toBe(session)
  })

  it('completed 快照不再接受任何来源的解读正文', () => {
    const completed = sessionAtCompleted()
    expect(completed.phase).toBe('completed')
    expect(completed.result).toBeNull()
    expect(validateReadingSessionSnapshot(completed, validationContext())).toBe(completed)

    for (const source of ['rules', 'hybrid', 'ai'] as const) {
      expect(() =>
        validateReadingSessionSnapshot(
          { ...completed, result: legacyResult(source) },
          validationContext(),
        ),
      ).toThrow('活动牌局不应保存解读正文')
    }
  })

  it('rejects missing fields, incompatible versions, and incomplete completed facts', () => {
    const completed = sessionAtCompleted()

    expect(() =>
      validateReadingSessionSnapshot(
        { ...completed, updatedAt: undefined },
        validationContext(),
      ),
    ).toThrow('活动牌局基础字段无效')

    expect(() =>
      validateReadingSessionSnapshot(
        { ...completed, engineVersion: 'reading-engine-old-v1' },
        validationContext(),
      ),
    ).toThrow('版本与当前应用不兼容')

    expect(() =>
      validateReadingSessionSnapshot(
        { ...completed, revealedPositionIds: completed.revealedPositionIds.slice(0, 2) },
        validationContext(),
      ),
    ).toThrow('已完成牌局的牌面事实不完整')

    expect(() =>
      validateReadingSessionSnapshot(
        { ...completed, phase: 'interpreting', result: legacyResult('rules') },
        validationContext(),
      ),
    ).toThrow('活动牌局不应保存解读正文')
  })
})

describe('reading session recovery', () => {
  it('moves interrupted animation phases forward without changing deck facts', () => {
    const spreading = sessionAtSpreading()
    const fromSpreading = recoverReadingSession(spreading, {
      now: () => '2026-08-27T17:00:00.000Z',
    })

    expect(fromSpreading.session.phase).toBe('selecting')
    expect(fromSpreading.session.deckOrder).toEqual(spreading.deckOrder)
    expect(fromSpreading.session.cutIndex).toEqual(spreading.cutIndex)
    expect(fromSpreading.session.cutIndex).toBe(spreading.cutIndex)

    const context = domainContext()
    const shuffling = apply(
      createSession(),
      { type: 'START_SHUFFLE' },
      context,
    )
    const fromShuffling = recoverReadingSession(shuffling, {
      now: () => '2026-08-27T17:00:01.000Z',
    })

    expect(fromShuffling.session.phase).toBe('cutting')
    expect(fromShuffling.session.deckOrder).toEqual(shuffling.deckOrder)
    expect(fromShuffling.session.drawnCards).toEqual([])
  })

  it('历史 interpreting(result null) 恢复为 completed，result 为 null 且不再调用任何解读器', () => {
    const interpreting = legacyInterpreting(null)
    expect(validateReadingSessionSnapshot(interpreting, validationContext())).toBe(interpreting)

    const recovered = recoverReadingSession(interpreting, {
      now: () => '2026-08-27T17:00:00.000Z',
    })
    expect(recovered.changed).toBe(true)
    expect(recovered.interpretationPending).toBe(false)
    expect(recovered.session).not.toBe(interpreting)
    expect(recovered.session.phase).toBe('completed')
    expect(recovered.session.result).toBeNull()
    expect(recovered.session.updatedAt).toBe('2026-08-27T17:00:00.000Z')
    expect(recovered.session.drawnCards).toEqual(interpreting.drawnCards)
    expect(recovered.session.revealedPositionIds).toEqual(interpreting.revealedPositionIds)
    expect(recovered.session.deckOrder).toEqual(interpreting.deckOrder)
    expect(validateReadingSessionSnapshot(recovered.session, validationContext())).toBe(
      recovered.session,
    )
  })

  it('已完成且无结果的牌局恢复时保持引用不变、无待解读标记', () => {
    const completed = sessionAtCompleted()
    const recovered = recoverReadingSession(completed, {
      now: () => '2026-08-27T17:00:00.000Z',
    })
    expect(recovered.changed).toBe(false)
    expect(recovered.interpretationPending).toBe(false)
    expect(recovered.session).toBe(completed)
  })
})

describe('reading session legacy snapshot migration', () => {
  it('interpreting(result null) 迁移为 completed 且保留牌面事实', () => {
    const interpreting = legacyInterpreting(null)
    const migrated = migrateReadingSessionSnapshot(interpreting)
    expect(migrated.changed).toBe(true)
    expect(migrated.value).not.toBe(interpreting)
    expect(migrated.value).toEqual({ ...interpreting, result: null, phase: 'completed' })
    expect((migrated.value as ReadingSession).phase).toBe('completed')
    expect((migrated.value as ReadingSession).result).toBeNull()
    expect((migrated.value as ReadingSession).drawnCards).toEqual(interpreting.drawnCards)
    expect(validateReadingSessionSnapshot(migrated.value, validationContext())).toEqual(
      migrated.value,
    )
    expect(interpreting.phase).toBe('interpreting')
    expect(interpreting.result).toBeNull()
  })

  it.each(['rules', 'hybrid', 'ai'] as const)(
    '旧 %s 结果从 completed 快照中丢弃，其他字段不变',
    (source) => {
      const completed = sessionAtCompleted()
      const legacy = { ...completed, result: legacyResult(source) }
      const migrated = migrateReadingSessionSnapshot(legacy)
      expect(migrated.changed).toBe(true)
      expect(migrated.value).toEqual({ ...completed, result: null })
      expect((migrated.value as ReadingSession).phase).toBe('completed')
      expect((migrated.value as ReadingSession).result).toBeNull()
      expect((migrated.value as ReadingSession).drawnCards).toEqual(completed.drawnCards)
      expect(legacy.result.source).toBe(source)
    },
  )

  it.each(['rules', 'hybrid', 'ai'] as const)(
    '旧 %s 结果从 interpreting 快照中丢弃，阶段保持 interpreting 等待恢复推进',
    (source) => {
      const legacy = { ...legacyInterpreting(null), result: legacyResult(source) }
      const migrated = migrateReadingSessionSnapshot(legacy)
      expect(migrated.changed).toBe(true)
      expect((migrated.value as ReadingSession).phase).toBe('interpreting')
      expect((migrated.value as ReadingSession).result).toBeNull()
      expect(migrated.value).toEqual({ ...legacy, result: null })
      expect(validateReadingSessionSnapshot(migrated.value, validationContext())).toEqual(
        migrated.value,
      )
    },
  )

  it('当前形态的 completed/ready/空值快照不迁移且保持引用不变', () => {
    const completed = sessionAtCompleted()
    expect(migrateReadingSessionSnapshot(completed)).toEqual({
      value: completed,
      changed: false,
    })
    const ready = createSession()
    expect(migrateReadingSessionSnapshot(ready)).toEqual({ value: ready, changed: false })
    for (const value of [null, undefined, 'broken', 42, []]) {
      expect(migrateReadingSessionSnapshot(value)).toEqual({ value, changed: false })
    }
  })

  it('历史授权版本随迁移原样保留，不升级为 v3', () => {
    for (const aiDisclosureVersion of [1, 2] as const) {
      const legacy = {
        ...legacyInterpreting(null),
        aiDisclosureVersion,
      }
      const migrated = migrateReadingSessionSnapshot(legacy)
      expect(migrated.changed).toBe(true)
      expect((migrated.value as ReadingSession).aiDisclosureVersion).toBe(
        aiDisclosureVersion,
      )
      expect((migrated.value as ReadingSession).phase).toBe('completed')
    }
  })
})
