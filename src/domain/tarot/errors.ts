export type ReadingDomainErrorCode =
  | 'INVALID_PHASE'
  | 'INVALID_DECK'
  | 'INVALID_SPREAD'
  | 'INVALID_CUT_INDEX'
  | 'INVALID_DECK_INDEX'
  | 'CARD_ALREADY_DRAWN'
  | 'INVALID_POSITION'
  | 'INVALID_PLACEMENT'
  | 'INVALID_REVEAL_ORDER'
  | 'RESULT_REQUIRED'
  | 'RANDOM_SOURCE_FAILED'

export class ReadingDomainError extends Error {
  readonly code: ReadingDomainErrorCode

  constructor(code: ReadingDomainErrorCode, message: string) {
    super(message)
    this.name = 'ReadingDomainError'
    this.code = code
  }
}
