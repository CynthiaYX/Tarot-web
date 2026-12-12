import {
  createRouter,
  createWebHistory,
  type Router,
  type RouterHistory,
} from 'vue-router'
import { APP_ROUTE_PATHS } from './app-routes'
import HomeView from '@/views/HomeView.vue'
import { useReadingStore } from '@/stores/reading'
import {
  guardResultRoute,
  guardSessionRoute,
  type RouteGuardDecision,
} from '@/features/reading/routes'
import { warnToast } from '@/components/ui/toast'

export interface CreateAppRouterOptions {
  /**
   * 自定义 history。生产与开发都走默认值（`createWebHistory`，01 §8.3）；
   * 组件测试传 `createMemoryHistory()`，以便直接断言守卫结果。
   */
  readonly history?: RouterHistory
}

/**
 * 全局守卫：把「直链能不能进来」的判断交给 `features/reading/routes.ts`。
 *
 * 这里只做三件事，不含任何业务判断：
 *
 *   1. 按路由名挑守卫函数（只有 `reading` / `result` 需要拦截）；
 *   2. 被拒时弹一条提示（`message` 为空的静默重定向不弹）；
 *   3. 返回 `true` 放行，或返回目标路径重定向。
 *
 * 时序前提：守卫读的是 `useReadingStore()` 里的恢复结果，因此 `main.ts` 必须
 * 先 `bootstrapReadingStore(...)` 再 `app.use(router)` —— 该顺序已由
 * `app-bootstrap.test.ts` 用 `main.ts?raw` 断言锁住。
 */
function decide(decision: RouteGuardDecision): true | string {
  if (decision.allowed) return true
  if (decision.message) warnToast(decision.message)
  // 被拒时 redirect 必非空（routes.ts 的三个分支都给了），这里仍按运行时判空，
  // 不用非空断言：万一未来加了不带 redirect 的拒绝分支，宁可放行也不要崩。
  return decision.redirect ?? true
}

export function createAppRouter(options: CreateAppRouterOptions = {}): Router {
  const router = createRouter({
    history: options.history ?? createWebHistory(import.meta.env.BASE_URL),
    routes: [
      { path: APP_ROUTE_PATHS.home, name: 'home', component: HomeView },
      {
        path: APP_ROUTE_PATHS.question,
        name: 'question',
        component: () => import('@/views/QuestionView.vue'),
      },
      {
        path: APP_ROUTE_PATHS.reading,
        name: 'reading',
        component: () => import('@/views/ReadingView.vue'),
      },
      {
        path: APP_ROUTE_PATHS.result,
        name: 'result',
        component: () => import('@/views/ResultView.vue'),
      },
      // 未知路径回落首页（00 §7 验收项 12）
      { path: '/:pathMatch(.*)*', redirect: APP_ROUTE_PATHS.home },
    ],
  })

  router.beforeEach((to) => {
    // 刷新/直链进入时，会话快照已由 bootstrapReadingStore 恢复完毕；
    // 这里读到的就是恢复后的状态，不需要也不应该再触发一次恢复。
    const { currentSession } = useReadingStore()

    if (to.name === 'reading') return decide(guardSessionRoute(currentSession))
    if (to.name === 'result') return decide(guardResultRoute(currentSession))

    return true
  })

  return router
}
