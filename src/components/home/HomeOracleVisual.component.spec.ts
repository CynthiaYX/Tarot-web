import { describe, expect, it } from 'vitest'
import { BUNDLED_TAROT_ASSET_PATHS } from '@/features/reading/view-runtime'
import { mountWebComponent } from '@/test/component/harness'
import HomeOracleVisual from './HomeOracleVisual.vue'

describe('HomeOracleVisual component', () => {
  it.each(['full', 'reduced', 'off'] as const)(
    'renders the three-card visual in %s animation mode',
    async (animationMode) => {
      const { wrapper } = await mountWebComponent(HomeOracleVisual, {
        props: { variant: 'default', animationMode },
      })

      const visual = wrapper.get('[data-testid="home-oracle-default"]')
      expect(visual.classes()).toContain(`mode-${animationMode}`)
      const cards = visual.findAll('.oracle-card')
      expect(cards).toHaveLength(3)
      expect(
        cards.every(
          (card) => card.attributes('src') === BUNDLED_TAROT_ASSET_PATHS.cardBack,
        ),
      ).toBe(true)
      expect(
        wrapper.get('[data-testid="home-spread-labels"]').text().replace(/\s/g, ''),
      ).toContain('现状·阻碍·建议')
    },
  )

  it('uses the compact variant without the spread labels', async () => {
    const { wrapper } = await mountWebComponent(HomeOracleVisual, {
      props: { variant: 'compact', animationMode: 'full' },
    })

    expect(wrapper.get('[data-testid="home-oracle-compact"]').classes()).toContain(
      'variant-compact',
    )
    expect(wrapper.find('[data-testid="home-spread-labels"]').exists()).toBe(false)
  })

  it('exposes the start-button wake-up state without changing the cards', async () => {
    const { wrapper } = await mountWebComponent(HomeOracleVisual, {
      props: { variant: 'default', animationMode: 'full', highlighted: true },
    })

    const visual = wrapper.get('[data-testid="home-oracle-default"]')
    expect(visual.classes()).toContain('is-highlighted')
    expect(visual.findAll('.oracle-card')).toHaveLength(3)
  })
})
