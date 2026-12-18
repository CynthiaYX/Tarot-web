import { defineConfig, devices } from '@playwright/test'

const browserChannel = process.env.PLAYWRIGHT_CHANNEL as
  | 'chrome'
  | 'msedge'
  | 'chromium'
  | undefined

export default defineConfig({
  testDir: './e2e',
  // 真实 Worker + 假供应商的 AI 验收有独立构建、端口和状态，只由 AI 配置收集。
  testIgnore: ['ai/**'],
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:8788', trace: 'on-first-retry' },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        ...(browserChannel ? { channel: browserChannel } : {}),
      },
    },
  ],
  webServer: {
    command: 'npm run preview:assets',
    // 不复用可能已启用真实供应商的本机调试服务。
    env: { PREVIEW_PORT: '8788' },
    url: 'http://127.0.0.1:8788',
    reuseExistingServer: false,
  },
})
