import { describe, expect, it } from 'vitest'
import {
  TAROT_CARD_DEFINITIONS,
  TAROT_CONTENT_VERSION,
  TAROT_DISCLAIMER,
  TAROT_READING_COPY,
  TAROT_SCHEMA_VERSION,
  THREE_CARD_SPREAD,
} from '@/content/tarot'
import { TAROT_ENGINE_VERSION } from '@/domain/tarot/versions'
import {
  validateReadingResult,
  ReadingResultValidationError,
} from '@/domain/tarot/result'
import type { EnhancementTextPatch } from '@/domain/tarot/enhancement'
import { READING_PROMPT_VERSION } from './enhancement-contract'
import { assembleAiReading } from './merge-enhancement'
import {
  ENHANCEMENT_TEST_MODEL_ID,
  ENHANCEMENT_TEST_PATCH,
  SAMPLE_ENHANCEMENT_REQUEST,
  createEnhancementResponse,
} from '@/features/reading/enhancement-test-fixtures'

const PATCH: EnhancementTextPatch = ENHANCEMENT_TEST_PATCH
const REQUEST = SAMPLE_ENHANCEMENT_REQUEST

function response(
  patch: Partial<EnhancementTextPatch> = {},
  meta: Record<string, string> = {},
): unknown {
  return {
    patch: {
      ...PATCH,
      ...patch,
      interpretations: { ...PATCH.interpretations, ...patch.interpretations },
      reflections: { ...PATCH.reflections, ...patch.reflections },
    },
    meta: {
      modelId: ENHANCEMENT_TEST_MODEL_ID,
      promptVersion: READING_PROMPT_VERSION,
      contentVersion: REQUEST.contentVersion,
      engineVersion: REQUEST.engineVersion,
      spreadVersion: REQUEST.spreadVersion,
      ...meta,
    },
  }
}

describe('assembleAiReading：完整 AI 解读装配', () => {
  it('仅使用 AI 文本，按牌位配上固定牌名、关键词与免责声明，source 为 ai', () => {
    const request = { ...REQUEST, cards: [...REQUEST.cards].reverse() }
    const result = assembleAiReading(
      { request, response: response() },
      { expectedModelId: ENHANCEMENT_TEST_MODEL_ID },
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const reading = result.value

    expect(reading.source).toBe('ai')
    expect(reading.title).toBe(TAROT_READING_COPY.title)
    expect(reading.summary).toBe(PATCH.summary)
    expect(reading.synthesis).toBe(PATCH.synthesis)
    expect(reading.actions).toEqual([PATCH.action])
    expect(reading.cautions).toEqual([PATCH.caution])
    expect(reading.progressSignal).toBe(PATCH.progressSignal)
    expect(reading.reflectionQuestions).toEqual([
      PATCH.reflections.situation,
      PATCH.reflections.obstacle,
      PATCH.reflections.advice,
    ])
    expect(reading.disclaimer).toBe(TAROT_DISCLAIMER)

    // 结果的牌顺序固定跟随牌阵，而不是调用方传入牌面事实的顺序。
    expect(reading.cards.map((card) => card.positionId)).toEqual(
      THREE_CARD_SPREAD.positions.map((position) => position.id),
    )
    for (const position of THREE_CARD_SPREAD.positions) {
      const fact = request.cards.find((entry) => entry.positionId === position.id)!
      const definition = TAROT_CARD_DEFINITIONS.find((entry) => entry.id === fact.cardId)!
      const card = reading.cards.find((entry) => entry.positionId === position.id)!
      expect(card.positionName).toBe(position.name)
      expect(card.cardId).toBe(definition.id)
      expect(card.cardName).toBe(definition.name)
      expect(card.orientation).toBe(fact.orientation)
      expect(card.keywords).toEqual([...definition.keywords])
      expect(card.interpretation).toBe(
        PATCH.interpretations[position.id as keyof typeof PATCH.interpretations],
      )
    }

    expect(reading.versionMetadata).toEqual({
      schemaVersion: TAROT_SCHEMA_VERSION,
      contentVersion: TAROT_CONTENT_VERSION,
      engineVersion: TAROT_ENGINE_VERSION,
      promptVersion: READING_PROMPT_VERSION,
      modelId: ENHANCEMENT_TEST_MODEL_ID,
    })
    expect(() =>
      validateReadingResult(reading, {
        spread: THREE_CARD_SPREAD,
        facts: request.cards,
        schemaVersion: TAROT_SCHEMA_VERSION,
        contentVersion: TAROT_CONTENT_VERSION,
        engineVersion: TAROT_ENGINE_VERSION,
        disclaimer: TAROT_DISCLAIMER,
        expectedSource: 'ai',
      }),
    ).not.toThrow()
  })

  it.each([
    ['我们最近的生活节奏不太一致，该怎样重新协商共同的相处时间？', '你们作息不一样，要是每次都由一个人定时间，另一个人就只剩下答应或推掉。趁这周的安排还没定，问问彼此哪天有空，先约一次就好。'],
    ['当我想为关系承担更多责任时，怎样判断这是关心而不是控制？', '关心和控制的区别，有时就在对方说“不用”之后。你可以先问一句“这件事你想让我帮到哪儿？”，再给对方一点时间回答。'],
  ])('同牌双问的自然综合无需点名牌位，装配不改写：%s', (text, synthesis) => {
    const request = {
      ...REQUEST,
      question: { text },
      cards: [
        { positionId: 'situation', cardId: 'minor-cups-two', orientation: 'reversed' },
        { positionId: 'obstacle', cardId: 'major-04-the-emperor', orientation: 'reversed' },
        { positionId: 'advice', cardId: 'minor-wands-eight', orientation: 'upright' },
      ],
    }
    expect(assembleAiReading({ request, response: response({ synthesis }) })).toMatchObject({
      ok: true, value: { synthesis },
    })
  })

  it('重复装配逐字段相等，同一输入不被修改', () => {
    const input = { request: REQUEST, response: response() }
    const before = JSON.stringify(input)
    const first = assembleAiReading(input)
    const second = assembleAiReading(input)
    expect(first.ok && second.ok).toBe(true)
    expect(first).toEqual(second)
    expect(JSON.stringify(input)).toBe(before)
  })

  it('装配结果与供应商对象保持独立引用', () => {
    const providerResponse = createEnhancementResponse(REQUEST)
    const result = assembleAiReading({ request: REQUEST, response: providerResponse })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    // 响应类型在编译期是只读的；这里故意绕过它，验证装配结果不共享引用。
    const mutableProvider = providerResponse as unknown as {
      patch: {
        interpretations: Record<string, string>
        reflections: Record<string, string>
        summary: string
      }
    }
    mutableProvider.patch.interpretations.situation = '供应商对象事后被改写。'
    mutableProvider.patch.reflections.situation = '供应商对象事后被改写。'
    mutableProvider.patch.summary = '供应商对象事后被改写。'
    expect(result.value.cards.find((card) => card.positionId === 'situation')?.interpretation)
      .toBe(PATCH.interpretations.situation)
    expect(result.value.reflectionQuestions[0]).toBe(PATCH.reflections.situation)
    expect(result.value.summary).toBe(PATCH.summary)
  })

  it('默认的规则存储校验仍拒绝 source 为 ai 的结果', () => {
    const assembled = assembleAiReading({ request: REQUEST, response: response() })
    expect(assembled.ok).toBe(true)
    if (!assembled.ok) return
    let caught: unknown
    try {
      validateReadingResult(assembled.value, {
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

  it('按调用方注入的当前版本组装，版本不一致时拒绝', () => {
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
    const providerResponse = response(
      {},
      { engineVersion: request.engineVersion, spreadVersion: request.spreadVersion },
    )
    const result = assembleAiReading({ request, response: providerResponse }, options)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.versionMetadata).toMatchObject({
      engineVersion: options.engineVersion,
      contentVersion: request.contentVersion,
    })
    expect(result.value.cards.map((card) => card.cardId)).toEqual(
      [...REQUEST.cards]
        .sort(
          (a, b) =>
            THREE_CARD_SPREAD.positions.findIndex((position) => position.id === a.positionId) -
            THREE_CARD_SPREAD.positions.findIndex((position) => position.id === b.positionId),
        )
        .map((fact) => fact.cardId),
    )

    expect(assembleAiReading({ request: REQUEST, response: providerResponse }, options))
      .toMatchObject({ ok: false, code: 'VERSION_MISMATCH' })
  })

  it('拒绝坏补丁、错元信息、阻断响应与伪造字段，绝不返回半份 AI 文本', () => {
    const cases: unknown[] = [
      response({ interpretations: { situation: PATCH.interpretations.situation, obstacle: PATCH.interpretations.obstacle, advice: '' } }),
      { ...response() as object, status: 'ok' },
      { status: 'blocked', category: 'crisis' },
      { patch: { ...PATCH, title: '伪造标题' }, meta: (response() as { meta: unknown }).meta },
      { patch: { ...PATCH, disclaimer: '伪造免责声明' }, meta: (response() as { meta: unknown }).meta },
      { patch: { ...PATCH, source: 'ai' }, meta: (response() as { meta: unknown }).meta },
      response({}, { modelId: '' }),
      response({}, { promptVersion: 'reading-zh-v1' }),
      response({}, { promptVersion: 'reading-zh-v2' }),
      response({}, { contentVersion: 'old' }),
      response({}, { engineVersion: 'old' }),
      response({}, { spreadVersion: 'old' }),
      response({ synthesis: '现状、阻碍、建议。' }),
      response({ interpretations: { ...PATCH.interpretations, obstacle: PATCH.interpretations.situation } }),
      response({ action: PATCH.caution }),
      { patch: PATCH, meta: (response() as { meta: unknown }).meta, status: 'blocked' },
    ]
    for (const bad of cases) {
      const result = assembleAiReading({ request: REQUEST, response: bad })
      expect(result.ok).toBe(false)
    }
    expect(assembleAiReading(
      { request: REQUEST, response: response() },
      { expectedModelId: 'other' },
    )).toMatchObject({ ok: false })
  })

  it('拒绝与当前契约不一致的问题、主题、牌组、牌阵或版本', () => {
    const badRequests: Array<[string, unknown, string]> = [
      ['空问题', { ...REQUEST, question: { ...REQUEST.question, text: '' } }, 'INVALID_INPUT'],
      ['无效主题', { ...REQUEST, question: { ...REQUEST.question, category: 'finance' } }, 'INVALID_INPUT'],
      ['重复牌位且缺失牌位', {
        ...REQUEST,
        cards: [
          REQUEST.cards[0]!,
          { ...REQUEST.cards[1]!, positionId: 'situation' },
          REQUEST.cards[2]!,
        ],
      }, 'INVALID_INPUT'],
      ['牌面事实不足三张', { ...REQUEST, cards: REQUEST.cards.slice(0, 2) }, 'INVALID_INPUT'],
      ['未知牌', { ...REQUEST, cards: [{ ...REQUEST.cards[0]!, cardId: 'major-99-unknown' }, REQUEST.cards[1]!, REQUEST.cards[2]!] }, 'INVALID_INPUT'],
      ['伪造字段', { ...REQUEST, baseline: { summary: '旧规则基准' } }, 'INVALID_INPUT'],
      ['内容版本过期', { ...REQUEST, contentVersion: 'tarot-content-v0.2' }, 'VERSION_MISMATCH'],
      ['引擎版本过期', { ...REQUEST, engineVersion: 'tarot-engine-v0' }, 'VERSION_MISMATCH'],
      ['牌阵版本过期', { ...REQUEST, spreadVersion: 'spread-v0' }, 'VERSION_MISMATCH'],
      ['未知牌阵', { ...REQUEST, spreadId: 'other-spread' }, 'INVALID_INPUT'],
      ['不安全的提问', { ...REQUEST, question: { ...REQUEST.question, text: '我真的很想死。' } }, 'QUESTION_BLOCKED'],
    ]
    for (const [label, request, code] of badRequests) {
      const result = assembleAiReading({ request, response: response() })
      expect(result, label).toMatchObject({ ok: false, code })
    }
  })
})
