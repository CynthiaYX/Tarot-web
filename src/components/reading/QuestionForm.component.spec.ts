import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import QuestionForm from './QuestionForm.vue'
import type { QuestionCategory, QuestionSafetyAssessment } from '@/domain/tarot'
import { QUESTION_CATEGORY_OPTIONS, validateQuestionDraft } from '@/features/reading/question-form'

const futureAssessment: QuestionSafetyAssessment = {
  category: 'future-prediction',
  action: 'reframe',
  message: '塔罗不能预测确定结果。',
  suggestedQuestion: '我可以观察哪些因素？',
}

describe('QuestionForm', () => {
  it('keeps slots, controls, notices, errors and submit in reading order', () => {
    const wrapper = mount(QuestionForm, {
      props: {
        category: 'general',
        text: '',
        errorMessage: '请先填写问题',
      },
      slots: {
        heading: '<h2>页面标题</h2>',
        guidance: '<p>提问说明</p>',
        'ai-notice': '<p>AI 说明</p>',
        notices: '<p>当前牌局提醒</p>',
      },
    })

    const labels = [
      '页面标题',
      '你想从哪个方向开始？',
      '写下此刻想探索的问题',
      '可以从这些问题开始',
      '提问说明',
      'AI 说明',
      '当前牌局提醒',
      '请先填写问题',
      '开始探索',
    ]
    const text = wrapper.text()
    labels.forEach((label, index) => {
      expect(text).toContain(label)
      const previous = index > 0 ? labels[index - 1] : undefined
      if (previous !== undefined) {
        expect(text.indexOf(label)).toBeGreaterThan(text.indexOf(previous))
      }
    })
  })

  it.each<{ category: QuestionCategory; examples: string[] }>([
    { category: 'general', examples: ['general', 'relationship', 'career'] },
    { category: 'relationship', examples: ['relationship', 'career', 'personal-growth'] },
    { category: 'career', examples: ['career', 'relationship', 'personal-growth'] },
    { category: 'personal-growth', examples: ['personal-growth', 'relationship', 'career'] },
    { category: 'decision', examples: ['decision', 'relationship', 'career'] },
  ])('prioritizes $category in three distinct examples', ({ category, examples }) => {
    const wrapper = mount(QuestionForm, {
      props: { category, text: '' },
    })

    expect(wrapper.findAll('[data-testid^="question-category-"]')).toHaveLength(5)
    expect(
      wrapper.findAll('[data-testid^="question-example-"]').map(
        (button) => button.attributes('data-testid'),
      ),
    ).toEqual(examples.map((value) => `question-example-${value}`))
  })

  it('emits raw input, category changes and one submit event', async () => {
    const wrapper = mount(QuestionForm, {
      props: { category: 'general', text: '' },
    })
    const input = wrapper.get('[data-testid="question-input"]')

    expect(input.attributes('maxlength')).toBe('200')
    await wrapper.get('[data-testid="question-category-career"]').trigger('click')
    await input.setValue('  现在要观察什么？  ')
    await wrapper.setProps({ text: '  现在要观察什么？  ' })
    await wrapper.get('form').trigger('submit')

    expect(wrapper.emitted('update:category')).toEqual([['career']])
    expect(wrapper.emitted('update:text')).toEqual([['  现在要观察什么？  ']])
    expect(wrapper.emitted('submit')).toHaveLength(1)
    expect(wrapper.text()).toContain('8/200')
  })

  it.each(QUESTION_CATEGORY_OPTIONS)('labels the $value example but only fills its valid question', async ({ value, label, example }) => {
    const wrapper = mount(QuestionForm, { props: { category: value, text: '' } })
    const button = wrapper.get(`[data-testid="question-example-${value}"]`)
    expect(button.text()).toContain(label)
    await button.trigger('click')
    expect(wrapper.emitted('update:text')).toEqual([[example]])
    expect(wrapper.emitted('update:category')).toBeUndefined()
    expect(validateQuestionDraft(value, example).ok).toBe(true)
  })

  it('renders a clickable suggestion, examples and the disabled state', async () => {
    const wrapper = mount(QuestionForm, {
      props: {
        category: 'general',
        text: '已有问题',
        errorMessage: '请调整问题',
        safetyAssessment: futureAssessment,
      },
    })

    expect(wrapper.get('[data-testid="question-suggestion"]').text()).toContain(
      '可以改为：我可以观察哪些因素？',
    )
    await wrapper.get('[data-testid="question-suggestion"]').trigger('click')
    expect(wrapper.emitted('update:category')).toBeUndefined()
    await wrapper.get('[data-testid="question-example-career"]').trigger('click')

    expect(wrapper.emitted('update:text')).toEqual([
      ['我可以观察哪些因素？'],
      ['手上两个项目都在赶进度，我怎么跟主管商量先做哪个？'],
    ])
    expect(wrapper.emitted('update:category')).toEqual([['career']])

    const disabled = mount(QuestionForm, {
      props: { category: 'general', text: '', disabled: true },
    })
    await disabled.get('[data-testid="question-category-career"]').trigger('click')
    await disabled.get('[data-testid="question-input"]').setValue('不应更新')
    await disabled.get('[data-testid="question-example-career"]').trigger('click')
    await disabled.get('form').trigger('submit')

    expect(disabled.get('[data-testid="question-input"]').attributes('disabled')).toBeDefined()
    expect(disabled.get('[data-testid="question-submit"]').text()).toBe('正在保存…')
    expect(disabled.emitted('update:category')).toBeUndefined()
    expect(disabled.emitted('update:text')).toBeUndefined()
    expect(disabled.emitted('submit')).toBeUndefined()
  })
})

describe('QuestionForm with gated categories', () => {
  it('renders only available categories and their example ordering', async () => {
    const wrapper = mount(QuestionForm, {
      props: { category: 'general', text: '', availableCategories: ['general', 'career'] },
    })

    expect(wrapper.findAll('[data-testid^="question-category-"]').map((button) => button.attributes('data-testid')).sort()).toEqual([
      'question-category-career',
      'question-category-general',
    ])
    expect(wrapper.findAll('[data-testid^="question-example-"]').map((button) => button.attributes('data-testid'))).toEqual([
      'question-example-general',
      'question-example-career',
    ])

    await wrapper.setProps({ category: 'career' })
    expect(wrapper.findAll('[data-testid^="question-example-"]').map((button) => button.attributes('data-testid'))).toEqual([
      'question-example-career',
      'question-example-general',
    ])
  })

  it('keeps the five-category order when every category is available', () => {
    const wrapper = mount(QuestionForm, {
      props: { category: 'general', text: '' },
    })

    expect(wrapper.findAll('[data-testid^="question-category-"]').map((button) => button.attributes('data-testid'))).toEqual([
      'question-category-relationship',
      'question-category-career',
      'question-category-personal-growth',
      'question-category-decision',
      'question-category-general',
    ])
    expect(wrapper.findAll('[data-testid^="question-example-"]').map((button) => button.attributes('data-testid'))).toEqual([
      'question-example-general',
      'question-example-relationship',
      'question-example-career',
    ])
  })
})
