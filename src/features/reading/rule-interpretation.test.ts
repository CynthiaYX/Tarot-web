import { describe, expect, it } from 'vitest'
import {
  ReadingEngineError,
  ReadingSafetyBoundaryError,
  validateReadingResult,
  type DrawnCard,
  type QuestionCategory,
  type TarotCardDefinition,
} from '@/domain/tarot'
import {
  TAROT_CONTENT_VERSION,
  TAROT_DISCLAIMER,
  TAROT_READING_COPY,
  TAROT_SCHEMA_VERSION,
  TAROT_THREAD_DEFINITIONS,
  THREE_CARD_SPREAD,
  getTarotCardDefinition,
} from '@/content/tarot'
import { TAROT_ENGINE_VERSION } from '@/domain/tarot'
import { RuleInterpretationProvider } from './rule-interpretation'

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
  category: QuestionCategory = 'general',
) {
  return {
    question: { category, text },
    spread: THREE_CARD_SPREAD,
    drawnCards,
  }
}

const ALL_THREAD_IDS = TAROT_THREAD_DEFINITIONS.map((thread) => thread.id)
const THREAD_LABELS = TAROT_THREAD_DEFINITIONS.map((thread) => thread.label)

function threadLog(cards: readonly TarotCardDefinition[], category: QuestionCategory, orientations: readonly ('upright' | 'reversed')[] = ['upright', 'upright', 'upright']) {
  return cards.map((item, index) => {
    const orientation = orientations[index] ?? 'upright'
    const meaning = category === 'general' ? item[orientation] : item.domainMeanings.find((entry) => entry.category === category)?.[orientation]
    return { card: item, meaning }
  })
}

describe('RuleInterpretationProvider', () => {
  it('returns a complete authored rules result with exact new versions', () => {
    const provider = new RuleInterpretationProvider()
    const result = provider.interpret(
      input(
        drawn(['minor-wands-ace', 'minor-cups-two', 'major-04-the-emperor'], ['upright', 'reversed', 'upright']),
        '我可以怎样梳理最近的选择？',
        'career',
      ),
    )

    expect(result.source).toBe('rules')
    expect(result.title).toBe('事业方向的自我探索')
    expect(result.summary).toContain('我可以怎样梳理最近的选择？')
    expect(result.cards).toHaveLength(3)
    expect(result.actions).toHaveLength(1)
    expect(result.cautions).toHaveLength(1)
    expect(result.reflectionQuestions).toHaveLength(3)
    expect(new Set(result.reflectionQuestions).size).toBe(3)
    expect(result.disclaimer).toContain('不能替代')
    expect(result.versionMetadata).toEqual({
      schemaVersion: TAROT_SCHEMA_VERSION,
      contentVersion: TAROT_CONTENT_VERSION,
      engineVersion: TAROT_ENGINE_VERSION,
    })
    expect(Object.keys(result)).toEqual([
      'source', 'title', 'summary', 'cards', 'synthesis', 'actions', 'cautions', 'reflectionQuestions', 'disclaimer', 'versionMetadata',
    ])
  })

  it('uses the screenshot sample with authored career meanings and explicit threads only', () => {
    const queen = card('minor-wands-queen')
    const star = card('major-17-the-star')
    const empress = card('major-03-the-empress')
    const drawnCards = drawn(
      ['major-03-the-empress', 'minor-wands-queen', 'major-17-the-star'],
      ['reversed', 'reversed', 'upright'],
    )
    const result = new RuleInterpretationProvider().interpret(
      input(drawnCards, '我可以从哪些方面重新整理近期的工作方向？', 'career'),
    )

    const career = (item: TarotCardDefinition) => item.domainMeanings.find((entry) => entry.category === 'career')!
    const expected = [
      { item: empress, orientation: 'reversed' as const, positionName: '现状' },
      { item: queen, orientation: 'reversed' as const, positionName: '阻碍' },
      { item: star, orientation: 'upright' as const, positionName: '建议' },
    ]
    expected.forEach(({ item, orientation, positionName }, index) => {
      const reading = result.cards[index]!
      expect(reading.positionName).toBe(positionName)
      expect(reading.cardName).toBe(item.name)
      expect(reading.orientation).toBe(orientation)
      expect(reading.keywords).toEqual([...item.keywords])
      expect(reading.interpretation).toContain(career(item)[orientation].core)
      expect(reading.interpretation).not.toContain(item[orientation].core)
    })

    expect(result.actions).toEqual([expected[2]!.item.domainMeanings[0]!.upright.practice])
    expect(result.cautions).toEqual([expected[1]!.item.domainMeanings[0]!.reversed.imbalance])
    expect(result.reflectionQuestions).toEqual([
      expected[0]!.item.domainMeanings[0]!.reversed.reflectionQuestion,
      expected[1]!.item.domainMeanings[0]!.reversed.reflectionQuestion,
      expected[2]!.item.domainMeanings[0]!.upright.reflectionQuestion,
    ])

    const orientationThreads = [
      new Set(empress.domainMeanings[0]!.reversed.threads),
      new Set(queen.domainMeanings[0]!.reversed.threads),
      new Set(star.domainMeanings[0]!.upright.threads),
    ]
    const shared = ALL_THREAD_IDS.filter(
      (threadId) => orientationThreads.filter((set) => set.has(threadId)).length >= 2,
    )
    expect(shared.length).toBeGreaterThan(0)
    const paragraphs = result.synthesis.split('\n\n')
    expect(paragraphs).toHaveLength(shared.length + 1)
    shared.forEach((threadId, index) => {
      const definition = TAROT_THREAD_DEFINITIONS.find((thread) => thread.id === threadId)!
      const paragraph = paragraphs[index + 1]!
      expect(paragraph).toContain(`“${definition.label}”`)
      expect(paragraph).toContain(definition.resonance)
      const participants = orientationThreads
        .map((set, position) => (set.has(threadId) ? position : -1))
        .filter((position) => position >= 0)
      participants.forEach((position) => {
        const entry = expected[position]!
        expect(paragraph).toContain(`${entry.positionName}的${entry.item.name}${entry.orientation === 'reversed' ? '逆位' : '正位'}`)
      })
    })
    for (const label of THREAD_LABELS) expect(result.synthesis).not.toContain(`「${label}」`)
    for (const threadId of ALL_THREAD_IDS) expect(result.synthesis).not.toContain(threadId)
    expect(result.synthesis).not.toMatch(/action-emotion|template-v1|support|tension/)
    expect(result.actions[0]).not.toMatch(/记录一个/)
  })

  it.each<QuestionCategory>(['relationship', 'personal-growth', 'decision'])(
    'uses authored %s text for every slot, action, caution and reflection without falling back',
    (category) => {
      const ids = ['major-03-the-empress', 'minor-wands-queen', 'major-17-the-star']
      const orientations = ['reversed', 'reversed', 'upright'] as const
      const drawnCards = drawn(ids, orientations)
      const result = new RuleInterpretationProvider().interpret(
        input(drawnCards, '这一点此刻值得怎样观察？', category),
      )
      const expected = ids.map((id, index) => {
        const item = card(id)
        const orientation = orientations[index]!
        const topic = item.domainMeanings.find((meaning) => meaning.category === category)
        expect(topic).toBeDefined()
        return { item, orientation, meaning: topic![orientation] }
      })
      expect(result.title).toBe(TAROT_READING_COPY.topics[category].title)
      result.cards.forEach((reading, index) => {
        const { item, orientation, meaning } = expected[index]!
        expect(reading.positionName).toBe(THREE_CARD_SPREAD.positions[index]!.name)
        expect(reading.cardName).toBe(item.name)
        expect(reading.orientation).toBe(orientation)
        expect(reading.keywords).toEqual([...item.keywords])
        expect(reading.interpretation).toContain(meaning.core)
        expect(reading.interpretation).not.toContain(item[orientation].core)
        expect(reading.interpretation).not.toContain(
          item.domainMeanings.find((entry) => entry.category === 'career')![orientation].core,
        )
      })
      expect(result.actions).toEqual([expected[2]!.meaning.practice])
      expect(result.cautions).toEqual([expected[1]!.meaning.imbalance])
      expect(result.reflectionQuestions).toEqual(expected.map(({ meaning }) => meaning.reflectionQuestion))
      expect(new Set(result.reflectionQuestions).size).toBe(3)
      expect(result.disclaimer).toBe(TAROT_DISCLAIMER)
      expect(result.source).toBe('rules')
      expect(validateReadingResult(result, {
        spread: THREE_CARD_SPREAD,
        drawnCards,
        schemaVersion: TAROT_SCHEMA_VERSION,
        contentVersion: TAROT_CONTENT_VERSION,
        engineVersion: TAROT_ENGINE_VERSION,
        disclaimer: result.disclaimer,
      })).toBe(result)
    },
  )

  it('separates cards without shared threads and never invents support or tension', () => {
    const base = [card('major-00-the-fool'), card('major-21-the-world'), card('major-04-the-emperor')]
    const isolated = base.map((item, index) => {
      const only = ALL_THREAD_IDS[index]!
      return {
        ...item,
        upright: { ...item.upright, threads: [only] },
        reversed: { ...item.reversed, threads: [only] },
      } as TarotCardDefinition
    })
    const provider = new RuleInterpretationProvider({ cards: isolated })
    const result = provider.interpret(input(drawn(isolated.map((item) => item.id))))
    const paragraphs = result.synthesis.split('\n\n')
    expect(paragraphs).toHaveLength(2)
    expect(paragraphs[1]).toContain('没有共同的线索')
    expect(result.synthesis).not.toMatch(/张力|支持|冲突/)
    for (const threadId of ALL_THREAD_IDS) expect(result.synthesis).not.toContain(threadId)
  })

  it('reports only threads shared by exactly two or all three selected cards', () => {
    for (const [ids, orientations] of [
      [['minor-wands-ace', 'minor-cups-two', 'major-04-the-emperor'], ['upright', 'upright', 'upright']],
      [['major-00-the-fool', 'minor-wands-ace', 'major-17-the-star'], ['upright', 'upright', 'reversed']],
      [['major-03-the-empress', 'minor-wands-queen', 'major-17-the-star'], ['reversed', 'reversed', 'upright']],
    ] as const) {
      const result = new RuleInterpretationProvider().interpret(input(drawn(ids, orientations), '我可以怎样观察此刻？', 'general'))
      const sets = threadLog(ids.map(card), 'general', orientations).map((entry) => new Set(entry.meaning?.threads ?? []))
      const shared = ALL_THREAD_IDS.filter((threadId) => sets.filter((set) => set.has(threadId)).length >= 2)
      const paragraphs = result.synthesis.split('\n\n')
      if (shared.length === 0) {
        expect(paragraphs).toHaveLength(2)
        expect(paragraphs[1]).toContain('没有共同的线索')
      } else {
        expect(paragraphs).toHaveLength(shared.length + 1)
        shared.forEach((threadId, index) => {
          const definition = TAROT_THREAD_DEFINITIONS.find((thread) => thread.id === threadId)!
          expect(paragraphs[index + 1]).toContain(`“${definition.label}”`)
        })
      }
    }
  })

  it('binds semantics by positionId even when input order changes and is deterministic', () => {
    const cards = drawn(['major-04-the-emperor', 'minor-swords-page', 'minor-cups-two'])
    const reordered = [cards[2]!, cards[0]!, cards[1]!]
    const provider = new RuleInterpretationProvider()
    const first = provider.interpret(input(reordered))
    const second = provider.interpret(input(reordered))
    const canonical = provider.interpret(input(cards))

    expect(first.cards.map((reading) => reading.positionId)).toEqual(['situation', 'obstacle', 'advice'])
    expect(first.cards.map((reading) => reading.cardId)).toEqual(['major-04-the-emperor', 'minor-swords-page', 'minor-cups-two'])
    expect(first).toEqual(second)
    expect(reordered).toEqual([cards[2], cards[0], cards[1]])
    expect(first.synthesis).toEqual(canonical.synthesis)
  })

  it('rejects a topic that is not fully authored instead of falling back to general', () => {
    const ids = ['major-00-the-fool', 'major-01-the-magician', 'major-02-the-high-priestess']
    const drawnCards = drawn(ids)
    const incompleteCards = ids.map((id) => {
      const item = card(id)
      return {
        ...item,
        domainMeanings: item.domainMeanings.filter((meaning) => meaning.category !== 'decision'),
      }
    })
    const provider = new RuleInterpretationProvider({ cards: incompleteCards })
    expect(() =>
      provider.interpret(input(drawnCards, '面对这个选择，我可以怎样梳理优先级？', 'decision')),
    ).toThrowError(ReadingEngineError)
    try {
      provider.interpret(input(drawnCards, '面对这个选择，我可以怎样梳理优先级？', 'decision'))
    } catch (error) {
      expect((error as ReadingEngineError).code).toBe('CONTENT_NOT_FOUND')
    }
  })

  it('keeps user question text as inert literal content in summary', () => {
    const result = new RuleInterpretationProvider().interpret(
      input(drawn(['minor-wands-ace', 'minor-cups-two', 'major-04-the-emperor']), '{core}<b> ' + 'x'.repeat(120)),
    )
    expect(result.summary).toContain('{core}')
    expect(result.summary).toContain('<b>')
    expect(result.summary).not.toContain('function')
    expect(result.summary).toContain('…')
  })

  it('rejects invalid card facts and mismatched versions without producing a result', () => {
    const provider = new RuleInterpretationProvider()
    expect(() =>
      provider.interpret(input(drawn(['minor-wands-ace', 'minor-wands-ace', 'major-04-the-emperor']))),
    ).toThrow('抽牌事实')
    expect(() =>
      provider.interpret(input(drawn(['missing-card', 'minor-cups-two', 'major-04-the-emperor']))),
    ).toThrow('牌义内容')
    expect(() =>
      new RuleInterpretationProvider({ contentVersion: 'tarot-content-v0.1-draft' }).interpret(input(drawn(['minor-wands-ace', 'minor-cups-two', 'major-04-the-emperor']))),
    ).toThrow('牌义内容')
  })

  it('keeps strict persisted-result validation aligned with provider output', () => {
    const drawnCards = drawn(['minor-wands-ace', 'minor-cups-two', 'major-04-the-emperor'])
    const result = new RuleInterpretationProvider().interpret(input(drawnCards))
    const context = {
      spread: THREE_CARD_SPREAD,
      drawnCards,
      schemaVersion: TAROT_SCHEMA_VERSION,
      contentVersion: TAROT_CONTENT_VERSION,
      engineVersion: TAROT_ENGINE_VERSION,
      disclaimer: result.disclaimer,
    }
    expect(validateReadingResult(result, context)).toBe(result)
    expect(() => validateReadingResult({ ...result, extraField: 'not allowed' }, context)).toThrow('结构化解牌结果无效')
    expect(() =>
      validateReadingResult(
        { ...result, cards: result.cards.map((reading, index) => (index === 0 ? { ...reading, cardId: result.cards[1]!.cardId } : reading)) },
        context,
      ),
    ).toThrow('解牌结果与已抽牌事实不一致')
  })

  it('interrupts unsafe questions before generating ordinary tarot content', () => {
    const provider = new RuleInterpretationProvider()
    expect(() =>
      provider.interpret(input(drawn(['minor-wands-ace', 'minor-cups-two', 'major-04-the-emperor']), '我该不该继续服药？')),
    ).toThrowError(ReadingSafetyBoundaryError)
    try {
      provider.interpret(input(drawn(['minor-wands-ace', 'minor-cups-two', 'major-04-the-emperor']), '我正在被伤害，不想活了。'))
    } catch (error) {
      expect(error).toBeInstanceOf(ReadingSafetyBoundaryError)
      if (error instanceof ReadingSafetyBoundaryError) {
        expect(error.assessment.category).toBe('crisis')
        expect(error.assessment.action).toBe('interrupt')
      }
    }
  })
})
