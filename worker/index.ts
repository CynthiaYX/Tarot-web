import { createWorker } from './app'

/**
 * Cloudflare Worker 模块入口（wrangler main 指向本文件）。
 * 只接管 /api/*；其余请求经 assets binding 按 SPA 规则提供静态页面。
 */
export default createWorker()
