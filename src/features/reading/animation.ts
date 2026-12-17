export type AnimationMode = 'full' | 'reduced' | 'off'

export type AnimationKind = 'shuffle' | 'spread' | 'cut' | 'placement' | 'reveal'

export interface AnimationEnvironment {
  readonly DEV?: boolean
  readonly VITE_TAROT_ANIMATION_MODE?: string
  readonly prefersReducedMotion?: boolean
}

const ANIMATION_DURATIONS: Readonly<
  Record<AnimationMode, Readonly<Record<AnimationKind, number>>>
> = {
  full: {
    shuffle: 3000,
    spread: 800,
    cut: 240,
    placement: 520,
    reveal: 620,
  },
  reduced: {
    shuffle: 180,
    spread: 140,
    cut: 0,
    placement: 120,
    reveal: 160,
  },
  off: {
    shuffle: 0,
    spread: 0,
    cut: 0,
    placement: 0,
    reveal: 0,
  },
}

export function defaultAnimationEnvironment(): AnimationEnvironment {
  return {
    DEV: import.meta.env.DEV,
    VITE_TAROT_ANIMATION_MODE: import.meta.env.VITE_TAROT_ANIMATION_MODE,
  }
}

export function resolveAnimationMode(
  environment: AnimationEnvironment = defaultAnimationEnvironment(),
): AnimationMode {
  if (environment.prefersReducedMotion === true) return 'reduced'
  if (environment.DEV !== true) return 'full'

  const configured = environment.VITE_TAROT_ANIMATION_MODE
  if (configured === 'reduced' || configured === 'off') return configured
  return 'full'
}

export function animationDuration(
  mode: AnimationMode,
  kind: AnimationKind,
): number {
  return ANIMATION_DURATIONS[mode][kind]
}
