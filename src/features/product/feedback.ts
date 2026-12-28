/**
 * 站内解读反馈：第一版只做基础评价（点击即提交）与 24 小时内一次性原因补充。
 *
 * - 反馈独立于行为统计：拒绝统计仍可主动评价，二者不共享标识。
 * - 每个 sessionId 对应一个随机 v4 feedbackId；首次失败保留选择并复用同一 ID，
 *   防止"服务端已收到但响应丢失"的重试被重复计数。
 * - 评分不可改；原因只能成功提交一次（服务端幂等/冲突由 Worker 裁决）。
 * - 基础评价与原因都不包含自由文本；补充失败不撤销基础评价。
 * - IndexedDB 不可用时降级为页面内存草稿，仍可主动提交并提示刷新后可能无法记住。
 */
import {
  FEEDBACK_REASONS_MAX,
  FEEDBACK_REASONS_WINDOW_MS,
  feedbackPromptVersion,
  isEventId,
  isFeedbackRating,
  isFeedbackReason,
  normalizeReasons,
  reasonsForRating,
  type FeedbackPromptVersion,
  type FeedbackRating,
  type FeedbackReason,
} from '../../shared/product/contract'
import type { ProductKeyValueStore } from './store'
import { MemoryProductStore } from './memory-store'

export const FEEDBACK_ENDPOINT = '/api/v1/feedback'
export const FEEDBACK_KEY_PREFIX = 'feedback:'

export interface FeedbackTransportResult {
  readonly status: number
}

export interface FeedbackTransport {
  send(path: string, body: unknown): Promise<FeedbackTransportResult>
}

export interface FeedbackServiceOptions {
  readonly store: ProductKeyValueStore
  readonly transport: FeedbackTransport
  readonly now?: () => number
  readonly randomId?: () => string
}

export interface FeedbackSnapshot {
  readonly feedbackId: string
  readonly sessionId: string
  readonly promptVersion: FeedbackPromptVersion
  readonly rating: FeedbackRating
  readonly rated: boolean
  readonly ratedAt: number | null
  readonly reasons: readonly FeedbackReason[]
  readonly reasonsSubmitted: boolean
  readonly reasonsClosed: boolean
  readonly createdAt: number
  /** true 表示持久化不可用，本页内存仍可提交但刷新后可能无法记住状态。 */
  readonly memoryOnly: boolean
}

interface StoredFeedbackDraft {
  readonly version: 1
  readonly feedbackId: string
  readonly sessionId: string
  readonly promptVersion: FeedbackPromptVersion
  readonly rating: FeedbackRating
  readonly rated: boolean
  readonly ratedAt: number | null
  readonly reasons: FeedbackReason[]
  readonly reasonsSubmitted: boolean
  readonly reasonsClosed: boolean
  readonly createdAt: number
}

export type FeedbackOutcome =
  | 'rated'
  | 'submitted'
  | 'retry'
  | 'expired'
  | 'failed'

export interface FeedbackResult {
  readonly outcome: FeedbackOutcome
  readonly snapshot: FeedbackSnapshot | null
}

function storageKey(sessionId: string): string {
  return `${FEEDBACK_KEY_PREFIX}${sessionId}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isStoredDraft(value: unknown, sessionId: string): value is StoredFeedbackDraft {
  if (!isRecord(value)) return false
  if (value.version !== 1 || value.sessionId !== sessionId) return false
  if (!isEventId(value.feedbackId)) return false
  if (!feedbackPromptVersion(value.promptVersion as string)) return false
  if (!isFeedbackRating(value.rating)) return false
  if (typeof value.rated !== 'boolean') return false
  if (value.ratedAt !== null && (typeof value.ratedAt !== 'number' || !Number.isFinite(value.ratedAt))) {
    return false
  }
  if (!Array.isArray(value.reasons) || value.reasons.some((reason) => !isFeedbackReason(reason))) {
    return false
  }
  if (typeof value.reasonsSubmitted !== 'boolean' || typeof value.reasonsClosed !== 'boolean') {
    return false
  }
  return typeof value.createdAt === 'number' && Number.isFinite(value.createdAt)
}

function parseRetryAfter(header: string | null): number | undefined {
  if (header === null) return undefined
  const trimmed = header.trim()
  if (trimmed === '') return undefined
  if (/^\d+$/u.test(trimmed)) return Number(trimmed)
  const timestamp = Date.parse(trimmed)
  if (!Number.isFinite(timestamp)) return undefined
  return Math.max(0, Math.ceil((timestamp - Date.now()) / 1000))
}

/** 生产反馈传输：同源、JSON、不缓存响应；网络异常返回 status 0。 */
export function createFetchFeedbackTransport(
  fetchImpl: typeof fetch = (...args) => fetch(...args),
): FeedbackTransport {
  return {
    async send(path, body) {
      try {
        const response = await fetchImpl(path, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
        return { status: response.status }
      } catch {
        return { status: 0 }
      }
    },
  }
}

export function canSubmitReasons(snapshot: FeedbackSnapshot | null, nowMs: number): boolean {
  return (
    snapshot !== null &&
    snapshot.rated &&
    !snapshot.reasonsSubmitted &&
    !snapshot.reasonsClosed &&
    snapshot.ratedAt !== null &&
    nowMs - snapshot.ratedAt <= FEEDBACK_REASONS_WINDOW_MS
  )
}

function toSnapshot(draft: StoredFeedbackDraft, memoryOnly: boolean): FeedbackSnapshot {
  return {
    feedbackId: draft.feedbackId,
    sessionId: draft.sessionId,
    promptVersion: draft.promptVersion,
    rating: draft.rating,
    rated: draft.rated,
    ratedAt: draft.ratedAt,
    reasons: [...draft.reasons],
    reasonsSubmitted: draft.reasonsSubmitted,
    reasonsClosed: draft.reasonsClosed,
    createdAt: draft.createdAt,
    memoryOnly,
  }
}

function isTransientStatus(status: number): boolean {
  return status === 0 || status === 429 || status >= 500
}

export class FeedbackService {
  private readonly store: ProductKeyValueStore
  private readonly transport: FeedbackTransport
  private readonly now: () => number
  private readonly randomId: () => string
  private readonly memoryFallback = new MemoryProductStore()
  private readonly cache = new Map<string, StoredFeedbackDraft>()
  private readonly memoryOnlySessions = new Set<string>()

  constructor(options: FeedbackServiceOptions) {
    this.store = options.store
    this.transport = options.transport
    this.now = options.now ?? (() => Date.now())
    this.randomId = options.randomId ?? (() => globalThis.crypto.randomUUID())
  }

  private snapshot(sessionId: string, draft: StoredFeedbackDraft): FeedbackSnapshot {
    return toSnapshot(draft, this.memoryOnlySessions.has(sessionId))
  }

  private async readStored(sessionId: string): Promise<StoredFeedbackDraft | null> {
    try {
      const raw = await this.store.transact((tx) => tx.get<unknown>(storageKey(sessionId)))
      if (!isStoredDraft(raw, sessionId)) return null
      return {
        ...raw,
        reasons: [...raw.reasons],
        promptVersion: feedbackPromptVersion(raw.promptVersion) ?? raw.promptVersion,
      }
    } catch {
      return null
    }
  }

  private async persist(sessionId: string, draft: StoredFeedbackDraft): Promise<void> {
    this.cache.set(sessionId, draft)
    try {
      await this.store.transact(async (tx) => {
        await tx.set(storageKey(sessionId), draft)
      })
      this.memoryOnlySessions.delete(sessionId)
    } catch {
      // 本次会话内以内存草稿继续，仍允许主动提交；UI 会提示刷新后可能无法记住。
      this.memoryOnlySessions.add(sessionId)
      try {
        await this.memoryFallback.transact(async (tx) => {
          await tx.set(storageKey(sessionId), draft)
        })
      } catch {
        // 内存降级也不会失败，因为 cache 已保存草稿。
      }
    }
  }

  /** 载入某局已保存的反馈状态；无或损坏返回 null。 */
  async load(sessionId: string): Promise<FeedbackSnapshot | null> {
    const cached = this.cache.get(sessionId)
    if (cached !== undefined) return this.snapshot(sessionId, cached)
    const stored = await this.readStored(sessionId)
    if (stored === null) return null
    this.cache.set(sessionId, stored)
    return this.snapshot(sessionId, stored)
  }

  /** 基础评价：点击即提交；失败保留同一凭据与选择以便重试。 */
  async submitRating(
    sessionId: string,
    rating: FeedbackRating,
    promptVersion: string,
  ): Promise<FeedbackResult> {
    const version = feedbackPromptVersion(promptVersion)
    if (sessionId === '' || version === null || !isFeedbackRating(rating)) {
      return { outcome: 'failed', snapshot: this.cache.has(sessionId) ? this.snapshot(sessionId, this.cache.get(sessionId)!) : null }
    }

    let draft = this.cache.get(sessionId) ?? (await this.readStored(sessionId))
    if (draft !== undefined && draft !== null) {
      if (draft.rated) {
        // 已确认的基础评价不可更改；再次点击直接回到已完成状态。
        this.cache.set(sessionId, draft)
        return { outcome: 'rated', snapshot: this.snapshot(sessionId, draft) }
      }
      if (draft.rating !== rating || draft.promptVersion !== version) {
        // 首次尝试尚未确认时也保留原选择与凭据，避免同一局产生第二条基础评价。
        this.cache.set(sessionId, draft)
        return { outcome: 'failed', snapshot: this.snapshot(sessionId, draft) }
      }
    } else {
      draft = {
        version: 1,
        feedbackId: this.randomId(),
        sessionId,
        promptVersion: version,
        rating,
        rated: false,
        ratedAt: null,
        reasons: [],
        reasonsSubmitted: false,
        reasonsClosed: false,
        createdAt: this.now(),
      }
    }

    const pending = draft
    this.cache.set(sessionId, pending)
    await this.persist(sessionId, pending)

    let response: FeedbackTransportResult
    try {
      response = await this.transport.send(FEEDBACK_ENDPOINT, {
        v: 1,
        action: 'rate',
        feedbackId: pending.feedbackId,
        rating: pending.rating,
        promptVersion: pending.promptVersion,
      })
    } catch {
      response = { status: 0 }
    }

    if (response.status === 204 || response.status === 200) {
      const confirmed: StoredFeedbackDraft = {
        ...pending,
        rated: true,
        ratedAt: this.now(),
        reasonsSubmitted: false,
        reasonsClosed: false,
      }
      await this.persist(sessionId, confirmed)
      return { outcome: 'rated', snapshot: this.snapshot(sessionId, confirmed) }
    }
    return isTransientStatus(response.status)
      ? { outcome: 'retry', snapshot: this.snapshot(sessionId, pending) }
      : { outcome: 'failed', snapshot: this.snapshot(sessionId, pending) }
  }

  /**
   * 24 小时内补充原因：成功/已提交/过期/冲突都不会撤销基础评价。
   * 失败时保留本地选择，UI 可再次点击提交同一组标签。
   */
  async submitReasons(
    sessionId: string,
    reasons: readonly FeedbackReason[],
  ): Promise<FeedbackResult> {
    const draft = this.cache.get(sessionId) ?? (await this.readStored(sessionId))
    if (draft === undefined || draft === null || !draft.rated) {
      return { outcome: 'failed', snapshot: draft ? this.snapshot(sessionId, draft) : null }
    }
    this.cache.set(sessionId, draft)

    const allowed = reasonsForRating(draft.rating)
    const unique = [...new Set(reasons)]
    if (
      unique.length === 0 ||
      unique.length > FEEDBACK_REASONS_MAX ||
      unique.some((reason) => !allowed.includes(reason))
    ) {
      return { outcome: 'failed', snapshot: this.snapshot(sessionId, draft) }
    }
    if (draft.reasonsSubmitted) {
      return { outcome: 'submitted', snapshot: this.snapshot(sessionId, draft) }
    }
    if (draft.reasonsClosed) {
      return { outcome: 'expired', snapshot: this.snapshot(sessionId, draft) }
    }
    const nowMs = this.now()
    if (draft.ratedAt !== null && nowMs - draft.ratedAt > FEEDBACK_REASONS_WINDOW_MS) {
      const closed: StoredFeedbackDraft = { ...draft, reasonsClosed: true }
      await this.persist(sessionId, closed)
      return { outcome: 'expired', snapshot: this.snapshot(sessionId, closed) }
    }

    const normalized = normalizeReasons(unique)
    let response: FeedbackTransportResult
    try {
      response = await this.transport.send(FEEDBACK_ENDPOINT, {
        v: 1,
        action: 'reasons',
        feedbackId: draft.feedbackId,
        reasons: normalized,
      })
    } catch {
      response = { status: 0 }
    }

    if (response.status === 204 || response.status === 200) {
      const saved: StoredFeedbackDraft = {
        ...draft,
        reasons: [...normalized],
        reasonsSubmitted: true,
      }
      await this.persist(sessionId, saved)
      return { outcome: 'submitted', snapshot: this.snapshot(sessionId, saved) }
    }
    if (response.status === 410 || response.status === 409) {
      // 410：超过 24 小时或凭据未知；409：该凭据已保存过另一组原因（如同设备另一标签页）。
      const closed: StoredFeedbackDraft = { ...draft, reasonsClosed: true }
      await this.persist(sessionId, closed)
      return { outcome: 'expired', snapshot: this.snapshot(sessionId, closed) }
    }
    return isTransientStatus(response.status)
      ? { outcome: 'retry', snapshot: this.snapshot(sessionId, draft) }
      : { outcome: 'failed', snapshot: this.snapshot(sessionId, draft) }
  }

  /** 换题、清局或新局替换时清除该局本机反馈草稿。 */
  async clear(sessionId: string): Promise<void> {
    this.cache.delete(sessionId)
    this.memoryOnlySessions.delete(sessionId)
    try {
      await this.memoryFallback.transact(async (tx) => {
        await tx.delete(storageKey(sessionId))
      })
    } catch {
      // ignore
    }
    try {
      await this.store.transact(async (tx) => {
        await tx.delete(storageKey(sessionId))
      })
    } catch {
      // 持久化不可用时本页缓存已清除。
    }
  }
}

export function createFeedbackService(options: FeedbackServiceOptions): FeedbackService {
  return new FeedbackService(options)
}

export { parseRetryAfter }
