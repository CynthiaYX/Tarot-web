/**
 * 组件测试挂载助手（`harness.ts`）。
 *
 * 原仓库的 `mountUniComponent` 干三件事：建 testing pinia、装 `uni` 标签桩
 * （`view` → `div`、`text` → `span`…）、顺带把 `uni` / `wx` mock 一并返回。
 *
 * 网页端只保留第一件：**模板里没有 `view`/`text` 这类标签了**，它们已在小程序标签
 * 改写那一步换成原生 HTML，所以桩表整个删掉。取而代之的是网页视图真正需要的两样
 * 外部环境：路由与 Pinia。
 *
 * 默认不挂真 router，而是挂 `createMemoryHistory` 的实例：组件测试关心的是
 * 「点击后 push 到了哪个路由」，不需要真的走浏览器历史；`RouterLink` 也必须有一个
 * 可用的 router 才能渲染，否则挂载直接抛错。
 */
import { createTestingPinia } from '@pinia/testing'
import { mount, type MountingOptions } from '@vue/test-utils'
import type { StateTree } from 'pinia'
import {
  createMemoryHistory,
  createRouter,
  type Router,
  type RouterHistory,
  type RouteRecordRaw,
} from 'vue-router'
import { vi } from 'vitest'
import type { Component, Plugin } from 'vue'

/**
 * 组件测试用的最小路由表。
 *
 * 刻意只放四条正式路径与一个通配回落，不复用 `@/router/app-routes.ts` 的懒加载
 * 配置：组件测试里 `() => import(...)` 会让断言依赖动态导入时序，而这里要测的是
 * 组件本身的行为。需要真实路由表的用例显式传 `routes` 覆盖。
 */
export const HARNESS_ROUTES: readonly RouteRecordRaw[] = [
  { path: '/', name: 'home', component: { template: '<div />' } },
  { path: '/question', name: 'question', component: { template: '<div />' } },
  { path: '/reading', name: 'reading', component: { template: '<div />' } },
  { path: '/result', name: 'result', component: { template: '<div />' } },
  { path: '/:pathMatch(.*)*', redirect: '/' },
]

export interface WebMountOptions
  extends Omit<MountingOptions<Record<string, unknown>>, 'global'> {
  /** 初始 pinia state，用于把 store 摆到指定阶段（如「已选 3 张牌」）。 */
  readonly initialState?: StateTree
  /** 是否把 store action 替换成 spy，默认 `true`。 */
  readonly stubActions?: boolean
  /** 初始路由路径，默认 `'/'`。 */
  readonly initialRoute?: string
  /** 覆盖默认路由表。 */
  readonly routes?: readonly RouteRecordRaw[]
  /** 自己构造的 router 实例；给了就忽略 `routes` / `initialRoute` / `history`。 */
  readonly router?: Router
  /** 覆盖 memory history，便于断言 history 调用。 */
  readonly history?: RouterHistory
  readonly global?: {
    readonly plugins?: readonly Plugin[]
    readonly stubs?: Record<string, Component | boolean>
    readonly [key: string]: unknown
  }
}

export interface WebMountResult {
  readonly wrapper: ReturnType<typeof mount>
  readonly pinia: ReturnType<typeof createTestingPinia>
  readonly router: Router
}

/** 建一个 `createMemoryHistory` 的路由实例，并把当前路径推到 `initialRoute`。 */
export function createTestRouter(
  options: { routes?: readonly RouteRecordRaw[]; initialRoute?: string; history?: RouterHistory } = {},
): Router {
  const router = createRouter({
    history: options.history ?? createMemoryHistory(),
    routes: [...(options.routes ?? HARNESS_ROUTES)],
  })
  // createMemoryHistory 的起始位置是 '/'，但 `push` 是异步的；
  // 组件挂载前必须先 await 它，否则 RouterLink 的 isActive 判定会错一帧。
  void router.push(options.initialRoute ?? '/')
  return router
}

/**
 * 挂载网页组件：装 testing pinia + memory router。
 *
 * 与参考实现的有意差异：**不做 `uni` 标签桩**。如果某个组件迁移后仍残留
 * `<view>` / `<text>`，Vue 会打印 "Failed to resolve component" 警告，那是应当
 * 立刻看见的迁移缺陷，不该被桩掩盖。
 */
export async function mountWebComponent(
  component: Component,
  options: WebMountOptions = {},
): Promise<WebMountResult> {
  const {
    initialState,
    stubActions = true,
    initialRoute,
    routes,
    router: providedRouter,
    history,
    global = {},
    ...mountOptions
  } = options

  const pinia = createTestingPinia({
    initialState,
    stubActions,
    createSpy: vi.fn,
  })

  const router = providedRouter ?? createTestRouter({ routes, initialRoute, history })
  // 首次导航在 `createTestRouter` 里是 fire-and-forget；这里等它落定，
  // 保证 `mount` 时 `router.currentRoute` 已经是目标路径。
  await router.isReady()

  const wrapper = mount(component, {
    ...mountOptions,
    global: {
      ...global,
      plugins: [...(global.plugins ?? []), pinia, router],
      stubs: {
        ...((global.stubs as Record<string, Component | boolean>) ?? {}),
      },
    },
  })

  return { wrapper, pinia, router }
}
