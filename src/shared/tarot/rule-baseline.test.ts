import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  ReadingEngineError,
  TAROT_ENGINE_VERSION,
  resolveMeaningBlock,
  type DrawnCard,
  type Orientation,
  type QuestionCategory,
  type ReadingResult,
  type TarotCardDefinition,
} from '@/domain/tarot'
import {
  TAROT_CARD_DEFINITIONS,
  TAROT_CONTENT_VERSION,
  TAROT_DISCLAIMER,
  TAROT_READING_COPY,
  TAROT_SCHEMA_VERSION,
  THREE_CARD_SPREAD,
} from '@/content/tarot'
import { RuleInterpretationProvider } from '@/features/reading/rule-interpretation'
import {
  RuleBaselineError,
  createRuleBaseline,
  type RuleBaselineBuildInput,
  type RuleBaselineVersions,
} from './rule-baseline'
import {
  validateReadingFacts,
  validateReadingResultFacts,
  type ReadingFact,
} from './reading-facts'

const QUESTION = '我可以怎样观察此刻，并为下一步做准备？'
const VERSIONS: RuleBaselineVersions = {
  schemaVersion: TAROT_SCHEMA_VERSION,
  contentVersion: TAROT_CONTENT_VERSION,
  engineVersion: TAROT_ENGINE_VERSION,
}

function card(cardId: string): TarotCardDefinition {
  const definition = TAROT_CARD_DEFINITIONS.find((item) => item.id === cardId)
  if (!definition) throw new Error(`missing fixture card: ${cardId}`)
  return definition
}

function drawn(
  cardIds: readonly [string, string, string],
  orientations: readonly [Orientation, Orientation, Orientation],
): readonly DrawnCard[] {
  return cardIds.map((cardId, index) => ({
    cardId,
    orientation: orientations[index]!,
    deckIndex: index + 11,
    drawOrder: index + 1,
    positionId: THREE_CARD_SPREAD.positions[index]!.id,
  }))
}

function factsOf(cards: readonly DrawnCard[]): readonly ReadingFact[] {
  return cards.map(({ positionId, cardId, orientation }) => ({
    positionId,
    cardId,
    orientation,
  }))
}

function build(
  facts: readonly ReadingFact[],
  category: QuestionCategory = 'general',
): ReadingResult {
  return createRuleBaseline({
    question: { category, text: QUESTION },
    facts,
    spread: THREE_CARD_SPREAD,
    versions: VERSIONS,
  })
}

function provider(
  cards: readonly DrawnCard[],
  category: QuestionCategory = 'general',
): ReadingResult {
  return new RuleInterpretationProvider().interpret({
    question: { category, text: QUESTION },
    spread: THREE_CARD_SPREAD,
    drawnCards: cards,
  })
}

function errorOf(operation: () => unknown): RuleBaselineError {
  try {
    operation()
  } catch (error) {
    expect(error).toBeInstanceOf(RuleBaselineError)
    return error as RuleBaselineError
  }
  throw new Error('expected RuleBaselineError')
}

function engineErrorOf(operation: () => unknown): ReadingEngineError {
  try {
    operation()
  } catch (error) {
    expect(error).toBeInstanceOf(ReadingEngineError)
    return error as ReadingEngineError
  }
  throw new Error('expected ReadingEngineError')
}

function sharedEdges(
  cards: readonly TarotCardDefinition[],
  orientations: readonly Orientation[],
): readonly [boolean, boolean, boolean] {
  const sets = cards.map((item, index) => {
    const meaning = resolveMeaningBlock(item, 'general', orientations[index]!)
    if (!meaning) throw new Error('meaning missing')
    return new Set(meaning.threads)
  })
  const shares = (a: number, b: number): boolean =>
    [...sets[a]!].some((thread) => sets[b]!.has(thread))
  return [shares(0, 1), shares(0, 2), shares(1, 2)]
}

describe('共享规则基准（03）', () => {
  it.each<QuestionCategory>([
    'general',
    'career',
    'relationship',
    'personal-growth',
    'decision',
  ])('%s 主题：完整本地校验后的 Provider 与最小事实共享基准逐字段一致', (category) => {
    const full = drawn(
      ['major-03-the-empress', 'minor-wands-queen', 'major-17-the-star'],
      ['reversed', 'reversed', 'upright'],
    )
    const oldPath = provider(full, category)
    const sharedPath = build(factsOf(full), category)

    expect(sharedPath).toEqual(oldPath)
    expect(sharedPath.source).toBe('rules')
    expect(sharedPath.versionMetadata).toEqual(VERSIONS)
    expect(sharedPath.disclaimer).toBe(TAROT_DISCLAIMER)
    expect(sharedPath.cards.map((reading) => reading.positionId)).toEqual([
      'situation',
      'obstacle',
      'advice',
    ])
    expect(Object.keys(sharedPath)).toEqual(Object.keys(oldPath))
  })

  it('覆盖全逆位、无共享/一对共享/多对共享线索与固定无共享说明', () => {
    const cases = [
      {
        ids: ['major-00-the-fool', 'major-04-the-emperor', 'major-16-the-tower'],
        orientations: ['upright', 'upright', 'upright'],
        edges: [false, false, false],
      },
      {
        ids: ['major-00-the-fool', 'major-01-the-magician', 'major-04-the-emperor'],
        orientations: ['upright', 'upright', 'upright'],
        edges: [true, false, false],
      },
      {
        ids: ['major-00-the-fool', 'major-01-the-magician', 'major-02-the-high-priestess'],
        orientations: ['upright', 'upright', 'upright'],
        edges: [true, true, true],
      },
    ] as const

    for (const entry of cases) {
      const cards = entry.ids.map(card)
      expect(sharedEdges(cards, [...entry.orientations])).toEqual([...entry.edges])
      const full = drawn(entry.ids, entry.orientations)
      const baseline = build(factsOf(full))
      expect(baseline).toEqual(provider(full))
      if (entry.edges.every((edge) => !edge)) {
        expect(baseline.synthesis).toContain(TAROT_READING_COPY.noSharedThread)
        expect(baseline.synthesis.split('\n\n')).toHaveLength(2)
      } else {
        expect(baseline.synthesis).not.toContain(TAROT_READING_COPY.noSharedThread)
      }
      expect(baseline.synthesis).not.toMatch(/action-emotion|template-v1|support|tension/)
    }

    const reversed = drawn(
      ['major-00-the-fool', 'major-01-the-magician', 'major-02-the-high-priestess'],
      ['reversed', 'reversed', 'reversed'],
    )
    expect(build(factsOf(reversed))).toEqual(provider(reversed))
    expect(build(factsOf(reversed)).cards.every((item) => item.orientation === 'reversed')).toBe(true)
  })

  it('乱序最小事实仍按牌阵定义排序，结果确定且不改写入参', () => {
    const full = drawn(
      ['major-04-the-emperor', 'minor-swords-page', 'minor-cups-two'],
      ['reversed', 'upright', 'reversed'],
    )
    const canonicalFacts = factsOf(full)
    const shuffled = [canonicalFacts[2]!, canonicalFacts[0]!, canonicalFacts[1]!]
    const before = structuredClone(shuffled)

    const canonical = build(canonicalFacts)
    const reordered = build(shuffled)
    const repeated = build(canonicalFacts)

    expect(reordered).toEqual(canonical)
    expect(repeated).toEqual(canonical)
    expect(shuffled).toEqual(before)
    expect(shuffled).toEqual([canonicalFacts[2], canonicalFacts[0], canonicalFacts[1]])
    expect(reordered).toEqual(provider(full))
    expect(reordered.cards.map((item) => item.positionId)).toEqual([
      'situation',
      'obstacle',
      'advice',
    ])
    expect(reordered.cards.map((item) => item.cardId)).toEqual([
      'major-04-the-emperor',
      'minor-swords-page',
      'minor-cups-two',
    ])
  })

  it('共享模块只依赖纯知识，不读取时钟、随机数、环境、浏览器状态或网络', () => {
    const sources = ['rule-baseline.ts', 'reading-facts.ts'].map((name) =>
      readFileSync(fileURLToPath(new URL(`./${name}`, import.meta.url)), 'utf8'),
    )
    for (const source of sources) {
      expect(source).not.toMatch(
        /Date\.now|new Date|Math\.random|crypto\.|document\.|window\.|localStorage|sessionStorage|indexedDB|fetch\(|XMLHttpRequest|import\.meta\.env/,
      )
      expect(source).not.toMatch(
        /from ['"](?:@\/(?:features|stores|adapters|components|views)|vue|pinia|axios)/,
      )
    }
  })

  it('共享最小事实拒绝少牌、重复牌/牌位、非法方向、缺牌位、缺牌与伪造牌堆索引', () => {
    const valid = factsOf(
      drawn(
        ['major-00-the-fool', 'major-01-the-magician', 'major-02-the-high-priestess'],
        ['upright', 'reversed', 'upright'],
      ),
    )
    const options = {
      cards: TAROT_CARD_DEFINITIONS,
      spread: THREE_CARD_SPREAD,
      category: 'general' as const,
      contentVersion: TAROT_CONTENT_VERSION,
    }
    const invalidCases: unknown[] = [
      valid.slice(0, 2),
      [valid[0], { ...valid[1]!, cardId: valid[0]!.cardId }, valid[2]],
      [valid[0], { ...valid[1]!, positionId: valid[0]!.positionId }, valid[2]],
      [{ ...valid[0]!, orientation: 'sideways' }, valid[1], valid[2]],
      [valid[0], valid[1], { ...valid[2]!, positionId: 'future' }],
      [{ ...valid[0]!, deckIndex: 0 }, valid[1], valid[2]],
      [{ ...valid[0]!, drawOrder: 1 }, valid[1], valid[2]],
      [{ ...valid[0]!, extra: true }, valid[1], valid[2]],
    ]
    for (const value of invalidCases) {
      expect(validateReadingFacts(value, options)).toMatchObject({
        ok: false,
        code: 'INVALID_INPUT',
      })
    }

    expect(
      validateReadingFacts(
        [valid[0], valid[1], { ...valid[2]!, cardId: 'missing-card' }],
        options,
      ),
    ).toMatchObject({ ok: false, code: 'CONTENT_NOT_FOUND', message: '抽牌对应的牌义内容不存在' })
    expect(
      validateReadingFacts(valid, { ...options, contentVersion: 'tarot-content-old' }),
    ).toMatchObject({ ok: false, code: 'CONTENT_NOT_FOUND' })
  })

  it('主题未开放在完整校验和共享基准都返回内容缺失，而非回退综合主题', () => {
    const ids = ['major-00-the-fool', 'major-01-the-magician', 'major-02-the-high-priestess'] as const
    const full = drawn(ids, ['upright', 'upright', 'upright'])
    const incompleteCards = ids.map((id) => {
      const item = card(id)
      return {
        ...item,
        domainMeanings: item.domainMeanings.filter((meaning) => meaning.category !== 'decision'),
      }
    })
    expect(
      validateReadingFacts(factsOf(full), {
        cards: incompleteCards,
        spread: THREE_CARD_SPREAD,
        category: 'decision',
        contentVersion: TAROT_CONTENT_VERSION,
      }),
    ).toMatchObject({ ok: false, code: 'CONTENT_NOT_FOUND' })
    expect(
      engineErrorOf(() =>
        new RuleInterpretationProvider({ cards: incompleteCards }).interpret({
          question: { category: 'decision', text: QUESTION },
          spread: THREE_CARD_SPREAD,
          drawnCards: full,
        }),
      ),
    ).toMatchObject({ code: 'CONTENT_NOT_FOUND' })
    const error = errorOf(() =>
      createRuleBaseline(
        {
          question: { category: 'decision', text: QUESTION },
          facts: factsOf(full),
          spread: THREE_CARD_SPREAD,
          versions: VERSIONS,
        },
        { cards: incompleteCards },
      ),
    )
    expect(error.code).toBe('CONTENT_NOT_FOUND')
  })

  it('版本、输入结构与主题在生成前核对，未知字段与旧版本不进入拼装', () => {
    const facts = factsOf(
      drawn(
        ['major-00-the-fool', 'major-01-the-magician', 'major-02-the-high-priestess'],
        ['upright', 'upright', 'upright'],
      ),
    )
    const input: RuleBaselineBuildInput = {
      question: { category: 'general', text: QUESTION },
      facts,
      spread: THREE_CARD_SPREAD,
      versions: VERSIONS,
    }
    expect(
      errorOf(() =>
        createRuleBaseline({
          ...input,
          versions: { ...VERSIONS, contentVersion: 'tarot-content-old' },
        }),
      ),
    ).toMatchObject({ code: 'VERSION_MISMATCH' })
    expect(
      errorOf(() => createRuleBaseline({ ...input, engineVersion: 'extra' } as unknown as RuleBaselineBuildInput)),
    ).toMatchObject({ code: 'INVALID_INPUT' })
    expect(
      errorOf(() =>
        createRuleBaseline({
          ...input,
          question: { category: 'unknown', text: QUESTION } as unknown as RuleBaselineBuildInput['question'],
        }),
      ),
    ).toMatchObject({ code: 'INVALID_INPUT' })
    expect(
      errorOf(() =>
        createRuleBaseline({
          ...input,
          facts: facts.map((fact) => ({ ...fact, deckIndex: 7 })),
        } as unknown as RuleBaselineBuildInput),
      ),
    ).toMatchObject({ code: 'INVALID_INPUT' })
  })

  it('共用结果事实核对比较牌 ID、方向、牌位并拒绝重复或缺失', () => {
    const facts = factsOf(
      drawn(
        ['major-00-the-fool', 'major-01-the-magician', 'major-02-the-high-priestess'],
        ['upright', 'upright', 'upright'],
      ),
    )
    const cards = build(facts).cards
    expect(validateReadingResultFacts(cards, facts, THREE_CARD_SPREAD)).toEqual({ ok: true })

    const wrongCard = cards.map((reading, index) =>
      index === 0 ? { ...reading, cardId: cards[1]!.cardId } : reading,
    )
    const wrongOrientation = cards.map((reading, index) =>
      index === 0 ? { ...reading, orientation: 'reversed' as const } : reading,
    )
    const wrongPosition = cards.map((reading, index) =>
      index === 0 ? { ...reading, positionId: 'obstacle' } : reading,
    )
    for (const changed of [wrongCard, wrongOrientation, wrongPosition]) {
      expect(validateReadingResultFacts(changed, facts, THREE_CARD_SPREAD)).toEqual({
        ok: false,
        message: '解牌结果与已抽牌事实不一致',
      })
    }
    expect(validateReadingResultFacts(cards.slice(0, 2), facts, THREE_CARD_SPREAD)).toEqual({
      ok: false,
      message: '解牌结果没有完整覆盖三张牌的牌位',
    })
  })

  it('本地 Provider 仍严格检查完整抽牌的牌堆索引范围与唯一性、顺序和额外字段', () => {
    const base = drawn(
      ['major-00-the-fool', 'major-01-the-magician', 'major-02-the-high-priestess'],
      ['upright', 'upright', 'upright'],
    )
    const invalidVariants: DrawnCard[][] = [
      base.map((item, index) => (index === 1 ? { ...item, deckIndex: base[0]!.deckIndex } : item)),
      base.map((item, index) => (index === 1 ? { ...item, deckIndex: 78 } : item)),
      base.map((item, index) => (index === 1 ? { ...item, deckIndex: 1.5 } : item)),
      base.map((item, index) => (index === 1 ? { ...item, drawOrder: 3 } : item)),
      base.map((item, index) =>
        index === 1 ? ({ ...item, extra: 'not allowed' } as unknown as DrawnCard) : item,
      ),
    ]
    for (const drawnCards of invalidVariants) {
      expect(
        engineErrorOf(() =>
          new RuleInterpretationProvider().interpret({
            question: { category: 'general', text: QUESTION },
            spread: THREE_CARD_SPREAD,
            drawnCards,
          }),
        ),
      ).toMatchObject({ code: 'INVALID_INPUT' })
    }
    const withMissingIndex = {
      cardId: base[1]!.cardId,
      orientation: base[1]!.orientation,
      drawOrder: base[1]!.drawOrder,
      positionId: base[1]!.positionId,
    }
    const missingIndex = [base[0]!, withMissingIndex as DrawnCard, base[2]!]
    expect(
      engineErrorOf(() =>
        new RuleInterpretationProvider().interpret({
          question: { category: 'general', text: QUESTION },
          spread: THREE_CARD_SPREAD,
          drawnCards: missingIndex,
        }),
      ),
    ).toMatchObject({ code: 'INVALID_INPUT' })
  })
})
