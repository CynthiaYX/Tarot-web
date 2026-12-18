import { defineConfig, devices } from '@playwright/test'

/**
 * AI 真实 HTTP 链路验收：独立端口与测试构建，绝不复用已有服务。
 * 其他假供应商场景由用例各自启动同源 Worker；此处的慢响应实例只服务完整页面流程。
 */
export default defineConfig({
  testDir: './e2e/ai',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [
    ['list'],
    ['html', { outputFolder: 'test-results/ai-html', open: 'never' }],
  ],
  outputDir: 'test-results/ai-artifacts',
  use: {
    baseURL: 'http://127.0.0.1:8791',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium-ai',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: {
    command: 'node scripts/preview-local.mjs fake',
    url: 'http://127.0.0.1:8791',
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      PREVIEW_PORT: '8791',
      PREVIEW_ASSETS_DIR: 'dist-ai-e2e',
      PREVIEW_LOG_FILE: 'test-results/ai-e2e/worker-8791.log',
      PREVIEW_AI_FAKE_DELAY_MS: '1400',
      PREVIEW_AI_FAKE_SCENARIO: 'ok',
    },
  },
})
