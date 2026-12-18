import { defineStore } from 'pinia'
import { computed, ref, shallowRef } from 'vue'
import {
  recoverReadingSession,
  TAROT_ENGINE_VERSION,
  type CardId,
  type ReadingResult,
  type ReadingSession,
  type ReadingSessionValidationContext,
} from '@/domain/tarot'
import {
  TAROT_CARD_DEFINITIONS,
  TAROT_CONTENT_VERSION,
  TAROT_DISCLAIMER,
  TAROT_SCHEMA_VERSION,
  THREE_CARD_SPREAD,
} from '@/content/tarot'
import {
  createDefaultActiveSessionRepository,
  InvalidActiveSessionSnapshotError,
  type ActiveSessionRepository,
} from '@/adapters/storage/active-session'
import { COPY } from '@/content/copy'
import {
  createDefaultAiReadingCacheRepository,
  type AiReadingCacheRepository,
} from '@/features/reading/ai-reading-cache'

export type ResourceAvailabilityStatus = 'unknown' | 'ready' | 'degraded'

export interface ResourceAvailabilitySummary {
  readonly status: ResourceAvailabilityStatus
  readonly failedCardIds: readonly CardId[]
}

export type ReadingRecoveryStatus =
  | 'idle'
  | 'empty'
  | 'restored'
  | 'invalid-cleared'
  | 'version-outdated'
  | 'interpretation-pending'
  | 'storage-failed'

export interface ReadingStoreDependencies {
  readonly repository: ActiveSessionRepository
  readonly aiCache?: AiReadingCacheRepository
  readonly now?: () => string
}

export interface RestoreActiveSessionOptions {
  readonly interpret?: (session: ReadingSession) => ReadingResult
}

export interface ReplaceSessionOptions {
  readonly confirmed?: boolean
}

export type ReadingSessionReplacementErrorCode = 'CONFIRMATION_REQUIRED'

export class ReadingSessionReplacementError extends Error {
  readonly code: ReadingSessionReplacementErrorCode

  constructor(message = '替换活动牌局需要明确确认') {
    super(message)
    this.name = 'ReadingSessionReplacementError'
    this.code = 'CONFIRMATION_REQUIRED'
  }
}

const DEFAULT_CONTEXT: ReadingSessionValidationContext = {
  cardIds: TAROT_CARD_DEFINITIONS.map((card) => card.id),
  spread: THREE_CARD_SPREAD,
  schemaVersion: TAROT_SCHEMA_VERSION,
  contentVersion: TAROT_CONTENT_VERSION,
  engineVersion: TAROT_ENGINE_VERSION,
  disclaimer: TAROT_DISCLAIMER,
}

function defaultResourceAvailability(): ResourceAvailabilitySummary {
  return { status: 'unknown', failedCardIds: [] }
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback
}

export const useReadingStore = defineStore('reading', () => {
  const session = shallowRef<ReadingSession | null>(null)
  const resourceAvailability = ref<ResourceAvailabilitySummary>(
    defaultResourceAvailability(),
  )
  const recoveryStatus = ref<ReadingRecoveryStatus>('idle')
  const recoveryMessage = ref<string | null>(null)

  let configuredRepository: ActiveSessionRepository | undefined
  let configuredAiCache: AiReadingCacheRepository | undefined
  let configuredNow: () => string = () => new Date().toISOString()
  const noopAiCache: AiReadingCacheRepository = {
    load: () => null,
    save: () => {},
    clear: () => {},
  }

  function aiCache(): AiReadingCacheRepository {
    if (configuredAiCache) return configuredAiCache
    // 单测注入自定义牌局仓储且未注入 AI 缓存时，不触碰真实浏览器存储。
    if (configuredRepository) return noopAiCache
    configuredAiCache = createDefaultAiReadingCacheRepository()
    return configuredAiCache
  }

  function repository(): ActiveSessionRepository {
    if (!configuredRepository) {
      configuredRepository = createDefaultActiveSessionRepository(DEFAULT_CONTEXT)
    }
    return configuredRepository
  }

  function setStorageFailure(error: unknown): void {
    recoveryStatus.value = 'storage-failed'
    recoveryMessage.value = errorMessage(error, COPY.errors.storageUnavailable)
  }

  function resetResourceAvailability(): void {
    resourceAvailability.value = defaultResourceAvailability()
  }

  function configureDependencies(dependencies: ReadingStoreDependencies): void {
    configuredRepository = dependencies.repository
    configuredAiCache = dependencies.aiCache
    configuredNow = dependencies.now ?? (() => new Date().toISOString())
  }

  function persistChange(change: () => void, clearCache: boolean): void {
    const current = session.value
    try {
      const previous = clearCache && current?.phase === 'completed' ? aiCache().load(current) : null
      if (clearCache) aiCache().clear()
      try {
        change()
      } catch (error) {
        // 活动快照仍然有效；恢复安全阻断、结果或防重标记，避免刷新后再次发送。
        if (current && previous) aiCache().save(current, previous)
        throw error
      }
    } catch (error) {
      setStorageFailure(error)
      throw error
    }
  }

  function commitSession(nextSession: ReadingSession): void {
    const current = session.value
    const clearCache = current !== null &&
      (current.sessionId !== nextSession.sessionId ||
        current.result !== nextSession.result ||
        nextSession.phase !== 'completed')
    persistChange(() => repository().save(nextSession), clearCache)

    session.value = nextSession
    recoveryStatus.value = 'idle'
    recoveryMessage.value = null
  }

  function persistCurrentSession(): void {
    if (!session.value) return

    try {
      repository().save(session.value)
    } catch (error) {
      setStorageFailure(error)
      throw error
    }
  }

  function restoreActiveSession(
    options: RestoreActiveSessionOptions = {},
  ): ReadingSession | null {
    let loadedSession: ReadingSession | null
    try {
      loadedSession = repository().load()
    } catch (error) {
      if (error instanceof InvalidActiveSessionSnapshotError) {
        session.value = null
        resetResourceAvailability()
        if (error.reason === 'invalid-version') {
          recoveryStatus.value = 'version-outdated'
          recoveryMessage.value = COPY.errors.versionOutdated
        } else {
          recoveryStatus.value = 'invalid-cleared'
          recoveryMessage.value = COPY.errors.snapshotCorrupted
        }
        return null
      }

      setStorageFailure(error)
      return session.value
    }

    if (!loadedSession) {
      session.value = null
      resetResourceAvailability()
      recoveryStatus.value = 'empty'
      recoveryMessage.value = null
      return null
    }

    const recovered = recoverReadingSession(loadedSession, {
      now: configuredNow,
      interpret: options.interpret,
    })

    if (recovered.changed) {
      try {
        repository().save(recovered.session)
      } catch (error) {
        setStorageFailure(error)
        return session.value
      }
    }

    session.value = recovered.session
    resetResourceAvailability()

    if (recovered.interpretationPending) {
      recoveryStatus.value = 'interpretation-pending'
      recoveryMessage.value = COPY.errors.interpretationPending
    } else {
      recoveryStatus.value = 'restored'
      recoveryMessage.value = null
    }

    return session.value
  }

  function replaceSession(
    nextSession: ReadingSession,
    options: ReplaceSessionOptions = {},
  ): void {
    if (options.confirmed !== true) {
      throw new ReadingSessionReplacementError()
    }

    commitSession(nextSession)
    resetResourceAvailability()
  }

  function clearActiveSession(): void {
    persistChange(() => repository().clear(), true)

    session.value = null
    resetResourceAvailability()
    recoveryStatus.value = 'idle'
    recoveryMessage.value = null
  }

  function setResourceAvailability(
    summary: ResourceAvailabilitySummary,
  ): void {
    resourceAvailability.value = {
      status: summary.status,
      failedCardIds: [...summary.failedCardIds],
    }
  }

  const currentSession = computed(() => session.value)
  const currentPhase = computed(() => session.value?.phase ?? null)
  const hasActiveSession = computed(() => session.value !== null)
  const deckOrder = computed(() => session.value?.deckOrder ?? [])
  const cutIndex = computed(() => session.value?.cutIndex ?? null)
  const drawnCards = computed(() => session.value?.drawnCards ?? [])
  const revealedPositionIds = computed(
    () => session.value?.revealedPositionIds ?? [],
  )
  const currentResult = computed(() => session.value?.result ?? null)
  const schemaVersion = computed(() => session.value?.schemaVersion ?? null)
  const contentVersion = computed(() => session.value?.contentVersion ?? null)
  const engineVersion = computed(() => session.value?.engineVersion ?? null)
  const isCompleted = computed(() => session.value?.phase === 'completed')

  return {
    session,
    resourceAvailability,
    recoveryStatus,
    recoveryMessage,
    currentSession,
    currentPhase,
    hasActiveSession,
    deckOrder,
    cutIndex,
    drawnCards,
    revealedPositionIds,
    currentResult,
    schemaVersion,
    contentVersion,
    engineVersion,
    isCompleted,
    configureDependencies,
    commitSession,
    persistCurrentSession,
    restoreActiveSession,
    replaceSession,
    clearActiveSession,
    setResourceAvailability,
  }
})
