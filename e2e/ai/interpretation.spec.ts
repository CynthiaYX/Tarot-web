import { expect, test, type Page } from '@playwright/test'
import { AI_READING_CACHE_KEY } from '../../src/features/reading/ai-reading-cache'
import { COPY } from '../../src/content/copy'
import type { ReadingSession } from '../../src/domain/tarot'
import { buildEnhancementRequest } from '../../src/features/reading/enhancement-request'
import { createCompletedSession } from '../../src/test/component/fixtures'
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

interface BaseSnapshot {
  readonly title: string
  readonly summary: string
  readonly cards: readonly {
    readonly position: string
    readonly card: string
    readonly orientation: string
    readonly keywords: readonly string[]
  }[]
  readonly interpretations: readonly string[]
}

function autoSession(): ReadingSession {
  return { ...createCompletedSession(), aiDisclosureVersion: 1 }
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
    title: (await page.locator('.result-title').textContent())?.trim() ?? '',
    summary: (await page.locator('.result-summary').textContent())?.trim() ?? '',
    cards,
    interpretations: interpretations.map((text) => text.trim()),
  }
}

async function readCache(page: Page): Promise<string | null> {
  return page.evaluate((key) => window.localStorage.getItem(key), AI_READING_CACHE_KEY)
}

async function seedAndOpen(
  page: Page,
  origin: string,
  session: ReadingSession = autoSession(),
): Promise<BaseSnapshot> {
  await seedSession(page, session)
  await page.goto(`${origin}/result`)
  await expect(page.getByTestId('reading-result')).toBeVisible()
  return readSnapshot(page)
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

test.describe('经独立 Worker 的自动 AI 解读链路', () => {
  test('新牌局自动发送一次：加载时规则版可读，成功后保留双版本并在刷新时复用同局缓存', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const apiRequests = trackApiRequests(page)
    const pageErrors: string[] = []
    page.on('pageerror', (error) => pageErrors.push(error.message))

    await page.goto('/')
    await page.getByTestId('home-start').click()
    await expect(page).toHaveURL(/\/question$/)
    const disclosure = page.getByTestId('ai-disclosure-notice')
    await expect(disclosure).toBeVisible()
    await expect(disclosure).toContainText('本地端到端测试假供应商')
    await expect(disclosure).toContainText('仅用于本地自动测试')
    await page.getByTestId('question-input').fill(QUESTION)
    await page.getByTestId('question-submit').click()
    await expect(page).toHaveURL(/\/reading$/)
    await waitForReadingPhase(page, '准备开始')
    expect((await readStoredSession(page))?.aiDisclosureVersion).toBe(1)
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
    await expect(page.getByTestId('ai-loading')).toBeVisible()
    await expect(page.getByTestId('ai-entry-button')).toHaveCount(0)
    const baseline = await readSnapshot(page)
    expect(baseline.title.length).toBeGreaterThan(0)
    expect(baseline.cards).toHaveLength(3)
    await expect(page.getByTestId('result-source-badge')).toHaveCount(0)
    await expect.poll(() => apiRequests.length).toBe(1)

    await expect(page.getByTestId('ai-ready')).toBeVisible({ timeout: 10_000 })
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

    const stored = await readStoredSession(page)
    expect(stored?.result?.source).toBe('rules')
    expect(stored?.result?.summary).toBe(baseline.summary)
    expect(JSON.stringify(stored)).not.toContain(patch.summary)
    const cache = await readCache(page)
    expect(cache).toContain(patch.summary)
    expect(cache).not.toContain(baseline.summary)
    expect(cache).not.toContain(QUESTION)
    expect(apiRequests).toHaveLength(1)
    expect(readMetrics('test-results/ai-e2e/worker-8791.log')).toEqual([
      expect.objectContaining({ status: 200, modelId: 'fake-preview-model' }),
    ])

    await page.reload()
    await expect(page.getByTestId('reading-result')).toBeVisible()
    await expect(page.getByTestId('ai-ready')).toBeVisible()
    await expect(page.getByTestId('result-source-badge')).toBeVisible()
    expect(await readSnapshot(page)).toEqual(enhanced)
    await page.waitForTimeout(600)
    expect(apiRequests).toHaveLength(1)
    expect(readMetrics('test-results/ai-e2e/worker-8791.log')).toHaveLength(1)
    expect((await readStoredSession(page))?.result?.source).toBe('rules')
    expect(pageErrors).toEqual([])
  })

  test('未记录 AI 说明的旧牌局不自动发送，不渲染 AI 说明或入口', async ({ page }) => {
    await withServer({ name: 'legacy', mode: 'fake', scenario: 'ok', delayMs: 0 }, async (server) => {
      const apiRequests = trackApiRequests(page)
      const session = createCompletedSession()
      const baseline = await seedAndOpen(page, server.origin, session)

      await expect(page.getByTestId('ai-skipped')).toHaveText(COPY.ai.skippedNote)
      await expect(page.getByTestId('ai-disclosure-notice')).toHaveCount(0)
      await expect(page.getByTestId('ai-entry-button')).toHaveCount(0)
      await page.waitForTimeout(600)
      await expect(page.getByTestId('ai-ready')).toHaveCount(0)
      await expect(page.getByTestId('result-source-badge')).toHaveCount(0)
      expect(apiRequests).toEqual([])
      expect(readMetrics(server.logPath)).toEqual([])
      expect(await readSnapshot(page)).toEqual(baseline)
      const stored = await readStoredSession(page)
      expect(stored?.result?.source).toBe('rules')
      expect(stored?.aiDisclosureVersion).toBeUndefined()
    })
  })

  test('加载中清除牌局：迟到响应不能呈现结果，活动牌局与同局缓存均被删除', async ({ page }) => {
    await withServer({ name: 'clear-pending', mode: 'fake', scenario: 'ok', delayMs: 5000 }, async (server) => {
      const apiRequests = trackApiRequests(page)
      await seedAndOpen(page, server.origin)
      await expect(page.getByTestId('ai-loading')).toBeVisible()
      await expect.poll(() => apiRequests.length).toBe(1)

      await page.getByTestId('result-clear').click()
      await expect(page).toHaveURL(`${server.origin}/`)
      await expect.poll(() => readStoredSession(page)).toBeNull()
      await page.waitForTimeout(5600)
      await expect(page.getByTestId('reading-result')).toHaveCount(0)
      await expect(page.getByTestId('ai-ready')).toHaveCount(0)
      await expect(page.getByTestId('result-source-badge')).toHaveCount(0)
      expect(await readStoredSession(page)).toBeNull()
      expect(await readCache(page)).toBeNull()
      expect(apiRequests).toHaveLength(1)
      await expect.poll(() => upstreamInvocations(readMetrics(server.logPath)).length).toBe(1)
    })
  })

  test('自动请求失败：规则版完整保留，不自动重试也不显示会重复扣费的手动入口', async ({ page }) => {
    await withServer({ name: 'invalid-output', mode: 'fake', scenario: 'invalid-json', delayMs: 0 }, async (server) => {
      const apiRequests = trackApiRequests(page)
      const baseline = await seedAndOpen(page, server.origin)
      await expect(page.getByTestId('ai-error')).toBeVisible({ timeout: 20_000 })
      await expect(page.getByTestId('ai-error-message')).toHaveText(COPY.ai.errors.invalidResponse)
      await expect(page.getByTestId('reading-result')).toBeVisible()
      await expect(page.getByTestId('result-source-badge')).toHaveCount(0)
      expect(await readSnapshot(page)).toEqual(baseline)
      expect(apiRequests).toHaveLength(1)
      await page.waitForTimeout(500)
      expect(apiRequests).toHaveLength(1)
      expect(readMetrics(server.logPath)).toEqual([
        expect.objectContaining({ status: 502, code: 'INVALID_OUTPUT' }),
      ])
      await expect(page.getByTestId('ai-retry')).toHaveCount(0)
      expect((await readStoredSession(page))?.result?.source).toBe('rules')
    })
  })

  test('自动请求遇限流：说明原因、保留规则版，不继续增加上游调用', async ({ page }) => {
    await withServer({ name: 'rate-limit-auto', mode: 'fake', scenario: 'ok', delayMs: 0 }, async (server) => {
      const apiRequests = trackApiRequests(page)
      const session = autoSession()
      const built = buildEnhancementRequest(session)
      expect(built.ok).toBe(true)
      if (!built.ok) return
      await seedAndOpen(page, server.origin, session)
      await expect(page.getByTestId('ai-ready')).toBeVisible()
      expect(apiRequests).toHaveLength(1)
      await expect.poll(() => readMetrics(server.logPath).length).toBe(1)

      const statuses = await page.evaluate(
        async ({ url, payload }) => {
          const results: number[] = []
          for (let index = 0; index < 2; index += 1) {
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
      expect(statuses).toEqual([200, 200])
      expect(await readCache(page)).not.toBeNull()
      await page.evaluate((key) => window.localStorage.removeItem(key), AI_READING_CACHE_KEY)
      await page.reload()
      await expect(page.getByTestId('ai-error')).toBeVisible()
      await expect(page.getByTestId('ai-error-message')).toHaveText(COPY.ai.errors.rateLimited)
      await expect(page.getByTestId('reading-result')).toBeVisible()
      await expect(page.getByTestId('result-source-badge')).toHaveCount(0)
      expect((await readSnapshot(page)).summary).not.toBe(patch.summary)
      expect(apiRequests).toHaveLength(4)
      await expect.poll(() => readMetrics(server.logPath).length).toBe(4)
      const metrics = readMetrics(server.logPath)
      expect(metrics.map((metric) => metric.status)).toEqual([200, 200, 200, 429])
      expect(metrics[3]?.code).toBe('RATE_LIMITED')
      expect(upstreamInvocations(metrics)).toHaveLength(3)
      await page.waitForTimeout(400)
      expect(apiRequests).toHaveLength(4)
      expect((await readStoredSession(page))?.result?.source).toBe('rules')
    })
  })

  test('服务端关闭：自动请求显示可理解的不可用状态，零上游调用且规则版可读', async ({ page }) => {
    await withServer({ name: 'disabled-auto', mode: 'disabled' }, async (server) => {
      const apiRequests = trackApiRequests(page)
      const baseline = await seedAndOpen(page, server.origin)
      await expect(page.getByTestId('ai-error')).toBeVisible()
      await expect(page.getByTestId('ai-error-message')).toHaveText(COPY.ai.errors.disabled)
      await expect(page.getByTestId('reading-result')).toBeVisible()
      expect(await readSnapshot(page)).toEqual(baseline)
      await expect.poll(() => readMetrics(server.logPath).length).toBe(1)
      const metrics = readMetrics(server.logPath)
      expect(metrics[0]).toEqual(expect.objectContaining({ status: 503, code: 'DISABLED' }))
      expect(metrics[0]?.modelId).toBeUndefined()
      expect(upstreamInvocations(metrics)).toHaveLength(0)
      expect(apiRequests).toHaveLength(1)
      expect((await readStoredSession(page))?.result?.source).toBe('rules')
    })
  })
})
