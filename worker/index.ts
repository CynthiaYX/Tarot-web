import { createWorker } from './app'
import type { WorkerEnv } from './config'
import { cleanupProductData } from './product'

/**
 * Cloudflare Worker 模块入口（wrangler main 指向本文件）。
 * 只接管 /api/*；其余请求经 assets binding 按 SPA 规则提供静态页面。
 * scheduled 即使功能关闭也清理过期聚合与去重凭据（仅在绑定 D1 时执行）。
 */
const worker = createWorker()

export default {
  fetch: worker.fetch,
  async scheduled(
    _controller: unknown,
    env: WorkerEnv,
    ctx: { waitUntil(promise: Promise<unknown>): void },
  ): Promise<void> {
    if (env.PRODUCT_DB === undefined) return
    ctx.waitUntil(cleanupProductData(env.PRODUCT_DB, new Date()))
  },
}
