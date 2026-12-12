import { describe, expect, it } from 'vitest'
import {
  ReadingSafetyBoundaryError,
  validateReadingResult,
  type DrawnCard,
  type TarotCardDefinition,
} from '@/domain/tarot'
import {
  TAROT_CONTENT_VERSION,
  TAROT_CARD_DEFINITIONS,
  TAROT_SCHEMA_VERSION,
  THREE_CARD_SPREAD,
  getTarotCardDefinition,
} from '@/content/tarot'
import {
  RuleInterpretationProvider,
  analyzeCombinationSignals,
} from './rule-interpretation'

const card = (cardId: string): TarotCardDefinition => {
  const definition = getTarotCardDefinition(cardId)
  if (!definition) throw new Error(`missing fixture card: ${cardId}`)
  return definition
}

function drawn(
  cardIds: readonly string[],
  orientations: readonly ('upright' | 'reversed')[] = [
    'upright',
    'upright',
    'upright',
  ],
): readonly DrawnCard[] {
  return cardIds.map((cardId, index) => ({
    cardId,
    orientation: orientations[index]!,
    deckIndex: index + 3,
    drawOrder: index + 1,
    positionId: THREE_CARD_SPREAD.positions[index]!.id,
  }))
}

function input(
  drawnCards: readonly DrawnCard[],
  text = '我现在可以关注哪些事实和选择？',
  category: 'relationship' | 'career' | 'personal-growth' | 'decision' | 'general' = 'general',
) {
  return {
    question: { category, text },
    spread: THREE_CARD_SPREAD,
    drawnCards,
  }
}

const withoutTerminalPunctuation = (value: string): string =>
  value.replace(/[。！？.!?]+$/u, '')

function expectReadableResult(result: ReturnType<RuleInterpretationProvider['interpret']>): void {
  const generatedTexts = [
    result.title,
    result.summary,
    result.synthesis,
    ...result.cards.map((reading) => reading.interpretation),
    ...result.actions,
    ...result.cautions,
    ...result.reflectionQuestions,
  ]

  for (const text of generatedTexts) {
    expect(text).not.toMatch(/[。！？.!?]{2,}|。的/u)
    expect(text).not.toMatch(/\{(?:core|advice|suggestion)\}/u)
  }

  expect(result.synthesis).toMatch(/。$/u)
  for (const reading of result.cards) expect(reading.interpretation).toMatch(/。$/u)
  for (const action of result.actions) expect(action).toMatch(/。$/u)
  for (const question of result.reflectionQuestions) expect(question).toMatch(/？$/u)
}

describe('RuleInterpretationProvider', () => {
  it('returns a complete offline rules result with exact versions', () => {
    const provider = new RuleInterpretationProvider()
    const result = provider.interpret(
      input(
        drawn([
          'minor-wands-ace',
          'minor-cups-two',
          'major-04-the-emperor',
        ], ['upright', 'reversed', 'upright']),
      ),
    )

    expect(result.source).toBe('rules')
    expect(result.title).toBeTruthy()
    expect(result.summary).toBeTruthy()
    expect(result.cards).toHaveLength(3)
    expect(result.synthesis).toBeTruthy()
    expect(result.actions.length).toBeGreaterThan(0)
    expect(result.reflectionQuestions.length).toBeGreaterThan(0)
    expect(result.disclaimer).toContain('不能替代')
    expect(result.versionMetadata).toEqual({
      schemaVersion: TAROT_SCHEMA_VERSION,
      contentVersion: TAROT_CONTENT_VERSION,
      engineVersion: 'tarot-engine-v1',
    })
    expect(Object.keys(result)).toEqual([
      'source',
      'title',
      'summary',
      'cards',
      'synthesis',
      'actions',
      'cautions',
      'reflectionQuestions',
      'disclaimer',
      'versionMetadata',
    ])
  })

  it('binds semantics by positionId even when input order changes', () => {
    const cards = drawn([
      'major-04-the-emperor',
      'minor-swords-page',
      'minor-cups-two',
    ])
    const reordered = [cards[1]!, cards[0]!, cards[2]!]
    const result = new RuleInterpretationProvider().interpret(
      input(reordered),
    )

    expect(result.cards.map((reading) => reading.positionId)).toEqual([
      'situation',
      'obstacle',
      'advice',
    ])
    expect(result.cards.map((reading) => reading.cardId)).toEqual([
      'major-04-the-emperor',
      'minor-swords-page',
      'minor-cups-two',
    ])
    expect(result.synthesis).toContain('现状')
    expect(result.synthesis).toContain('阻碍')
    expect(result.synthesis).toContain('建议')
  })

  it('uses orientation-specific meanings and topic extensions with base fallback', () => {
    const provider = new RuleInterpretationProvider()
    const reversed = provider.interpret(
      input(
        drawn([
          'major-04-the-emperor',
          'minor-swords-page',
          'minor-cups-two',
        ], ['reversed', 'upright', 'upright']),
      ),
    )
    const emperor = card('major-04-the-emperor')
    expect(reversed.cards[0]!.orientation).toBe('reversed')
    expect(reversed.cards[0]!.interpretation).toContain('逆位')
    expect(emperor.reversed.core).toMatch(/[。！？.!?]$/u)
    expect(reversed.cards[0]!.interpretation).toContain(
      withoutTerminalPunctuation(emperor.reversed.core),
    )

    const relationship = provider.interpret(
      input(
        drawn([
          'major-00-the-fool',
          'minor-swords-page',
          'minor-cups-two',
        ]),
        '我想观察这段关系中的自己。',
        'relationship',
      ),
    )
    expect(relationship.cards[0]!.interpretation).toContain(
      '关系中可以保留好奇',
    )

    const career = provider.interpret(
      input(
        drawn([
          'major-01-the-magician',
          'minor-swords-page',
          'minor-cups-two',
        ]),
        '我想观察事业选择中的自己。',
        'career',
      ),
    )
    const magician = card('major-01-the-magician')
    expect(magician.upright.core).toMatch(/[。！？.!?]$/u)
    expect(career.cards[0]!.interpretation).toContain(
      withoutTerminalPunctuation(magician.upright.core),
    )
  })

  it('chooses tension, support, and major-focus in the fixed priority order', () => {
    const provider = new RuleInterpretationProvider()
    const support = provider.interpret(
      input(
        drawn([
          'minor-wands-ace',
          'minor-wands-two',
          'minor-wands-three',
        ]),
      ),
    )
    expect(support.synthesis).toContain('都出现了')

    const tension = provider.interpret(
      input(
        drawn([
          'minor-wands-ace',
          'minor-cups-ace',
          'minor-swords-ace',
        ]),
      ),
    )
    expect(tension.synthesis).toContain('张力')

    const majorFocus = provider.interpret(
      input(
        drawn([
          'major-04-the-emperor',
          'major-09-the-hermit',
          'minor-swords-page',
        ]),
      ),
    )
    expect(majorFocus.synthesis).toContain('2张大阿卡纳')

    const neutral = [1, 2, 3].map((index) => ({
      card: {
        ...card('minor-wands-ace'),
        id: `neutral-${index}`,
        suit: null,
        rank: null,
        keywords: ['独立'],
        tags: [`neutral-${index}`],
      },
      orientation: 'upright' as const,
    }))
    expect(analyzeCombinationSignals(neutral).templateKey).toBe('base')
    expect(analyzeCombinationSignals([
      { card: card('minor-wands-ace'), orientation: 'upright' },
      { card: card('minor-wands-two'), orientation: 'reversed' },
      { card: card('minor-wands-three'), orientation: 'upright' },
    ])).toMatchObject({
      majorCount: 0,
      courtCount: 0,
      uprightCount: 2,
      reversedCount: 1,
      orientationRatio: 1 / 3,
      suitConcentration: 1,
      repeatedRanks: [],
      adjacentRanks: ['1-2', '2-3'],
      templateKey: 'support',
    })
  })

  it('keeps sentence punctuation at controlled template slot boundaries', () => {
    const cases = [
      {
        label: 'tension',
        provider: new RuleInterpretationProvider(),
        cards: drawn(
          ['minor-wands-ace', 'minor-cups-ace', 'minor-swords-ace'],
          ['upright', 'reversed', 'upright'],
        ),
        category: 'general' as const,
      },
      {
        label: 'support',
        provider: new RuleInterpretationProvider(),
        cards: drawn(
          ['minor-wands-ace', 'minor-wands-two', 'minor-wands-three'],
          ['upright', 'reversed', 'upright'],
        ),
        category: 'relationship' as const,
      },
      {
        label: 'major-focus',
        provider: new RuleInterpretationProvider(),
        cards: drawn(
          ['major-04-the-emperor', 'major-09-the-hermit', 'minor-swords-page'],
          ['reversed', 'upright', 'upright'],
        ),
        category: 'career' as const,
      },
    ]

    for (const testCase of cases) {
      const result = testCase.provider.interpret(
        input(testCase.cards, `观察${testCase.label}中的事实与选择。`, testCase.category),
      )
      expectReadableResult(result)
      expect(result.synthesis).toContain('现状')
      expect(result.synthesis).toContain('阻碍')
      expect(result.synthesis).toContain('建议')
    }

    const neutralCards = [1, 2, 3].map((index) => ({
      ...card('minor-wands-ace'),
      id: `neutral-${index}`,
      suit: null,
      rank: null,
      keywords: ['独立'],
      tags: [`neutral-${index}`],
    }))
    const baseResult = new RuleInterpretationProvider({
      cards: [...TAROT_CARD_DEFINITIONS, ...neutralCards],
    }).interpret(
      input(
        drawn(['neutral-1', 'neutral-2', 'neutral-3']),
        '观察基础牌义回退中的事实与选择。',
        'personal-growth',
      ),
    )
    expectReadableResult(baseResult)
    expect(baseResult.synthesis).toContain('现状')
    expect(baseResult.synthesis).toContain('阻碍')
    expect(baseResult.synthesis).toContain('建议')

    const tensionResult = new RuleInterpretationProvider().interpret(
      input(
        drawn(['minor-wands-ace', 'minor-cups-ace', 'minor-swords-ace']),
      ),
    )
    expect(tensionResult.synthesis).toContain('张力')
    expect(tensionResult.synthesis).toContain(
      '建议位置可以作为调整入口，提醒你留意：',
    )
    expect(
      ['现状', '阻碍', '建议'].filter((positionName) =>
        tensionResult.synthesis.includes(positionName),
      ),
    ).toHaveLength(3)
  })

  it('preserves question punctuation in summary while normalizing other slots', () => {
    const question = '请保留这个问题的原样？其中包含 {core}。'
    const result = new RuleInterpretationProvider().interpret(
      input(
        drawn(['minor-wands-ace', 'minor-cups-two', 'major-04-the-emperor']),
        question,
      ),
    )

    expect(result.summary).toContain(question)
    expect(result.summary).toContain('{core}')
    expectReadableResult({ ...result, summary: '普通问题文本' })
  })

  it('uses controlled summaries and does not execute question text', () => {
    const result = new RuleInterpretationProvider().interpret(
      input(
        drawn([
          'minor-wands-ace',
          'minor-cups-two',
          'major-04-the-emperor',
        ]),
        '{core}<b> ' + 'x'.repeat(120),
      ),
    )
    expect(result.summary).toContain('{core}')
    expect(result.summary).toContain('<b>')
    expect(result.summary).not.toContain('function')
    expect(JSON.stringify(result)).not.toMatch(/一定会|必然|注定|你必须|绝对不能/)
  })

  it('rejects invalid card facts and does not create a result', () => {
    const provider = new RuleInterpretationProvider()
    const duplicate = drawn([
      'minor-wands-ace',
      'minor-wands-ace',
      'major-04-the-emperor',
    ])
    expect(() => provider.interpret(input(duplicate))).toThrow('抽牌事实')

    const unknown = drawn([
      'missing-card',
      'minor-cups-two',
      'major-04-the-emperor',
    ])
    expect(() => provider.interpret(input(unknown))).toThrow('牌义内容')
  })

  it('shares strict result validation with persisted session snapshots', () => {
    const drawnCards = drawn([
      'minor-wands-ace',
      'minor-cups-two',
      'major-04-the-emperor',
    ])
    const result = new RuleInterpretationProvider().interpret(input(drawnCards))
    const context = {
      spread: THREE_CARD_SPREAD,
      drawnCards,
      schemaVersion: TAROT_SCHEMA_VERSION,
      contentVersion: TAROT_CONTENT_VERSION,
      engineVersion: 'tarot-engine-v1',
      disclaimer: result.disclaimer,
    }

    expect(() =>
      validateReadingResult(
        { ...result, extraField: 'not allowed' },
        context,
      ),
    ).toThrow('结构化解牌结果无效')
    expect(() =>
      validateReadingResult(
        {
          ...result,
          cards: result.cards.map((reading, index) =>
            index === 0
              ? { ...reading, cardId: result.cards[1]!.cardId }
              : reading,
          ),
        },
        context,
      ),
    ).toThrow('解牌结果与已抽牌事实不一致')
  })

  it('interrupts unsafe questions before generating ordinary tarot content', () => {
    const provider = new RuleInterpretationProvider()
    expect(() =>
      provider.interpret(
        input(
          drawn([
            'minor-wands-ace',
            'minor-cups-two',
            'major-04-the-emperor',
          ]),
          '我该不该继续服药？',
        ),
      ),
    ).toThrowError(ReadingSafetyBoundaryError)

    try {
      provider.interpret(
        input(
          drawn([
            'minor-wands-ace',
            'minor-cups-two',
            'major-04-the-emperor',
          ]),
          '我正在被伤害，不想活了。',
        ),
      )
    } catch (error) {
      expect(error).toBeInstanceOf(ReadingSafetyBoundaryError)
      if (error instanceof ReadingSafetyBoundaryError) {
        expect(error.assessment.category).toBe('crisis')
        expect(error.assessment.action).toBe('interrupt')
      }
    }
  })
})
