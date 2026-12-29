/**
 * 产品统计/反馈的前端运行时协调器：
 * - 功能开关来自构建期 VITE_ANALYTICS_ENABLED / VITE_FEEDBACK_ENABLED（默认关闭）。
 * - 只有 analyticsEnabled 且用户明确允许统计时才会写行为状态、挂活动监听、发统计请求。
 * - 反馈与统计同意相互独立；拒绝统计仍可主动评价，且不共享标识。
 */
import { READING_AI_DISCLOSURE_VERSION } from '@/domain/tarot'
import {
  AnalyticsService,
  createFetchAnalyticsTransport,
  type AnalyticsServiceOptions,
} from './analytics'
import { ConsentController, type ConsentChoice, type ConsentStorage } from './consent'
import {
  FeedbackService,
  createFetchFeedbackTransport,
  type FeedbackServiceOptions,
} from './feedback'
import { createIndexedDbProductStore, type ProductKeyValueStore } from './store'

export interface ProductFlags {
  readonly analyticsEnabled: boolean
  readonly feedbackEnabled: boolean
}

/** 仅严格字符串 'true' 开启；未设置或其它值均为关闭。 */
export function readProductFlags(env: Record<string, unknown>): ProductFlags {
  return {
    analyticsEnabled: env.VITE_ANALYTICS_ENABLED === 'true',
    feedbackEnabled: env.VITE_FEEDBACK_ENABLED === 'true',
  }
}

export interface ProductReadingSnapshot {
  readonly sessionId: string
  readonly phase: string
  readonly drawnCards: readonly unknown[]
  readonly aiDisclosureVersion?: number
}

export interface ProductRuntimeOptions {
  readonly flags?: ProductFlags
  readonly consent?: ConsentController
  readonly consentStorage?: ConsentStorage | null
  /** 首帧水合时先视为未选择，挂载后再恢复本地同意。 */
  readonly deferConsentRead?: boolean
  readonly store?: ProductKeyValueStore
  readonly analyticsTransport?: AnalyticsServiceOptions['transport']
  readonly feedbackTransport?: FeedbackServiceOptions['transport']
  readonly now?: () => number
  readonly randomId?: () => string
  /** 测试可关闭 window/document 事件监听。 */
  readonly attachListeners?: boolean
}

export interface ProductRuntime {
  readonly flags: ProductFlags
  readonly consent: ConsentController
  readonly analytics: AnalyticsService | null
  readonly feedback: FeedbackService | null
  observeActivity(): void
  questionOpened(): void
  sessionConfirmed(sessionId: string, aiSelected: boolean): void
  sessionReplaced(previousSessionId: string | null, nextSessionId: string, aiSelected: boolean): void
  readingStarted(sessionId: string | null): void
  syncSession(session: ProductReadingSnapshot | null): void
  aiResultShown(sessionId: string | null): void
  aiFailure(sessionId: string | null): void
  clearSession(sessionId: string | null): void
  flushAnalytics(keepalive?: boolean): void
  dispose(): void
}

function defaultStore(): ProductKeyValueStore {
  return createIndexedDbProductStore()
}

function isDocumentVisible(): boolean {
  return typeof document === 'undefined' || document.visibilityState === 'visible'
}

export class ProductRuntimeController implements ProductRuntime {
  readonly flags: ProductFlags
  readonly consent: ConsentController
  readonly analytics: AnalyticsService | null
  readonly feedback: FeedbackService | null

  private readonly attachListenersEnabled: boolean
  private readonly unsubscribeConsent: () => void
  private analyticsActive = false
  private listenersAttached = false
  private disposed = false

  constructor(options: ProductRuntimeOptions = {}) {
    this.flags = options.flags ?? { analyticsEnabled: false, feedbackEnabled: false }
    this.consent =
      options.consent ??
      new ConsentController(
        options.consentStorage === undefined ? undefined : options.consentStorage,
        { deferRead: options.deferConsentRead === true },
      )
    this.attachListenersEnabled = options.attachListeners !== false

    const store = options.store ?? defaultStore()
    this.analytics = this.flags.analyticsEnabled
      ? new AnalyticsService({
          store,
          transport: options.analyticsTransport ?? createFetchAnalyticsTransport(),
          ...(options.now !== undefined ? { now: options.now } : {}),
          ...(options.randomId !== undefined ? { randomId: options.randomId } : {}),
        })
      : null
    this.feedback = this.flags.feedbackEnabled
      ? new FeedbackService({
          store,
          transport: options.feedbackTransport ?? createFetchFeedbackTransport(),
          ...(options.now !== undefined ? { now: options.now } : {}),
          ...(options.randomId !== undefined ? { randomId: options.randomId } : {}),
        })
      : null

    this.unsubscribeConsent = this.consent.subscribe((choice) => this.applyConsent(choice))
    if (this.consent.choice.value === 'granted') this.applyConsent('granted')
  }

  private applyConsent(choice: ConsentChoice | null): void {
    if (this.disposed) return
    const shouldRun = this.flags.analyticsEnabled && choice === 'granted' && this.analytics !== null
    if (shouldRun && !this.analyticsActive) {
      this.analyticsActive = true
      if (this.attachListenersEnabled) this.attachListeners()
      this.analytics?.start()
      return
    }
    if (!shouldRun && this.analyticsActive) {
      this.analyticsActive = false
      if (this.listenersAttached) this.detachListeners()
      this.analytics?.stop()
    }
  }

  // ===== 可见访问与活动 =====

  private readonly onActivity = (): void => {
    this.observeActivity()
  }

  private readonly onVisibilityChange = (): void => {
    if (typeof document === 'undefined') return
    if (document.visibilityState === 'visible') this.observeActivity()
    else this.flushAnalytics(true)
  }

  private readonly onPageHide = (): void => {
    this.flushAnalytics(true)
  }

  private readonly onPageShow = (): void => {
    if (isDocumentVisible()) this.observeActivity()
  }

  private readonly onOnline = (): void => {
    this.flushAnalytics(false)
  }

  private attachListeners(): void {
    if (this.listenersAttached || typeof window === 'undefined') return
    this.listenersAttached = true
    window.addEventListener('pointerdown', this.onActivity, { passive: true })
    window.addEventListener('keydown', this.onActivity, { passive: true })
    window.addEventListener('pagehide', this.onPageHide)
    window.addEventListener('pageshow', this.onPageShow)
    window.addEventListener('online', this.onOnline)
    document.addEventListener('visibilitychange', this.onVisibilityChange)
  }

  private detachListeners(): void {
    if (!this.listenersAttached || typeof window === 'undefined') return
    this.listenersAttached = false
    window.removeEventListener('pointerdown', this.onActivity)
    window.removeEventListener('keydown', this.onActivity)
    window.removeEventListener('pagehide', this.onPageHide)
    window.removeEventListener('pageshow', this.onPageShow)
    window.removeEventListener('online', this.onOnline)
    document.removeEventListener('visibilitychange', this.onVisibilityChange)
  }

  observeActivity(): void {
    if (!this.analyticsActive || !isDocumentVisible()) return
    void this.analytics?.observeActivity()
  }

  // ===== 牌局里程碑（由视图与 main.ts 调用） =====

  questionOpened(): void {
    if (!this.analyticsActive) return
    void this.analytics?.questionOpened()
  }

  sessionConfirmed(sessionId: string, aiSelected: boolean): void {
    if (!this.analyticsActive || sessionId === '') return
    void this.analytics?.sessionConfirmed(sessionId, aiSelected)
  }

  sessionReplaced(
    previousSessionId: string | null,
    nextSessionId: string,
    aiSelected: boolean,
  ): void {
    if (previousSessionId !== null && previousSessionId !== nextSessionId) {
      this.clearSession(previousSessionId)
    }
    this.sessionConfirmed(nextSessionId, aiSelected)
  }

  readingStarted(sessionId: string | null): void {
    if (!this.analyticsActive || sessionId === null) return
    void this.analytics?.readingStarted(sessionId)
  }

  syncSession(session: ProductReadingSnapshot | null): void {
    if (!this.analyticsActive || session === null) return
    void this.analytics?.syncSession({
      sessionId: session.sessionId,
      drawnCount: session.drawnCards.length,
      completed: session.phase === 'completed',
      aiSelected: session.aiDisclosureVersion === READING_AI_DISCLOSURE_VERSION,
    })
  }

  aiResultShown(sessionId: string | null): void {
    if (!this.analyticsActive || sessionId === null) return
    void this.analytics?.aiResultShown(sessionId)
  }

  aiFailure(sessionId: string | null): void {
    if (!this.analyticsActive || sessionId === null) return
    void this.analytics?.aiFailure(sessionId)
  }

  clearSession(sessionId: string | null): void {
    if (sessionId === null) return
    if (this.analyticsActive) void this.analytics?.forgetSession(sessionId)
    if (this.flags.feedbackEnabled && this.feedback !== null) void this.feedback.clear(sessionId)
  }

  flushAnalytics(keepalive: boolean = false): void {
    if (!this.analyticsActive) return
    void this.analytics?.flush({ keepalive })
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.unsubscribeConsent()
    if (this.listenersAttached) this.detachListeners()
    if (this.analyticsActive) {
      this.analyticsActive = false
      this.analytics?.stop()
    }
  }
}

export function createProductRuntime(options: ProductRuntimeOptions = {}): ProductRuntimeController {
  return new ProductRuntimeController(options)
}

let singleton: ProductRuntimeController | null = null

/** 由 import.meta.env 的严格布尔字符串读取开关（默认全部关闭）。 */
export function runtimeFromEnv(
  options: Pick<ProductRuntimeOptions, 'deferConsentRead'> = {},
): ProductRuntimeController {
  const env = import.meta.env as unknown as Record<string, unknown>
  return createProductRuntime({ flags: readProductFlags(env), ...options })
}

export function getProductRuntime(
  options: Pick<ProductRuntimeOptions, 'deferConsentRead'> = {},
): ProductRuntimeController {
  if (singleton === null) singleton = runtimeFromEnv(options)
  return singleton
}

/** 组件/集成测试注入；传 null 恢复默认。会释放旧实例的监听与统计状态。 */
export function setProductRuntimeForTests(runtime: ProductRuntimeController | null): void {
  if (singleton !== null && singleton !== runtime) singleton.dispose()
  singleton = runtime
}
