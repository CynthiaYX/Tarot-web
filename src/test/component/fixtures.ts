import {
  applyReadingEvent,
  createReadingSession,
  SeededRandomSource,
  TAROT_ENGINE_VERSION,
  type ReadingEvent,
  type ReadingResult,
  type ReadingSession,
} from '@/domain/tarot'
import { assembleAiReading } from '@/shared/tarot/merge-enhancement'
import { buildEnhancementRequest } from '@/features/reading/enhancement-request'
import { createEnhancementResponse } from '@/features/reading/enhancement-test-fixtures'
import {
  TAROT_CARD_DEFINITIONS,
  TAROT_CONTENT_VERSION,
  TAROT_SCHEMA_VERSION,
  THREE_CARD_SPREAD,
} from '@/content/tarot'

export const COMPONENT_CARD_IDS = TAROT_CARD_DEFINITIONS.map((card) => card.id)
export const COMPONENT_NOW = '2026-08-28T00:00:00.000Z'

function apply(session: ReadingSession, event: ReadingEvent): ReadingSession {
  const transition = applyReadingEvent(session, event, {
    cardIds: COMPONENT_CARD_IDS,
    spread: THREE_CARD_SPREAD,
    random: fixtureRandom,
    now: () => COMPONENT_NOW,
  })
  if (!transition.ok) throw transition.error
  return transition.session
}

let fixtureRandom = new SeededRandomSource(0x5eed)

export function createReadySession(
  question = '我可以怎样整理此刻的选择？',
): ReadingSession {
  fixtureRandom = new SeededRandomSource(0x5eed)
  return createReadingSession({
    sessionId: 'component-session',
    schemaVersion: TAROT_SCHEMA_VERSION,
    contentVersion: TAROT_CONTENT_VERSION,
    engineVersion: TAROT_ENGINE_VERSION,
    question: { category: 'general', text: question },
    spread: THREE_CARD_SPREAD,
    cardIds: COMPONENT_CARD_IDS,
    now: () => COMPONENT_NOW,
  })
}

export function createSelectingSession(selectedCount = 0): ReadingSession {
  let session = createReadySession()
  session = apply(session, { type: 'START_SHUFFLE' })
  session = apply(session, { type: 'SHUFFLE_ANIMATION_FINISHED' })
  session = apply(session, { type: 'CUT_CONFIRMED', cutIndex: 12 })
  session = apply(session, { type: 'SPREAD_ANIMATION_FINISHED' })

  for (let index = 0; index < selectedCount; index += 1) {
    session = apply(session, { type: 'CARD_SELECTED', deckIndex: index })
    session = apply(session, {
      type: 'CARD_PLACEMENT_FINISHED',
      positionId: THREE_CARD_SPREAD.positions[index]?.id ?? 'situation',
    })
  }

  return session
}

export function createShufflingSession(): ReadingSession {
  return apply(createReadySession(), { type: 'START_SHUFFLE' })
}

export function createCuttingSession(): ReadingSession {
  return apply(createShufflingSession(), { type: 'SHUFFLE_ANIMATION_FINISHED' })
}

export function createSpreadingSession(): ReadingSession {
  const cutting = createCuttingSession()
  return apply(cutting, { type: 'CUT_CONFIRMED', cutIndex: 12 })
}

export function createPlacedSession(): ReadingSession {
  return createSelectingSession(3)
}

export function createRevealingSession(): ReadingSession {
  return apply(createPlacedSession(), { type: 'REVEAL_STARTED' })
}

/** 翻完第三张牌即 completed，解读结果不写回会话。 */
export function createInterpretingSession(): ReadingSession {
  return createCompletedSession()
}

export function createPendingSelection(): {
  readonly stableSession: ReadingSession
  readonly pendingSession: ReadingSession
  readonly pendingDrawnCard: ReadingSession['drawnCards'][number]
} {
  const stableSession = createSelectingSession(0)
  const pendingSession = apply(stableSession, {
    type: 'CARD_SELECTED',
    deckIndex: 0,
  })
  const pendingDrawnCard = pendingSession.drawnCards.at(-1)
  if (!pendingDrawnCard) throw new Error('fixture pending card was not created')
  return { stableSession, pendingSession, pendingDrawnCard }
}

export function createCompletedSession(): ReadingSession {
  let session = createRevealingSession()
  for (const positionId of THREE_CARD_SPREAD.revealOrder) {
    session = apply(session, { type: 'CARD_REVEAL_FINISHED', positionId })
  }
  return session
}

/** 只供测试展示的完整 AI 结果（纯 AI 来源，不经过规则引擎）。 */
export function createCompletedResult(): ReadingResult {
  const session = createCompletedSession()
  const built = buildEnhancementRequest(session)
  if (!built.ok) throw new Error(`fixture request invalid: ${built.code}`)
  const assembled = assembleAiReading({
    request: built.request,
    response: createEnhancementResponse(built.request),
  })
  if (!assembled.ok) throw new Error(`fixture result invalid: ${assembled.code}`)
  return assembled.value
}

export function createQuestionSession(): ReadingSession {
  const ready = createReadySession()
  return apply(ready, { type: 'ABANDON_READING' })
}
