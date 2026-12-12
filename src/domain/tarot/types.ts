export type CardId = string
export type SpreadId = string
export type SpreadPositionId = string
export type SessionId = string

export type Arcana = 'major' | 'minor'
export type Suit = 'wands' | 'cups' | 'swords' | 'pentacles' | null
export type Orientation = 'upright' | 'reversed'

export type QuestionCategory =
  | 'relationship'
  | 'career'
  | 'personal-growth'
  | 'decision'
  | 'general'

export type ReadingPhase =
  | 'question'
  | 'ready'
  | 'shuffling'
  | 'cutting'
  | 'spreading'
  | 'selecting'
  | 'placed'
  | 'revealing'
  | 'interpreting'
  | 'completed'

export interface MeaningBlock {
  readonly keywords: readonly string[]
  readonly core: string
  readonly emotions: readonly string[]
  readonly opportunities: readonly string[]
  readonly shadows: readonly string[]
  readonly suggestions: readonly string[]
  readonly reflectionQuestions: readonly string[]
}

export interface DomainMeaning {
  readonly category: QuestionCategory
  readonly upright: MeaningBlock
  readonly reversed: MeaningBlock
}

export interface TarotCardDefinition {
  readonly id: CardId
  readonly name: string
  readonly arcana: Arcana
  readonly suit: Suit
  readonly rank: string | number | null
  readonly imageKey: string
  readonly keywords: readonly string[]
  readonly upright: MeaningBlock
  readonly reversed: MeaningBlock
  readonly domainMeanings: readonly DomainMeaning[]
  readonly tags: readonly string[]
  readonly contentVersion: string
}

export interface SpreadPositionDefinition {
  readonly id: SpreadPositionId
  readonly name: string
  readonly order: number
  readonly instruction: string
  readonly x: number
  readonly y: number
  readonly rotation: number
}

export interface SpreadDefinition {
  readonly id: SpreadId
  readonly name: string
  readonly cardCount: number
  readonly positions: readonly SpreadPositionDefinition[]
  readonly revealOrder: readonly SpreadPositionId[]
  readonly layout: 'horizontal' | 'custom'
  readonly version: string
}

export interface QuestionContext {
  readonly category: QuestionCategory
  readonly text: string
}

export interface DrawnCard {
  readonly cardId: CardId
  readonly orientation: Orientation
  readonly deckIndex: number
  readonly drawOrder: number
  readonly positionId: SpreadPositionId
}

export type InterpretationSource = 'rules' | 'ai' | 'hybrid'

export interface CardReading {
  readonly positionId: SpreadPositionId
  readonly positionName: string
  readonly cardId: CardId
  readonly cardName: string
  readonly orientation: Orientation
  readonly keywords: readonly string[]
  readonly interpretation: string
}

export interface VersionMetadata {
  readonly schemaVersion: string
  readonly contentVersion: string
  readonly engineVersion: string
  readonly promptVersion?: string
  readonly modelId?: string
}

export interface ReadingResult {
  readonly source: InterpretationSource
  readonly title: string
  readonly summary: string
  readonly cards: readonly CardReading[]
  readonly synthesis: string
  readonly actions: readonly string[]
  readonly cautions: readonly string[]
  readonly reflectionQuestions: readonly string[]
  readonly disclaimer: string
  readonly versionMetadata: VersionMetadata
}

export interface ReadingSession {
  readonly sessionId: SessionId
  readonly schemaVersion: string
  readonly contentVersion: string
  readonly engineVersion: string
  readonly phase: ReadingPhase
  readonly question: QuestionContext
  readonly spreadId: SpreadId
  readonly deckOrder: readonly CardId[]
  readonly cutIndex: number | null
  readonly drawnCards: readonly DrawnCard[]
  readonly revealedPositionIds: readonly SpreadPositionId[]
  readonly result: ReadingResult | null
  readonly createdAt: string
  readonly updatedAt: string
}
