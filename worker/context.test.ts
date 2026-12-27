import { describe, expect, it } from 'vitest'
import { buildModelContext } from './context'
import {
  TAROT_CARD_DEFINITIONS,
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
    expect(Object.keys(context)).toEqual(['question', 'cards'])
    expect(context.question).toEqual({ text: makeValidRequest().question.text, topic: '事业' })
    expect(context.cards).toHaveLength(3)
    for (const card of context.cards) {
      expect(Object.keys(card).sort()).toEqual(
        [
          'cardName',
          'instruction',
          'meaning',
          'orientationLabel',
          'positionId',
          'positionName',
        ].sort(),
      )
      expect(Object.keys(card.meaning).sort()).toEqual(
        ['core', 'examples', 'imbalance', 'threads'],
      )
      expect(Object.keys(card.meaning.examples).sort()).toEqual(['practice', 'reflectionQuestion'])
      expect(['正位', '逆位']).toContain(card.orientationLabel)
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
    expect(context.cards.map((card) => card.cardName)).toEqual(['愚者', '女祭司', '皇后'])
    expect(context.cards.map((card) => card.orientationLabel)).toEqual(['正位', '正位', '逆位'])
    expect(context.cards.map((card) => card.instruction)).toEqual(
      THREE_CARD_SPREAD.positions.map((position) => position.instruction),
    )
  })

  it.each([
    ['general', '综合'], ['career', '事业'], ['decision', '选择'],
    ['relationship', '关系'], ['personal-growth', '成长'],
  ] as const)('主题 %s 采用真实中文名称和相应牌义，独立标出实践与反思举例', (category, topic) => {
    const request = makeValidRequest({ question: { category, text: '我该怎么开口？' } })
    const context = build(request)
    expect(context.question).toEqual({ text: request.question.text, topic })
    for (const card of context.cards) {
      const fact = request.cards.find((entry) => entry.positionId === card.positionId)!
      const definition = TAROT_CARD_DEFINITIONS.find((entry) => entry.id === fact.cardId)!
      const meaning = resolveMeaningBlock(definition, category, fact.orientation)!
      expect(card.cardName).toBe(definition.name)
      expect(card.meaning.core).toBe(meaning.core)
      expect(card.meaning.imbalance).toBe(meaning.imbalance)
      expect(card.meaning.examples).toEqual({
        practice: meaning.practice,
        reflectionQuestion: meaning.reflectionQuestion,
      })
      expect(card.meaning.threads).toEqual(
        meaning.threads.map((id) => TAROT_THREAD_DEFINITIONS.find((thread) => thread.id === id)!.label),
      )
    }
  })

  it('同牌同主题只改一个条件时原样保留差异，不把推断写入牌义', () => {
    const text = '我要和主管谈反馈，只能发消息，怎么开口？'
    const revised = text.replace('只能发消息', '只能当面说')
    const first = build(makeValidRequest({ question: { category: 'career', text } }))
    const second = build(makeValidRequest({ question: { category: 'career', text: revised } }))
    expect(first.question.text).toBe(text)
    expect(second).toEqual({ ...first, question: { text: revised, topic: '事业' } })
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
