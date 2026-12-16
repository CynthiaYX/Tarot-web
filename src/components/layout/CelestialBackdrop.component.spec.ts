import { describe, expect, it } from 'vitest'
import { mountWebComponent } from '@/test/component/harness'
import CelestialBackdrop from './CelestialBackdrop.vue'

describe('CelestialBackdrop component', () => {
  it.each(['full', 'reduced', 'off'] as const)(
    'renders all four edge ornaments as inert decoration in %s mode',
    async (animationMode) => {
      const { wrapper } = await mountWebComponent(CelestialBackdrop, {
        props: { animationMode },
      })

      const backdrop = wrapper.get('[data-testid="celestial-backdrop"]')
      expect(backdrop.attributes('aria-hidden')).toBe('true')
      expect(backdrop.classes()).toContain(`mode-${animationMode}`)
      expect(backdrop.classes()).not.toContain('is-quiet')
      expect(
        wrapper.findAll('[data-sky-edge]').map((layer) => layer.attributes('data-sky-edge')),
      ).toEqual(['top', 'left', 'right', 'bottom'])
      expect(wrapper.findAll('.sky-moon-phase')).toHaveLength(7)
      expect(wrapper.findAll('.sky-constellation__star')).toHaveLength(14)
      expect(wrapper.find('.sky-horizon__star').exists()).toBe(true)
      expect(wrapper.findAll('button, a, input, [tabindex]')).toHaveLength(0)
    },
  )

  it('流程页使用低亮度版本，装饰仍然完整且不可交互', async () => {
    const { wrapper } = await mountWebComponent(CelestialBackdrop, {
      props: { animationMode: 'full', quiet: true },
    })

    const backdrop = wrapper.get('[data-testid="celestial-backdrop"]')
    expect(backdrop.classes()).toContain('is-quiet')
    expect(wrapper.findAll('[data-sky-edge]')).toHaveLength(4)
    expect(wrapper.findAll('button, a, input, [tabindex]')).toHaveLength(0)
  })
})
