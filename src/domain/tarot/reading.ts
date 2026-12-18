import { ReadingDomainError, type ReadingDomainErrorCode } from './errors'
import {
  RandomSourceError,
  rotateDeck,
  shuffleDeck,
  type RandomSource,
} from './random'
import type {
  READING_AI_DISCLOSURE_VERSION,
  CardId,
  DrawnCard,
  Orientation,
  QuestionContext,
  ReadingPhase,
  ReadingResult,
  ReadingSession,
  SessionId,
  SpreadDefinition,
  SpreadPositionId,
} from './types'

export interface ReadingDomainContext {
  readonly cardIds: readonly CardId[]
  readonly spread: SpreadDefinition
  readonly random: RandomSource
  readonly now: () => string
}

export interface CreateReadingSessionInput {
  readonly sessionId: SessionId
  readonly schemaVersion: string
  readonly contentVersion: string
  readonly engineVersion: string
  readonly question: QuestionContext
  readonly spread: SpreadDefinition
  readonly cardIds: readonly CardId[]
  readonly now: () => string
  readonly aiDisclosureVersion?: typeof READING_AI_DISCLOSURE_VERSION
}

export type ReadingEvent =
  | { readonly type: 'START_SHUFFLE' }
  | { readonly type: 'SHUFFLE_ANIMATION_FINISHED' }
  | { readonly type: 'RESHUFFLE_REQUESTED' }
  | { readonly type: 'CUT_CONFIRMED'; readonly cutIndex: number }
  | { readonly type: 'SPREAD_ANIMATION_FINISHED' }
  | { readonly type: 'CARD_SELECTED'; readonly deckIndex: number }
  | {
      readonly type: 'CARD_PLACEMENT_FINISHED'
      readonly positionId: SpreadPositionId
    }
  | { readonly type: 'REVEAL_STARTED' }
  | {
      readonly type: 'CARD_REVEAL_FINISHED'
      readonly positionId: SpreadPositionId
    }
  | { readonly type: 'INTERPRETATION_COMPLETED'; readonly result: ReadingResult }
  | { readonly type: 'ABANDON_READING' }
  | { readonly type: 'RESTART_READING' }
  | { readonly type: 'START_NEW_READING' }

export interface ReadingTransitionSuccess {
  readonly ok: true
  readonly session: ReadingSession
}

export interface ReadingTransitionFailure {
  readonly ok: false
  readonly session: ReadingSession
  readonly error: ReadingDomainError
}

export type ReadingTransitionResult =
  | ReadingTransitionSuccess
  | ReadingTransitionFailure

const PHASE_ORDER: Readonly<Record<ReadingPhase, number>> = {
  question: 0,
  ready: 1,
  shuffling: 2,
  cutting: 3,
  spreading: 4,
  selecting: 5,
  placed: 6,
  revealing: 7,
  interpreting: 8,
  completed: 9,
}

const EXPECTED_POSITION_IDS: readonly SpreadPositionId[] = [
  'situation',
  'obstacle',
  'advice',
]

function fail(
  session: ReadingSession,
  code: ReadingDomainErrorCode,
  message: string,
): ReadingTransitionFailure {
  return {
    ok: false,
    session,
    error: new ReadingDomainError(code, message),
  }
}

function succeed(session: ReadingSession): ReadingTransitionSuccess {
  return { ok: true, session }
}

function updateSession(
  session: ReadingSession,
  now: () => string,
  patch: Partial<ReadingSession>,
): ReadingSession {
  return {
    ...session,
    ...patch,
    updatedAt: now(),
  }
}

function resetFacts(
  session: ReadingSession,
  phase: ReadingPhase,
  now: () => string,
): ReadingSession {
  return updateSession(session, now, {
    phase,
    deckOrder: [],
    cutIndex: null,
    drawnCards: [],
    revealedPositionIds: [],
    result: null,
  })
}

function isAtOrAfter(phase: ReadingPhase, target: ReadingPhase): boolean {
  return PHASE_ORDER[phase] >= PHASE_ORDER[target]
}

function assertCardIds(cardIds: readonly CardId[]): void {
  if (
    cardIds.length !== 78 ||
    cardIds.some(
      (cardId) => typeof cardId !== 'string' || cardId.trim().length === 0,
    ) ||
    new Set(cardIds).size !== cardIds.length
  ) {
    throw new ReadingDomainError(
      'INVALID_DECK',
      '牌局必须使用完整且唯一的 78 张牌 ID',
    )
  }
}

function assertSpread(spread: SpreadDefinition): void {
  const positionIds = spread.positions.map((position) => position.id)
  const positionOrders = spread.positions.map((position) => position.order)

  if (
    spread.cardCount !== 3 ||
    spread.positions.length !== 3 ||
    spread.layout !== 'horizontal' ||
    new Set(positionIds).size !== positionIds.length ||
    new Set(positionOrders).size !== positionOrders.length ||
    positionOrders.some((order) => ![1, 2, 3].includes(order)) ||
    spread.positions.some(
      (position) => position.id !== EXPECTED_POSITION_IDS[position.order - 1],
    ) ||
    EXPECTED_POSITION_IDS.some((id) => !positionIds.includes(id)) ||
    positionIds.some((id) => !EXPECTED_POSITION_IDS.includes(id)) ||
    spread.revealOrder.length !== 3 ||
    new Set(spread.revealOrder).size !== spread.revealOrder.length ||
    spread.revealOrder.some(
      (id, index) => id !== EXPECTED_POSITION_IDS[index],
    )
  ) {
    throw new ReadingDomainError(
      'INVALID_SPREAD',
      '牌局必须使用现状、阻碍、建议三牌阵',
    )
  }
}

function assertContext(
  session: ReadingSession,
  context: ReadingDomainContext,
): void {
  if (context.spread.id !== session.spreadId) {
    throw new ReadingDomainError('INVALID_SPREAD', '牌局牌阵与领域上下文不一致')
  }
  assertCardIds(context.cardIds)
  assertSpread(context.spread)
}

function errorToFailure(
  session: ReadingSession,
  error: unknown,
): ReadingTransitionFailure {
  if (error instanceof ReadingDomainError) {
    return fail(session, error.code, error.message)
  }

  if (error instanceof RandomSourceError) {
    const code: ReadingDomainErrorCode =
      error.code === 'INVALID_CUT_INDEX'
        ? 'INVALID_CUT_INDEX'
        : error.code === 'INVALID_DECK'
          ? 'INVALID_DECK'
          : 'RANDOM_SOURCE_FAILED'
    return fail(session, code, error.message)
  }

  const message = error instanceof Error ? error.message : '随机源调用失败'
  return fail(session, 'RANDOM_SOURCE_FAILED', message)
}

export function createReadingSession(
  input: CreateReadingSessionInput,
): ReadingSession {
  assertCardIds(input.cardIds)
  assertSpread(input.spread)
  const createdAt = input.now()

  return {
    sessionId: input.sessionId,
    schemaVersion: input.schemaVersion,
    contentVersion: input.contentVersion,
    engineVersion: input.engineVersion,
    phase: 'ready',
    question: input.question,
    spreadId: input.spread.id,
    deckOrder: [],
    cutIndex: null,
    drawnCards: [],
    revealedPositionIds: [],
    result: null,
    createdAt,
    updatedAt: createdAt,
    ...(input.aiDisclosureVersion === undefined
      ? {}
      : { aiDisclosureVersion: input.aiDisclosureVersion }),
  }
}

export function applyReadingEvent(
  session: ReadingSession,
  event: ReadingEvent,
  context: ReadingDomainContext,
): ReadingTransitionResult {
  try {
    assertContext(session, context)

    switch (event.type) {
      case 'START_SHUFFLE': {
        if (session.phase !== 'ready') {
          return fail(session, 'INVALID_PHASE', '只有 ready 阶段可以开始洗牌')
        }
        const deckOrder = shuffleDeck(context.cardIds, context.random)
        return succeed(
          updateSession(session, context.now, {
            phase: 'shuffling',
            deckOrder,
            cutIndex: null,
            drawnCards: [],
            revealedPositionIds: [],
            result: null,
          }),
        )
      }

      case 'SHUFFLE_ANIMATION_FINISHED':
        if (session.phase === 'shuffling') {
          return succeed(updateSession(session, context.now, { phase: 'cutting' }))
        }
        if (isAtOrAfter(session.phase, 'cutting')) {
          return succeed(session)
        }
        return fail(session, 'INVALID_PHASE', '当前阶段不能完成洗牌动画')

      case 'RESHUFFLE_REQUESTED':
        if (session.phase !== 'cutting') {
          return fail(session, 'INVALID_PHASE', '只有 cutting 阶段可以重新洗牌')
        }
        return succeed(resetFacts(session, 'ready', context.now))

      case 'CUT_CONFIRMED': {
        if (session.phase !== 'cutting') {
          return fail(session, 'INVALID_PHASE', '只有 cutting 阶段可以确认切点')
        }
        const deckOrder = rotateDeck(session.deckOrder, event.cutIndex)
        return succeed(
          updateSession(session, context.now, {
            phase: 'spreading',
            deckOrder,
            cutIndex: event.cutIndex,
          }),
        )
      }

      case 'SPREAD_ANIMATION_FINISHED':
        if (session.phase === 'spreading') {
          return succeed(updateSession(session, context.now, { phase: 'selecting' }))
        }
        if (isAtOrAfter(session.phase, 'selecting')) {
          return succeed(session)
        }
        return fail(session, 'INVALID_PHASE', '当前阶段不能完成铺牌动画')

      case 'CARD_SELECTED': {
        if (session.phase !== 'selecting') {
          return fail(session, 'INVALID_PHASE', '只有 selecting 阶段可以抽牌')
        }
        if (session.drawnCards.length >= context.spread.cardCount) {
          return fail(session, 'INVALID_PHASE', '三张牌已经全部抽取')
        }
        if (
          !Number.isInteger(event.deckIndex) ||
          event.deckIndex < 0 ||
          event.deckIndex >= session.deckOrder.length
        ) {
          return fail(session, 'INVALID_DECK_INDEX', '选择的牌位索引无效')
        }

        const cardId = session.deckOrder[event.deckIndex]
        if (!cardId) {
          return fail(session, 'INVALID_DECK_INDEX', '选择的牌位没有对应卡牌')
        }
        if (
          session.drawnCards.some(
            (drawnCard) =>
              drawnCard.deckIndex === event.deckIndex ||
              drawnCard.cardId === cardId,
          )
        ) {
          return fail(session, 'CARD_ALREADY_DRAWN', '该卡牌已经被抽取')
        }

        const drawOrder = session.drawnCards.length + 1
        const position = context.spread.positions.find(
          (candidate) => candidate.order === drawOrder,
        )
        if (!position) {
          return fail(session, 'INVALID_POSITION', '抽牌顺序没有对应牌位')
        }

        const orientationValue = context.random.nextBoolean()
        if (typeof orientationValue !== 'boolean') {
          throw new RandomSourceError(
            'INVALID_RANDOM_VALUE',
            '随机源必须返回布尔值作为正逆位',
          )
        }
        const orientation: Orientation = orientationValue ? 'upright' : 'reversed'
        const drawnCard: DrawnCard = {
          cardId,
          orientation,
          deckIndex: event.deckIndex,
          drawOrder,
          positionId: position.id,
        }

        return succeed(
          updateSession(session, context.now, {
            drawnCards: [...session.drawnCards, drawnCard],
          }),
        )
      }

      case 'CARD_PLACEMENT_FINISHED': {
        if (isAtOrAfter(session.phase, 'placed')) {
          return succeed(session)
        }
        if (session.phase !== 'selecting') {
          return fail(session, 'INVALID_PHASE', '当前阶段不能完成落位')
        }
        if (
          !session.drawnCards.some(
            (drawnCard) => drawnCard.positionId === event.positionId,
          )
        ) {
          return fail(session, 'INVALID_PLACEMENT', '落位事件不对应已抽卡牌')
        }
        if (session.drawnCards.length < context.spread.cardCount) {
          return succeed(session)
        }
        const lastDrawnCard = session.drawnCards.at(-1)
        if (lastDrawnCard?.positionId !== event.positionId) {
          return fail(session, 'INVALID_PLACEMENT', '必须按抽牌顺序完成最后一张落位')
        }
        return succeed(updateSession(session, context.now, { phase: 'placed' }))
      }

      case 'REVEAL_STARTED':
        if (session.phase !== 'placed') {
          return fail(session, 'INVALID_PHASE', '只有 placed 阶段可以开始翻牌')
        }
        return succeed(
          updateSession(session, context.now, {
            phase: 'revealing',
            revealedPositionIds: [],
          }),
        )

      case 'CARD_REVEAL_FINISHED': {
        if (session.revealedPositionIds.includes(event.positionId)) {
          return succeed(session)
        }
        if (session.phase !== 'revealing') {
          return fail(session, 'INVALID_PHASE', '只有 revealing 阶段可以完成翻牌')
        }
        const expectedPositionId =
          context.spread.revealOrder[session.revealedPositionIds.length]
        if (expectedPositionId !== event.positionId) {
          return fail(session, 'INVALID_REVEAL_ORDER', '翻牌必须遵循牌阵翻牌顺序')
        }

        const revealedPositionIds = [
          ...session.revealedPositionIds,
          event.positionId,
        ]
        const phase =
          revealedPositionIds.length === context.spread.cardCount
            ? 'interpreting'
            : 'revealing'
        return succeed(
          updateSession(session, context.now, {
            phase,
            revealedPositionIds,
          }),
        )
      }

      case 'INTERPRETATION_COMPLETED':
        if (session.phase === 'completed') {
          return succeed(session)
        }
        if (session.phase !== 'interpreting') {
          return fail(session, 'INVALID_PHASE', '只有 interpreting 阶段可以完成解牌')
        }
        if (!event.result) {
          return fail(session, 'RESULT_REQUIRED', '完成解牌必须提供结构化结果')
        }
        return succeed(
          updateSession(session, context.now, {
            phase: 'completed',
            result: event.result,
          }),
        )

      case 'ABANDON_READING':
        if (session.phase !== 'ready') {
          return fail(session, 'INVALID_PHASE', '只有 ready 阶段可以放弃牌局')
        }
        return succeed(resetFacts(session, 'question', context.now))

      case 'RESTART_READING':
        if (session.phase !== 'selecting') {
          return fail(session, 'INVALID_PHASE', '只有 selecting 阶段可以重新开始')
        }
        return succeed(resetFacts(session, 'ready', context.now))

      case 'START_NEW_READING':
        if (session.phase !== 'completed') {
          return fail(session, 'INVALID_PHASE', '只有 completed 阶段可以开始新牌局')
        }
        return succeed(resetFacts(session, 'question', context.now))
    }
  } catch (error) {
    return errorToFailure(session, error)
  }
}
