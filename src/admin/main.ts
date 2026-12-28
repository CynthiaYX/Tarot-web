import { createApp } from 'vue'
import AdminAnalytics from './AdminAnalytics.vue'
import '../styles/main.scss'

/**
 * 独立管理入口：不恢复牌局、不初始化 Pinia、不加载产品统计运行时或 Consent。
 * 页面只向同源只读管理接口取聚合数据。
 */
createApp(AdminAnalytics).mount('#app')
