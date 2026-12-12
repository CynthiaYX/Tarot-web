import { createRouter, createWebHistory, type Router } from 'vue-router'
import { APP_ROUTE_PATHS } from './app-routes'
import HomeView from '@/views/HomeView.vue'

/**
 * 路由骨架。步骤 4 才补齐四页与守卫（直链守卫、恢复态重定向），
 * 步骤 0 只保证 history 模式与路径常量能被构建与挂载。
 */
export function createAppRouter(): Router {
  return createRouter({
    history: createWebHistory(import.meta.env.BASE_URL),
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
}
