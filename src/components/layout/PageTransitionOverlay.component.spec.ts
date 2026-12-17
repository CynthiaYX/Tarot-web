import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import PageTransitionOverlay from '@/components/layout/PageTransitionOverlay.vue'
import type { PageTransitionState } from '@/features/reading/page-transition'

function state(overrides: Partial<PageTransitionState> = {}): PageTransitionState {
  return {
    phase: 'loading',
    kind: 'reading',
    mode: 'full',
    slow: false,
    locked: true,
    ...overrides,
  }
}

describe('PageTransitionOverlay', () => {
  it('空闲时从无障碍树隐藏，且不输出加载提示', () => {
    const wrapper = mount(PageTransitionOverlay, {
      props: { state: state({ phase: 'idle', kind: null, slow: false }) },
    })

    expect(wrapper.attributes('aria-hidden')).toBe('true')
    expect(wrapper.attributes('data-phase')).toBe('idle')
    expect(wrapper.find('[role="status"]').exists()).toBe(false)
    expect(wrapper.find('.reading-ritual').exists()).toBe(false)
  })

  it('提问后展示三张牌背，加载超过提示延迟才输出状态文字', async () => {
    const wrapper = mount(PageTransitionOverlay, {
      props: { state: state({ phase: 'entering' }) },
    })

    expect(wrapper.attributes('aria-hidden')).toBeUndefined()
    expect(wrapper.classes()).toContain('mode-full')
    expect(wrapper.classes()).toContain('is-entering')
    expect(wrapper.classes()).not.toContain('has-hint')
    expect(wrapper.findAll('.reading-card')).toHaveLength(3)
    expect(wrapper.find('[role="status"]').exists()).toBe(false)

    await wrapper.setProps({ state: state({ phase: 'loading', slow: true }) })

    const hint = wrapper.get('[data-testid="page-transition-hint"]')
    expect(hint.text()).toBe('正在准备牌阵…')
    expect(hint.attributes('role')).toBe('status')
    expect(hint.attributes('aria-live')).toBe('polite')
    expect(wrapper.classes()).toContain('has-hint')
    expect(wrapper.find('.reading-ritual').exists()).toBe(true)
  })

  it('解读阶段展示向中心汇聚的三颗星点与核心星芒', () => {
    const wrapper = mount(PageTransitionOverlay, {
      props: {
        state: state({
          phase: 'loading',
          kind: 'result',
          mode: 'reduced',
          slow: true,
        }),
      },
    })

    expect(wrapper.classes()).toContain('kind-result')
    expect(wrapper.classes()).toContain('mode-reduced')
    expect(wrapper.findAll('.gather-star')).toHaveLength(3)
    expect(wrapper.findAll('.result-ritual__core')).toHaveLength(1)
    expect(wrapper.find('.reading-ritual').exists()).toBe(false)
    expect(wrapper.get('[role="status"]').text()).toBe('正在打开解读…')
  })

  it('离开时仍保留最后一种图案和提示，让幕布一起淡出', () => {
    const wrapper = mount(PageTransitionOverlay, {
      props: {
        state: state({ phase: 'leaving', kind: 'result', slow: true }),
      },
    })

    expect(wrapper.classes()).toContain('is-leaving')
    expect(wrapper.classes()).toContain('kind-result')
    expect(wrapper.find('.result-ritual').exists()).toBe(true)
    expect(wrapper.get('[data-testid="page-transition-hint"]').text()).toBe(
      '正在打开解读…',
    )
  })

  it('关闭动画时仍能静态提示慢加载', () => {
    const wrapper = mount(PageTransitionOverlay, {
      props: {
        state: state({ phase: 'loading', kind: 'reading', mode: 'off', slow: true }),
      },
    })

    expect(wrapper.classes()).toContain('mode-off')
    expect(wrapper.get('[role="status"]').text()).toBe('正在准备牌阵…')
  })
})
