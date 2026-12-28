import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import QuestionForm from './QuestionForm.vue'
import { useConfirm } from '@/components/ui/confirm'
import { INSPIRATIONS } from '@/content/question-inspirations'
import { validateQuestionDraft } from '@/features/reading/question-form'

const input = '[data-testid="question-input"]'
const career = '[data-testid="question-example-career-1"]'
const filters = '[data-testid^="question-inspiration-"]'
const options = '[data-testid^="question-example-"]'

describe('QuestionForm', () => {
  it('groups input, AI choice, error and submit before expanded optional examples', () => {
    const wrapper = mount(QuestionForm, {
      props: { text: '', errorMessage: '请先填写问题' },
      slots: {
        heading: '<h2>页面标题</h2>', guidance: '<p>提问说明</p>',
        'ai-notice': '<p>AI 说明</p>', notices: '<p>当前牌局提醒</p>',
      },
    })
    let previous = -1
    for (const label of ['页面标题', '写下此刻想探索的问题', 'AI 说明',
      '当前牌局提醒', '请先填写问题', '去洗牌', '不知道怎么问？', '提问说明']) {
      const index = wrapper.text().indexOf(label)
      expect(index, label).toBeGreaterThan(previous)
      previous = index
    }
    expect(wrapper.get<HTMLDetailsElement>('.example-disclosure').element.open).toBe(true)
  })

  it('opens examples by default, keeps a manual collapse through input, and reopens natively', async () => {
    const wrapper = mount(QuestionForm, { props: { text: '' } })
    const details = wrapper.get<HTMLDetailsElement>('.example-disclosure')
    const summary = details.get('summary')

    expect(details.element.open).toBe(true)
    await summary.trigger('click')
    expect(details.element.open).toBe(false)
    await wrapper.get(input).setValue('现在要观察什么？')
    await wrapper.setProps({ text: '现在要观察什么？' })
    expect(details.element.open).toBe(false)
    await summary.trigger('click')
    expect(details.element.open).toBe(true)
  })

  it.each(INSPIRATIONS)('filters $label locally, fills only text and toggles back', async (group) => {
    const wrapper = mount(QuestionForm, { props: { text: '' } })
    const featured = () => wrapper.findAll(options).map(button => button.text())
    const initial = featured()
    expect(initial.map(text => text.slice(0, 2))).toEqual(['关系', '事业', '选择'])
    expect(wrapper.findAll(filters).map(button => button.text())).toEqual(INSPIRATIONS.map(g => g.label))
    const filter = wrapper.get(`[data-testid="question-inspiration-${group.id}"]`)
    expect(filter.attributes('aria-pressed')).toBe('false')
    await filter.trigger('click')
    expect(filter.attributes('aria-pressed')).toBe('true')
    expect(featured()).toEqual(group.examples)
    expect(wrapper.emitted('update:text')).toBeUndefined()
    for (const button of wrapper.findAll(options)) {
      expect(validateQuestionDraft(button.text()).ok).toBe(true)
      await button.trigger('click')
    }
    expect(wrapper.emitted('update:text')).toEqual(group.examples.map(text => [text]))
    await filter.trigger('click')
    expect(featured()).toEqual(initial)
    expect(wrapper.emitted('update:category')).toBeUndefined()
    expect(wrapper.emitted('submit')).toBeUndefined()
  })

  it('allows free input and submission with no inspiration groups', async () => {
    const wrapper = mount(QuestionForm, { props: { text: '', inspirations: [] } })
    expect(wrapper.find('.question-form__examples').exists()).toBe(false)
    expect(wrapper.get(input).attributes('maxlength')).toBe('200')
    const text = '  现在要观察什么？  '
    await wrapper.get(input).setValue(text)
    await wrapper.setProps({ text })
    await wrapper.get('form').trigger('submit')
    expect(wrapper.emitted('update:text')).toEqual([[text]])
    expect(wrapper.emitted('submit')).toEqual([[]])
    expect(wrapper.text()).toContain('8/200')
  })

  it('ignores confirmation if the draft changed and cancels on unmount', async () => {
    const dialog = useConfirm()
    const wrapper = mount(QuestionForm, { props: { text: '已有问题' } })
    await wrapper.get(career).trigger('click')
    expect(dialog.request.value?.content).toBe(wrapper.get(career).text().slice(2))
    await wrapper.setProps({ text: '修改后的问题' })
    dialog.settle(true)
    await Promise.resolve()
    expect(wrapper.emitted('update:text')).toBeUndefined()
    await wrapper.get(career).trigger('click')
    wrapper.unmount()
    expect(dialog.request.value).toBeNull()
  })

  it('offers a safety rewrite and disables all edits during submission', async () => {
    const wrapper = mount(QuestionForm, { props: {
      text: '已有问题', errorMessage: '请调整问题', safetyAssessment: {
        category: 'future-prediction', action: 'reframe', message: '塔罗不能预测确定结果。',
        suggestedQuestion: '我可以观察哪些因素？',
      },
    } })
    const suggestion = wrapper.get('[data-testid="question-suggestion"]')
    expect(suggestion.text()).toContain('可以改为：我可以观察哪些因素？')
    await suggestion.trigger('click')
    await wrapper.setProps({ disabled: true })
    expect(wrapper.get(input).attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-testid="question-submit"]').text()).toBe('正在保存…')
    for (const button of wrapper.findAll('button')) {
      expect(button.attributes('disabled')).toBeDefined()
      await button.trigger('click')
    }
    await wrapper.get(input).setValue('不应更新')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.emitted('update:text')).toEqual([['我可以观察哪些因素？']])
    expect(wrapper.emitted('submit')).toBeUndefined()
  })
})
