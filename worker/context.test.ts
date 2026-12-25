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
import { makeValidRequest } from './testing/fixtures'

function build(request = makeValidRequest(), modelId = 'fake-test-model') {
  return buildModelContext({
    request,
    modelId,
    promptVersion: READING_PROMPT_VERSION,
  })
}

describe('buildModelContext — 白名单与方向隔离', () => {
  it('顶层、牌、牌义字段严格白名单，没有方向枚举、牌库或密钥字段', () => {
    const context = build()
    expect(Object.keys(context).sort()).toEqual(
      [
        'cards',
        'modelId',
        'promptVersion',
        'question',
        'spread',
        'versions',
      ].sort(),
    )
    expect(context.promptVersion).toBe('reading-zh-v2')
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
      '"baseline"',
      '"sharedThreads"',
    ]) {
      expect(serialized).not.toContain(forbiddenKey)
    }
    // 上下文只有当前请求的三张牌，不是整副牌库。
    expect(serialized).not.toContain(TAROT_CARD_DEFINITIONS[1]!.name)
  })

  it('只包含当前主题与当前方向的牌义，绝不包含反方向或其它主题牌义', () => {
    const request = makeValidRequest()
    const context = build(request)
    const serialized = JSON.stringify(context)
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

  it('只保留每张牌当前方向的固定线索引用，不生成共享线索或规则基准', () => {
    const request = makeValidRequest()
    const context = build(request)
    expect(context).not.toHaveProperty('baseline')
    expect(context).not.toHaveProperty('sharedThreads')
    const serialized = JSON.stringify(context)
    for (const forbidden of ['"baseline"', '"sharedThreads"', '"participants"', '"resonance"']) {
      expect(serialized).not.toContain(forbidden)
    }
    for (const card of context.cards) {
      const definition = TAROT_CARD_DEFINITIONS.find((entry) => entry.id === card.cardId)!
      const meaning = resolveMeaningBlock(definition, request.question.category, card.orientation)!
      expect(card.meaning.threads).toEqual(
        meaning.threads.map((threadId) => ({
          id: threadId,
          label: TAROT_THREAD_DEFINITIONS.find((thread) => thread.id === threadId)!.label,
        })),
      )
    }
  })

  it('问题全文保留（含较长文本与需要规范化的空白）', () => {
    const longText =
      '我在过去几个月里一直思考如何把工作节奏安排得更稳，同时希望在与主管沟通时更清楚地表达自己的需要，也想了解怎样安排每次准备与复盘的时间，并且在不影响交付的前提下逐步改进自己的沟通方式'
    expect(longText.length).toBeGreaterThan(80)
    const request = makeValidRequest({ question: { category: 'career', text: longText } })
    const context = build(request)
    expect(context.question.text).toBe(longText)
    expect(JSON.stringify(context)).toContain(longText)
  })

  it('缺少任何一张牌/牌位时拒绝构造上下文', () => {
    const base = makeValidRequest()
    const request = makeValidRequest({ cards: base.cards.slice(0, 2) })
    expect(() =>
      buildModelContext({
        request,
        modelId: 'fake-test-model',
        promptVersion: READING_PROMPT_VERSION,
      }),
    ).toThrow()
  })
})
