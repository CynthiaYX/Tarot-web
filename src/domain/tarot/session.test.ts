import { describe, expect, it } from 'vitest'
import {
  applyReadingEvent,
  createReadingSession,
  recoverReadingSession,
  TAROT_ENGINE_VERSION,
  type ReadingDomainContext,
  type ReadingResult,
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

function sessionAtInterpreting(): ReadingSession {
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

function resultFor(session: ReadingSession): ReadingResult {
  return {
    source: 'rules',
    title: '一次自我探索',
    summary: '将注意力放回可以观察和行动的部分。',
    cards: session.drawnCards.map((drawnCard) => ({
      positionId: drawnCard.positionId,
      positionName:
        THREE_CARD_SPREAD.positions.find(
          (position) => position.id === drawnCard.positionId,
        )?.name ?? drawnCard.positionId,
      cardId: drawnCard.cardId,
      cardName: drawnCard.cardId,
      orientation: drawnCard.orientation,
      keywords: ['观察'],
      interpretation: '可以结合这张牌所在的位置观察当前经验。',
    })),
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

describe('reading session snapshot validation', () => {
  it.each([1, 2])('preserves AI disclosure version %i without upgrading on recovery', (aiDisclosureVersion) => {
    const validated = validateReadingSessionSnapshot(
      { ...sessionAtSpreading(), aiDisclosureVersion }, validationContext(),
    )
    const recovered = recoverReadingSession(validated, { now: () => '2026-08-27T17:00:00.000Z' })
    expect(recovered.session.aiDisclosureVersion).toBe(aiDisclosureVersion)
  })

  it.each([0, 3, '2', true, null])('rejects invalid AI disclosure version %j', (aiDisclosureVersion) => {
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

  it('rejects missing fields, incompatible versions, and inconsistent completed results', () => {
    const completedBase = sessionAtInterpreting()
    const completed = apply(
      completedBase,
      { type: 'INTERPRETATION_COMPLETED', result: resultFor(completedBase) },
      domainContext(),
    )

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

    const mismatchedResult = {
      ...completed,
      result: {
        ...completed.result,
        cards: completed.result?.cards.map((card, index) =>
          index === 0 ? { ...card, cardId: CARD_IDS[77] } : card,
        ),
      },
    }
    expect(() =>
      validateReadingSessionSnapshot(mismatchedResult, validationContext()),
    ).toThrow('解牌结果与已抽牌事实不一致')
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

  it('reinterprets an interrupted interpreting phase or reports it as pending', () => {
    const interpreting = sessionAtInterpreting()
    const pending = recoverReadingSession(interpreting, {
      now: () => '2026-08-27T17:00:00.000Z',
    })
    expect(pending.session).toBe(interpreting)
    expect(pending.interpretationPending).toBe(true)

    const completed = recoverReadingSession(interpreting, {
      now: () => '2026-08-27T17:00:00.000Z',
      interpret: resultFor,
    })
    expect(completed.session.phase).toBe('completed')
    expect(completed.session.result?.source).toBe('rules')
    expect(completed.session.drawnCards).toEqual(interpreting.drawnCards)

    const failed = recoverReadingSession(interpreting, {
      now: () => '2026-08-27T17:00:00.000Z',
      interpret: () => {
        throw new Error('interpretation failed')
      },
    })
    expect(failed.session).toBe(interpreting)
    expect(failed.interpretationPending).toBe(true)
  })
})
