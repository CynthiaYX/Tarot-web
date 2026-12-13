import { computed, onBeforeUnmount, ref, type ComputedRef } from 'vue'
import {
  defaultAnimationEnvironment,
  resolveAnimationMode,
  type AnimationEnvironment,
  type AnimationMode,
} from './animation'

export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

function systemPrefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia(REDUCED_MOTION_QUERY).matches
}

/**
 * 把开发环境变量与系统「减少动态效果」偏好合并成单一动画模式。
 *
 * 系统偏好优先：用户主动开启减少动态效果时，即使开发环境配置了 full，
 * 也应使用 reduced，避免动画引发不适。
 */
export function useAnimationMode(
  environment: AnimationEnvironment = defaultAnimationEnvironment(),
): ComputedRef<AnimationMode> {
  const prefersReducedMotion = ref(systemPrefersReducedMotion())
  let mediaQuery: MediaQueryList | null = null
  let handleChange: ((event: MediaQueryListEvent) => void) | null = null

  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    mediaQuery = window.matchMedia(REDUCED_MOTION_QUERY)
    handleChange = (event) => {
      prefersReducedMotion.value = event.matches
    }
    mediaQuery.addEventListener('change', handleChange)
  }

  onBeforeUnmount(() => {
    if (mediaQuery && handleChange) mediaQuery.removeEventListener('change', handleChange)
  })

  return computed(() =>
    resolveAnimationMode({
      ...environment,
      prefersReducedMotion: prefersReducedMotion.value,
    }),
  )
}
