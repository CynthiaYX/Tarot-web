import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import ProductPrivacy from './ProductPrivacy.vue'
import { COPY } from '@/content/copy'
import { createProductRuntime } from '@/features/product/runtime'
import { MemoryProductStore } from '@/features/product/memory-store'

const runtimes: { dispose(): void }[] = []
function makeRuntime(flags: { analyticsEnabled?: boolean; feedbackEnabled?: boolean } = {}) {
  const runtime = createProductRuntime({
    flags: { analyticsEnabled: true, feedbackEnabled: true, ...flags },
    consentStorage: null,
    store: new MemoryProductStore(),
    attachListeners: false,
    analyticsTransport: { async send() { return { status: 204 } } },
    feedbackTransport: { async send() { return { status: 204 } } },
  })
  runtimes.push(runtime)
  return runtime
}

afterEach(() => {
  while (runtimes.length > 0) runtimes.pop()?.dispose()
})

describe('ProductPrivacy', () => {
  it('构建开关关闭或未提供统计能力时不渲染', () => {
    const runtime = makeRuntime({ analyticsEnabled: false, feedbackEnabled: false })
    const wrapper = mount(ProductPrivacy, { props: { runtime } })
    expect(wrapper.find('[data-testid="product-privacy"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('默认不预选：点击允许后立即生效，同意条消失但入口保留', async () => {
    const runtime = makeRuntime()
    const wrapper = mount(ProductPrivacy, { props: { runtime } })
    expect(runtime.consent.choice.value).toBeNull()
    const prompt = wrapper.get('[data-testid="product-consent-prompt"]')
    expect(prompt.text()).toContain(COPY.product.consent.prompt)
    expect(prompt.attributes('data-nosnippet')).toBe('')
    expect(prompt.find('p').text()).toBe(COPY.product.consent.prompt)
    expect(wrapper.find('[data-testid="product-consent-status"]').exists()).toBe(false)

    await wrapper.get('[data-testid="product-consent-allow"]').trigger('click')
    expect(runtime.consent.choice.value).toBe('granted')
    expect(wrapper.find('[data-testid="product-consent-prompt"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="product-privacy-toggle"]').exists()).toBe(true)

    await wrapper.get('[data-testid="product-privacy-toggle"]').trigger('click')
    expect(wrapper.get('[data-testid="product-consent-status"]').text()).toBe(COPY.product.consent.granted)
    expect(wrapper.get('[data-testid="product-consent-allow-details"]').attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })

  it('未选择时只有授权条内的详情入口，收起说明后焦点回到入口', async () => {
    const runtime = makeRuntime()
    const wrapper = mount(ProductPrivacy, {
      props: { runtime },
      attachTo: document.body,
    })
    const toggles = wrapper.findAll('[data-testid="product-privacy-toggle"]')
    expect(toggles).toHaveLength(1)
    const toggle = toggles[0]!
    expect(toggle.text()).toBe(COPY.product.consent.learnMore)
    expect(toggle.attributes('aria-expanded')).toBe('false')

    await toggle.trigger('click')
    expect(wrapper.find('[data-testid="product-privacy-details"]').exists()).toBe(true)
    expect(toggle.text()).toBe(COPY.product.consent.close)
    expect(toggle.attributes('aria-expanded')).toBe('true')

    await wrapper.get('.product-privacy__close').trigger('click')
    await nextTick()
    expect(wrapper.find('[data-testid="product-privacy-details"]').exists()).toBe(false)
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(toggle.element)
    wrapper.unmount()
  })

  it('从展开的授权条允许统计后保留说明，并把焦点交给独立入口', async () => {
    const runtime = makeRuntime()
    const wrapper = mount(ProductPrivacy, {
      props: { runtime },
      attachTo: document.body,
    })
    await wrapper.get('[data-testid="product-privacy-toggle"]').trigger('click')
    await wrapper.get('[data-testid="product-consent-allow"]').trigger('click')
    await nextTick()
    expect(wrapper.find('[data-testid="product-consent-prompt"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="product-privacy-details"]').exists()).toBe(true)
    const footerToggle = wrapper.get('[data-testid="product-privacy-toggle"]')
    expect(footerToggle.text()).toBe(COPY.product.consent.close)
    expect(document.activeElement).toBe(footerToggle.element)
    wrapper.unmount()
  })

  it('拒绝后保持统计关闭，仍可展开说明并改为允许', async () => {
    const runtime = makeRuntime()
    const wrapper = mount(ProductPrivacy, { props: { runtime } })
    await wrapper.get('[data-testid="product-consent-decline"]').trigger('click')
    expect(runtime.consent.choice.value).toBe('denied')
    expect(wrapper.find('[data-testid="product-consent-prompt"]').exists()).toBe(false)

    await wrapper.get('[data-testid="product-privacy-toggle"]').trigger('click')
    expect(wrapper.get('[data-testid="product-consent-status"]').text()).toBe(COPY.product.consent.denied)
    expect(wrapper.get('[data-testid="product-consent-decline-details"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-testid="product-consent-allow-details"]').attributes('disabled')).toBeUndefined()

    await wrapper.get('[data-testid="product-consent-allow-details"]').trigger('click')
    expect(runtime.consent.choice.value).toBe('granted')
    await wrapper.get('[data-testid="product-consent-reset"]').trigger('click')
    expect(runtime.consent.choice.value).toBeNull()
    expect(wrapper.find('[data-testid="product-privacy-details"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('非首页/提问页只保留底部说明入口，不弹同意条', async () => {
    const runtime = makeRuntime()
    const wrapper = mount(ProductPrivacy, { props: { runtime, prompt: false } })
    expect(wrapper.find('[data-testid="product-consent-prompt"]').exists()).toBe(false)
    await wrapper.get('[data-testid="product-privacy-toggle"]').trigger('click')
    expect(wrapper.get('[data-testid="product-privacy-details"]').text()).toContain(COPY.product.consent.title)
    wrapper.unmount()
  })

  it('仅有反馈开关时不显示统计同意条，但保留隐私说明入口', () => {
    const runtime = makeRuntime({ analyticsEnabled: false, feedbackEnabled: true })
    const wrapper = mount(ProductPrivacy, { props: { runtime } })
    expect(wrapper.find('[data-testid="product-consent-prompt"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="product-privacy-toggle"]').exists()).toBe(true)
    wrapper.unmount()
  })
})
