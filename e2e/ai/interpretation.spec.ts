import { expect, test, type Page } from '@playwright/test'
import { ACTIVE_SESSION_STORAGE_KEY } from '../../src/adapters/storage/active-session'
import { COPY } from '../../src/content/copy'
import type { ReadingSession } from '../../src/domain/tarot'
import { buildEnhancementRequest } from '../../src/features/reading/enhancement-request'
import {
  createCompletedSession,
} from '../../src/test/component/fixtures'
import { FAKE_OK_CONTENT } from '../../worker/providers/fake'
import {
  readStoredSession,
  revealSlot,
  seedSession,
  selectDeckCard,
  waitForReadingPhase,
  READING_POSITIONS,
} from '../helpers'
import {
  readMetrics,
  resolveLogPath,
  startAiServer,
  upstreamInvocations,
  type AiServerOptions,
} from './server'

const AI_PATH = '/api/v1/interpretations'
const QUESTION = '我该如何面对最近的工作压力？'
const patch = JSON.parse(FAKE_OK_CONTENT) as {
  summary: string
  interpretations: Record<'situation' | 'obstacle' | 'advice', string>
  synthesis: string
  action: string
  caution: string
  reflections: Record<'situation' | 'obstacle' | 'advice', string>
}

interface CardFacts {
  readonly position: string
  readonly card: string
  readonly orientation: string
  readonly keywords: readonly string[]
}

interface BaseSnapshot {
  readonly title: string
  readonly summary: string
  readonly cards: readonly CardFacts[]
  readonly interpretations: readonly string[]
}

function trackApiRequests(page: Page): string[] {
  const requests: string[] = []
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === AI_PATH) {
      requests.push(request.url())
    }
  })
  return requests
}

function clean(value: string | null): string {
  return (value ?? '').trim()
}

async function readSnapshot(page: Page): Promise<BaseSnapshot> {
  const cards = await page.locator('.card-reading').evaluateAll((nodes) =>
    nodes.map((node) => ({
      position: node.querySelector('.position-name')?.textContent?.trim() ?? '',
      card: node.querySelector('.card-asset-name')?.textContent?.trim() ?? '',
      orientation: node.querySelector('.card-asset-orientation')?.textContent?.trim() ?? '',
      keywords: Array.from(node.querySelectorAll('.keyword')).map(
        (keyword) => keyword.textContent?.trim() ?? '',
      ),
    })),
  )
  const interpretations = await page.locator('.interpretation').allTextContents()
  return {
    title: clean(await page.locator('.result-title').textContent()),
    summary: clean(await page.locator('.result-summary').textContent()),
    cards,
    interpretations: interpretations.map((text) => text.trim()),
  }
}

async function openSeededResult(
  page: Page,
  origin: string,
  session: ReadingSession = createCompletedSession(),
): Promise<void> {
  await seedSession(page, session)
  await page.goto(`${origin}/result`)
  await expect(page.getByTestId('reading-result')).toBeVisible()
  await expect(page.getByTestId('ai-entry-button')).toBeVisible()
}

async function confirmFromEntry(page: Page): Promise<void> {
  await page.getByTestId('ai-entry-button').click()
  await expect(page.getByTestId('ai-disclosure')).toBeVisible()
  await page.getByTestId('ai-confirm').click()
}

async function withServer(
  options: AiServerOptions,
  run: (server: Awaited<ReturnType<typeof startAiServer>>) => Promise<void>,
): Promise<void> {
  const server = await startAiServer(options)
  try {
    await run(server)
  } finally {
    await server.stop()
  }
}

test.describe('经独立 Worker 的真实 AI 页面链路', () => {
  test('完整翻牌后主动确认：慢响应可读、双版本正确、刷新只恢复规则版', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const apiRequests = trackApiRequests(page)
    const pageErrors: string[] = []
    page.on('pageerror', (error) => pageErrors.push(error.message))

    await page.goto('/')
    await page.getByTestId('home-start').click()
    await expect(page).toHaveURL(/\/question$/)
    await page.getByTestId('question-input').fill(QUESTION)
    await page.getByTestId('question-submit').click()
    await expect(page).toHaveURL(/\/reading$/)
    await waitForReadingPhase(page, '准备开始')
    await page.getByTestId('start-shuffle').click()
    await waitForReadingPhase(page, '切牌中')
    await page.getByTestId('cut-confirm').click()
    await waitForReadingPhase(page, '选牌中')
    for (const [index, positionId] of READING_POSITIONS.entries()) {
      await selectDeckCard(page, index, positionId, index + 1)
    }
    await waitForReadingPhase(page, '翻牌中')
    await revealSlot(page, 'situation')
    await revealSlot(page, 'obstacle')
    await page.getByTestId('slot-advice').click()
    await expect(page).toHaveURL(/\/result$/)
    await expect(page.getByTestId('reading-result')).toBeVisible()
    await expect(page.getByTestId('result-source-badge')).toHaveCount(0)
    const baseline = await readSnapshot(page)
    expect(baseline.title.length).toBeGreaterThan(0)
    expect(baseline.cards).toHaveLength(3)
    expect(apiRequests).toHaveLength(0)

    await page.getByTestId('ai-entry-button').click()
    await expect(page.getByTestId('ai-disclosure')).toBeVisible()
    await expect(page.getByTestId('ai-provider-name')).toHaveText('本地端到端测试假供应商')
    await expect(page.getByTestId('ai-provider-retention')).toContainText('仅用于本地自动测试')
    await expect(page.getByTestId('ai-disclosure-question')).toHaveText(QUESTION)
    await expect(page.getByTestId('ai-disclosure-cards').locator('li')).toHaveCount(3)
    await page.getByTestId('ai-dismiss').click()
    await expect(page.getByTestId('ai-entry-button')).toBeVisible()
    expect(apiRequests).toHaveLength(0)

    await page.getByTestId('ai-entry-button').click()
    // 同一帧触发两次：状态机必须同步进入 loading，第二次点击不能形成并发请求。
    await page.getByTestId('ai-confirm').evaluate((button: HTMLElement) => {
      button.click()
      button.click()
    })
    await expect(page.getByTestId('ai-loading')).toBeVisible()
    expect(await readSnapshot(page)).toEqual(baseline)
    await expect(page.getByTestId('result-source-badge')).toHaveCount(0)

    await expect(page.getByTestId('ai-ready')).toBeVisible({ timeout: 10_000 })
    expect(apiRequests).toHaveLength(1)
    await expect(page.getByTestId('result-source-badge')).toHaveText(COPY.ai.badge)
    const enhanced = await readSnapshot(page)
    expect(enhanced.title).toBe(baseline.title)
    expect(enhanced.cards).toEqual(baseline.cards)
    expect(enhanced.summary).toBe(patch.summary)
    expect(enhanced.interpretations).toEqual(READING_POSITIONS.map((id) => patch.interpretations[id]))
    await expect(page.locator('[data-block="actions"] .list-item')).toHaveText([patch.action])
    await expect(page.locator('[data-block="cautions"] .list-item')).toHaveText([patch.caution])
    await expect(page.locator('[data-block="reflection"] .list-item')).toHaveText(
      READING_POSITIONS.map((id) => patch.reflections[id]),
    )

    await page.getByTestId('ai-version-base').click()
    await expect(page.getByTestId('result-source-badge')).toHaveCount(0)
    expect(await readSnapshot(page)).toEqual(baseline)
    await page.getByTestId('ai-version-enhanced').click()
    await expect(page.getByTestId('result-source-badge')).toBeVisible()
    expect(await readSnapshot(page)).toEqual(enhanced)
    expect(apiRequests).toHaveLength(1)

    const stored = await readStoredSession(page)
    expect(stored?.result?.source).toBe('rules')
    expect(stored?.question.text).toBe(QUESTION)
    expect(JSON.stringify(stored)).not.toContain(patch.summary)
    await expect
      .poll(() => readMetrics('test-results/ai-e2e/worker-8791.log').length)
      .toBe(1)
    expect(readMetrics(resolveLogPath('test-results/ai-e2e/worker-8791.log'))).toEqual([
      expect.objectContaining({ status: 200, modelId: 'fake-preview-model' }),
    ])

    await page.reload()
    await expect(page.getByTestId('reading-result')).toBeVisible()
    expect(await readSnapshot(page)).toEqual(baseline)
    await expect(page.getByTestId('ai-entry-button')).toBeVisible()
    await expect(page.getByTestId('ai-ready')).toHaveCount(0)
    await expect(page.getByTestId('result-source-badge')).toHaveCount(0)
    await page.waitForTimeout(500)
    expect(apiRequests).toHaveLength(1)
    expect(readMetrics('test-results/ai-e2e/worker-8791.log')).toHaveLength(1)
    expect((await readStoredSession(page))?.question.text).toBe(QUESTION)
    expect(pageErrors).toEqual([])
  })

  test('取消后回到可重新确认的 idle，迟到响应不显示增强版', async ({ page }) => {
    await withServer({ name: 'cancel', mode: 'fake', scenario: 'ok', delayMs: 1400 }, async (server) => {
      const apiRequests = trackApiRequests(page)
      await openSeededResult(page, server.origin)
      const baseline = await readSnapshot(page)
      await confirmFromEntry(page)
      await expect(page.getByTestId('ai-loading')).toBeVisible()
      await expect.poll(() => apiRequests.length).toBe(1)
      await page.getByTestId('ai-cancel').click()
      await expect(page.getByTestId('ai-entry-button')).toBeVisible()
      await page.waitForTimeout(2000)
      await expect(page.getByTestId('ai-ready')).toHaveCount(0)
      await expect(page.getByTestId('ai-loading')).toHaveCount(0)
      await expect(page.getByTestId('result-source-badge')).toHaveCount(0)
      expect(await readSnapshot(page)).toEqual(baseline)
      expect(apiRequests).toHaveLength(1)
      await expect.poll(() => upstreamInvocations(readMetrics(server.logPath)).length).toBe(1)
      expect((await readStoredSession(page))?.result?.source).toBe('rules')
    })
  })

  test('加载中清局：本地牌局已删除，迟到响应不能重新呈现结果', async ({ page }) => {
    await withServer({ name: 'clear', mode: 'fake', scenario: 'ok', delayMs: 1400 }, async (server) => {
      const apiRequests = trackApiRequests(page)
      await openSeededResult(page, server.origin)
      await confirmFromEntry(page)
      await expect(page.getByTestId('ai-loading')).toBeVisible()
      await expect.poll(() => apiRequests.length).toBe(1)
      await page.getByTestId('result-clear').click()
      await expect(page).toHaveURL(`${server.origin}/`)
      await expect.poll(() => readStoredSession(page)).toBeNull()
      await page.waitForTimeout(2000)
      await expect(page.getByTestId('reading-result')).toHaveCount(0)
      await expect(page.getByTestId('ai-ready')).toHaveCount(0)
      await expect(page.getByTestId('result-source-badge')).toHaveCount(0)
      expect(apiRequests).toHaveLength(1)
      await expect.poll(() => upstreamInvocations(readMetrics(server.logPath)).length).toBe(1)
      expect(await readStoredSession(page)).toBeNull()
    })
  })

  const failures = [
    {
      scenario: 'invalid-json',
      code: 'INVALID_OUTPUT',
      status: 502,
      message: COPY.ai.errors.invalidResponse,
      retry: true,
    },
    {
      scenario: 'disconnect',
      code: 'UPSTREAM_ERROR',
      status: 502,
      message: COPY.ai.errors.upstream,
      retry: false,
    },
    {
      scenario: 'timeout',
      code: 'TIMEOUT',
      status: 504,
      message: COPY.ai.errors.timeout,
      retry: false,
    },
  ] as const

  for (const failure of failures) {
    test(`假上游 ${failure.scenario}：规则版完整保留，只允许手动重试`, async ({ page }) => {
      await withServer({ name: `fail-${failure.scenario}`, mode: 'fake', scenario: failure.scenario }, async (server) => {
        const apiRequests = trackApiRequests(page)
        await openSeededResult(page, server.origin)
        const baseline = await readSnapshot(page)
        await confirmFromEntry(page)
        await expect(page.getByTestId('ai-error')).toBeVisible({ timeout: 20_000 })
        await expect(page.getByTestId('ai-error-message')).toHaveText(failure.message)
        await expect(page.getByTestId('reading-result')).toBeVisible()
        await expect(page.getByTestId('result-source-badge')).toHaveCount(0)
        expect(await readSnapshot(page)).toEqual(baseline)
        expect(apiRequests).toHaveLength(1)
        await page.waitForTimeout(300)
        expect(apiRequests).toHaveLength(1)
        await expect.poll(() => readMetrics(server.logPath).length).toBe(1)
        expect(readMetrics(server.logPath)[0]).toEqual(
          expect.objectContaining({ status: failure.status, code: failure.code }),
        )
        expect(upstreamInvocations(readMetrics(server.logPath))).toHaveLength(1)
        await expect(page.getByTestId('ai-retry')).toBeVisible()

        if (failure.retry) {
          await page.getByTestId('ai-retry').click()
          await expect(page.getByTestId('ai-loading')).toBeVisible()
          await expect(page.getByTestId('ai-error')).toBeVisible()
          expect(apiRequests).toHaveLength(2)
          await expect.poll(() => readMetrics(server.logPath).length).toBe(2)
          expect(upstreamInvocations(readMetrics(server.logPath))).toHaveLength(2)
          expect(readMetrics(server.logPath).map((metric) => metric.code)).toEqual([
            'INVALID_OUTPUT',
            'INVALID_OUTPUT',
          ])
          expect(await readSnapshot(page)).toEqual(baseline)
        }
      })
    })
  }

  test('假上游安全阻断：不把规则版当正常内容回退', async ({ page }) => {
    await withServer({ name: 'blocked', mode: 'fake', scenario: 'blocked' }, async (server) => {
      const apiRequests = trackApiRequests(page)
      await openSeededResult(page, server.origin)
      const baseline = await readSnapshot(page)
      await confirmFromEntry(page)
      await expect(page.getByTestId('result-ai-blocked')).toBeVisible()
      await expect(page.getByTestId('result-ai-blocked-note')).toHaveText(COPY.ai.blockedNote)
      await expect(page.getByTestId('result-safety-block')).toContainText(COPY.safety.future)
      await expect(page.getByTestId('reading-result')).toHaveCount(0)
      await expect(page.getByTestId('ai-badge')).toHaveCount(0)
      await expect(page.getByTestId('result-source-badge')).toHaveCount(0)
      await expect(page.getByText(baseline.summary, { exact: true })).toHaveCount(0)
      expect(apiRequests).toHaveLength(1)
      await expect.poll(() => readMetrics(server.logPath).length).toBe(1)
      expect(readMetrics(server.logPath)[0]).toEqual(
        expect.objectContaining({ status: 422, code: 'QUESTION_BLOCKED' }),
      )
      expect(upstreamInvocations(readMetrics(server.logPath))).toHaveLength(1)
    })
  })

  test('限流真实生效：前三次到假上游，第四次页面显示可理解状态且不增加调用', async ({ page }) => {
    await withServer({ name: 'rate-limit', mode: 'fake', scenario: 'ok', delayMs: 0 }, async (server) => {
      const apiRequests = trackApiRequests(page)
      const session = createCompletedSession()
      const built = buildEnhancementRequest(session)
      expect(built.ok).toBe(true)
      if (!built.ok) return
      await openSeededResult(page, server.origin, session)
      const statuses = await page.evaluate(
        async ({ url, payload }) => {
          const results: number[] = []
          for (let index = 0; index < 3; index += 1) {
            const response = await fetch(url, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload),
            })
            results.push(response.status)
          }
          return results
        },
        { url: AI_PATH, payload: built.request },
      )
      expect(statuses).toEqual([200, 200, 200])
      await confirmFromEntry(page)
      await expect(page.getByTestId('ai-error')).toBeVisible()
      await expect(page.getByTestId('ai-error-message')).toHaveText(COPY.ai.errors.rateLimited)
      await expect(page.getByTestId('reading-result')).toBeVisible()
      await expect(page.getByTestId('result-source-badge')).toHaveCount(0)
      await expect.poll(() => apiRequests.length).toBe(4)
      await expect.poll(() => readMetrics(server.logPath).length).toBe(4)
      const metrics = readMetrics(server.logPath)
      expect(metrics.map((metric) => metric.status)).toEqual([200, 200, 200, 429])
      expect(metrics[3]?.code).toBe('RATE_LIMITED')
      expect(upstreamInvocations(metrics)).toHaveLength(3)
      expect(apiRequests).toHaveLength(4)
    })
  })

  test('服务端关闭：零上游调用、规则版可读，API 与 SPA 路由保持各自语义', async ({ page }) => {
    await withServer({ name: 'disabled', mode: 'disabled' }, async (server) => {
      const apiRequests = trackApiRequests(page)
      await openSeededResult(page, server.origin)
      const baseline = await readSnapshot(page)
      await confirmFromEntry(page)
      await expect(page.getByTestId('ai-error')).toBeVisible()
      await expect(page.getByTestId('ai-error-message')).toHaveText(COPY.ai.errors.disabled)
      await expect(page.getByTestId('reading-result')).toBeVisible()
      expect(await readSnapshot(page)).toEqual(baseline)
      expect(apiRequests).toHaveLength(1)
      await expect.poll(() => readMetrics(server.logPath).length).toBe(1)
      const metrics = readMetrics(server.logPath)
      expect(metrics[0]).toEqual(expect.objectContaining({ status: 503, code: 'DISABLED' }))
      expect(metrics[0]?.modelId).toBeUndefined()
      expect(upstreamInvocations(metrics)).toHaveLength(0)

      const unknownApi = await page.request.get(`${server.origin}/api/v1/does-not-exist`)
      expect(unknownApi.status()).toBe(404)
      expect(unknownApi.headers()['content-type']).toContain('application/json')
      expect(unknownApi.headers()['cache-control']).toBe('no-store')
      expect(await unknownApi.json()).toEqual({ code: 'NOT_FOUND' })

      const businessFallback = await page.request.get(`${server.origin}/not-a-business-route`)
      expect(businessFallback.status()).toBe(200)
      expect(businessFallback.headers()['content-type']).toContain('text/html')
      const fallbackHtml = await businessFallback.text()
      expect(fallbackHtml).toContain('<div id="app">')
      expect(businessFallback.headers()['cache-control']).toBe('no-cache')
      expect(businessFallback.headers()['x-content-type-options']).toBe('nosniff')
      expect(businessFallback.headers()['referrer-policy']).toBe('strict-origin-when-cross-origin')
      expect(businessFallback.headers()['x-frame-options']).toBe('DENY')

      const assetPath = fallbackHtml.match(/src="(\/assets\/[^"]+\.js)"/u)?.[1]
      expect(assetPath).toBeTruthy()
      const hashedAsset = await page.request.get(`${server.origin}${assetPath ?? ''}`)
      expect(hashedAsset.status()).toBe(200)
      expect(hashedAsset.headers()['content-type']).toContain('javascript')
      expect(hashedAsset.headers()['cache-control']).toBe('public, max-age=31536000, immutable')
      expect(hashedAsset.headers()['x-content-type-options']).toBe('nosniff')
      expect(apiRequests).toHaveLength(1)
    })
  })

  test('增强成功后关闭服务并刷新同一牌局：只恢复规则版，基础阅读仍完整', async ({ page }) => {
    const first = await startAiServer({ name: 'rollout-fake', mode: 'fake', scenario: 'ok', delayMs: 0 })
    let second: Awaited<ReturnType<typeof startAiServer>> | undefined
    try {
      const apiRequests = trackApiRequests(page)
      const session = createCompletedSession()
      await page.goto(`${first.origin}/`)
      await page.evaluate(
        ({ key, value }: { key: string; value: string }) => window.localStorage.setItem(key, value),
        { key: ACTIVE_SESSION_STORAGE_KEY, value: JSON.stringify(session) },
      )
      await page.goto(`${first.origin}/result`)
      await expect(page.getByTestId('reading-result')).toBeVisible()
      const baseline = await readSnapshot(page)
      await confirmFromEntry(page)
      await expect(page.getByTestId('ai-ready')).toBeVisible()
      await expect(page.getByTestId('result-source-badge')).toBeVisible()
      expect((await readSnapshot(page)).summary).toBe(patch.summary)
      expect((await readStoredSession(page))?.result?.source).toBe('rules')
      await expect.poll(() => readMetrics(first.logPath).length).toBe(1)
      expect(readMetrics(first.logPath)[0]?.status).toBe(200)

      await first.stop()
      second = await startAiServer({ name: 'rollout-disabled', mode: 'disabled', port: first.port })
      await page.reload()
      await expect(page.getByTestId('reading-result')).toBeVisible()
      expect(await readSnapshot(page)).toEqual(baseline)
      await expect(page.getByTestId('ai-entry-button')).toBeVisible()
      await expect(page.getByTestId('ai-ready')).toHaveCount(0)
      await expect(page.getByTestId('result-source-badge')).toHaveCount(0)
      expect((await readStoredSession(page))?.result?.source).toBe('rules')
      expect((await readStoredSession(page))?.sessionId).toBe(session.sessionId)
      expect((await readStoredSession(page))?.question.text).toBe(session.question.text)

      await confirmFromEntry(page)
      await expect(page.getByTestId('ai-error-message')).toHaveText(COPY.ai.errors.disabled)
      expect(await readSnapshot(page)).toEqual(baseline)
      await expect.poll(() => readMetrics(second!.logPath).length).toBe(1)
      expect(readMetrics(second!.logPath)[0]?.status).toBe(503)
      expect(upstreamInvocations(readMetrics(second!.logPath))).toHaveLength(0)
      expect(apiRequests).toHaveLength(2)
    } finally {
      await first.stop()
      if (second) await second.stop()
    }
  })
})
