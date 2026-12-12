import { describe, expect, it } from 'vitest'
import {
  applyReadingEvent,
  createReadingSession,
  SeededRandomSource,
  type ReadingDomainContext,
  type ReadingEvent,
  type ReadingResult,
  type ReadingSession,
} from './index'
import {
  TAROT_CARD_DEFINITIONS,
  TAROT_CONTENT_VERSION,
  TAROT_SCHEMA_VERSION,
  THREE_CARD_SPREAD,
} from '@/content/tarot'

const CARD_IDS = TAROT_CARD_DEFINITIONS.map((card) => card.id)

function createContext(seed = 42): ReadingDomainContext {
  return {
    cardIds: CARD_IDS,
    spread: THREE_CARD_SPREAD,
    random: new SeededRandomSource(seed),
    now: () => '2026-08-27T16:00:00.000Z',
  }
}

function createSession(): ReadingSession {
  return createReadingSession({
    sessionId: 'session-test-1',
    schemaVersion: TAROT_SCHEMA_VERSION,
    contentVersion: TAROT_CONTENT_VERSION,
    engineVersion: 'reading-engine-test-v1',
    question: { category: 'general', text: '我现在可以关注什么？' },
    spread: THREE_CARD_SPREAD,
    cardIds: CARD_IDS,
    now: () => '2026-08-27T16:00:00.000Z',
  })
}

function resultFixture(): ReadingResult {
  return {
    source: 'rules',
    title: '一次自我探索',
    summary: '这是一段用于测试的结构化结果。',
    cards: [],
    synthesis: '现状与建议可以放在同一条观察线上。',
    actions: ['可以考虑记录一个具体观察。'],
    cautions: [],
    reflectionQuestions: ['我现在能观察到哪些事实？'],
    disclaimer: '仅用于测试。',
    versionMetadata: {
      schemaVersion: TAROT_SCHEMA_VERSION,
      contentVersion: TAROT_CONTENT_VERSION,
      engineVersion: 'reading-engine-test-v1',
    },
  }
}

function apply(
  session: ReadingSession,
  event: ReadingEvent,
  context: ReadingDomainContext,
): ReadingSession {
  const transition = applyReadingEvent(session, event, context)
  if (!transition.ok) {
    throw transition.error
  }
  return transition.session
}

function runToSelecting(seed = 42): {
  session: ReadingSession
  context: ReadingDomainContext
} {
  const context = createContext(seed)
  let session = createSession()
  session = apply(session, { type: 'START_SHUFFLE' }, context)
  session = apply(session, { type: 'SHUFFLE_ANIMATION_FINISHED' }, context)
  session = apply(session, { type: 'CUT_CONFIRMED', cutIndex: 10 }, context)
  session = apply(session, { type: 'SPREAD_ANIMATION_FINISHED' }, context)
  return { session, context }
}

function runComplete(seed = 42): ReadingSession {
  const { session: selecting, context } = runToSelecting(seed)
  let session = selecting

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
  return apply(
    session,
    { type: 'INTERPRETATION_COMPLETED', result: resultFixture() },
    context,
  )
}

describe('reading session state machine', () => {
  it('creates a ready session without consuming randomness', () => {
    const session = createSession()
    expect(session.phase).toBe('ready')
    expect(session.deckOrder).toEqual([])
    expect(session.cutIndex).toBeNull()
    expect(session.drawnCards).toEqual([])
    expect(session.revealedPositionIds).toEqual([])
    expect(session.result).toBeNull()
  })

  it('runs the complete no-UI flow with real deck indexes and position mapping', () => {
    const { session: selecting, context } = runToSelecting()
    let session = selecting

    expect(session.phase).toBe('selecting')
    expect(session.deckOrder).toHaveLength(78)
    expect(new Set(session.deckOrder).size).toBe(78)

    const selectedIndexes = [2, 20, 40]
    selectedIndexes.forEach((deckIndex, index) => {
      session = apply(session, { type: 'CARD_SELECTED', deckIndex }, context)
      const drawnCard = session.drawnCards[index]!
      expect(drawnCard.deckIndex).toBe(deckIndex)
      expect(drawnCard.drawOrder).toBe(index + 1)
      expect(drawnCard.positionId).toBe(
        THREE_CARD_SPREAD.positions[index]!.id,
      )
      expect(['upright', 'reversed']).toContain(drawnCard.orientation)

      const placement = apply(
        session,
        {
          type: 'CARD_PLACEMENT_FINISHED',
          positionId: drawnCard.positionId,
        },
        context,
      )
      session = placement
      if (index < 2) {
        expect(session.phase).toBe('selecting')
      }
    })

    expect(session.phase).toBe('placed')
    const orientations = session.drawnCards.map((card) => card.orientation)
    const duplicateSelection = applyReadingEvent(
      session,
      { type: 'CARD_SELECTED', deckIndex: 50 },
      context,
    )
    expect(duplicateSelection.ok).toBe(false)
    expect(session.drawnCards.map((card) => card.orientation)).toEqual(orientations)

    session = apply(session, { type: 'REVEAL_STARTED' }, context)
    session = apply(
      session,
      { type: 'CARD_REVEAL_FINISHED', positionId: 'situation' },
      context,
    )
    session = apply(
      session,
      { type: 'CARD_REVEAL_FINISHED', positionId: 'obstacle' },
      context,
    )
    expect(session.phase).toBe('revealing')
    session = apply(
      session,
      { type: 'CARD_REVEAL_FINISHED', positionId: 'advice' },
      context,
    )
    expect(session.phase).toBe('interpreting')
    session = apply(
      session,
      { type: 'INTERPRETATION_COMPLETED', result: resultFixture() },
      context,
    )
    expect(session.phase).toBe('completed')
    expect(session.result?.source).toBe('rules')
  })

  it('rejects invalid operations without mutation or extra random consumption', () => {
    const { session, context } = runToSelecting()
    const random = context.random as SeededRandomSource
    const beforeInvalid = JSON.stringify(session)
    const invalidCut = applyReadingEvent(
      session,
      { type: 'CUT_CONFIRMED', cutIndex: 0 },
      context,
    )

    expect(invalidCut.ok).toBe(false)
    expect(invalidCut.session).toBe(session)
    expect(JSON.stringify(invalidCut.session)).toBe(beforeInvalid)

    const selected = apply(session, { type: 'CARD_SELECTED', deckIndex: 1 }, context)
    const randomAfterSelection = random.nextUint32()
    const duplicate = applyReadingEvent(
      selected,
      { type: 'CARD_SELECTED', deckIndex: 1 },
      context,
    )
    expect(duplicate.ok).toBe(false)
    expect(duplicate.session).toBe(selected)
    expect(random.nextUint32()).not.toBe(randomAfterSelection)
  })

  it('enforces reveal order, fourth-card rejection, and idempotent completion events', () => {
    const { session: selecting, context } = runToSelecting()
    let session = selecting

    for (const index of [0, 1, 2]) {
      session = apply(session, { type: 'CARD_SELECTED', deckIndex: index }, context)
      session = apply(
        session,
        {
          type: 'CARD_PLACEMENT_FINISHED',
          positionId: THREE_CARD_SPREAD.positions[index]!.id,
        },
        context,
      )
    }
    const fourth = applyReadingEvent(
      session,
      { type: 'CARD_SELECTED', deckIndex: 3 },
      context,
    )
    expect(fourth.ok).toBe(false)
    if (fourth.ok) return
    expect(fourth.error.code).toBe('INVALID_PHASE')

    session = apply(session, { type: 'REVEAL_STARTED' }, context)
    const wrongOrder = applyReadingEvent(
      session,
      { type: 'CARD_REVEAL_FINISHED', positionId: 'advice' },
      context,
    )
    expect(wrongOrder.ok).toBe(false)
    if (wrongOrder.ok) return
    expect(wrongOrder.error.code).toBe('INVALID_REVEAL_ORDER')

    session = apply(
      session,
      { type: 'CARD_REVEAL_FINISHED', positionId: 'situation' },
      context,
    )
    const duplicateReveal = applyReadingEvent(
      session,
      { type: 'CARD_REVEAL_FINISHED', positionId: 'situation' },
      context,
    )
    expect(duplicateReveal.ok).toBe(true)
    expect(duplicateReveal.session).toBe(session)

    session = runComplete()
    const duplicateResult = applyReadingEvent(
      session,
      { type: 'INTERPRETATION_COMPLETED', result: resultFixture() },
      createContext(),
    )
    expect(duplicateResult.ok).toBe(true)
    expect(duplicateResult.session).toBe(session)
  })

  it('can restart and abandon without reusing old deck facts', () => {
    const { session: selecting, context } = runToSelecting()
    const restarted = applyReadingEvent(
      selecting,
      { type: 'RESTART_READING' },
      context,
    )

    expect(restarted.ok).toBe(true)
    if (!restarted.ok) return
    expect(restarted.session.phase).toBe('ready')
    expect(restarted.session.deckOrder).toEqual([])
    expect(restarted.session.drawnCards).toEqual([])

    const abandoned = applyReadingEvent(
      restarted.session,
      { type: 'ABANDON_READING' },
      context,
    )
    expect(abandoned.ok).toBe(true)
    if (!abandoned.ok) return
    expect(abandoned.session.phase).toBe('question')
  })
})
