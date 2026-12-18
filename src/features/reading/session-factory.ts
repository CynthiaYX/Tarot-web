import {
  createReadingSession,
  type CreateReadingSessionInput,
  type QuestionContext,
  type ReadingSession,
  type SessionId,
} from '@/domain/tarot'
import {
  TAROT_CARD_DEFINITIONS,
  TAROT_CONTENT_VERSION,
  TAROT_SCHEMA_VERSION,
  THREE_CARD_SPREAD,
} from '@/content/tarot'
import { TAROT_ENGINE_VERSION } from '@/domain/tarot'
import { normalizeQuestionText } from './question-safety'

export interface SessionFactoryDependencies {
  readonly now?: () => string
  readonly createSessionId?: () => SessionId
  readonly aiDisclosureVersion?: CreateReadingSessionInput['aiDisclosureVersion']
}

let sessionSequence = 0

export function createSessionId(now: () => number = Date.now): SessionId {
  sessionSequence += 1
  return `session-${now().toString(36)}-${sessionSequence.toString(36)}`
}

export function createDefaultSessionIdFactory(
  now: () => number = Date.now,
): () => SessionId {
  return () => createSessionId(now)
}

export function createSessionFromQuestion(
  question: QuestionContext,
  dependencies: SessionFactoryDependencies = {},
): ReadingSession {
  const now = dependencies.now ?? (() => new Date().toISOString())
  const createId = dependencies.createSessionId ?? (() => createSessionId())
  const normalizedQuestion: QuestionContext = {
    category: question.category,
    text: normalizeQuestionText(question.text),
  }

  return createReadingSession({
    sessionId: createId(),
    schemaVersion: TAROT_SCHEMA_VERSION,
    contentVersion: TAROT_CONTENT_VERSION,
    engineVersion: TAROT_ENGINE_VERSION,
    question: normalizedQuestion,
    spread: THREE_CARD_SPREAD,
    cardIds: TAROT_CARD_DEFINITIONS.map((card) => card.id),
    now,
    aiDisclosureVersion: dependencies.aiDisclosureVersion,
  })
}
