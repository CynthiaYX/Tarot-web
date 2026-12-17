import { describe, expect, it } from 'vitest'
import type { CardAssetState } from '@/features/reading/view-runtime'
import CardAssetView from './CardAssetView.vue'
import { mountWebComponent } from '@/test/component/harness'

function asset(
  status: CardAssetState['status'],
  failureReason: CardAssetState['failureReason'] = null,
  retryable = true,
): CardAssetState {
  return {
    cardId: 'major-04-the-emperor',
    status,
    source: status === 'failed' ? 'error-placeholder' : 'bundled-placeholder',
    src: '/static/tarot/card-skeleton.svg',
    failureReason,
    retryable,
  }
}

const baseProps = {
  cardId: 'major-04-the-emperor',
  cardName: '皇帝',
  orientation: 'reversed' as const,
}

describe('CardAssetView component', () => {
  it('keeps card text visible across loading, ready, fallback, and failures', async () => {
    for (const [state, expected] of [
      [asset('loading'), '牌面加载中…'],
      [asset('fallback', 'unconfigured'), '开发占位牌面'],
      [asset('failed', 'not-found'), '牌面暂不可用'],
      [asset('failed', 'timeout'), '牌面暂不可用'],
      [asset('failed', 'offline'), '牌面暂不可用'],
    ] as const) {
      const { wrapper } = await mountWebComponent(CardAssetView, {
        props: { ...baseProps, asset: state },
      })

      expect(wrapper.text()).toContain('皇帝')
      expect(wrapper.text()).toContain('逆位')
      expect(wrapper.get('[data-testid="asset-status"]').text()).toContain(expected)
    }

    const { wrapper: ready } = await mountWebComponent(CardAssetView, {
      props: {
        ...baseProps,
        orientation: 'upright' as const,
        asset: asset('ready'),
      },
    })
    expect(ready.text()).toContain('正位')
    expect(ready.find('[data-testid="asset-status"]').exists()).toBe(false)
  })

  it('shows retry only when retryable and emits the card id', async () => {
    const { wrapper } = await mountWebComponent(CardAssetView, {
      props: { ...baseProps, asset: asset('failed', 'offline') },
    })

    await wrapper.get('[data-testid="asset-retry"]').trigger('click')
    expect(wrapper.emitted('retry')).toEqual([['major-04-the-emperor']])

    const { wrapper: notRetryable } = await mountWebComponent(CardAssetView, {
      props: { ...baseProps, asset: asset('failed', 'offline', false) },
    })
    expect(notRetryable.find('[data-testid="asset-retry"]').exists()).toBe(false)
  })

  it('applies the calibrated framing inside the shared portrait frame', async () => {
    const { wrapper } = await mountWebComponent(CardAssetView, {
      props: { ...baseProps, asset: asset('ready') },
    })
    const frame = wrapper.get('[data-testid="asset-frame"]')
    const image = wrapper.get('[data-testid="asset-image"]').element as HTMLElement

    expect(frame.attributes('data-card-id')).toBe('major-04-the-emperor')
    expect(wrapper.classes()).toContain('orientation-reversed')
    expect(image.style.getPropertyValue('--card-face-scale')).toBe('1.05109')
    expect(image.style.getPropertyValue('--card-face-x')).toBe('-0.365%')
    expect(image.style.getPropertyValue('--card-face-y')).toBe('0.8725%')
  })
})
