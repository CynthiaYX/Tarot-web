/**
 * 浏览器行为统计（只写固定枚举事件，不含问题/牌面/解读/会话标识）。
 *
 * - 仅由 runtime 在用户明确允许后调用 start()；拒绝/未选择时不会写行为状态或发请求。
 * - 访问以 30 分钟无活动分段；刷新不产生新 visit_started。
 * - 仅对允许后新确认的牌局建立 track，所有里程碑按确认日归属。
 * - 队列保存在 IndexedDB，单条随机 UUID、最多 50 条/24 小时，批量最多 10 条；
 *   超时/429/5xx 退避重试并遵循 Retry-After，最多重试 3 次（含首次共 4 次发送）。
 * - 撤回同意立即停止发送并删除本地行为状态与队列。
 */
import {
  ANALYTICS_EVENTS_MAX,
  beijingDay,
  dayDifference,
  isEventId,
  isProductMetric,
  isValidDay,
  type AnalyticsEvent,
  type ProductMetric,
} from '../../shared/product/contract'
import type { ProductKeyValueStore } from './store'

export const ANALYTICS_ENDPOINT = '/api/v1/analytics/batch'
export const ANALYTICS_STATE_KEY = 'analytics:state'
export const ANALYTICS_STATE_VERSION = 1
export const VISIT_IDLE_MS = 30 * 60 * 1000
export const ANALYTICS_QUEUE_TTL_MS = 24 * 60 * 60 * 1000
export const ANALYTICS_MAX_QUEUE = 50
export const ANALYTICS_MAX_RETRIES = 3
export const ANALYTICS_COHORT_WINDOW_DAYS = 90
export const ANALYTICS_MAX_TRACKED_SESSIONS = 20

export interface AnalyticsTransportResult {
  readonly status: number
  readonly retryAfterSeconds?: number
}

export interface AnalyticsTransport {
  send(
    path: string,
    body: unknown,
    options: { readonly keepalive: boolean },
  ): Promise<AnalyticsTransportResult>
}

export interface AnalyticsServiceOptions {
  readonly store: ProductKeyValueStore
  readonly transport: AnalyticsTransport
  readonly now?: () => number
  readonly randomId?: () => string
}

export interface SessionSyncSnapshot {
  readonly sessionId: string
  readonly drawnCount: number
  readonly completed: boolean
  readonly aiSelected: boolean
}

interface EventFields {
  readonly name: ProductMetric
  readonly day: string
  readonly attributionDay?: string
  readonly offset?: number
}

interface CohortState {
  firstCompletedDay: string | null
  windowStartedDay: string
  returnVisitSent: boolean
  returnCompletedSent: boolean
}

interface VisitState {
  startedAt: number
  lastActivityAt: number
  startedDay: string
  questionOpenedSent: boolean
  confirmedNewSessionSent: boolean
  completedNewSessionSent: boolean
}

interface SessionTrack {
  confirmedDay: string
  visitStartedAt: number
  started: boolean
  cardsDrawn: boolean
  completed: boolean
  aiSelected: boolean | null
  aiResultShown: boolean
  aiFailure: boolean
}

interface QueuedEvent {
  event: AnalyticsEvent
  queuedAt: number
  attempts: number
  nextAttemptAt: number
}

interface AnalyticsState {
  version: typeof ANALYTICS_STATE_VERSION
  cohort: CohortState
  visit: VisitState | null
  sessions: Record<string, SessionTrack>
  completionDay: string | null
  completionsOnDay: number
  queue: QueuedEvent[]
}

interface MutateContext {
  readonly nowMs: number
  readonly today: string
  emit(fields: EventFields): void
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function defaultState(today: string): AnalyticsState {
  return {
    version: ANALYTICS_STATE_VERSION,
    cohort: {
      firstCompletedDay: null,
      windowStartedDay: today,
      returnVisitSent: false,
      returnCompletedSent: false,
    },
    visit: null,
    sessions: {},
    completionDay: null,
    completionsOnDay: 0,
    queue: [],
  }
}

function eventFields(
  name: ProductMetric,
  day: string,
  extra: { attributionDay?: string; offset?: number } = {},
): EventFields {
  return {
    name,
    day,
    ...(extra.attributionDay !== undefined ? { attributionDay: extra.attributionDay } : {}),
    ...(extra.offset !== undefined ? { offset: extra.offset } : {}),
  }
}

function isValidEvent(value: unknown): value is AnalyticsEvent {
  if (!isRecord(value)) return false
  if (!isEventId(value.eventId) || !isProductMetric(value.name) || !isValidDay(value.day)) {
    return false
  }
  if (value.attributionDay !== undefined && !isValidDay(value.attributionDay)) return false
  if (
    value.offset !== undefined &&
    (typeof value.offset !== 'number' ||
      !Number.isInteger(value.offset) ||
      value.offset < 1 ||
      value.offset > 30)
  ) {
    return false
  }
  return true
}

function parseState(raw: unknown, _nowMs: number): AnalyticsState | null {
  if (!isRecord(raw) || raw.version !== ANALYTICS_STATE_VERSION) return null
  const cohort = raw.cohort
  if (
    !isRecord(cohort) ||
    (cohort.firstCompletedDay !== null && !isValidDay(cohort.firstCompletedDay)) ||
    !isValidDay(cohort.windowStartedDay) ||
    typeof cohort.returnVisitSent !== 'boolean' ||
    typeof cohort.returnCompletedSent !== 'boolean'
  ) {
    return null
  }
  let visit: VisitState | null = null
  if (raw.visit !== null) {
    const candidate = raw.visit
    if (
      !isRecord(candidate) ||
      !isFiniteNumber(candidate.startedAt) ||
      !isFiniteNumber(candidate.lastActivityAt) ||
      !isValidDay(candidate.startedDay) ||
      typeof candidate.questionOpenedSent !== 'boolean' ||
      typeof candidate.confirmedNewSessionSent !== 'boolean' ||
      typeof candidate.completedNewSessionSent !== 'boolean'
    ) {
      return null
    }
    visit = {
      startedAt: candidate.startedAt,
      lastActivityAt: candidate.lastActivityAt,
      startedDay: candidate.startedDay,
      questionOpenedSent: candidate.questionOpenedSent,
      confirmedNewSessionSent: candidate.confirmedNewSessionSent,
      completedNewSessionSent: candidate.completedNewSessionSent,
    }
  }
  if (!isRecord(raw.sessions) || !Array.isArray(raw.queue)) return null
  if (!isFiniteNumber(raw.completionsOnDay) || raw.completionsOnDay < 0) return null
  if (raw.completionDay !== null && !isValidDay(raw.completionDay)) return null

  const sessions: Record<string, SessionTrack> = {}
  for (const [sessionId, value] of Object.entries(raw.sessions)) {
    if (typeof sessionId !== 'string' || sessionId === '' || !isRecord(value)) return null
    if (
      !isValidDay(value.confirmedDay) ||
      !isFiniteNumber(value.visitStartedAt) ||
      typeof value.started !== 'boolean' ||
      typeof value.cardsDrawn !== 'boolean' ||
      typeof value.completed !== 'boolean' ||
      (value.aiSelected !== null && typeof value.aiSelected !== 'boolean') ||
      typeof value.aiResultShown !== 'boolean' ||
      typeof value.aiFailure !== 'boolean'
    ) {
      return null
    }
    sessions[sessionId] = {
      confirmedDay: value.confirmedDay,
      visitStartedAt: value.visitStartedAt,
      started: value.started,
      cardsDrawn: value.cardsDrawn,
      completed: value.completed,
      aiSelected: value.aiSelected,
      aiResultShown: value.aiResultShown,
      aiFailure: value.aiFailure,
    }
  }

  const queue: QueuedEvent[] = []
  for (const value of raw.queue) {
    if (
      !isRecord(value) ||
      !isValidEvent(value.event) ||
      !isFiniteNumber(value.queuedAt) ||
      !isFiniteNumber(value.attempts) ||
      value.attempts < 0 ||
      !isFiniteNumber(value.nextAttemptAt)
    ) {
      return null
    }
    queue.push({
      event: value.event,
      queuedAt: value.queuedAt,
      attempts: value.attempts,
      nextAttemptAt: value.nextAttemptAt,
    })
  }

  return {
    version: ANALYTICS_STATE_VERSION,
    cohort: {
      firstCompletedDay: cohort.firstCompletedDay,
      windowStartedDay: cohort.windowStartedDay,
      returnVisitSent: cohort.returnVisitSent,
      returnCompletedSent: cohort.returnCompletedSent,
    },
    visit,
    sessions,
    completionDay: raw.completionDay,
    completionsOnDay: raw.completionsOnDay,
    queue,
  }
}

/** 载入、校验并在每次状态变更前清理过期窗口/访问/队列。 */
function normalizeState(raw: unknown, nowMs: number): AnalyticsState {
  const today = beijingDay(new Date(nowMs))
  const parsed = parseState(raw, nowMs)
  const state = parsed ?? defaultState(today)

  const { cohort } = state
  if (cohort.firstCompletedDay === null) {
    const windowAge = dayDifference(cohort.windowStartedDay, today)
    if (windowAge > ANALYTICS_COHORT_WINDOW_DAYS || windowAge < 0) {
      cohort.windowStartedDay = today
      cohort.returnVisitSent = false
      cohort.returnCompletedSent = false
    }
  } else {
    const cohortAge = dayDifference(cohort.firstCompletedDay, today)
    if (cohortAge > ANALYTICS_COHORT_WINDOW_DAYS || cohortAge < 0) {
      // 到期或时钟回拨：结束旧观测窗口，从新周期重新累计；不补发历史事件。
      cohort.firstCompletedDay = null
      cohort.windowStartedDay = today
      cohort.returnVisitSent = false
      cohort.returnCompletedSent = false
      state.sessions = {}
    }
  }

  for (const [sessionId, track] of Object.entries(state.sessions)) {
    const age = dayDifference(track.confirmedDay, today)
    if (age > 31 || age < -1) delete state.sessions[sessionId]
  }
  const sessionIds = Object.keys(state.sessions)
  while (sessionIds.length > ANALYTICS_MAX_TRACKED_SESSIONS) {
    const oldest = sessionIds.shift()
    if (oldest !== undefined) delete state.sessions[oldest]
  }

  if (state.visit !== null && nowMs - state.visit.lastActivityAt > VISIT_IDLE_MS) {
    state.visit = null
  }

  state.queue = state.queue
    .filter((entry) => entry.queuedAt + ANALYTICS_QUEUE_TTL_MS > nowMs)
    .slice(-ANALYTICS_MAX_QUEUE)
  return state
}

function retryDelayMs(retryAfterSeconds: number | undefined, retryNumber: number): number {
  if (
    retryAfterSeconds !== undefined &&
    Number.isFinite(retryAfterSeconds) &&
    retryAfterSeconds >= 0
  ) {
    return Math.min(Math.max(1, Math.ceil(retryAfterSeconds)) * 1000, ANALYTICS_QUEUE_TTL_MS)
  }
  return Math.min(60_000, 2000 * 2 ** (retryNumber - 1))
}

function isRetryableStatus(status: number): boolean {
  return status === 0 || status === 429 || status >= 500
}

function parseRetryAfter(header: string | null): number | undefined {
  if (header === null) return undefined
  const trimmed = header.trim()
  if (trimmed === '') return undefined
  if (/^\d+$/u.test(trimmed)) {
    const seconds = Number(trimmed)
    return Number.isFinite(seconds) ? seconds : undefined
  }
  const timestamp = Date.parse(trimmed)
  if (!Number.isFinite(timestamp)) return undefined
  return Math.max(0, Math.ceil((timestamp - Date.now()) / 1000))
}

/** 生产传输：同源 fetch、JSON、204 无响应体；网络异常返回 status 0 由队列重试。 */
export function createFetchAnalyticsTransport(
  fetchImpl: typeof fetch = (...args) => fetch(...args),
): AnalyticsTransport {
  return {
    async send(path, body, { keepalive }) {
      try {
        const response = await fetchImpl(path, {
          method: 'POST',
          credentials: 'same-origin',
          keepalive,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
        const retryAfterSeconds = parseRetryAfter(response.headers.get('retry-after'))
        return retryAfterSeconds === undefined
          ? { status: response.status }
          : { status: response.status, retryAfterSeconds }
      } catch {
        return { status: 0 }
      }
    },
  }
}

export class AnalyticsService {
  private readonly store: ProductKeyValueStore
  private readonly transport: AnalyticsTransport
  private readonly now: () => number
  private readonly randomId: () => string
  private enabled = false
  private generation = 0
  private flushing: Promise<void> | null = null
  private flushRequested = false
  private retryTimer: ReturnType<typeof setTimeout> | null = null

  constructor(options: AnalyticsServiceOptions) {
    this.store = options.store
    this.transport = options.transport
    this.now = options.now ?? (() => Date.now())
    this.randomId = options.randomId ?? (() => globalThis.crypto.randomUUID())
  }

  get isEnabled(): boolean {
    return this.enabled
  }

  /** 用户允许后开启；只对当前可见页面调用（由 runtime 负责可见性）。 */
  start(): void {
    if (this.enabled) {
      void this.observeActivity()
      return
    }
    this.generation += 1
    this.enabled = true
    this.clearRetryTimer()
    void this.observeActivity()
    void this.flush()
  }

  /** 拒绝或撤回同意：立即停止发送并删除本地全部行为状态与待发队列。 */
  stop(): void {
    this.generation += 1
    this.enabled = false
    this.flushing = null
    this.flushRequested = false
    this.clearRetryTimer()
    void this.store
      .transact(async (tx) => {
        await tx.delete(ANALYTICS_STATE_KEY)
      })
      .catch(() => undefined)
  }

  private isCurrent(generation: number): boolean {
    return this.enabled && generation === this.generation
  }

  private clearRetryTimer(): void {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer)
      this.retryTimer = null
    }
  }

  private scheduleRetry(atMs: number, generation: number): void {
    this.clearRetryTimer()
    const delay = Math.max(0, atMs - this.now())
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      if (this.isCurrent(generation)) void this.flush()
    }, delay)
  }

  private async mutate<T>(
    work: (state: AnalyticsState, ctx: MutateContext) => T,
    fallback: T,
  ): Promise<T> {
    if (!this.enabled) return fallback
    const generation = this.generation
    let shouldFlush = false
    let value: T
    try {
      value = await this.store.transact(async (tx) => {
        const nowMs = this.now()
        const today = beijingDay(new Date(nowMs))
        const state = normalizeState(await tx.get(ANALYTICS_STATE_KEY), nowMs)
        // 读取期间若同意已撤回/实例已重启，不再写入旧状态。
        if (!this.isCurrent(generation)) return fallback
        const ctx: MutateContext = {
          nowMs,
          today,
          emit: (fields) => {
            const event: AnalyticsEvent = { eventId: this.randomId(), ...fields }
            state.queue.push({ event, queuedAt: nowMs, attempts: 0, nextAttemptAt: 0 })
            while (state.queue.length > ANALYTICS_MAX_QUEUE) state.queue.shift()
            shouldFlush = true
          },
        }
        const result = work(state, ctx)
        await tx.set(ANALYTICS_STATE_KEY, state)
        return result
      })
    } catch {
      // IndexedDB 不可用或被禁用时静默放弃统计，绝不影响牌局流程。
      return fallback
    }
    if (shouldFlush && this.isCurrent(generation)) void this.flush()
    return value
  }

  private ensureActiveVisit(state: AnalyticsState, ctx: MutateContext): VisitState {
    const existing = state.visit
    if (existing !== null && ctx.nowMs - existing.lastActivityAt <= VISIT_IDLE_MS) {
      existing.lastActivityAt = ctx.nowMs
      return existing
    }
    const visit: VisitState = {
      startedAt: ctx.nowMs,
      lastActivityAt: ctx.nowMs,
      startedDay: ctx.today,
      questionOpenedSent: false,
      confirmedNewSessionSent: false,
      completedNewSessionSent: false,
    }
    state.visit = visit
    ctx.emit(eventFields('visit_started', ctx.today))
    const cohortDay = state.cohort.firstCompletedDay
    if (cohortDay !== null && !state.cohort.returnVisitSent) {
      const offset = dayDifference(cohortDay, ctx.today)
      if (offset >= 1 && offset <= 30) {
        ctx.emit(eventFields('first_return_visit', cohortDay, { offset }))
        state.cohort.returnVisitSent = true
      }
    }
    return visit
  }

  // ===== 访问与提问 =====

  /** 可见访问或页面交互；30 分钟内复用同一访问，刷新不产生新访问。 */
  observeActivity(): Promise<void> {
    return this.mutate((state, ctx) => {
      this.ensureActiveVisit(state, ctx)
    }, undefined)
  }

  /** 成功进入提问页（仅当次访问第一次）。 */
  questionOpened(): Promise<void> {
    return this.mutate((state, ctx) => {
      const visit = this.ensureActiveVisit(state, ctx)
      if (!visit.questionOpenedSent) {
        ctx.emit(eventFields('question_opened', visit.startedDay))
        visit.questionOpenedSent = true
      }
    }, undefined)
  }

  /** 允许后成功确认并保存了一局新牌。 */
  sessionConfirmed(sessionId: string, aiSelected: boolean): Promise<void> {
    if (sessionId === '') return Promise.resolve()
    return this.mutate((state, ctx) => {
      const visit = this.ensureActiveVisit(state, ctx)
      state.sessions[sessionId] = {
        confirmedDay: ctx.today,
        visitStartedAt: visit.startedAt,
        started: false,
        cardsDrawn: false,
        completed: false,
        aiSelected,
        aiResultShown: false,
        aiFailure: false,
      }
      const ids = Object.keys(state.sessions)
      while (ids.length > ANALYTICS_MAX_TRACKED_SESSIONS) {
        const oldest = ids.shift()
        if (oldest !== undefined) delete state.sessions[oldest]
      }
      ctx.emit(eventFields('question_confirmed', ctx.today, { attributionDay: ctx.today }))
      if (!visit.confirmedNewSessionSent) {
        ctx.emit(eventFields('visit_confirmed_new_session', visit.startedDay))
        visit.confirmedNewSessionSent = true
      }
    }, undefined)
  }

  /** 成功进入阅读页（仅已 track 的新局第一次）。 */
  readingStarted(sessionId: string): Promise<void> {
    return this.mutate((state, ctx) => {
      const track = state.sessions[sessionId]
      if (track === undefined || track.started) return
      track.started = true
      ctx.emit(
        eventFields('reading_started', ctx.today, { attributionDay: track.confirmedDay }),
      )
    }, undefined)
  }

  /**
   * 由 store 变化驱动的抽牌/完成里程碑；只处理允许后确认并仍在本地的局。
   * 恢复旧局、已完成后刷新都不会补发或重复发送。
   */
  syncSession(snapshot: SessionSyncSnapshot): Promise<void> {
    return this.mutate((state, ctx) => {
      const track = state.sessions[snapshot.sessionId]
      if (track === undefined) return
      if (snapshot.drawnCount >= 3 && !track.cardsDrawn) {
        track.cardsDrawn = true
        ctx.emit(
          eventFields('cards_drawn', ctx.today, { attributionDay: track.confirmedDay }),
        )
      }
      if (!snapshot.completed || track.completed) return
      track.completed = true
      track.aiSelected = snapshot.aiSelected
      ctx.emit(
        eventFields('reading_completed', ctx.today, { attributionDay: track.confirmedDay }),
      )
      if (track.aiSelected) {
        ctx.emit(eventFields('ai_selected', ctx.today, { attributionDay: track.confirmedDay }))
      }

      if (state.cohort.firstCompletedDay === null) {
        state.cohort.firstCompletedDay = ctx.today
        state.cohort.windowStartedDay = ctx.today
        state.cohort.returnVisitSent = false
        state.cohort.returnCompletedSent = false
        ctx.emit(eventFields('first_completed', ctx.today))
      }

      if (state.completionDay === ctx.today) {
        state.completionsOnDay += 1
      } else {
        state.completionDay = ctx.today
        state.completionsOnDay = 1
      }
      if (state.completionsOnDay > 1) {
        ctx.emit(eventFields('same_day_extra_completed', ctx.today))
      }

      const cohortDay = state.cohort.firstCompletedDay
      if (cohortDay !== null && !state.cohort.returnCompletedSent) {
        const offset = dayDifference(cohortDay, ctx.today)
        // 必须是在首次完成日之后新发起并完成的局；跨日确认的旧访问局也算新局。
        if (offset >= 1 && offset <= 30 && track.confirmedDay > cohortDay) {
          ctx.emit(eventFields('first_return_completed', cohortDay, { offset }))
          state.cohort.returnCompletedSent = true
        }
      }

      const visit = state.visit
      if (
        visit !== null &&
        ctx.nowMs - visit.lastActivityAt <= VISIT_IDLE_MS &&
        visit.startedAt === track.visitStartedAt &&
        !visit.completedNewSessionSent
      ) {
        ctx.emit(eventFields('visit_completed_new_session', visit.startedDay))
        visit.completedNewSessionSent = true
      }
    }, undefined)
  }

  /** AI 新鲜解读正文首次完整显示（缓存恢复不触发）。 */
  aiResultShown(sessionId: string): Promise<void> {
    return this.mutate((state, ctx) => {
      const track = state.sessions[sessionId]
      if (track === undefined || !track.completed || track.aiResultShown) return
      track.aiResultShown = true
      ctx.emit(eventFields('ai_result_shown', ctx.today, { attributionDay: track.confirmedDay }))
    }, undefined)
  }

  /** AI 技术失败首次出现（安全阻断、主动中断、本地保存故障、离线不算）。 */
  aiFailure(sessionId: string): Promise<void> {
    return this.mutate((state, ctx) => {
      const track = state.sessions[sessionId]
      if (track === undefined || !track.completed || track.aiFailure) return
      track.aiFailure = true
      ctx.emit(
        eventFields('ai_technical_failure', ctx.today, { attributionDay: track.confirmedDay }),
      )
    }, undefined)
  }

  /** 换题或清局时删除该局 track；已经入队的里程碑仍按事件凭据独立送达。 */
  forgetSession(sessionId: string): Promise<void> {
    return this.mutate((state) => {
      delete state.sessions[sessionId]
    }, undefined)
  }

  /** 立即刷新待发队列；页面隐藏/离开时使用 keepalive。 */
  flush(options: { keepalive?: boolean } = {}): Promise<void> {
    if (!this.enabled) return Promise.resolve()
    if (this.flushing !== null) {
      // 已有一轮刷新在途时记下请求，结束后补跑，避免新入队事件卡住。
      this.flushRequested = true
      return this.flushing
    }
    const generation = this.generation
    const run: Promise<void> = this.doFlush(options.keepalive === true, generation)
      .catch(() => undefined)
      .finally(() => {
        if (this.flushing === run) this.flushing = null
        if (this.flushRequested && this.enabled) {
          this.flushRequested = false
          void this.flush()
        }
      })
    this.flushing = run
    return run
  }

  private async doFlush(keepalive: boolean, generation: number): Promise<void> {
    while (this.isCurrent(generation)) {
      const nowMs = this.now()
      const dueInfo: { nextDueAt: number | null } = { nextDueAt: null }
      let batch: QueuedEvent[] = []
      try {
        batch = await this.store.transact(async (tx) => {
          const state = normalizeState(await tx.get(ANALYTICS_STATE_KEY), nowMs)
          const future = state.queue
            .filter((entry) => entry.nextAttemptAt > nowMs)
            .map((entry) => entry.nextAttemptAt)
          dueInfo.nextDueAt = future.length > 0 ? Math.min(...future) : null
          return state.queue
            .filter((entry) => entry.nextAttemptAt <= nowMs)
            .slice(0, ANALYTICS_EVENTS_MAX)
        })
      } catch {
        return
      }
      if (!this.isCurrent(generation)) return
      if (batch.length === 0) {
        if (dueInfo.nextDueAt !== null) this.scheduleRetry(dueInfo.nextDueAt, generation)
        return
      }

      let result: AnalyticsTransportResult
      try {
        result = await this.transport.send(
          ANALYTICS_ENDPOINT,
          { v: 1, events: batch.map((entry) => entry.event) },
          { keepalive },
        )
      } catch {
        result = { status: 0 }
      }
      if (!this.isCurrent(generation)) return

      const appliedAt = this.now()
      const retryInfo: { failed: boolean; earliestRetryAt: number | null } = {
        failed: false,
        earliestRetryAt: null,
      }
      try {
        await this.store.transact(async (tx) => {
          const state = normalizeState(await tx.get(ANALYTICS_STATE_KEY), appliedAt)
          const ids = new Set(batch.map((entry) => entry.event.eventId))
          if (result.status === 204 || result.status === 200) {
            state.queue = state.queue.filter((entry) => !ids.has(entry.event.eventId))
          } else if (isRetryableStatus(result.status)) {
            const remaining: QueuedEvent[] = []
            for (const entry of state.queue) {
              if (!ids.has(entry.event.eventId)) {
                remaining.push(entry)
                continue
              }
              const attempts = entry.attempts + 1
              if (attempts > ANALYTICS_MAX_RETRIES) continue
              const nextAttemptAt = appliedAt + retryDelayMs(result.retryAfterSeconds, attempts)
              remaining.push({ ...entry, attempts, nextAttemptAt })
              retryInfo.earliestRetryAt =
                retryInfo.earliestRetryAt === null
                  ? nextAttemptAt
                  : Math.min(retryInfo.earliestRetryAt, nextAttemptAt)
            }
            state.queue = remaining
            retryInfo.failed = true
          } else {
            // 400/403/409/413/415 等不可恢复拒绝：丢弃本批，避免无限重试。
            state.queue = state.queue.filter((entry) => !ids.has(entry.event.eventId))
          }
          await tx.set(ANALYTICS_STATE_KEY, state)
        })
      } catch {
        return
      }
      if (!this.isCurrent(generation)) return
      if (retryInfo.failed) {
        if (retryInfo.earliestRetryAt !== null) {
          this.scheduleRetry(retryInfo.earliestRetryAt, generation)
        }
        return
      }
    }
  }
}

export function createAnalyticsService(options: AnalyticsServiceOptions): AnalyticsService {
  return new AnalyticsService(options)
}
