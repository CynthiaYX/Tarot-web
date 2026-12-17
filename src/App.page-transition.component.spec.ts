import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h, type Component } from 'vue'
import { createMemoryHistory, createRouter, type RouteRecordRaw } from 'vue-router'
import { mountWebComponent } from '@/test/component/harness'
import { getBrowserStubs } from '@/test/component/browser-stubs'
import App from '@/App.vue'

interface LazyGate {
  readonly loader: () => Promise<Component>
  readonly release: () => void
  readonly fail: (error: Error) => void
}

function staticView(testId: string, label: string): Component {
  return {
    render: () => h('div', { 'data-testid': testId }, label),
  }
}

function createGate(testId: string, label: string): LazyGate {
  let resolveGate!: (component: Component) => void
  let rejectGate!: (error: Error) => void
  return {
    loader: () =>
      new Promise<Component>((resolve, reject) => {
        resolveGate = resolve
        rejectGate = reject
      }),
    release: () => resolveGate(staticView(testId, label)),
    fail: (error) => rejectGate(error),
  }
}

function buildRoutes(
  reading: LazyGate = createGate('stub-reading', '抽牌页'),
  result: LazyGate = createGate('stub-result', '解读页'),
): RouteRecordRaw[] {
  return [
    { path: '/', name: 'home', component: staticView('stub-home', '首页') },
    { path: '/question', name: 'question', component: staticView('stub-question', '提问页') },
    { path: '/reading', name: 'reading', component: reading.loader },
    { path: '/result', name: 'result', component: result.loader },
  ]
}

const mountedWrappers: Array<{ unmount: () => void }> = []

async function mountApp(
  routes: RouteRecordRaw[] = buildRoutes(),
  initialRoute = '/question',
) {
  const mounted = await mountWebComponent(App, { routes, initialRoute })
  mountedWrappers.push(mounted.wrapper)
  return mounted
}

function overlay(wrapper: Awaited<ReturnType<typeof mountApp>>['wrapper']) {
  return wrapper.get('[data-testid="page-transition"]')
}

function main(wrapper: Awaited<ReturnType<typeof mountApp>>['wrapper']) {
  return wrapper.get('[data-testid="app-main"]')
}

async function microtasks(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0)
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  for (const wrapper of mountedWrappers.splice(0)) wrapper.unmount()
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

describe('流程页过渡的导航衔接', () => {
  it('提问 → 抽牌：目标页慢加载时先淡入幕布，400ms 后才提示，挂载后淡出并解锁', async () => {
    const reading = createGate('stub-reading', '抽牌页')
    const { wrapper, router } = await mountApp(buildRoutes(reading))

    expect(overlay(wrapper).attributes('data-phase')).toBe('idle')
    expect(main(wrapper).attributes('inert')).toBeUndefined()
    expect(main(wrapper).find('[data-testid="stub-question"]').exists()).toBe(true)

    const navigation = router.push('/reading')
    await microtasks()

    expect(overlay(wrapper).attributes('data-phase')).toBe('entering')
    expect(overlay(wrapper).classes()).toContain('kind-reading')
    expect(overlay(wrapper).attributes('aria-hidden')).toBeUndefined()
    expect(main(wrapper).attributes('inert')).toBeDefined()
    expect(main(wrapper).attributes('aria-busy')).toBe('true')
    expect(wrapper.findAll('.reading-card')).toHaveLength(3)
    expect(wrapper.find('[role="status"]').exists()).toBe(false)

    await vi.advanceTimersByTimeAsync(179)
    expect(overlay(wrapper).attributes('data-phase')).toBe('entering')
    expect(router.currentRoute.value.path).toBe('/question')
    expect(wrapper.find('[role="status"]').exists()).toBe(false)

    await vi.advanceTimersByTimeAsync(1)
    expect(overlay(wrapper).attributes('data-phase')).toBe('loading')
    expect(router.currentRoute.value.path).toBe('/question')

    await vi.advanceTimersByTimeAsync(219)
    expect(wrapper.find('[role="status"]').exists()).toBe(false)
    await vi.advanceTimersByTimeAsync(1)

    const hint = wrapper.get('[role="status"]')
    expect(hint.text()).toBe('正在准备牌阵…')
    expect(hint.attributes('aria-live')).toBe('polite')
    expect(overlay(wrapper).attributes('data-phase')).toBe('loading')

    // 页面代码尚未下载完，旧页仍被不透明幕布和 inert 一起挡住。
    expect(main(wrapper).find('[data-testid="stub-question"]').exists()).toBe(true)
    expect(main(wrapper).find('[data-testid="stub-reading"]').exists()).toBe(false)
    expect(main(wrapper).attributes('inert')).toBeDefined()

    reading.release()
    await microtasks()
    await vi.advanceTimersByTimeAsync(16)
    await microtasks()
    expect(wrapper.find('[data-testid="stub-reading"]').exists()).toBe(true)
    expect(router.currentRoute.value.path).toBe('/reading')
    expect(overlay(wrapper).attributes('data-phase')).toBe('leaving')
    expect(overlay(wrapper).get('[role="status"]').text()).toBe('正在准备牌阵…')
    expect(main(wrapper).attributes('inert')).toBeDefined()

    await vi.advanceTimersByTimeAsync(259)
    expect(overlay(wrapper).attributes('data-phase')).toBe('leaving')
    expect(main(wrapper).attributes('inert')).toBeDefined()
    await vi.advanceTimersByTimeAsync(1)

    expect(overlay(wrapper).attributes('data-phase')).toBe('idle')
    expect(overlay(wrapper).attributes('aria-hidden')).toBe('true')
    expect(wrapper.find('[role="status"]').exists()).toBe(false)
    expect(main(wrapper).attributes('inert')).toBeUndefined()
    expect(main(wrapper).attributes('aria-busy')).toBeUndefined()
    await expect(navigation).resolves.toBeUndefined()
  })

  it('抽牌 → 解读：用汇聚星点衔接，并只等待目标页实际挂载', async () => {
    const routes = buildRoutes()
    const result = createGate('stub-result', '解读页')
    routes[2]!.component = staticView('stub-reading', '抽牌页')
    routes[3]!.component = result.loader
    const { wrapper, router } = await mountApp(routes, '/reading')

    const navigation = router.push('/result')
    await microtasks()

    expect(overlay(wrapper).attributes('data-kind')).toBe('result')
    expect(overlay(wrapper).attributes('data-phase')).toBe('entering')
    expect(wrapper.findAll('.gather-star')).toHaveLength(3)
    expect(wrapper.find('.result-ritual__core').exists()).toBe(true)
    expect(main(wrapper).attributes('inert')).toBeDefined()

    await vi.advanceTimersByTimeAsync(400)
    expect(wrapper.get('[role="status"]').text()).toBe('正在打开解读…')
    expect(main(wrapper).find('[data-testid="stub-reading"]').exists()).toBe(true)

    result.release()
    await microtasks()
    await vi.advanceTimersByTimeAsync(16)
    await microtasks()
    expect(wrapper.find('[data-testid="stub-result"]').exists()).toBe(true)
    expect(overlay(wrapper).attributes('data-phase')).toBe('leaving')
    expect(overlay(wrapper).attributes('data-kind')).toBe('result')

    await vi.advanceTimersByTimeAsync(260)
    expect(overlay(wrapper).attributes('data-phase')).toBe('idle')
    expect(main(wrapper).attributes('inert')).toBeUndefined()
    await expect(navigation).resolves.toBeUndefined()
  })

  it('目标页很快加载时不会闪出慢加载文字，淡出后直接恢复交互', async () => {
    const reading = createGate('stub-reading', '抽牌页')
    const { wrapper, router } = await mountApp(buildRoutes(reading))

    const navigation = router.push('/reading')
    await microtasks()
    expect(overlay(wrapper).attributes('data-phase')).toBe('entering')
    reading.release()
    await microtasks()
    await vi.advanceTimersByTimeAsync(180)

    expect(router.currentRoute.value.path).toBe('/reading')
    expect(overlay(wrapper).attributes('data-phase')).toBe('loading')
    expect(wrapper.find('[role="status"]').exists()).toBe(false)
    await vi.advanceTimersByTimeAsync(16)
    expect(overlay(wrapper).attributes('data-phase')).toBe('leaving')
    expect(wrapper.find('[role="status"]').exists()).toBe(false)

    await vi.advanceTimersByTimeAsync(260)
    expect(wrapper.find('[role="status"]').exists()).toBe(false)
    expect(overlay(wrapper).attributes('data-phase')).toBe('idle')
    expect(main(wrapper).attributes('inert')).toBeUndefined()
    await vi.advanceTimersByTimeAsync(200)
    expect(wrapper.find('[role="status"]').exists()).toBe(false)
    await expect(navigation).resolves.toBeUndefined()
  })

  it('首页、提问页及非相邻的跳转不触发过渡', async () => {
    const routes = buildRoutes()
    routes[2]!.component = staticView('stub-reading', '抽牌页')
    const { wrapper, router } = await mountApp(routes, '/')

    await router.push('/question')
    await microtasks()
    expect(overlay(wrapper).attributes('data-phase')).toBe('idle')
    expect(main(wrapper).attributes('inert')).toBeUndefined()

    await router.push('/')
    await microtasks()
    expect(overlay(wrapper).attributes('data-phase')).toBe('idle')

    await router.push('/reading')
    await microtasks()
    expect(router.currentRoute.value.path).toBe('/reading')
    expect(overlay(wrapper).attributes('data-phase')).toBe('idle')
    expect(main(wrapper).attributes('inert')).toBeUndefined()
  })

  it('业务守卫在过渡之前重定向时，不显示幕布', async () => {
    const routes = buildRoutes()
    routes[2]!.component = staticView('stub-reading', '抽牌页')
    const router = createRouter({ history: createMemoryHistory(), routes })
    const businessGuard = vi.fn((to: { name?: unknown }) =>
      to.name === 'reading' ? '/question' : true,
    )
    router.beforeEach(businessGuard)
    await router.push('/question')
    await router.isReady()
    const mounted = await mountWebComponent(App, { router })
    mountedWrappers.push(mounted.wrapper)

    await router.push('/reading')
    await microtasks()

    expect(businessGuard).toHaveBeenCalled()
    expect(router.currentRoute.value.path).toBe('/question')
    expect(mounted.wrapper.find('[data-testid="app-main"]').attributes('inert')).toBeUndefined()
    expect(mounted.wrapper.get('[data-testid="page-transition"]').attributes('data-phase')).toBe(
      'idle',
    )
  })

  it('导航到别处会取消上一段过渡，迟到的回调不会继续锁住新页面', async () => {
    const reading = createGate('stub-reading', '抽牌页')
    const { wrapper, router } = await mountApp(buildRoutes(reading))
    const cancelled = router.push('/reading').catch(() => undefined)

    await microtasks()
    expect(overlay(wrapper).attributes('data-phase')).toBe('entering')

    await router.push('/')
    await microtasks()
    expect(router.currentRoute.value.path).toBe('/')
    expect(wrapper.find('[data-testid="stub-home"]').exists()).toBe(true)
    expect(overlay(wrapper).attributes('data-phase')).toBe('idle')
    expect(main(wrapper).attributes('inert')).toBeUndefined()

    reading.release()
    await microtasks()
    await cancelled
    expect(router.currentRoute.value.path).toBe('/')
    expect(overlay(wrapper).attributes('data-phase')).toBe('idle')
  })

  it('连续两次业务跳转各用各的计时器，前一段淡出不会揭掉后一段', async () => {
    const reading = createGate('stub-reading', '抽牌页')
    const result = createGate('stub-result', '解读页')
    const { wrapper, router } = await mountApp(buildRoutes(reading, result))

    const toReading = router.push('/reading')
    await microtasks()
    reading.release()
    await microtasks()
    await vi.advanceTimersByTimeAsync(180)
    await vi.advanceTimersByTimeAsync(16)
    expect(overlay(wrapper).attributes('data-kind')).toBe('reading')
    expect(overlay(wrapper).attributes('data-phase')).toBe('leaving')

    // 新页已挂载但上一段幕布还在淡出时立即继续向前。
    const toResult = router.push('/result')
    await microtasks()
    expect(overlay(wrapper).attributes('data-kind')).toBe('result')
    expect(overlay(wrapper).attributes('data-phase')).toBe('entering')
    expect(main(wrapper).attributes('inert')).toBeDefined()

    await vi.advanceTimersByTimeAsync(260)
    expect(overlay(wrapper).attributes('data-phase')).toBe('loading')
    expect(main(wrapper).attributes('inert')).toBeDefined()

    result.release()
    await microtasks()
    await vi.advanceTimersByTimeAsync(16)
    await microtasks()
    expect(wrapper.find('[data-testid="stub-result"]').exists()).toBe(true)
    expect(overlay(wrapper).attributes('data-phase')).toBe('leaving')
    await vi.advanceTimersByTimeAsync(260)
    expect(overlay(wrapper).attributes('data-phase')).toBe('idle')
    expect(main(wrapper).attributes('inert')).toBeUndefined()
    await Promise.all([toReading, toResult])
  })

  it('目标页加载异常后收起幕布并解锁，原页可重新发起导航', async () => {
    const reading = createGate('stub-reading', '抽牌页')
    const { wrapper, router } = await mountApp(buildRoutes(reading))
    const failed = router.push('/reading').catch((error: unknown) => error)

    await vi.advanceTimersByTimeAsync(420)
    expect(overlay(wrapper).attributes('data-phase')).toBe('loading')
    expect(wrapper.find('[role="status"]').exists()).toBe(true)

    reading.fail(new Error('chunk unavailable'))
    const failure = await failed
    await microtasks()

    expect(failure).toBeInstanceOf(Error)
    expect(router.currentRoute.value.path).toBe('/question')
    expect(wrapper.find('[data-testid="stub-question"]').exists()).toBe(true)
    expect(overlay(wrapper).attributes('data-phase')).toBe('idle')
    expect(main(wrapper).attributes('inert')).toBeUndefined()
    expect(wrapper.find('[role="status"]').exists()).toBe(false)
  })

  it('减少动态效果时仍短暂遮住旧页，但使用更短的淡化时长', async () => {
    getBrowserStubs().mediaQuery.setDefaultMatches(true)
    const reading = createGate('stub-reading', '抽牌页')
    const { wrapper, router } = await mountApp(buildRoutes(reading))

    const navigation = router.push('/reading')
    await microtasks()
    expect(overlay(wrapper).classes()).toContain('mode-reduced')
    expect(overlay(wrapper).attributes('data-phase')).toBe('entering')

    await vi.advanceTimersByTimeAsync(99)
    expect(overlay(wrapper).attributes('data-phase')).toBe('entering')
    await vi.advanceTimersByTimeAsync(1)
    expect(overlay(wrapper).attributes('data-phase')).toBe('loading')

    reading.release()
    await microtasks()
    await vi.advanceTimersToNextTimerAsync()
    await microtasks()
    expect(overlay(wrapper).attributes('data-phase')).toBe('leaving')
    await vi.advanceTimersByTimeAsync(139)
    expect(overlay(wrapper).attributes('data-phase')).toBe('leaving')
    await vi.advanceTimersByTimeAsync(1)
    expect(overlay(wrapper).attributes('data-phase')).toBe('idle')
    await expect(navigation).resolves.toBeUndefined()
  })

  it('off 模式只有加载超过 400ms 才亮起静态提示', async () => {
    vi.stubEnv('VITE_TAROT_ANIMATION_MODE', 'off')
    const reading = createGate('stub-reading', '抽牌页')
    const { wrapper, router } = await mountApp(buildRoutes(reading))

    const navigation = router.push('/reading')
    await vi.advanceTimersByTimeAsync(399)
    expect(overlay(wrapper).classes()).toContain('mode-off')
    expect(overlay(wrapper).attributes('data-phase')).toBe('idle')
    expect(overlay(wrapper).attributes('aria-hidden')).toBe('true')
    expect(wrapper.find('[role="status"]').exists()).toBe(false)
    // 幕布不显示，但目标页尚未挂载，旧页仍不能重复提交或操作。
    expect(main(wrapper).attributes('inert')).toBeDefined()
    expect(main(wrapper).attributes('aria-busy')).toBe('true')

    await vi.advanceTimersByTimeAsync(1)
    expect(overlay(wrapper).attributes('data-phase')).toBe('loading')
    expect(overlay(wrapper).classes()).toContain('mode-off')
    expect(wrapper.get('[role="status"]').text()).toBe('正在准备牌阵…')
    expect(main(wrapper).attributes('inert')).toBeDefined()

    reading.release()
    await microtasks()
    await vi.advanceTimersByTimeAsync(16)
    await microtasks()
    // 没有退场淡出：目标页可用就立刻收起静态提示。
    expect(overlay(wrapper).attributes('data-phase')).toBe('idle')
    expect(overlay(wrapper).attributes('aria-hidden')).toBe('true')
    expect(main(wrapper).attributes('inert')).toBeUndefined()
    expect(wrapper.find('[data-testid="stub-reading"]').exists()).toBe(true)
    await expect(navigation).resolves.toBeUndefined()
  })

  it('off 模式对快加载零过渡等待、不提示，并在目标页挂载后解锁', async () => {
    vi.stubEnv('VITE_TAROT_ANIMATION_MODE', 'off')
    const routes = buildRoutes()
    routes[2]!.component = staticView('stub-reading', '抽牌页')
    const { wrapper, router } = await mountApp(routes)

    const navigation = router.push('/reading')
    await microtasks()

    expect(router.currentRoute.value.path).toBe('/reading')
    expect(wrapper.find('[data-testid="stub-reading"]').exists()).toBe(true)
    expect(overlay(wrapper).classes()).toContain('mode-off')
    expect(overlay(wrapper).attributes('data-phase')).toBe('idle')
    expect(overlay(wrapper).attributes('aria-hidden')).toBe('true')
    expect(wrapper.find('[role="status"]').exists()).toBe(false)
    await expect(navigation).resolves.toBeUndefined()

    await vi.advanceTimersToNextTimerAsync()
    await microtasks()
    expect(overlay(wrapper).attributes('data-phase')).toBe('idle')
    expect(main(wrapper).attributes('inert')).toBeUndefined()

    await vi.advanceTimersByTimeAsync(500)
    expect(overlay(wrapper).attributes('data-phase')).toBe('idle')
    expect(wrapper.find('[role="status"]').exists()).toBe(false)
    expect(main(wrapper).attributes('inert')).toBeUndefined()
  })
})
