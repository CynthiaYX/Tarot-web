import { describe, expect, it } from 'vitest'
import { animationDuration, resolveAnimationMode } from './animation'

describe('animation mode resolution', () => {
  it('defaults to full animation outside development', () => {
    expect(resolveAnimationMode({ DEV: false })).toBe('full')
    expect(resolveAnimationMode({ DEV: false, VITE_TAROT_ANIMATION_MODE: 'off' })).toBe('full')
  })

  it('honours reduced and off only in development', () => {
    expect(resolveAnimationMode({ DEV: true, VITE_TAROT_ANIMATION_MODE: 'reduced' })).toBe('reduced')
    expect(resolveAnimationMode({ DEV: true, VITE_TAROT_ANIMATION_MODE: 'off' })).toBe('off')
    expect(resolveAnimationMode({ DEV: true })).toBe('full')
    expect(resolveAnimationMode({ DEV: true, VITE_TAROT_ANIMATION_MODE: 'unexpected' })).toBe('full')
  })

  it('lets the system reduced-motion preference win in every environment', () => {
    for (const environment of [
      { DEV: false },
      { DEV: true },
      { DEV: true, VITE_TAROT_ANIMATION_MODE: 'off' },
    ]) {
      expect(resolveAnimationMode({ ...environment, prefersReducedMotion: true })).toBe('reduced')
    }
  })

  it('uses the documented duration table', () => {
    expect(animationDuration('full', 'shuffle')).toBe(3000)
    expect(animationDuration('full', 'spread')).toBe(800)
    expect(animationDuration('full', 'cut')).toBe(240)
    expect(animationDuration('full', 'placement')).toBe(520)
    expect(animationDuration('full', 'reveal')).toBe(620)

    expect(animationDuration('reduced', 'shuffle')).toBe(180)
    expect(animationDuration('reduced', 'spread')).toBe(140)
    expect(animationDuration('reduced', 'cut')).toBe(0)
    expect(animationDuration('reduced', 'placement')).toBe(120)
    expect(animationDuration('reduced', 'reveal')).toBe(160)

    for (const kind of ['shuffle', 'spread', 'cut', 'placement', 'reveal'] as const) {
      expect(animationDuration('off', kind)).toBe(0)
    }
  })
})
