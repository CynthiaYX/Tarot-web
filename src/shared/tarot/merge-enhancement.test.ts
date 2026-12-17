import { describe, expect, it } from 'vitest'
import {
  TAROT_CONTENT_VERSION,
  TAROT_SCHEMA_VERSION,
  THREE_CARD_SPREAD,
} from '../../content/tarot'
import { TAROT_ENGINE_VERSION } from '../../domain/tarot/versions'
import {
  validateReadingResult,
  ReadingResultValidationError,
} from '../../domain/tarot/result'
import type { ReadingResult } from '../../domain/tarot/types'
import type { EnhancementRequest, EnhancementTextPatch } from '../../domain/tarot/enhancement'
import { READING_PROMPT_VERSION } from './enhancement-contract'
import { mergeEnhancement } from './merge-enhancement'
import { createRuleBaseline } from './rule-baseline'

const REQUEST: EnhancementRequest = {
  question: { category: 'career', text: '我该怎样向主管争取更多反馈？' },
  spreadId: 'situation-obstacle-advice',
  spreadVersion: 'spread-v1',
  contentVersion: TAROT_CONTENT_VERSION,
  engineVersion: TAROT_ENGINE_VERSION,
  cards: [
    { positionId: 'situation', cardId: 'major-00-the-fool', orientation: 'upright' },
    { positionId: 'obstacle', cardId: 'major-02-the-high-priestess', orientation: 'upright' },
    { positionId: 'advice', cardId: 'major-03-the-empress', orientation: 'reversed' },
  ],
}

const PATCH: EnhancementTextPatch = {
  summary: '这次询问可以从一次小范围尝试开始。',
  interpretations: {
    situation: '先观察工作里哪些部分适合迈出很轻的一步。',
    obstacle: '别急着把暂时没听到的反馈理解为否定。',
    advice: '试着把请求缩小到一项具体的成果。',
  },
  synthesis: '现状中的试探会影响沟通的节奏，阻碍里的沉默会放大猜测，因此建议把请求落到一件可核实的小事。',
  action: '本周约一次短谈，只问一个关于现有成果的问题。',
  caution: '留意自己是否把沉默当成已经拒绝。',
  reflections: {
    situation: '哪一个小尝试成本最低？',
    obstacle: '还有哪些事实没有确认？',
    advice: '下一次谈话前可以准备什么？',
  },
}

function baseline(): ReadingResult {
  return createRuleBaseline({
    question: REQUEST.question,
    facts: [...REQUEST.cards].reverse(),
    spread: THREE_CARD_SPREAD,
    versions: {
      schemaVersion: TAROT_SCHEMA_VERSION,
      contentVersion: TAROT_CONTENT_VERSION,
      engineVersion: TAROT_ENGINE_VERSION,
    },
  })
}

function response(patch: Partial<EnhancementTextPatch> = {}, meta: Record<string, string> = {}) {
  return {
    patch: {
      ...PATCH,
      ...patch,
      interpretations: { ...PATCH.interpretations, ...patch.interpretations },
      reflections: { ...PATCH.reflections, ...patch.reflections },
    },
    meta: {
      modelId: 'model-test',
      promptVersion: READING_PROMPT_VERSION,
      contentVersion: REQUEST.contentVersion,
      engineVersion: REQUEST.engineVersion,
      spreadVersion: REQUEST.spreadVersion,
      ...meta,
    },
  }
}

describe('增强结果合并', () => {
  it('仅替换文字，按牌位继承事实并保留本地结构', () => {
    const base = baseline()
    const baseBefore = JSON.stringify(base)
    const request = { ...REQUEST, cards: [...REQUEST.cards].reverse() }
    const result = mergeEnhancement(
      { baseline: base, request, response: response() },
      { expectedModelId: 'model-test' },
    )
    expect(result.ok).toBe(true)
    expect(JSON.stringify(base)).toBe(baseBefore)
    if (!result.ok) return
    const hybrid = result.value
    expect(hybrid.source).toBe('hybrid')
    expect(hybrid.summary).toBe(PATCH.summary)
    expect(hybrid.title).toBe(base.title)
    expect(hybrid.disclaimer).toBe(base.disclaimer)
    expect(hybrid.actions).toEqual([PATCH.action])
    expect(hybrid.cautions).toEqual([PATCH.caution])
    expect(hybrid.reflectionQuestions).toEqual([
      PATCH.reflections.situation,
      PATCH.reflections.obstacle,
      PATCH.reflections.advice,
    ])
    expect(hybrid.cards.map((card) => [card.positionId, card.cardId, card.orientation, card.keywords])).toEqual(
      base.cards.map((card) => [card.positionId, card.cardId, card.orientation, card.keywords]),
    )
    for (const card of hybrid.cards) {
      expect(card.interpretation).toBe(PATCH.interpretations[card.positionId as keyof typeof PATCH.interpretations])
    }
    expect(hybrid.versionMetadata).toMatchObject({
      ...base.versionMetadata,
      promptVersion: READING_PROMPT_VERSION,
      modelId: 'model-test',
    })
    expect(() =>
      validateReadingResult(hybrid, {
        spread: THREE_CARD_SPREAD,
        facts: REQUEST.cards,
        schemaVersion: TAROT_SCHEMA_VERSION,
        contentVersion: TAROT_CONTENT_VERSION,
        engineVersion: TAROT_ENGINE_VERSION,
        expectedSource: 'hybrid',
      }),
    ).not.toThrow()
  })

  it('重复合并逐字段相等，同一输入不被修改', () => {
    const input = { baseline: baseline(), request: REQUEST, response: response() }
    const before = JSON.stringify(input)
    const first = mergeEnhancement(input)
    const second = mergeEnhancement(input)
    expect(first.ok && second.ok).toBe(true)
    expect(first).toEqual(second)
    expect(JSON.stringify(input)).toBe(before)
  })

  it('按调用方注入的当前版本重建基准，并让合并结果保持独立引用', () => {
    const spread = { ...THREE_CARD_SPREAD, version: 'spread-test' }
    const options = {
      engineVersion: 'tarot-engine-test',
      spreadVersion: spread.version,
      spread,
    }
    const request = {
      ...REQUEST,
      engineVersion: options.engineVersion,
      spreadVersion: options.spreadVersion,
    }
    const base = createRuleBaseline({
      question: request.question,
      facts: request.cards,
      spread,
      versions: {
        schemaVersion: TAROT_SCHEMA_VERSION,
        contentVersion: request.contentVersion,
        engineVersion: request.engineVersion,
      },
    }, {
      expectedSpread: spread,
      expectedVersions: {
        schemaVersion: TAROT_SCHEMA_VERSION,
        contentVersion: request.contentVersion,
        engineVersion: request.engineVersion,
      },
    })
    const providerResponse = response(
      {},
      { engineVersion: request.engineVersion, spreadVersion: request.spreadVersion },
    )
    const result = mergeEnhancement(
      { baseline: base, request, response: providerResponse },
      options,
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.versionMetadata).toMatchObject({
      engineVersion: options.engineVersion,
    })
    providerResponse.patch.interpretations.situation = '供应商对象事后被改写。'
    providerResponse.patch.reflections.situation = '供应商对象事后被改写。'
    expect(result.value.cards.find((card) => card.positionId === 'situation')?.interpretation)
      .toBe(PATCH.interpretations.situation)
    expect(result.value.reflectionQuestions[0]).toBe(PATCH.reflections.situation)
  })

  it('默认的规则存储校验仍拒绝 hybrid', () => {
    const merged = mergeEnhancement({ baseline: baseline(), request: REQUEST, response: response() })
    expect(merged.ok).toBe(true)
    if (!merged.ok) return
    let caught: unknown
    try {
      validateReadingResult(merged.value, {
        spread: THREE_CARD_SPREAD,
        facts: REQUEST.cards,
        schemaVersion: TAROT_SCHEMA_VERSION,
        contentVersion: TAROT_CONTENT_VERSION,
        engineVersion: TAROT_ENGINE_VERSION,
      })
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(ReadingResultValidationError)
    expect((caught as ReadingResultValidationError).reason).toBe('invalid-shape')
  })

  it('拒绝被改动的问题、主题、牌局、牌阵或基准版本', () => {
    const base = baseline()
    expect(mergeEnhancement({ baseline: { ...base, summary: '被替换的基准' }, request: REQUEST, response: response() })).toMatchObject({ ok: false, code: 'VERSION_MISMATCH' })
    expect(mergeEnhancement({ baseline: base, request: { ...REQUEST, question: { ...REQUEST.question, text: '我该如何学习沟通？' } }, response: response() })).toMatchObject({ ok: false, code: 'VERSION_MISMATCH' })
    expect(mergeEnhancement({ baseline: base, request: { ...REQUEST, question: { ...REQUEST.question, category: 'general' } }, response: response() })).toMatchObject({ ok: false, code: 'VERSION_MISMATCH' })
    const wrongCards = { ...REQUEST, cards: [{ ...REQUEST.cards[1], positionId: 'situation' }, { ...REQUEST.cards[0], positionId: 'obstacle' }, REQUEST.cards[2]] }
    expect(mergeEnhancement({ baseline: base, request: wrongCards, response: response() })).toMatchObject({ ok: false, code: 'VERSION_MISMATCH' })
    expect(mergeEnhancement({ baseline: base, request: { ...REQUEST, contentVersion: 'tarot-content-v0.2' }, response: response() })).toMatchObject({ ok: false, code: 'VERSION_MISMATCH' })
    expect(mergeEnhancement({ baseline: base, request: { ...REQUEST, spreadVersion: 'spread-v0' }, response: response() })).toMatchObject({ ok: false, code: 'VERSION_MISMATCH' })
    expect(mergeEnhancement({ baseline: { ...base, source: 'ai' }, request: REQUEST, response: response() })).toMatchObject({ ok: false })
  })

  it('拒绝坏补丁、错元信息、阻断响应与伪造字段，绝不返回半份 hybrid', () => {
    const base = baseline()
    const cases: unknown[] = [
      response({ interpretations: { situation: PATCH.interpretations.situation, obstacle: PATCH.interpretations.obstacle, advice: '' } }),
      { ...response(), status: 'ok' },
      { status: 'blocked', category: 'crisis' },
      { patch: { ...PATCH, title: '伪造标题' }, meta: response().meta },
      { patch: { ...PATCH, disclaimer: '伪造免责声明' }, meta: response().meta },
      { patch: { ...PATCH, source: 'hybrid' }, meta: response().meta },
      response({}, { modelId: '' }),
      response({}, { promptVersion: 'reading-zh-v0' }),
      response({}, { contentVersion: 'old' }),
      response({}, { engineVersion: 'old' }),
      response({}, { spreadVersion: 'old' }),
      response({ synthesis: '现状、阻碍、建议。' }),
      response({ interpretations: { ...PATCH.interpretations, obstacle: PATCH.interpretations.situation } }),
      response({ action: PATCH.caution }),
    ]
    for (const bad of cases) {
      const result = mergeEnhancement({ baseline: base, request: REQUEST, response: bad })
      expect(result.ok).toBe(false)
    }
    expect(mergeEnhancement({ baseline: base, request: REQUEST, response: response() }, { expectedModelId: 'other' }).ok).toBe(false)
  })
})
