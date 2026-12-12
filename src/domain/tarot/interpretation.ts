import type {
  DrawnCard,
  QuestionContext,
  ReadingResult,
  SpreadDefinition,
} from './types'

export interface ReadingEngineInput {
  readonly question: QuestionContext
  readonly spread: SpreadDefinition
  readonly drawnCards: readonly DrawnCard[]
}

export interface ReadingEngine {
  interpret(input: ReadingEngineInput): ReadingResult
}

export type ReadingEngineErrorCode =
  | 'INVALID_INPUT'
  | 'CONTENT_NOT_FOUND'
  | 'RESULT_INVALID'

export type QuestionSafetyCategory =
  | 'safe'
  | 'high-risk'
  | 'crisis'
  | 'third-party-privacy'
  | 'future-prediction'

export type QuestionSafetyAction = 'allow' | 'reframe' | 'interrupt'

export interface QuestionSafetyAssessment {
  readonly category: QuestionSafetyCategory
  readonly action: QuestionSafetyAction
  readonly message: string
  readonly suggestedQuestion: string
}

export class ReadingEngineError extends Error {
  readonly code: ReadingEngineErrorCode

  constructor(code: ReadingEngineErrorCode, message: string) {
    super(message)
    this.name = 'ReadingEngineError'
    this.code = code
  }
}

export class ReadingSafetyBoundaryError extends Error {
  readonly assessment: QuestionSafetyAssessment

  constructor(assessment: QuestionSafetyAssessment) {
    super(assessment.message)
    this.name = 'ReadingSafetyBoundaryError'
    this.assessment = assessment
  }
}
