import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import ReadingEnhancementPanel from '@/components/reading/ReadingEnhancementPanel.vue'
import { COPY } from '@/content/copy'
import type { Orientation } from '@/domain/tarot'
import type { EnhancementState } from '@/features/reading/enhancement-state'
import { AI_TEST_CONFIG } from '@/features/reading/enhancement-component-helpers'

const PANEL_CARDS: readonly {
  positionId: string
  positionName: string
  cardName: string
  orientation: Orientation
}[] = [
  {
    positionId: 'situation',
    positionName: '现状',
    cardName: '愚者',
    orientation: 'upright',
  },
  {
    positionId: 'obstacle',
    positionName: '阻碍',
    cardName: '女祭司',
    orientation: 'upright',
  },
  {
    positionId: 'advice',
    positionName: '建议',
    cardName: '皇后',
    orientation: 'reversed',
  },
]

function panelProps(overrides: Record<string, unknown> = {}) {
  return {
    enabled: true,
    providerName: AI_TEST_CONFIG.providerName,
    providerRetention: AI_TEST_CONFIG.providerRetention,
    question: '我该怎样整理此刻的选择？',
    categoryLabel: '综合',
    cards: PANEL_CARDS,
    state: 'idle' as EnhancementState,
    activeVersion: 'base' as 'base' | 'enhanced',
    failureMessage: null as string | null,
    ...overrides,
  }
}

describe('ReadingEnhancementPanel（纯展示 + 事件）', () => {
  it('未启用时不渲染任何入口或披露', () => {
    const wrapper = mount(ReadingEnhancementPanel, {
      props: panelProps({ enabled: false }),
    })
    expect(wrapper.find('[data-testid="ai-panel"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="ai-entry"]').exists()).toBe(false)
    expect(wrapper.text()).toBe('')
  })

  it('idle：先看入口，点击后只展开披露；取消不确认、不发送', async () => {
    const wrapper = mount(ReadingEnhancementPanel, {
      props: panelProps(),
    })
    expect(wrapper.get('[data-testid="ai-panel"]').attributes('data-state')).toBe(
      'idle',
    )
    expect(wrapper.get('[data-testid="ai-entry"]').text()).toContain(
      COPY.ai.entryTitle,
    )
    expect(wrapper.find('[data-testid="ai-disclosure"]').exists()).toBe(false)
    expect(wrapper.emitted('confirm')).toBeUndefined()
    expect(wrapper.emitted('cancel')).toBeUndefined()

    await wrapper.get('[data-testid="ai-entry-button"]').trigger('click')
    expect(wrapper.find('[data-testid="ai-entry"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="ai-disclosure"]').exists()).toBe(true)
    expect(wrapper.emitted('confirm')).toBeUndefined()

    await wrapper.get('[data-testid="ai-dismiss"]').trigger('click')
    expect(wrapper.find('[data-testid="ai-disclosure"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="ai-entry"]').exists()).toBe(true)
    expect(wrapper.emitted('confirm')).toBeUndefined()
    expect(wrapper.emitted('cancel')).toBeUndefined()
    expect(wrapper.emitted('retry')).toBeUndefined()
    expect(wrapper.emitted('versionChange')).toBeUndefined()
  })

  it('披露完整：实际服务商、问题、主题、三牌、留存、仅内存、可取消且不承诺撤销上游费用', async () => {
    const wrapper = mount(ReadingEnhancementPanel, {
      props: panelProps({
        providerName: '实际服务商甲',
        providerRetention: '服务商仅在本次处理期间留存，之后按政策删除。',
        question: '我该怎样整理此刻的选择？',
        categoryLabel: '综合',
      }),
    })
    await wrapper.get('[data-testid="ai-entry-button"]').trigger('click')
    const disclosure = wrapper.get('[data-testid="ai-disclosure"]')

    expect(disclosure.get('[data-testid="ai-provider-name"]').text()).toBe(
      '实际服务商甲',
    )
    expect(
      disclosure.get('[data-testid="ai-provider-retention"]').text(),
    ).toBe('服务商仅在本次处理期间留存，之后按政策删除。')
    expect(
      disclosure.get('[data-testid="ai-disclosure-question"]').text(),
    ).toBe('我该怎样整理此刻的选择？')
    expect(
      disclosure.get('[data-testid="ai-disclosure-category"]').text(),
    ).toBe('综合')
    expect(disclosure.find('[data-testid="ai-disclosure-cards"]').text()).toContain(
      '现状 · 愚者 · 正位',
    )
    expect(
      disclosure.get('[data-testid="ai-disclosure-card-obstacle"]').text(),
    ).toContain('阻碍 · 女祭司 · 正位')
    expect(
      disclosure.get('[data-testid="ai-disclosure-card-advice"]').text(),
    ).toContain('建议 · 皇后 · 逆位')

    const text = disclosure.text()
    expect(text).toContain(COPY.ai.dataNote)
    expect(text).toContain(COPY.ai.privacyNote)
    expect(text).toContain(COPY.ai.storageNote)
    expect(text).toContain(COPY.ai.cancelBoundary)
    expect(text).toContain('内存')
    expect(text).toContain('不会写入本地牌局记录')
    expect(text).toContain('不承诺撤销服务商已经产生的处理或费用')
    expect(text).toContain('牌堆顺序')
    expect(text).not.toContain('API Key')
    expect(text).not.toContain('模型参数')
    expect(text).not.toContain('deckOrder')
  })

  it('只有点「同意并发送」才 emit confirm 一次；发送后未决状态由父级状态控制', async () => {
    const wrapper = mount(ReadingEnhancementPanel, {
      props: panelProps(),
    })
    await wrapper.get('[data-testid="ai-entry-button"]').trigger('click')
    expect(wrapper.emitted('confirm')).toBeUndefined()

    await wrapper.get('[data-testid="ai-confirm"]').trigger('click')
    expect(wrapper.emitted('confirm')).toEqual([[]])
    expect(wrapper.emitted('cancel')).toBeUndefined()
    expect(wrapper.emitted('retry')).toBeUndefined()
    expect(wrapper.find('[data-testid="ai-disclosure"]').exists()).toBe(false)
  })

  it('所有用户/配置文本走插值：providerName 中的 HTML 仅作为文字，不产生元素或事件属性', async () => {
    const hostile = '<img src=x onerror="alert(1)">'
    const wrapper = mount(ReadingEnhancementPanel, {
      props: panelProps({
        providerName: hostile,
        providerRetention: hostile,
        question: hostile,
        categoryLabel: hostile,
      }),
    })
    await wrapper.get('[data-testid="ai-entry-button"]').trigger('click')

    expect(wrapper.findAll('img')).toHaveLength(0)
    expect(wrapper.get('[data-testid="ai-provider-name"]').text()).toBe(hostile)
    expect(
      wrapper.get('[data-testid="ai-disclosure-question"]').text(),
    ).toBe(hostile)
    expect(wrapper.html()).toContain('&lt;img')
    expect(wrapper.html()).not.toContain('<img')
  })

  it('loading：显示等待文案与可取消按钮，emit cancel 一次', async () => {
    const wrapper = mount(ReadingEnhancementPanel, {
      props: panelProps({ state: 'loading' }),
    })
    const loading = wrapper.get('[data-testid="ai-loading"]')
    expect(loading.attributes('role')).toBe('status')
    expect(loading.text()).toContain(COPY.ai.loading)
    expect(loading.text()).toContain(COPY.ai.loadingHint)
    expect(wrapper.find('[data-testid="ai-entry"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="ai-confirm"]').exists()).toBe(false)

    await wrapper.get('[data-testid="ai-cancel"]').trigger('click')
    expect(wrapper.emitted('cancel')).toEqual([[]])
    expect(wrapper.emitted('confirm')).toBeUndefined()
  })

  it('unavailable：显示固定失败文案、可手动重试；缺省时回落通用文案', async () => {
    const wrapper = mount(ReadingEnhancementPanel, {
      props: panelProps({
        state: 'unavailable',
        failureMessage: COPY.ai.errors.rateLimited,
      }),
    })
    expect(wrapper.get('[data-testid="ai-error"]').attributes('role')).toBe(
      'alert',
    )
    expect(wrapper.get('[data-testid="ai-error-message"]').text()).toBe(
      COPY.ai.errors.rateLimited,
    )
    expect(wrapper.get('[data-testid="ai-error"]').text()).toContain(
      COPY.ai.retryHint,
    )
    await wrapper.get('[data-testid="ai-retry"]').trigger('click')
    expect(wrapper.emitted('retry')).toEqual([[]])
    expect(wrapper.emitted('confirm')).toBeUndefined()
    expect(wrapper.emitted('cancel')).toBeUndefined()

    const fallback = mount(ReadingEnhancementPanel, {
      props: panelProps({ state: 'unavailable', failureMessage: null }),
    })
    expect(fallback.get('[data-testid="ai-error-message"]').text()).toBe(
      COPY.ai.errors.generic,
    )
  })

  it('ready：显示 AI 辅助解读标记与两版切换，emit versionChange 对应版本', async () => {
    const wrapper = mount(ReadingEnhancementPanel, {
      props: panelProps({ state: 'ready', activeVersion: 'enhanced' }),
    })
    expect(wrapper.get('[data-testid="ai-ready"]').text()).toContain(
      COPY.ai.readyNote,
    )
    expect(wrapper.get('[data-testid="ai-badge"]').text()).toBe('AI 辅助解读')
    expect(wrapper.get('[data-testid="ai-version-base"]').text()).toBe(
      '基础解读',
    )
    expect(wrapper.get('[data-testid="ai-version-enhanced"]').text()).toBe(
      'AI 辅助解读',
    )
    expect(
      wrapper.get('[data-testid="ai-version-base"]').attributes('aria-pressed'),
    ).toBe('false')
    expect(
      wrapper
        .get('[data-testid="ai-version-enhanced"]')
        .attributes('aria-pressed'),
    ).toBe('true')

    await wrapper.get('[data-testid="ai-version-base"]').trigger('click')
    await wrapper.get('[data-testid="ai-version-enhanced"]').trigger('click')
    expect(wrapper.emitted('versionChange')).toEqual([['base'], ['enhanced']])
    expect(wrapper.emitted('confirm')).toBeUndefined()
    expect(wrapper.emitted('retry')).toBeUndefined()
    expect(wrapper.emitted('cancel')).toBeUndefined()

    const baseActive = mount(ReadingEnhancementPanel, {
      props: panelProps({ state: 'ready', activeVersion: 'base' }),
    })
    expect(
      baseActive
        .get('[data-testid="ai-version-base"]')
        .attributes('aria-pressed'),
    ).toBe('true')
  })
})
