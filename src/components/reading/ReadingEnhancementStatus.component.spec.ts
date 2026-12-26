import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { COPY } from '@/content/copy'
import ReadingEnhancementStatus from './ReadingEnhancementStatus.vue'

describe('ReadingEnhancementStatus', () => {
  it('加载态只显示加载文案，不显示规则正文或旧版确认按钮', () => {
    const wrapper = mount(ReadingEnhancementStatus, {
      props: { state: 'loading', configured: true },
    })
    expect(wrapper.get('[data-testid="ai-loading"]').attributes('role')).toBe('status')
    expect(wrapper.text()).toContain(COPY.ai.loading)
    expect(wrapper.text()).toContain(COPY.ai.loadingHint)
    expect(wrapper.find('button').exists()).toBe(false)
    expect(wrapper.text()).not.toContain(COPY.ai.confirm)
  })

  it('成功态不额外渲染来源提示，解读正文由结果视图单独呈现', () => {
    const wrapper = mount(ReadingEnhancementStatus, {
      props: { state: 'ready', configured: true },
    })
    expect(wrapper.text()).toBe('')
    expect(wrapper.find('[data-testid="ai-ready"]').exists()).toBe(false)
    expect(wrapper.find('.ai-status').exists()).toBe(false)
  })

  it('失败态使用固定说明，仅在启用时允许手动重试', async () => {
    const wrapper = mount(ReadingEnhancementStatus, {
      props: {
        state: 'unavailable',
        configured: true,
        failureMessage: COPY.ai.errors.network,
      },
    })
    const error = wrapper.get('[data-testid="ai-error"]')
    expect(error.attributes('role')).toBe('status')
    expect(error.text()).toContain(COPY.ai.errorTitle)
    expect(wrapper.get('[data-testid="ai-error-message"]').text()).toBe(COPY.ai.errors.network)
    await wrapper.get('[data-testid="ai-retry"]').trigger('click')
    expect(wrapper.emitted('retry')).toHaveLength(1)
    await wrapper.setProps({ configured: false })
    expect(wrapper.find('button').exists()).toBe(false)
  })

  it('配置存在但旧牌局没有记录说明时，不声称已发送', () => {
    const wrapper = mount(ReadingEnhancementStatus, {
      props: { state: 'idle', configured: true },
    })
    expect(wrapper.get('[data-testid="ai-skipped"]').text()).toBe(COPY.ai.skippedNote)
  })

  it('未配置时明确说明当前是规则版', () => {
    const wrapper = mount(ReadingEnhancementStatus, {
      props: { state: 'idle', configured: false },
    })
    expect(wrapper.get('[data-testid="ai-disabled"]').text()).toBe(COPY.ai.disabledNote)
  })

  it('阻断态不提供额外内容，避免把安全指引误当成解读', () => {
    const wrapper = mount(ReadingEnhancementStatus, {
      props: { state: 'blocked', configured: true },
    })
    expect(wrapper.text()).toBe('')
  })
})
