import type { AnimationMode } from './animation'

/** 只有沿着探索流程向前的两步才值得用整屏过渡衔接。 */
export type PageTransitionKind = 'reading' | 'result'

export type PageTransitionPhase = 'idle' | 'entering' | 'loading' | 'leaving'

export interface PageTransitionState {
  readonly phase: PageTransitionPhase
  readonly kind: PageTransitionKind | null
  readonly mode: AnimationMode
  /** 加载超过提示延迟后为 true；离开时保留，让文字随遮罩一起淡出。 */
  readonly slow: boolean
  /** 导航尚未落定时一直锁定原页；off 的普通快加载不显示幕布，但仍不可重复操作。 */
  readonly locked: boolean
}

export interface PageTransitionTiming {
  readonly enter: number
  readonly exit: number
  readonly slowHintDelay: number
}

export const PAGE_TRANSITION_TIMING: Readonly<
  Record<AnimationMode, PageTransitionTiming>
> = {
  full: { enter: 180, exit: 260, slowHintDelay: 400 },
  reduced: { enter: 100, exit: 140, slowHintDelay: 400 },
  off: { enter: 0, exit: 0, slowHintDelay: 400 },
}

export const IDLE_PAGE_TRANSITION: PageTransitionState = {
  phase: 'idle',
  kind: null,
  mode: 'full',
  slow: false,
  locked: false,
}

export function resolvePageTransition(
  fromName: unknown,
  toName: unknown,
): PageTransitionKind | null {
  if (fromName === 'question' && toName === 'reading') return 'reading'
  if (fromName === 'reading' && toName === 'result') return 'result'
  return null
}

export function pageTransitionTargetName(kind: PageTransitionKind): 'reading' | 'result' {
  return kind
}
