import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import ReadingResultView from '@/components/reading/ReadingResultView.vue'
import { COPY } from '@/content/copy'
import type {
  EnhancementPosition,
  ReadingResult,
} from '@/domain/tarot'
import type { ReadingResult as DomainReadingResult } from '@/domain/tarot'
import { createCompletedSession } from '@/test/component/fixtures'
import { ENHANCEMENT_TEST_PATCH } from '@/features/reading/enhancement-test-fixtures'

const QUESTION = createCompletedSession().question.text

function baselineResult(): DomainReadingResult {
  const result = createCompletedSession().result
  if (!result) throw new Error('fixture result missing')
  return result
}

function hybridResult(overrides: Partial<ReadingResult> = {}): ReadingResult {
  const base = baselineResult()
  return {
    ...base,
    source: 'hybrid',
    summary: ENHANCEMENT_TEST_PATCH.summary,
    synthesis: ENHANCEMENT_TEST_PATCH.synthesis,
    cards: base.cards.map((card) => ({
      ...card,
      interpretation:
        ENHANCEMENT_TEST_PATCH.interpretations[
          card.positionId as EnhancementPosition
        ],
    })),
    actions: [ENHANCEMENT_TEST_PATCH.action],
    cautions: [ENHANCEMENT_TEST_PATCH.caution],
    reflectionQuestions: [
      ENHANCEMENT_TEST_PATCH.reflections.situation,
      ENHANCEMENT_TEST_PATCH.reflections.obstacle,
      ENHANCEMENT_TEST_PATCH.reflections.advice,
    ],
    ...overrides,
  }
}

describe('ReadingResultView · 步骤05 增强展示', () => {
  it('规则版不显示增强标记；混合版以 Vue 插值渲染并标记「AI 辅助解读」', () => {
    const rules = mount(ReadingResultView, {
      props: { result: baselineResult(), assets: {}, question: QUESTION },
    })
    expect(rules.find('[data-testid="result-source-badge"]').exists()).toBe(false)

    const hostileSummary = '<img src=x onerror="alert(1)"> 增强摘要文字'
    const hybrid = mount(ReadingResultView, {
      props: {
        result: hybridResult({ summary: hostileSummary }),
        assets: {},
        question: QUESTION,
      },
    })
    expect(
      hybrid.get('[data-testid="result-source-badge"]').text(),
    ).toBe('AI 辅助解读')
    expect(hybrid.get('[data-testid="result-source-badge"]').text()).toBe(
      COPY.ai.badge,
    )
    expect(hybrid.get('.result-summary').text()).toBe(hostileSummary)
    // 牌面资源自身可能包含 <img>；这里断言注入文本没有在摘要区生成任何元素。
    expect(hybrid.findAll('.result-summary img')).toHaveLength(0)
    expect(hybrid.find('img[src="x"]').exists()).toBe(false)
    expect(hybrid.html()).toContain('&lt;img src=x onerror=')
    expect(hybrid.html()).not.toContain('<img src=x')
  })

  it('混合版不改变七区块顺序；卡片仍按原牌位/牌名呈现，只替换对应牌位的解读文字', () => {
    const base = baselineResult()
    const hybridData = hybridResult()
    const wrapper = mount(ReadingResultView, {
      props: { result: hybridData, assets: {}, question: QUESTION },
    })

    expect(
      wrapper
        .findAll('[data-block]')
        .map((element) => element.attributes('data-block')),
    ).toEqual([
      'heading',
      'cards',
      'synthesis',
      'actions',
      'cautions',
      'reflection',
      'controls',
    ])
    expect(wrapper.findAll('[data-testid^="result-card-"]')).toHaveLength(3)
    for (const original of base.cards) {
      const rendered = wrapper.get(
        `[data-testid="result-card-${original.positionId}"]`,
      )
      expect(rendered.get('.position-name').text()).toBe(original.positionName)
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
    expect(wrapper.get('[data-testid="result-question"]').text()).toBe(
      QUESTION,
    )
  })

  it('enhancement 插槽位于问题之后、heading 之前，不参与七区块计数', () => {
    const wrapper = mount(ReadingResultView, {
      props: { result: baselineResult(), assets: {}, question: QUESTION },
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
    expect(wrapper.findAll('[data-block]')).toHaveLength(7)
  })
})
