import { createSSRApp, h } from 'vue'
import { createPinia } from 'pinia'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { renderToString } from 'vue/server-renderer'
import HomeView from '../views/HomeView.vue'

/**
 * 只渲染公开首页。私人流程、用户牌局和同意弹窗交互不进入服务端 HTML；
 * Pinia 初始为空，与客户端水合首帧一致，挂载后再恢复本机状态。
 */
export async function renderHome(): Promise<string> {
  const app = createSSRApp({ render: () => h(RouterView) })
  const pinia = createPinia()
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: HomeView },
      { path: '/:pathMatch(.*)*', component: HomeView },
    ],
  })
  app.use(pinia)
  app.use(router)
  await router.push('/')
  await router.isReady()
  return renderToString(app)
}
