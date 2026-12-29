import { createDefaultActiveSessionRepository } from '@/adapters/storage/active-session'
import { createDefaultAiReadingCacheRepository } from './ai-reading-cache'
import {
  TAROT_CARD_DEFINITIONS,
  TAROT_CONTENT_VERSION,
  TAROT_DISCLAIMER,
  TAROT_SCHEMA_VERSION,
  THREE_CARD_SPREAD,
} from '@/content/tarot'
import {
  TAROT_ENGINE_VERSION,
  type ReadingSessionValidationContext,
} from '@/domain/tarot'
import type { ReadingStoreDependencies } from '@/stores/reading'

export const READING_BOOTSTRAP_CONTEXT: ReadingSessionValidationContext = {
  cardIds: TAROT_CARD_DEFINITIONS.map((card) => card.id),
  spread: THREE_CARD_SPREAD,
  schemaVersion: TAROT_SCHEMA_VERSION,
  contentVersion: TAROT_CONTENT_VERSION,
  engineVersion: TAROT_ENGINE_VERSION,
  disclaimer: TAROT_DISCLAIMER,
}

export interface ReadingBootstrapTarget {
  configureDependencies(dependencies: ReadingStoreDependencies): void
  restoreActiveSession(): void
}

export function configureReadingStore(target: Pick<ReadingBootstrapTarget, 'configureDependencies'>): void {
  target.configureDependencies({
    repository: createDefaultActiveSessionRepository(READING_BOOTSTRAP_CONTEXT),
    aiCache: createDefaultAiReadingCacheRepository(),
  })
}

export function restoreReadingSession(target: Pick<ReadingBootstrapTarget, 'restoreActiveSession'>): void {
  target.restoreActiveSession()
}

export function bootstrapReadingStore(target: ReadingBootstrapTarget): void {
  configureReadingStore(target)
  restoreReadingSession(target)
}
