import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import AiDisclosureNotice from './AiDisclosureNotice.vue'
import { COPY } from '@/content/copy'
import { AI_TEST_CONFIG } from '@/features/reading/enhancement-component-helpers'

describe('AiDisclosureNotice', () => {
  it('旧局明确说明点击后才重新发送以及可能计费，默认不勾选', () => {
    const wrapper = mount(AiDisclosureNotice, {
      props: { ...AI_TEST_CONFIG, reauthorize: true },
    })
    expect(wrapper.get<HTMLInputElement>('[data-testid="ai-consent"]').element.checked).toBe(false)
    expect(wrapper.text()).toContain(COPY.ai.reauthorizeIntro.trim())
    expect(wrapper.text()).toContain('可能再次计费')
    expect(wrapper.text()).not.toContain('自动将问题')
  })

  it('uses a short DeepSeek name in the summary and the configured full name in privacy details', () => {
    const fullProviderName = 'DeepSeek 开放平台（杭州深度求索人工智能基础技术研究有限公司）'
    const wrapper = mount(AiDisclosureNotice, {
      props: {
        providerName: fullProviderName,
        providerRetention: AI_TEST_CONFIG.providerRetention,
      },
    })

    expect(wrapper.findAll('.ai-notice__copy')).toHaveLength(2)
    expect(wrapper.find('.ai-notice__copy').text()).toBe(
      `${COPY.ai.aiNoticeIntro}DeepSeek。`,
    )
    expect(
      wrapper.get<HTMLDetailsElement>('[data-testid="ai-privacy-details"]').element.open,
    ).toBe(false)
    expect(wrapper.get('[data-testid="ai-provider-name"]').text()).toBe(fullProviderName)
    expect(wrapper.get('[data-testid="ai-provider-retention"]').text()).toBe(
      AI_TEST_CONFIG.providerRetention,
    )
    expect(wrapper.text()).toContain(COPY.ai.turnstilePrivacyNote)
    const turnstilePolicy = wrapper.get<HTMLAnchorElement>('a[href="https://www.cloudflare.com/turnstile-privacy-policy/"]')
    expect(turnstilePolicy.text()).toBe(COPY.ai.turnstilePrivacyPolicy)
    expect(turnstilePolicy.attributes('target')).toBe('_blank')
    expect(turnstilePolicy.attributes('rel')).toBe('noopener noreferrer')
    const providerPolicy = wrapper.get<HTMLAnchorElement>('a[href="https://cdn.deepseek.com/policies/zh-CN/deepseek-open-platform-privacy-policy.html"]')
    expect(providerPolicy.text()).toBe(COPY.ai.deepSeekPolicy)
    expect(providerPolicy.attributes('target')).toBe('_blank')
    expect(providerPolicy.attributes('rel')).toBe('noopener noreferrer')
  })

  it('supports v-model and disables its checkbox while submitting', async () => {
    const wrapper = mount(AiDisclosureNotice, {
      props: {
        providerName: AI_TEST_CONFIG.providerName,
        providerRetention: AI_TEST_CONFIG.providerRetention,
      },
    })
    const consent = wrapper.get<HTMLInputElement>('[data-testid="ai-consent"]')

    expect(consent.element.checked).toBe(false)
    await consent.setValue(true)
    expect(consent.element.checked).toBe(true)
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([true])

    await wrapper.setProps({ disabled: true })
    expect(consent.element.disabled).toBe(true)
  })
})
