import { fileURLToPath, URL } from 'node:url'
import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'
import { seoVitePlugin } from './scripts/seo-vite-plugin.ts'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  return {
    base: env.VITE_BASE_PATH || '/',
    plugins: [
      // SSR 通过 Vite 开发服务器加载；与生产客户端共用 scoped CSS 标识。
      vue({
        features: { componentIdGenerator: 'filepath' },
        template: { compilerOptions: { comments: false } },
      }),
      seoVitePlugin(undefined, { preview: mode === 'preview' }),
      {
        // 生产环境由 Worker 将 /admin/analytics 映射到 admin/index.html；
        // 本地 vite dev 也用同一入口，避免刷新看板时落到前台 SPA。
        name: 'admin-analytics-dev-route',
        configureServer(server) {
          server.middlewares.use((request, _response, next) => {
            const url = request.url ?? '/'
            const [pathname = '/', query = ''] = url.split('?', 2)
            if (
              pathname === '/admin' ||
              pathname === '/admin/' ||
              pathname === '/admin/analytics' ||
              pathname === '/admin/analytics/'
            ) {
              request.url = `/admin/index.html${query ? `?${query}` : ''}`
            }
            next()
          })
        },
      },
    ],
    resolve: {
      alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
    },
    build: {
      target: 'es2022',
      sourcemap: false,
      assetsInlineLimit: 4096,
      rollupOptions: {
        input: {
          main: fileURLToPath(new URL('./index.html', import.meta.url)),
          app: fileURLToPath(new URL('./app.html', import.meta.url)),
          admin: fileURLToPath(new URL('./admin/index.html', import.meta.url)),
        },
      },
    },
    server: { port: 5173 },
  }
})
