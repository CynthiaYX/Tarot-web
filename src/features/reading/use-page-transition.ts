import { nextTick, onBeforeUnmount, readonly, ref, type Ref } from 'vue'
import type { RouteLocationNormalized, Router } from 'vue-router'
import type { AnimationMode } from './animation'
import {
  IDLE_PAGE_TRANSITION,
  PAGE_TRANSITION_TIMING,
  pageTransitionTargetName,
  resolvePageTransition,
  type PageTransitionKind,
  type PageTransitionState,
} from './page-transition'

interface ActiveTransition {
  readonly kind: PageTransitionKind
  readonly targetName: PageTransitionKind
  readonly mode: AnimationMode
  readonly to: RouteLocationNormalized
  readonly enterPromise: Promise<void>
  readonly resolveEnter: () => void
  phase: 'entering' | 'loading' | 'leaving' | 'finished'
  slow: boolean
  slowTimer: ReturnType<typeof setTimeout> | null
  enterTimer: ReturnType<typeof setTimeout> | null
  exitTimer: ReturnType<typeof setTimeout> | null
  cancelFrame: (() => void) | null
}

/**
 * 衔接「保存成功 → 目标页就绪」这一段路程。
 *
 * 遮罩先盖住旧页，目标组件的懒加载与这一小段淡入并行；目标页真正挂载后的
 * 下一帧再揭开，所以等待的是页面可用，而不是一条凑时长的动画。每个导航各自
 * 持有状态和计时器，旧导航迟到的取消回调不会误伤已经开始的下一段过渡。
 */
export function usePageTransition(
  router: Router,
  mode: () => AnimationMode,
): Readonly<{ state: Readonly<Ref<PageTransitionState>> }> {
  const state = ref<PageTransitionState>({ ...IDLE_PAGE_TRANSITION, mode: mode() })
  let active: ActiveTransition | null = null

  function setState(
    run: ActiveTransition,
    phase: PageTransitionState['phase'],
  ): void {
    state.value = {
      phase,
      kind: run.kind,
      mode: run.mode,
      slow: run.slow,
      locked: true,
    }
  }

  function clearTimers(run: ActiveTransition): void {
    if (run.slowTimer !== null) clearTimeout(run.slowTimer)
    if (run.enterTimer !== null) clearTimeout(run.enterTimer)
    if (run.exitTimer !== null) clearTimeout(run.exitTimer)
    run.slowTimer = null
    run.enterTimer = null
    run.exitTimer = null
  }

  function settle(run: ActiveTransition): void {
    if (run.phase === 'finished') return
    run.phase = 'finished'
    clearTimers(run)
    run.cancelFrame?.()
    run.cancelFrame = null
    run.resolveEnter()
    if (active === run) {
      active = null
      state.value = { ...IDLE_PAGE_TRANSITION, mode: run.mode }
    }
  }

  function markSlow(run: ActiveTransition): void {
    if (active !== run || !['entering', 'loading'].includes(run.phase)) return
    run.slowTimer = null
    run.slow = true
    if (run.mode === 'off' && run.phase === 'loading') {
      // off 不淡入也不等待，只有加载足够久时才亮起静态的提示。
      setState(run, 'loading')
    } else {
      setState(run, run.phase === 'entering' ? 'entering' : 'loading')
    }
  }

  function begin(kind: PageTransitionKind, to: RouteLocationNormalized): void {
    if (active) settle(active)

    const animationMode = mode()
    const timing = PAGE_TRANSITION_TIMING[animationMode]
    let resolveEnter!: () => void
    const enterPromise = new Promise<void>((resolve) => {
      resolveEnter = resolve
    })
    const run: ActiveTransition = {
      kind,
      targetName: pageTransitionTargetName(kind),
      mode: animationMode,
      to,
      enterPromise,
      resolveEnter,
      phase: timing.enter > 0 ? 'entering' : 'loading',
      slow: false,
      slowTimer: null,
      enterTimer: null,
      exitTimer: null,
      cancelFrame: null,
    }
    active = run

    if (timing.enter > 0) {
      setState(run, 'entering')
      run.enterTimer = setTimeout(() => {
        run.enterTimer = null
        if (active !== run || run.phase !== 'entering') return
        run.phase = 'loading'
        setState(run, 'loading')
        run.resolveEnter()
      }, timing.enter)
    } else {
      run.resolveEnter()
      // 完全关闭动画时，普通加载不应让遮罩露一下；只有慢加载才显示。
      if (animationMode !== 'off') {
        setState(run, 'loading')
      } else {
        state.value = {
          phase: 'idle',
          kind: null,
          mode: run.mode,
          slow: false,
          locked: true,
        }
      }
    }

    run.slowTimer = setTimeout(() => markSlow(run), timing.slowHintDelay)
  }

  function waitForNextFrame(run: ActiveTransition): Promise<void> {
    return new Promise((resolve) => {
      let finished = false
      let fallbackTimer: ReturnType<typeof setTimeout> | null = null
      let frameId: number | null = null
      const finish = (): void => {
        if (finished) return
        finished = true
        if (fallbackTimer !== null) clearTimeout(fallbackTimer)
        if (frameId !== null && typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(frameId)
        }
        run.cancelFrame = null
        resolve()
      }
      run.cancelFrame = finish

      if (typeof requestAnimationFrame === 'function') {
        frameId = requestAnimationFrame(finish)
        // 后台标签页会暂停 rAF；定时器兜底让遮罩在标签页恢复前后都能收起。
        fallbackTimer = setTimeout(finish, 120)
      } else {
        fallbackTimer = setTimeout(finish, 16)
      }
    })
  }

  async function reveal(run: ActiveTransition): Promise<void> {
    // 导航已成功，不必在等待绘制的这一帧里突然冒出慢加载提示。
    if (run.slowTimer !== null) {
      clearTimeout(run.slowTimer)
      run.slowTimer = null
    }

    await nextTick()
    if (!isLive(run)) return
    await waitForNextFrame(run)
    if (!isLive(run)) return

    const timing = PAGE_TRANSITION_TIMING[run.mode]
    if (run.mode === 'off') {
      settle(run)
      return
    }

    run.phase = 'leaving'
    setState(run, 'leaving')
    run.exitTimer = setTimeout(() => {
      run.exitTimer = null
      if (active === run) settle(run)
    }, timing.exit)
  }

  function isLive(run: ActiveTransition): boolean {
    return active === run && run.phase !== 'finished'
  }

  function cancel(): void {
    if (active) settle(active)
  }

  const removeBeforeEach = router.beforeEach((to, from) => {
    // 新一轮导航总是先收掉上一轮；旧导航接下来的取消回调由 to 身份识别后忽略。
    if (active) settle(active)

    const kind = resolvePageTransition(from.name, to.name)
    if (kind) begin(kind, to)
    return true
  })

  const removeBeforeResolve = router.beforeResolve(async (to) => {
    const run = active
    if (!run || run.to !== to) return
    if (to.name !== run.targetName) {
      settle(run)
      return
    }
    // 页面组件已经解析；只等遮罩完全盖住旧页，不让旧内容在切换前露出来。
    await run.enterPromise
  })

  const removeAfterEach = router.afterEach((to, _from, failure) => {
    const run = active
    if (!run || run.to !== to) return
    if (failure || to.name !== run.targetName) {
      settle(run)
      return
    }
    void reveal(run)
  })

  const removeOnError = router.onError((_error, to) => {
    const run = active
    if (run && run.to === to) settle(run)
  })

  onBeforeUnmount(() => {
    removeBeforeEach()
    removeBeforeResolve()
    removeAfterEach()
    removeOnError()
    cancel()
  })

  return { state: readonly(state) }
}
