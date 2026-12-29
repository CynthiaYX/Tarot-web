import { createApp, createSSRApp } from 'vue'
import { watch } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import {
  bootstrapReadingStore,
  configureReadingStore,
  restoreReadingSession,
} from './features/reading/app-bootstrap'
import { getProductRuntime } from './features/product/runtime'
import { createAppRouter } from './router'
import { useReadingStore } from './stores/reading'
import { parseSiteLinks, SITE_LINKS_KEY } from './site/links'
import './styles/main.scss'

// 首页由构建产物携带真实的 SSR 内容；同一份 HTML 在客户端水合。
// 私人流程继续使用 app.html 的纯客户端入口，二者不共享 SEO 内容。
const appRoot = document.getElementById('app')
const hydratingHome = appRoot?.dataset.ssrRendered === 'home'
const app = hydratingHome ? createSSRApp(App) : createApp(App)
const pinia = createPinia()

app.provide(SITE_LINKS_KEY, parseSiteLinks(appRoot?.dataset.siteLinks))
app.use(pinia)

// 唯一恢复点：同步执行一次，且必须早于路由安装 ——
// 路由守卫依赖恢复后的 session，否则冷启动直链会先被判成「无牌局」。
if (hydratingHome) {
  configureReadingStore(useReadingStore(pinia))
} else {
  bootstrapReadingStore(useReadingStore(pinia))
}
const readingStore = useReadingStore(pinia)

// 产品统计协调器：未允许统计时不写行为状态、不挂监听、不发请求。
const productRuntime = getProductRuntime({ deferConsentRead: hydratingHome })
productRuntime.syncSession(readingStore.currentSession)
watch(
  () => readingStore.currentSession,
  (session) => productRuntime.syncSession(session),
  { flush: 'sync' },
)

const router = createAppRouter()
app.use(router)

// 守卫在首次导航中执行完毕之后才挂载，避免闪一帧「无牌局」页面。
await router.isReady()

app.mount('#app')

// 首帧与 SSR 保持一致的“无本地牌局/未选择统计”状态；挂载后再恢复本机数据，
// 避免浏览器存储让水合前后的 DOM 不同，同时仍尊重用户之前的同意选择。
if (hydratingHome) {
  productRuntime.consent.restore()
  restoreReadingSession(readingStore)
}
