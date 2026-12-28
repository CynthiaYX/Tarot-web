import { createApp } from 'vue'
import { watch } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import { bootstrapReadingStore } from './features/reading/app-bootstrap'
import { getProductRuntime } from './features/product/runtime'
import { createAppRouter } from './router'
import { useReadingStore } from './stores/reading'
import './styles/main.scss'

const app = createApp(App)
const pinia = createPinia()

app.use(pinia)

// 唯一恢复点：同步执行一次，且必须早于路由安装 ——
// 路由守卫依赖恢复后的 session，否则冷启动直链会先被判成「无牌局」。
bootstrapReadingStore(useReadingStore(pinia))
const readingStore = useReadingStore(pinia)

// 产品统计协调器：未允许统计时不写行为状态、不挂监听、不发请求。
const productRuntime = getProductRuntime()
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
