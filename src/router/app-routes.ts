/**
 * 网页端路由路径常量。
 *
 * 这是唯一的事实源：`features/reading/routes.ts` 的 `READING_ROUTES`
 * 在迁移时要改成这四个值（见 docs/00-web-migration-plan.md 步骤 1）。
 * 单独放在纯 TS 模块里，是为了让 node 环境的冒烟用例能在不加载 .vue 的前提下引用。
 */
export const APP_ROUTE_PATHS = {
  home: '/',
  question: '/question',
  reading: '/reading',
  result: '/result',
} as const

export type AppRoutePath = (typeof APP_ROUTE_PATHS)[keyof typeof APP_ROUTE_PATHS]
