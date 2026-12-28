import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import ReadingResultView from '@/components/reading/ReadingResultView.vue'
import type {
  EnhancementPosition,
  ReadingResult,
} from '@/domain/tarot'
import { assembleAiReading } from '@/shared/tarot/merge-enhancement'
import {
  ENHANCEMENT_TEST_PATCH,
  createEnhancementResponse,
} from '@/features/reading/enhancement-test-fixtures'
import { buildEnhancementRequest } from '@/features/reading/enhancement-request'
import {
  createCompletedResult,
  createCompletedSession,
} from '@/test/component/fixtures'

const QUESTION = createCompletedSession().question.text

/** 经由正式装配逻辑产出纯 AI 结果：完整 AI 文本 + 固定牌面事实。 */
function aiResult(): ReadingResult {
  const built = buildEnhancementRequest(createCompletedSession())
  if (!built.ok) throw new Error(`fixture request invalid: ${built.code}`)
  const assembled = assembleAiReading({
    request: built.request,
    response: createEnhancementResponse(built.request),
  })
  if (!assembled.ok) throw new Error(`fixture result invalid: ${assembled.code}`)
  return assembled.value
}

describe('ReadingResultView · 纯 AI 解读展示', () => {
  it('完整摘要以插值渲染且不执行注入标签，不显示 AI 来源提示', () => {
    const hostileSummary = '<img src=x onerror="alert(1)"> AI 摘要文字'
    const wrapper = mount(ReadingResultView, {
      props: {
        // 正式装配会拒绝含标签的文本；这里直接覆盖展示字段验证视图层转义。
        result: { ...createCompletedResult(), summary: hostileSummary },
        assets: {},
        question: QUESTION,
      },
    })
    expect(wrapper.find('[data-testid="result-source-badge"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="ai-ready"]').exists()).toBe(false)
    expect(wrapper.find('.result-heading').text()).not.toContain('AI 解读')
    expect(wrapper.text()).not.toContain('AI 辅助解读')
    expect(wrapper.get('.result-summary').text()).toBe(hostileSummary)
    // 牌面资源自身可能包含 <img>；这里断言注入文本没有在摘要区生成任何元素。
    expect(wrapper.findAll('.result-summary img')).toHaveLength(0)
    expect(wrapper.find('img[src="x"]').exists()).toBe(false)
    expect(wrapper.html()).toContain('&lt;img src=x onerror=')
    expect(wrapper.html()).not.toContain('<img src=x')
  })

  it('完整 AI 文本不改变八区块顺序；固定牌位名、关键词与 AI 解读逐牌呈现', () => {
    const fixed = createCompletedResult()
    const ai = aiResult()
    expect(ai.source).toBe('ai')
    const wrapper = mount(ReadingResultView, {
      props: { result: ai, assets: {}, question: QUESTION },
    })

    expect(wrapper.find('[data-testid="result-source-badge"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="ai-ready"]').exists()).toBe(false)
    expect(
      wrapper
        .findAll('[data-block]')
        .map((element) => element.attributes('data-block')),
    ).toEqual([
      'heading',
      'synthesis',
      'cards',
      'actions',
      'cautions',
      'progress',
      'reflection',
      'controls',
    ])
    expect(wrapper.findAll('[data-testid^="result-card-"]')).toHaveLength(3)
    for (const original of fixed.cards) {
      const rendered = wrapper.get(
        `[data-testid="result-card-${original.positionId}"]`,
      )
      expect(rendered.get('.position-name').text()).toBe(original.positionName)
      expect(rendered.get('.position-name').text()).toBe(ai.cards.find((card) => card.positionId === original.positionId)?.positionName)
      expect(rendered.get('.interpretation').text()).toBe(
        ENHANCEMENT_TEST_PATCH.interpretations[
          original.positionId as EnhancementPosition
        ],
      )
      expect(
        rendered
          .findAll('.keyword')
          .map((keyword) => keyword.text()),
      ).toEqual(original.keywords)
    }
    expect(wrapper.get('.result-summary').text()).toBe(
      ENHANCEMENT_TEST_PATCH.summary,
    )
    expect(wrapper.get('[data-block="synthesis"] .section-copy').text()).toBe(
      ENHANCEMENT_TEST_PATCH.synthesis,
    )
    expect(wrapper.get('[data-block="actions"] .list-item').text()).toBe(
      ENHANCEMENT_TEST_PATCH.action,
    )
    expect(wrapper.get('[data-block="cautions"] .list-item').text()).toBe(
      ENHANCEMENT_TEST_PATCH.caution,
    )
    expect(wrapper.get('[data-block="progress"] .section-copy').text()).toBe(
      ENHANCEMENT_TEST_PATCH.progressSignal,
    )
    expect(
      wrapper
        .findAll('[data-block="reflection"] .list-item')
        .map((item) => item.text()),
    ).toEqual([
      ENHANCEMENT_TEST_PATCH.reflections.situation,
      ENHANCEMENT_TEST_PATCH.reflections.obstacle,
      ENHANCEMENT_TEST_PATCH.reflections.advice,
    ])
    expect(wrapper.get('[data-testid="result-question"]').text()).toBe(QUESTION)
  })

  it('非 AI 来源仍只按传入数据展示标题和摘要，不额外显示来源徽标', () => {
    const ai = aiResult()
    const wrapper = mount(ReadingResultView, {
      props: {
        result: {
          ...ai,
          source: 'rules',
          title: '规则兜底标题',
          summary: '规则兜底摘要',
        } as unknown as ReadingResult,
        assets: {},
        question: QUESTION,
      },
    })
    expect(wrapper.find('[data-testid="result-source-badge"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="ai-ready"]').exists()).toBe(false)
    expect(wrapper.get('.result-title').text()).toBe('规则兜底标题')
    // 组件本身仍按传入领域对象渲染；正式链路已保证不会产出 rules/hybrid。
    expect(wrapper.get('.result-summary').text()).toBe('规则兜底摘要')
  })

  it('enhancement 插槽位于问题之后、heading 之前，不参与八区块计数', () => {
    const wrapper = mount(ReadingResultView, {
      props: { result: aiResult(), assets: {}, question: QUESTION },
      slots: {
        enhancement: '<div data-testid="ai-slot-probe">增强面板探针</div>',
      },
    })

    const slot = wrapper.get('[data-testid="ai-slot-probe"]')
    expect(slot.text()).toBe('增强面板探针')
    const question = wrapper.get('[data-testid="result-question"]')
    const questionBlock = question.element.parentElement
    expect(questionBlock?.classList.contains('result-question')).toBe(true)
    expect(questionBlock?.parentElement).toBe(slot.element.parentElement)
    expect(questionBlock?.nextElementSibling).toBe(slot.element)
    expect(slot.element.nextElementSibling?.getAttribute('data-block')).toBe(
      'heading',
    )
    expect(wrapper.findAll('[data-block]')).toHaveLength(8)
  })
})
