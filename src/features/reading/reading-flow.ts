import {
  applyReadingEvent,
  type CardId,
  type DrawnCard,
  type RandomSource,
  type ReadingEvent,
  type ReadingResult,
  type ReadingSession,
  type SpreadDefinition,
  type SpreadPositionId,
} from '@/domain/tarot'
import { COPY } from '@/content/copy'

export type TarotDeckRendererEvent =
  | { readonly type: 'SHUFFLE_ANIMATION_FINISHED' }
  | { readonly type: 'CUT_CONFIRMED'; readonly cutIndex: number }
  | { readonly type: 'SPREAD_ANIMATION_FINISHED' }
  | { readonly type: 'CARD_SELECTED'; readonly deckIndex: number }
  | {
      readonly type: 'CARD_PLACEMENT_FINISHED'
      readonly positionId: SpreadPositionId
    }
  | {
      readonly type: 'CARD_REVEAL_FINISHED'
      readonly positionId: SpreadPositionId
    }
  | { readonly type: 'ASSET_RETRY_REQUESTED'; readonly cardId: CardId }

export interface ReadingFlowDependencies {
  readonly initialSession: ReadingSession
  readonly cardIds: readonly CardId[]
  readonly spread: SpreadDefinition
  readonly random: RandomSource
  readonly now: () => string
  readonly commitSession: (session: ReadingSession) => void
  readonly prepareRandom?: (minimum: number) => Promise<void>
  readonly interpret: (session: ReadingSession) => ReadingResult
  readonly onAssetRetry?: (cardId: CardId) => Promise<void> | void
  readonly onCompleted?: () => void
}

export interface ReadingFlowSnapshot {
  readonly session: ReadingSession
  readonly pendingDrawnCard: DrawnCard | null
  readonly busy: boolean
  readonly errorMessage: string | null
}

export type ReadingFlowErrorCode =
  | 'BUSY'
  | 'INVALID_EVENT'
  | 'RANDOM_UNAVAILABLE'
  | 'INTERPRETATION_FAILED'

export class ReadingFlowError extends Error {
  readonly code: ReadingFlowErrorCode

  constructor(code: ReadingFlowErrorCode, message: string) {
    super(message)
    this.name = 'ReadingFlowError'
    this.code = code
  }
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback
}

/**
 * 牌局流程编排器：把渲染器语义事件、domain 状态机、随机源与持久化串起来。
 *
 * 关键约定（与参考实现一致）：
 * - 选牌只产生 pending 投影，落位才 commit 成稳定 session；
 * - 任何一次 commit 失败都保留 pending，允许原地重试；
 * - 动画只负责发语义事件，不直接写状态。
 */
export class ReadingFlow {
  private readonly dependencies: ReadingFlowDependencies
  private readonly context: {
    readonly cardIds: readonly CardId[]
    readonly spread: SpreadDefinition
    readonly random: RandomSource
    readonly now: () => string
  }
  private stableSession: ReadingSession
  private workingSession: ReadingSession
  private pendingDrawnCard: DrawnCard | null = null
  private busy = false
  private errorMessage: string | null = null

  constructor(dependencies: ReadingFlowDependencies) {
    this.dependencies = dependencies
    this.context = {
      cardIds: dependencies.cardIds,
      spread: dependencies.spread,
      random: dependencies.random,
      now: dependencies.now,
    }
    this.stableSession = dependencies.initialSession
    this.workingSession = dependencies.initialSession
  }

  getSnapshot(): ReadingFlowSnapshot {
    return {
      session: this.stableSession,
      pendingDrawnCard: this.pendingDrawnCard,
      busy: this.busy,
      errorMessage: this.errorMessage,
    }
  }

  async startShuffle(): Promise<void> {
    await this.runExclusive(async () => {
      this.assertNoPendingPlacement()
      await this.prepareRandom(256)
      const next = this.transition({ type: 'START_SHUFFLE' })
      this.commitAndAdopt(next)
    })
  }

  async requestReshuffle(): Promise<void> {
    await this.runExclusive(async () => {
      this.assertNoPendingPlacement()
      const next = this.transition({ type: 'RESHUFFLE_REQUESTED' })
      this.commitAndAdopt(next)
    })
  }

  async abandonReading(): Promise<void> {
    await this.runExclusive(async () => {
      this.assertNoPendingPlacement()
      const next = this.transition({ type: 'ABANDON_READING' })
      this.commitAndAdopt(next)
    })
  }

  async startReveal(): Promise<void> {
    await this.runExclusive(async () => {
      this.assertNoPendingPlacement()
      const next = this.transition({ type: 'REVEAL_STARTED' })
      this.commitAndAdopt(next)
    })
  }

  async retryInterpretation(): Promise<void> {
    await this.runExclusive(async () => {
      if (this.workingSession.phase !== 'interpreting') {
        throw new ReadingFlowError('INVALID_EVENT', COPY.errors.retryNotNeeded)
      }
      await this.completeInterpretation()
    })
  }

  async handleRendererEvent(event: TarotDeckRendererEvent): Promise<void> {
    await this.runExclusive(async () => {
      switch (event.type) {
        case 'SHUFFLE_ANIMATION_FINISHED':
        case 'CUT_CONFIRMED':
        case 'SPREAD_ANIMATION_FINISHED':
          this.assertNoPendingPlacement()
          this.commitIfChanged(this.transition(event))
          return

        case 'CARD_SELECTED':
          await this.selectCard(event.deckIndex)
          return

        case 'CARD_PLACEMENT_FINISHED':
          this.finishPlacement(event.positionId)
          return

        case 'CARD_REVEAL_FINISHED':
          await this.finishReveal(event.positionId)
          return

        case 'ASSET_RETRY_REQUESTED':
          await this.dependencies.onAssetRetry?.(event.cardId)
          return
      }
    })
  }

  clearError(): void {
    this.errorMessage = null
  }

  private async runExclusive(operation: () => Promise<void>): Promise<void> {
    if (this.busy) {
      throw new ReadingFlowError('BUSY', COPY.errors.busy)
    }

    this.busy = true
    this.errorMessage = null
    try {
      await operation()
    } catch (error) {
      this.errorMessage = errorMessage(error, COPY.errors.flowFallback)
      throw error
    } finally {
      this.busy = false
    }
  }

  private async prepareRandom(minimum: number): Promise<void> {
    if (!this.dependencies.prepareRandom) return
    try {
      await this.dependencies.prepareRandom(minimum)
    } catch {
      throw new ReadingFlowError(
        'RANDOM_UNAVAILABLE',
        COPY.errors.randomUnavailable,
      )
    }
  }

  private transition(event: ReadingEvent): ReadingSession {
    const transition = applyReadingEvent(this.workingSession, event, this.context)
    if (!transition.ok) {
      throw new ReadingFlowError('INVALID_EVENT', transition.error.message)
    }
    return transition.session
  }

  private commitAndAdopt(next: ReadingSession): void {
    this.dependencies.commitSession(next)
    this.stableSession = next
    this.workingSession = next
  }

  private commitIfChanged(next: ReadingSession): void {
    if (next === this.workingSession) return
    this.commitAndAdopt(next)
  }

  private assertNoPendingPlacement(): void {
    if (this.pendingDrawnCard) {
      throw new ReadingFlowError('BUSY', COPY.errors.busyPlacement)
    }
  }

  private async selectCard(deckIndex: number): Promise<void> {
    if (this.pendingDrawnCard) {
      throw new ReadingFlowError('BUSY', COPY.errors.busyPlacement)
    }
    await this.prepareRandom(1)
    const next = this.transition({ type: 'CARD_SELECTED', deckIndex })
    const selected = next.drawnCards[next.drawnCards.length - 1]
    if (!selected) {
      throw new ReadingFlowError('INVALID_EVENT', COPY.errors.noCardFact)
    }

    // 选中的牌在落位事件前只是流程投影，不写入稳定 session。
    this.workingSession = next
    this.pendingDrawnCard = selected
  }

  private finishPlacement(positionId: SpreadPositionId): void {
    if (!this.pendingDrawnCard) return
    if (this.pendingDrawnCard.positionId !== positionId) {
      throw new ReadingFlowError('INVALID_EVENT', COPY.errors.placementMismatch)
    }

    const next = this.transition({
      type: 'CARD_PLACEMENT_FINISHED',
      positionId,
    })
    this.commitAndAdopt(next)
    this.pendingDrawnCard = null
  }

  private async finishReveal(positionId: SpreadPositionId): Promise<void> {
    const next = this.transition({
      type: 'CARD_REVEAL_FINISHED',
      positionId,
    })
    if (next === this.workingSession) return

    this.commitAndAdopt(next)
    if (next.phase === 'interpreting') await this.completeInterpretation()
  }

  private async completeInterpretation(): Promise<void> {
    let result: ReadingResult
    try {
      result = this.dependencies.interpret(this.workingSession)
    } catch (error) {
      throw new ReadingFlowError(
        'INTERPRETATION_FAILED',
        COPY.errors.ruleInterpretation(errorMessage(error, COPY.errors.causeUnknown)),
      )
    }

    const completed = this.transition({
      type: 'INTERPRETATION_COMPLETED',
      result,
    })
    this.commitAndAdopt(completed)
    this.dependencies.onCompleted?.()
  }
}
