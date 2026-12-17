import { describe, expect, it } from 'vitest'
import { buildModelContext } from './context'
import {
  TAROT_CARD_DEFINITIONS,
  TAROT_READING_COPY,
  TAROT_THREAD_DEFINITIONS,
  THREE_CARD_SPREAD,
} from '../src/content/tarot'
import { resolveMeaningBlock } from '../src/domain/tarot/meaning'
import { READING_PROMPT_VERSION } from '../src/shared/tarot/enhancement-contract'
import { makeBaselineFor, makeValidRequest } from './testing/fixtures'

function build(request = makeValidRequest(), modelId = 'fake-test-model') {
  return buildModelContext({
    request,
    baseline: makeBaselineFor(request),
    modelId,
    promptVersion: READING_PROMPT_VERSION,
  })
}

describe('buildModelContext — 白名单与方向隔离', () => {
  it('顶层、牌、牌义字段严格白名单，没有方向枚举、牌库或密钥字段', () => {
    const context = build()
    expect(Object.keys(context).sort()).toEqual(
      [
        'baseline',
        'cards',
        'modelId',
        'promptVersion',
        'question',
        'sharedThreads',
        'spread',
        'versions',
      ].sort(),
    )
    expect(context.promptVersion).toBe('reading-zh-v1')
    expect(context.modelId).toBe('fake-test-model')
    expect(context.versions).toEqual({
      contentVersion: 'tarot-content-v0.3',
      engineVersion: 'tarot-engine-v2',
      spreadVersion: 'spread-v1',
    })
    expect(context.cards).toHaveLength(3)
    expect(context.spread.positions).toHaveLength(3)
    for (const card of context.cards) {
      expect(Object.keys(card).sort()).toEqual(
        [
          'cardId',
          'cardName',
          'instruction',
          'meaning',
          'orientation',
          'orientationLabel',
          'positionId',
          'positionName',
        ].sort(),
      )
      expect(Object.keys(card.meaning).sort()).toEqual(
        ['core', 'imbalance', 'practice', 'reflectionQuestion', 'threads'].sort(),
      )
      expect(['upright', 'reversed']).toContain(card.orientation)
    }
    const serialized = JSON.stringify(context)
    for (const forbiddenKey of [
      '"domainMeanings"',
      '"imageKey"',
      '"arcana"',
      '"suit"',
      '"deck"',
      '"apiKey"',
      '"MODEL_API_KEY"',
    ]) {
      expect(serialized).not.toContain(forbiddenKey)
    }
    // 上下文只有当前请求的三张牌，不是整副牌库。
    expect(serialized).not.toContain(TAROT_CARD_DEFINITIONS[1]!.name)
    expect(context.baseline.cards).toHaveLength(3)
  })

  it('只包含当前主题与当前方向的牌义，绝不包含反方向或其它主题牌义', () => {
    const request = makeValidRequest()
    const context = build(request)
    const serialized = JSON.stringify({ ...context, baseline: undefined })
    for (const fact of request.cards) {
      const definition = TAROT_CARD_DEFINITIONS.find((card) => card.id === fact.cardId)
      if (!definition) throw new Error('fixture card missing')
      const current = resolveMeaningBlock(definition, request.question.category, fact.orientation)
      const opposite = resolveMeaningBlock(
        definition,
        request.question.category,
        fact.orientation === 'upright' ? 'reversed' : 'upright',
      )
      if (!current || !opposite) throw new Error('fixture meaning missing')
      for (const part of [
        opposite.core,
        opposite.imbalance,
        opposite.practice,
        opposite.reflectionQuestion,
      ]) {
        expect(part.length).toBeGreaterThan(0)
        expect(serialized).not.toContain(part)
      }
    }
  })

  it('按牌阵顺序输出三张牌，与请求中 cards 的排列无关', () => {
    const base = makeValidRequest()
    const shuffled = makeValidRequest({ cards: [...base.cards].reverse() })
    const context = build(shuffled)
    expect(context.cards.map((card) => card.positionId)).toEqual(['situation', 'obstacle', 'advice'])
    expect(context.cards.map((card) => card.cardId)).toEqual([
      'major-00-the-fool',
      'major-02-the-high-priestess',
      'major-03-the-empress',
    ])
    expect(context.cards.map((card) => card.orientationLabel)).toEqual(['正位', '正位', '逆位'])
    expect(context.cards.map((card) => card.instruction)).toEqual(
      THREE_CARD_SPREAD.positions.map((position) => position.instruction),
    )
  })

  it('不同主题选择对应主题牌义与主题标题', () => {
    const request = makeValidRequest({
      question: { category: 'relationship', text: '我该怎样和伴侣谈一谈最近的疏远？' },
    })
    const context = build(request)
    expect(context.question.category).toBe('relationship')
    expect(context.question.topicTitle).toBe(TAROT_READING_COPY.topics.relationship.title)
    for (const card of context.cards) {
      const definition = TAROT_CARD_DEFINITIONS.find((entry) => entry.id === card.cardId)
      const meaning = resolveMeaningBlock(definition!, 'relationship', card.orientation)
      expect(card.meaning.core).toBe(meaning!.core)
      expect(card.meaning.imbalance).toBe(meaning!.imbalance)
      expect(card.meaning.practice).toBe(meaning!.practice)
      expect(card.meaning.reflectionQuestion).toBe(meaning!.reflectionQuestion)
    }
  })

  it('共享线索只列实际至少两张牌命中的定义与参与牌位', () => {
    const request = makeValidRequest()
    const context = build(request)
    const expectedIds = TAROT_THREAD_DEFINITIONS.filter((thread) => {
      const hits = request.cards.filter((fact) => {
        const definition = TAROT_CARD_DEFINITIONS.find((entry) => entry.id === fact.cardId)!
        const meaning = resolveMeaningBlock(definition, request.question.category, fact.orientation)!
        return meaning.threads.includes(thread.id)
      })
      return hits.length >= 2
    }).map((thread) => thread.id)
    expect(context.sharedThreads.map((thread) => thread.id)).toEqual(expectedIds)
    for (const thread of context.sharedThreads) {
      expect(thread.participants.length).toBeGreaterThanOrEqual(2)
      expect(new Set(thread.participants.map((p) => p.positionId)).size).toBe(
        thread.participants.length,
      )
      const definition = TAROT_THREAD_DEFINITIONS.find((entry) => entry.id === thread.id)
      expect(thread.label).toBe(definition!.label)
      expect(thread.resonance).toBe(definition!.resonance)
      for (const participant of thread.participants) {
        const card = context.cards.find((entry) => entry.positionId === participant.positionId)!
        expect(card).toBeDefined()
        expect(card.positionName).toBe(participant.positionName)
        expect(card.meaning.threads.some((ref) => ref.id === thread.id)).toBe(true)
      }
    }
  })

  it('问题全文保留（含较长文本与需要规范化的空白）', () => {
    const longText =
      '我在过去几个月里一直思考如何把工作节奏安排得更稳，同时希望在与主管沟通时更清楚地表达自己的需要，也想了解怎样安排每次准备与复盘的时间，并且在不影响交付的前提下逐步改进自己的沟通方式'
    expect(longText.length).toBeGreaterThan(80)
    const request = makeValidRequest({ question: { category: 'career', text: longText } })
    const context = build(request)
    expect(context.question.text).toBe(longText)
    // 规则基准的摘要可能按版式截短展示，但上下文的问题字段始终保留完整规范化文本。
    expect(context.baseline.summary).toContain(longText.slice(0, 20))
  })

  it('缺少任何一张牌/牌位时拒绝构造上下文', () => {
    const base = makeValidRequest()
    const request = makeValidRequest({ cards: base.cards.slice(0, 2) })
    expect(() =>
      buildModelContext({
        request,
        baseline: makeBaselineFor(makeValidRequest()),
        modelId: 'fake-test-model',
        promptVersion: READING_PROMPT_VERSION,
      }),
    ).toThrow()
  })
})
