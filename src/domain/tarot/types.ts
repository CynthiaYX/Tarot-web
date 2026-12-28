export type CardId = string
export type SpreadId = string
export type SpreadPositionId = string
export type SessionId = string

export type Arcana = 'major' | 'minor'
export type Suit = 'wands' | 'cups' | 'swords' | 'pentacles' | null
export type Orientation = 'upright' | 'reversed'

/** 牌义作者显式标注的可对照线索，不从花色或关键词自动推断。 */
export type MeaningThread =
  | 'direction'
  | 'courage'
  | 'clarity'
  | 'boundary'
  | 'rest'
  | 'collaboration'
  | 'self-trust'
  | 'resources'
  | 'adaptation'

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

/** 版本 4：仅发送问题、三牌事实和必要版本，由服务端提供当前方向的基础牌义。 */
export const READING_AI_DISCLOSURE_VERSION = 4 as const

export interface MeaningBlock {
  /** 此方向的基础含义，不预设场景或牌位。 */
  readonly core: string
  /** 跨场景可辨认的表现，并非用户经历。 */
  readonly expressions: readonly string[]
  /** 这份能量受阻、失衡或过度时的具体表现。 */
  readonly imbalance: string
  /** 需要结合问题辨认的区别。 */
  readonly tension: string
  /** 可供跨牌对照的语义线索。 */
  readonly threads: readonly MeaningThread[]
}

export interface TarotCardDefinition {
  readonly id: CardId
  readonly name: string
  readonly arcana: Arcana
  readonly suit: Suit
  readonly rank: string | number | null
  readonly imageKey: string
  /** 只用于结果页的短标签，不用于语义推断。 */
  readonly keywords: readonly string[]
  readonly upright: MeaningBlock
  readonly reversed: MeaningBlock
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
  readonly progressSignal: string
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
  /** 版本 1/2/3 是历史说明，与缺失字段一样不代表自动发送授权。 */
  readonly aiDisclosureVersion?: 1 | 2 | 3 | typeof READING_AI_DISCLOSURE_VERSION
}
