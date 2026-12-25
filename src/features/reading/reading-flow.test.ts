import { describe, expect, it } from 'vitest'
import {
  createReadingSession,
  SeededRandomSource,
  TAROT_ENGINE_VERSION,
  validateReadingSessionSnapshot,
  type ReadingSession,
} from '@/domain/tarot'
import {
  TAROT_CARD_DEFINITIONS,
  TAROT_CONTENT_VERSION,
  TAROT_SCHEMA_VERSION,
  THREE_CARD_SPREAD,
} from '@/content/tarot'
import {
  ReadingFlow,
  type ReadingFlowDependencies,
  type TarotDeckRendererEvent,
} from './reading-flow'

const CARD_IDS = TAROT_CARD_DEFINITIONS.map((card) => card.id)

function createSession(): ReadingSession {
  return createReadingSession({
    sessionId: 'flow-test-session',
    schemaVersion: TAROT_SCHEMA_VERSION,
    contentVersion: TAROT_CONTENT_VERSION,
    engineVersion: TAROT_ENGINE_VERSION,
    question: { category: 'general', text: '我现在可以观察什么？' },
    spread: THREE_CARD_SPREAD,
    cardIds: CARD_IDS,
    now: () => '2026-08-27T16:00:00.000Z',
  })
}

function createFlow(overrides: Partial<ReadingFlowDependencies> = {}): {
  flow: ReadingFlow
  commits: ReadingSession[]
  prepared: number[]
} {
  const commits: ReadingSession[] = []
  const prepared: number[] = []
  const dependencies: ReadingFlowDependencies = {
    initialSession: createSession(),
    cardIds: CARD_IDS,
    spread: THREE_CARD_SPREAD,
    random: new SeededRandomSource(42),
    now: () => '2026-08-27T16:00:00.000Z',
    commitSession: (session) => commits.push(session),
    prepareRandom: async (minimum) => {
      prepared.push(minimum)
    },
    ...overrides,
  }
  return { flow: new ReadingFlow(dependencies), commits, prepared }
}

async function send(
  flow: ReadingFlow,
  event: TarotDeckRendererEvent,
): Promise<void> {
  await flow.handleRendererEvent(event)
}

async function moveToSelecting(flow: ReadingFlow): Promise<void> {
  await flow.startShuffle()
  await send(flow, { type: 'SHUFFLE_ANIMATION_FINISHED' })
  await send(flow, { type: 'CUT_CONFIRMED', cutIndex: 10 })
  await send(flow, { type: 'SPREAD_ANIMATION_FINISHED' })
}

async function completePlaced(flow: ReadingFlow): Promise<void> {
  for (const [index, position] of THREE_CARD_SPREAD.positions.entries()) {
    await send(flow, { type: 'CARD_SELECTED', deckIndex: index })
    await send(flow, {
      type: 'CARD_PLACEMENT_FINISHED',
      positionId: position.id,
    })
  }
}

function expectValidStableSession(session: ReadingSession): void {
  expect(() =>
    validateReadingSessionSnapshot(session, {
      cardIds: CARD_IDS,
      spread: THREE_CARD_SPREAD,
      schemaVersion: TAROT_SCHEMA_VERSION,
      contentVersion: TAROT_CONTENT_VERSION,
      engineVersion: TAROT_ENGINE_VERSION,
    }),
  ).not.toThrow()
  expect(
    session.phase === 'selecting' && session.drawnCards.length === 3,
  ).toBe(false)
}

describe('ReadingFlow', () => {
  it('prepares randomness before shuffling and commits a full unique deck', async () => {
    const { flow, commits, prepared } = createFlow()
    const before = flow.getSnapshot()

    await flow.startShuffle()

    expect(prepared).toEqual([256])
    expect(commits).toHaveLength(1)
    expect(commits[0]?.phase).toBe('shuffling')
    expect(commits[0]?.deckOrder).toHaveLength(78)
    expect(new Set(commits[0]?.deckOrder).size).toBe(78)
    expect(before.session).toEqual(createSession())
  })

  it('fails closed when random preparation fails without changing stable state', async () => {
    const { flow, commits } = createFlow({
      prepareRandom: async () => {
        throw new Error('secure source unavailable')
      },
    })

    await expect(flow.startShuffle()).rejects.toMatchObject({
      code: 'RANDOM_UNAVAILABLE',
    })
    expect(commits).toHaveLength(0)
    expect(flow.getSnapshot().session.phase).toBe('ready')
    expect(flow.getSnapshot().errorMessage).toContain('随机功能')
  })

  it('commits each card only after its placement checkpoint', async () => {
    const { flow, commits, prepared } = createFlow()
    await moveToSelecting(flow)

    expect(flow.getSnapshot().session.phase).toBe('selecting')
    expect(flow.getSnapshot().session.cutIndex).toBe(10)
    expect(prepared).toEqual([256])

    for (const [index, deckIndex] of [5, 6, 7].entries()) {
      const position = THREE_CARD_SPREAD.positions[index]
      if (!position) throw new Error('missing spread position')
      const stableBeforeSelection = flow.getSnapshot().session
      const commitsBeforeSelection = commits.length

      await send(flow, { type: 'CARD_SELECTED', deckIndex })

      const selectedSnapshot = flow.getSnapshot()
      const pending = selectedSnapshot.pendingDrawnCard
      expect(pending).not.toBeNull()
      if (!pending) throw new Error('expected a pending card')
      expect(pending.deckIndex).toBe(deckIndex)
      expect(pending.positionId).toBe(position.id)
      expect(selectedSnapshot.session).toBe(stableBeforeSelection)
      expect(selectedSnapshot.session.drawnCards).toHaveLength(index)
      expect(commits).toHaveLength(commitsBeforeSelection)

      await send(flow, {
        type: 'CARD_PLACEMENT_FINISHED',
        positionId: position.id,
      })

      const placedSnapshot = flow.getSnapshot()
      expect(placedSnapshot.pendingDrawnCard).toBeNull()
      expect(placedSnapshot.session.drawnCards).toHaveLength(index + 1)
      expect(placedSnapshot.session.drawnCards.at(-1)).toEqual(pending)
      expect(commits).toHaveLength(commitsBeforeSelection + 1)
      expect(commits.at(-1)).toEqual(placedSnapshot.session)
      expect(placedSnapshot.session.phase).toBe(
        index === THREE_CARD_SPREAD.cardCount - 1 ? 'placed' : 'selecting',
      )
      expectValidStableSession(placedSnapshot.session)
    }

    expect(prepared).toEqual([256, 1, 1, 1])
  })

  it('retains pending placement across invalid and duplicate placement events', async () => {
    const { flow, commits, prepared } = createFlow()
    await moveToSelecting(flow)
    await send(flow, { type: 'CARD_SELECTED', deckIndex: 5 })

    const beforePlacement = flow.getSnapshot()
    const commitsBeforePlacement = commits.length
    const preparedBeforePlacement = [...prepared]
    const pending = beforePlacement.pendingDrawnCard
    expect(pending).not.toBeNull()

    await expect(
      send(flow, { type: 'CARD_PLACEMENT_FINISHED', positionId: 'advice' }),
    ).rejects.toMatchObject({ code: 'INVALID_EVENT' })
    expect(flow.getSnapshot().session).toBe(beforePlacement.session)
    expect(flow.getSnapshot().pendingDrawnCard).toEqual(pending)
    expect(commits).toHaveLength(commitsBeforePlacement)

    await send(flow, {
      type: 'CARD_PLACEMENT_FINISHED',
      positionId: 'situation',
    })
    expect(flow.getSnapshot().pendingDrawnCard).toBeNull()
    expect(commits).toHaveLength(commitsBeforePlacement + 1)

    await send(flow, {
      type: 'CARD_PLACEMENT_FINISHED',
      positionId: 'situation',
    })
    expect(commits).toHaveLength(commitsBeforePlacement + 1)

    await send(flow, { type: 'CARD_SELECTED', deckIndex: 6 })
    const preparedBeforeDuplicateSelection = [...prepared]
    await expect(
      send(flow, { type: 'CARD_SELECTED', deckIndex: 7 }),
    ).rejects.toMatchObject({ code: 'BUSY' })
    expect(prepared).toEqual(preparedBeforeDuplicateSelection)
    expect(commits).toHaveLength(commitsBeforePlacement + 1)
    expect(prepared).toEqual(preparedBeforePlacement.concat(1))
  })

  it('ignores duplicate animation events and rejects fourth cards without new randomness', async () => {
    const { flow, commits, prepared } = createFlow()
    await flow.startShuffle()
    await send(flow, { type: 'SHUFFLE_ANIMATION_FINISHED' })
    const commitsAfterCutting = commits.length
    await send(flow, { type: 'SHUFFLE_ANIMATION_FINISHED' })
    expect(commits).toHaveLength(commitsAfterCutting)

    await send(flow, { type: 'CUT_CONFIRMED', cutIndex: 10 })
    await send(flow, { type: 'SPREAD_ANIMATION_FINISHED' })
    await send(flow, { type: 'CARD_SELECTED', deckIndex: 1 })
    await expect(
      send(flow, { type: 'CARD_SELECTED', deckIndex: 1 }),
    ).rejects.toMatchObject({ code: 'BUSY' })
    expect(prepared).toEqual([256, 1])
  })

  it('routes asset retries outside the domain state machine', async () => {
    const retried: string[] = []
    const { flow, commits } = createFlow({
      onAssetRetry: (cardId) => {
        retried.push(cardId)
      },
    })
    const before = flow.getSnapshot()

    await send(flow, {
      type: 'ASSET_RETRY_REQUESTED',
      cardId: 'major-00-the-fool',
    })

    expect(retried).toEqual(['major-00-the-fool'])
    expect(commits).toHaveLength(0)
    expect(flow.getSnapshot()).toEqual(before)
  })

  it('按牌阵顺序翻牌，第三张翻牌直接 completed 且 result 为 null', async () => {
    const completed: string[] = []
    const { flow, commits } = createFlow({
      onCompleted: () => completed.push('done'),
    })
    await moveToSelecting(flow)
    await completePlaced(flow)
    await flow.startReveal()

    expect(flow.getSnapshot().session.phase).toBe('revealing')
    await send(flow, {
      type: 'CARD_REVEAL_FINISHED',
      positionId: 'situation',
    })
    await send(flow, {
      type: 'CARD_REVEAL_FINISHED',
      positionId: 'obstacle',
    })
    expect(flow.getSnapshot().session.phase).toBe('revealing')
    await send(flow, {
      type: 'CARD_REVEAL_FINISHED',
      positionId: 'advice',
    })

    expect(commits.at(-1)?.phase).toBe('completed')
    expect(flow.getSnapshot().session.phase).toBe('completed')
    expect(flow.getSnapshot().session.revealedPositionIds).toEqual([
      'situation',
      'obstacle',
      'advice',
    ])
    expect(flow.getSnapshot().session.result).toBeNull()
    expect(commits.some((session) => session.phase === 'interpreting')).toBe(false)
    expect(completed).toEqual(['done'])
    expect(commits.at(-1)?.result).toBeNull()
  })

  it('完成态提交失败时保留 revealing 与结果 null，重试同一翻牌事件即可完成', async () => {
    const completed: string[] = []
    let shouldFail = true
    const { flow, commits } = createFlow({
      commitSession: (session) => {
        if (shouldFail && session.phase === 'completed') {
          throw new Error('storage unavailable')
        }
        commits.push(session)
      },
      onCompleted: () => completed.push('done'),
    })
    await moveToSelecting(flow)
    await completePlaced(flow)
    await flow.startReveal()

    await send(flow, { type: 'CARD_REVEAL_FINISHED', positionId: 'situation' })
    await send(flow, { type: 'CARD_REVEAL_FINISHED', positionId: 'obstacle' })
    await expect(
      send(flow, { type: 'CARD_REVEAL_FINISHED', positionId: 'advice' }),
    ).rejects.toThrow('storage unavailable')

    expect(flow.getSnapshot().session.phase).toBe('revealing')
    expect(flow.getSnapshot().session.result).toBeNull()
    expect(flow.getSnapshot().session.revealedPositionIds).toEqual([
      'situation',
      'obstacle',
    ])
    expect(commits.at(-1)?.phase).toBe('revealing')
    expect(completed).toEqual([])
    expect(flow.getSnapshot().errorMessage).toContain('storage unavailable')

    shouldFail = false
    await send(flow, { type: 'CARD_REVEAL_FINISHED', positionId: 'advice' })
    expect(flow.getSnapshot().session.phase).toBe('completed')
    expect(flow.getSnapshot().session.result).toBeNull()
    expect(flow.getSnapshot().session.revealedPositionIds).toEqual([
      'situation',
      'obstacle',
      'advice',
    ])
    expect(commits.at(-1)?.phase).toBe('completed')
    expect(completed).toEqual(['done'])
  })

  it('retains stable state and pending card when any placement checkpoint fails', async () => {
    for (const failedIndex of [0, 1, 2]) {
      let shouldFail = true
      const { flow, commits, prepared } = createFlow({
        commitSession: (session) => {
          if (shouldFail && session.drawnCards.length === failedIndex + 1) {
            throw new Error('storage unavailable')
          }
          commits.push(session)
        },
      })
      await moveToSelecting(flow)

      for (const index of Array.from({ length: failedIndex }, (_, value) => value)) {
        const position = THREE_CARD_SPREAD.positions[index]
        if (!position) throw new Error('missing spread position')
        await send(flow, { type: 'CARD_SELECTED', deckIndex: index + 1 })
        await send(flow, {
          type: 'CARD_PLACEMENT_FINISHED',
          positionId: position.id,
        })
      }

      const stableBeforeFailure = flow.getSnapshot().session
      const commitsBeforeFailure = commits.length
      const preparedBeforeFailure = [...prepared]
      const position = THREE_CARD_SPREAD.positions[failedIndex]
      if (!position) throw new Error('missing spread position')
      await send(flow, { type: 'CARD_SELECTED', deckIndex: failedIndex + 1 })
      const pending = flow.getSnapshot().pendingDrawnCard
      expect(pending?.positionId).toBe(position.id)

      await expect(
        send(flow, {
          type: 'CARD_PLACEMENT_FINISHED',
          positionId: position.id,
        }),
      ).rejects.toThrow('storage unavailable')
      expect(flow.getSnapshot().session).toBe(stableBeforeFailure)
      expect(flow.getSnapshot().session.drawnCards).toHaveLength(failedIndex)
      expect(flow.getSnapshot().pendingDrawnCard).toEqual(pending)
      expect(flow.getSnapshot().errorMessage).toContain('storage unavailable')
      expect(commits).toHaveLength(commitsBeforeFailure)

      shouldFail = false
      await send(flow, {
        type: 'CARD_PLACEMENT_FINISHED',
        positionId: position.id,
      })
      expect(flow.getSnapshot().pendingDrawnCard).toBeNull()
      expect(flow.getSnapshot().session.drawnCards).toHaveLength(failedIndex + 1)
      expect(commits).toHaveLength(commitsBeforeFailure + 1)
      expect(prepared).toEqual(preparedBeforeFailure.concat(1))
      expectValidStableSession(flow.getSnapshot().session)
    }
  })

  it('rebuilds from the stable session without restoring a pending selection', async () => {
    const original = createFlow()
    await moveToSelecting(original.flow)
    await send(original.flow, { type: 'CARD_SELECTED', deckIndex: 5 })

    const stableAfterTransientSelection = original.flow.getSnapshot().session
    expect(stableAfterTransientSelection.drawnCards).toHaveLength(0)
    expect(original.flow.getSnapshot().pendingDrawnCard?.deckIndex).toBe(5)

    const rebuilt = createFlow({ initialSession: stableAfterTransientSelection })
    expect(rebuilt.flow.getSnapshot()).toEqual({
      session: stableAfterTransientSelection,
      pendingDrawnCard: null,
      busy: false,
      errorMessage: null,
    })
    expect(rebuilt.commits).toHaveLength(0)
    expect(rebuilt.prepared).toEqual([])

    await send(rebuilt.flow, { type: 'CARD_SELECTED', deckIndex: 5 })
    expect(rebuilt.flow.getSnapshot().pendingDrawnCard?.deckIndex).toBe(5)
    await send(rebuilt.flow, {
      type: 'CARD_PLACEMENT_FINISHED',
      positionId: 'situation',
    })
    const stableAfterFirstPlacement = rebuilt.flow.getSnapshot().session
    expect(stableAfterFirstPlacement.drawnCards).toHaveLength(1)

    await send(rebuilt.flow, { type: 'CARD_SELECTED', deckIndex: 6 })
    const rebuiltAfterSecondTransientSelection = createFlow({
      initialSession: stableAfterFirstPlacement,
    })
    expect(rebuiltAfterSecondTransientSelection.flow.getSnapshot().session).toBe(
      stableAfterFirstPlacement,
    )
    expect(
      rebuiltAfterSecondTransientSelection.flow.getSnapshot().pendingDrawnCard,
    ).toBeNull()
    expect(
      rebuiltAfterSecondTransientSelection.flow.getSnapshot().session.drawnCards,
    ).toHaveLength(1)
    expect(rebuiltAfterSecondTransientSelection.commits).toHaveLength(0)
    expect(rebuiltAfterSecondTransientSelection.prepared).toEqual([])
  })

  it('returns to ready and clears prior facts when reshuffling during cutting', async () => {
    const { flow, commits } = createFlow()
    await flow.startShuffle()
    await send(flow, { type: 'SHUFFLE_ANIMATION_FINISHED' })
    expect(flow.getSnapshot().session.phase).toBe('cutting')

    await flow.requestReshuffle()

    const snapshot = flow.getSnapshot()
    expect(snapshot.session.phase).toBe('ready')
    expect(snapshot.session.deckOrder).toEqual([])
    expect(snapshot.session.cutIndex).toBeNull()
    expect(snapshot.session.drawnCards).toEqual([])
    expect(snapshot.session.revealedPositionIds).toEqual([])
    expect(snapshot.session.result).toBeNull()
    expect(snapshot.pendingDrawnCard).toBeNull()
    expect(commits.at(-1)).toBe(snapshot.session)
  })
})
