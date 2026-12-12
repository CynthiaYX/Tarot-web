import { expect, it } from 'vitest'
import { mountWebComponent } from '@/test/component/harness'
import { getBrowserStubs } from '@/test/component/browser-stubs'
import HomeView from '@/views/HomeView.vue'

/**
 * 测试基础设施冒烟用例（happy-dom 环境）。
 *
 * 存在理由：`vitest run` 在**零测试文件**时 `exit 1`（输出 `No test files found`），
 * 这套用例从步骤 0 起就守着「配置本身是对的」—— 一旦下面任何一条失败，说明配置错了，
 * 而不是业务错了：
 *
 *   1. `@vitejs/plugin-vue` + `@` 别名 + `.vue` 解析串通（`import HomeView` 能成功）；
 *   2. harness 的 memory router 能装上（`RouterLink` 不报 missing component）；
 *   3. `setupFiles` 的五个浏览器桩真的装上了，且控制器可拨动。
 *
 * 视图文案与路由行为的断言属于各自的 `*View.component.spec.ts`，这里只留基础设施。
 */
it('能用 harness 挂载 .vue 单文件组件并渲染出 DOM', async () => {
  const { wrapper, router } = await mountWebComponent(HomeView, { initialRoute: '/' })

  expect(wrapper.element).toBeTruthy()
  expect(wrapper.html().length).toBeGreaterThan(0)
  expect(router.currentRoute.value.path).toBe('/')
})

it('setupFiles 装好了五个浏览器桩，且控制器可拨动', () => {
  const stubs = getBrowserStubs()

  // matchMedia：默认不匹配 reduced-motion，拨到 true 后同一条 query 立即可见
  expect(globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches).toBe(false)
  stubs.mediaQuery.setMatches('(prefers-reduced-motion: reduce)', true)
  expect(globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches).toBe(true)

  // crypto.getRandomValues：能注入定长字节
  stubs.randomValues.queueBytes(new Uint8Array([1, 2, 3, 4]))
  const buffer = new Uint8Array(4)
  globalThis.crypto.getRandomValues(buffer)
  expect([...buffer]).toEqual([1, 2, 3, 4])
  expect(stubs.randomValues.pending()).toBe(0)

  // localStorage：读写正常，且能模拟配额超限
  globalThis.localStorage.setItem('probe', 'ok')
  expect(globalThis.localStorage.getItem('probe')).toBe('ok')
  stubs.storage.failNextWrite()
  expect(() => globalThis.localStorage.setItem('probe', 'again')).toThrow(
    expect.objectContaining({ name: 'QuotaExceededError' }),
  )

  // Element.animate：立即 finished，不引入真实等待
  const animation = document.createElement('div').animate([], { duration: 100 })
  expect(typeof animation.finished.then).toBe('function')
})

it('Image 桩能构造出三态解码，供超时/失败路径使用', async () => {
  const stubs = getBrowserStubs()

  stubs.image.setNextDecode('success', { width: 120, height: 180 })
  const loaded = new Image()
  loaded.src = 'https://assets.example/card-back.png'
  await loaded.decode()
  expect(stubs.image.createdSources()).toEqual(['https://assets.example/card-back.png'])

  stubs.image.setNextDecode('reject')
  await expect(new Image().decode()).rejects.toThrow('Image decode failed')

  // 'hang' 必须永不 settle：用 race 一次短定时器证明它确实挂住了。
  stubs.image.setNextDecode('hang')
  const hung = new Image().decode()
  const raced = await Promise.race([
    hung.then(() => 'settled' as const),
    new Promise<'pending'>((resolve) => setTimeout(() => resolve('pending'), 20)),
  ])
  expect(raced).toBe('pending')
})
