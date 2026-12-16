import { afterEach, describe, expect, it } from 'vitest'
import { h, nextTick } from 'vue'
import { flushPromises } from '@vue/test-utils'
import { mountWebComponent } from '@/test/component/harness'
import App from '@/App.vue'
import Toast from '@/components/ui/Toast.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import { dismissToast, showToast, useToast } from '@/components/ui/toast'

/**
 * 应用外壳用例（步骤 4）：
 *
 *   - 外壳里只有一个 `RouterView` 出口，**没有导航栏**（与小程序一致）；
 *   - 全局提示条与确认框挂在外壳里，任意页面都能用到；
 *   - 提示条出现时不抢焦点（`role="status"` + 不 `tabindex`）。
 *
 * 路由表用渲染函数而非 `template` 字符串：测试环境只有运行时编译器，
 * `template` 会触发 "runtime compilation not supported" 警告。
 */
const STUB_ROUTES = [
  { path: '/', name: 'home', component: { render: () => h('div', 'stub-home') } },
  { path: '/question', name: 'question', component: { render: () => h('div', 'stub-question') } },
]
afterEach(() => {
  dismissToast()
})

describe('App shell', () => {
  it('只渲染 RouterView 出口，没有导航链接', async () => {
    const { wrapper } = await mountWebComponent(App, { routes: STUB_ROUTES, initialRoute: '/' })

    expect(wrapper.find('nav').exists()).toBe(false)
    expect(wrapper.findAll('a')).toHaveLength(0)
    expect(wrapper.find('.app-shell__main').exists()).toBe(true)
  })

  it('全局提示条与确认框随外壳挂载一次', async () => {
    const { wrapper } = await mountWebComponent(App, { routes: STUB_ROUTES, initialRoute: '/' })

    expect(wrapper.findComponent(Toast).exists()).toBe(true)
    expect(wrapper.findComponent(ConfirmDialog).exists()).toBe(true)
  })

  it('星图只挂载一次；进入流程页保持同一节点并切换为低亮度', async () => {
    const { wrapper, router } = await mountWebComponent(App, {
      routes: STUB_ROUTES,
      initialRoute: '/',
    })

    const backdrop = wrapper.get('[data-testid="celestial-backdrop"]')
    const element = backdrop.element
    expect(wrapper.findAll('[data-testid="celestial-backdrop"]')).toHaveLength(1)
    expect(backdrop.attributes('aria-hidden')).toBe('true')
    expect(backdrop.classes()).not.toContain('is-quiet')
    expect(backdrop.findAll('[data-sky-edge]')).toHaveLength(4)
    expect(wrapper.find('.app-shell__main [data-testid="celestial-backdrop"]').exists()).toBe(false)

    await router.push('/question')
    await flushPromises()

    expect(wrapper.findAll('[data-testid="celestial-backdrop"]')).toHaveLength(1)
    expect(wrapper.get('[data-testid="celestial-backdrop"]').element).toBe(element)
    expect(wrapper.get('[data-testid="celestial-backdrop"]').classes()).toContain('is-quiet')

    await router.push('/')
    await flushPromises()

    expect(wrapper.get('[data-testid="celestial-backdrop"]').element).toBe(element)
    expect(wrapper.get('[data-testid="celestial-backdrop"]').classes()).not.toContain('is-quiet')
  })

  it('showToast 后提示条出现，且不接管焦点', async () => {
    const { wrapper } = await mountWebComponent(App, { routes: STUB_ROUTES, initialRoute: '/' })

    showToast('页面暂时无法打开，请稍后重试。')
    await nextTick()

    const toast = wrapper.get('[data-testid="app-toast"]')
    expect(toast.attributes('role')).toBe('status')
    expect(toast.attributes('tabindex')).toBeUndefined()
    expect(toast.text()).toContain('页面暂时无法打开')

    dismissToast()
    await nextTick()
    expect(useToast().message.value).toBeNull()
  })
})
