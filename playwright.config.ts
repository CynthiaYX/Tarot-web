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
  use: { baseURL: 'http://127.0.0.1:8787', trace: 'on-first-retry' },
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
    url: 'http://127.0.0.1:8787',
    reuseExistingServer: !process.env.CI,
  },
})
