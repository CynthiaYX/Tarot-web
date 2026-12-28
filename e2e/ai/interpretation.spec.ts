import { VIEWPORTS, expectAiLayout } from '../result-layout'
import { expect, test, type Page } from '@playwright/test'
import { ACTIVE_SESSION_STORAGE_KEY, LEGACY_SESSION_STORAGE_KEY } from '../../src/adapters/storage/active-session'
import { AI_READING_CACHE_KEY, LEGACY_AI_CACHE_KEY } from '../../src/features/reading/ai-reading-cache'
import { COPY } from '../../src/content/copy'
import {
  TAROT_DISCLAIMER,
  TAROT_READING_COPY,
} from '../../src/content/tarot'
import type { ReadingResult, ReadingSession } from '../../src/domain/tarot'
import { buildEnhancementRequest } from '../../src/features/reading/enhancement-request'
import { READING_PROMPT_VERSION } from '../../src/shared/tarot/enhancement-contract'
import {
  createCompletedResult,
  createCompletedSession,
} from '../../src/test/component/fixtures'
import { FAKE_OK_CONTENT } from '../../worker/providers/fake'
import {
  readStoredSession,
  revealSlot,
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
const SECOND_QUESTION = '我可以怎样安排最近的工作节奏？'
const LEGACY_CACHE_KEY = 'tarot.ai-reading-cache.v2'
const LEGACY_SUMMARY = '旧版解读正文不应出现在页面或新缓存中'
const BASIS_PATTERN = /^facts-v5-[0-9a-f]{14}$/

const patch = JSON.parse(FAKE_OK_CONTENT) as {
  summary: string
  interpretations: Record<'situation' | 'obstacle' | 'advice', string>
  synthesis: string
  action: string
  caution: string
  progressSignal: string
  reflections: Record<'situation' | 'obstacle' | 'advice', string>
}

interface CachedEntry {
  version: number
  sessionId: string
  basisKey: string
  status: string
  code?: string
  category?: string
  result?: ReadingResult
}

interface LocalFactCard {
  positionId: string
  position: string
  card: string
  orientation: string
  keywords: string[]
  meaning: string
}

interface LocalFactsSnapshot {
  title: string
  note: string
  question: string
  cards: LocalFactCard[]
}

interface AiCardSnapshot {
  positionId: string
  position: string
  card: string
  orientation: string
  keywords: string[]
  interpretation: string
}

interface AiReadingSnapshot {
  title: string
  summary: string
  question: string
  cards: AiCardSnapshot[]
  synthesis: string
  actions: string[]
  cautions: string[]
  progressSignal: string
  reflections: string[]
  blocks: string[]
}

interface ApiTracker {
  readonly requests: string[]
  readonly failed: string[]
}

function authorizedSession(sessionId: string, question: string = QUESTION): ReadingSession {
  return {
    ...createCompletedSession(),
    sessionId,
    question: { text: question },
    aiDisclosureVersion: 4,
  }
}

function legacyResult(
  source: 'rules' | 'hybrid' | 'ai',
  summary: string = LEGACY_SUMMARY,
): ReadingResult {
  return { ...createCompletedResult(), source, summary }
}

function trackApiRequests(page: Page): ApiTracker {
  const requests: string[] = []
  const failed: string[] = []
  const isAiRequest = (request: { method(): string; url(): string }): boolean =>
    request.method() === 'POST' && new URL(request.url()).pathname === AI_PATH
  page.on('request', (request) => {
    if (isAiRequest(request)) requests.push(request.url())
  })
  page.on('requestfailed', (request) => {
    if (isAiRequest(request)) failed.push(request.failure()?.errorText ?? 'failed')
  })
  return { requests, failed }
}

async function readLocalFacts(page: Page): Promise<LocalFactsSnapshot> {
  const root = page.getByTestId('reading-facts')
  const cards = await root.locator('.fact-card').evaluateAll((nodes) =>
    nodes.map((node) => ({
      positionId: node.getAttribute('data-testid')?.replace(/^result-card-/, '') ?? '',
      position: node.querySelector('.fact-position')?.textContent?.trim() ?? '',
      card: node.querySelector('.fact-name')?.textContent?.trim() ?? '',
      orientation: node.querySelector('.fact-orientation')?.textContent?.trim() ?? '',
      keywords: Array.from(node.querySelectorAll('.fact-keywords li')).map(
        (keyword) => keyword.textContent?.trim() ?? '',
      ),
      meaning: node.querySelector('.fact-meaning')?.textContent?.trim() ?? '',
    })),
  )
  return {
    title: (await root.locator('.facts-title').textContent())?.trim() ?? '',
    note: (await root.locator('.facts-note').textContent())?.trim() ?? '',
    question: (await root.getByTestId('result-question').textContent())?.trim() ?? '',
    cards,
  }
}

async function readAiReading(page: Page): Promise<AiReadingSnapshot> {
  const root = page.getByTestId('reading-result')
  const cards = await root.locator('.card-reading').evaluateAll((nodes) =>
    nodes.map((node) => ({
      positionId: node.getAttribute('data-testid')?.replace(/^result-card-/, '') ?? '',
      position: node.querySelector('.position-name')?.textContent?.trim() ?? '',
      card: node.querySelector('.card-asset-name')?.textContent?.trim() ?? '',
      orientation: node.querySelector('.card-asset-orientation')?.textContent?.trim() ?? '',
      keywords: Array.from(node.querySelectorAll('.keyword')).map(
        (keyword) => keyword.textContent?.trim() ?? '',
      ),
      interpretation: node.querySelector('.interpretation')?.textContent?.trim() ?? '',
    })),
  )
  const list = async (block: string): Promise<string[]> =>
    (await root.locator(`[data-block="${block}"] .list-item`).allTextContents()).map((text) =>
      text.trim(),
    )
  return {
    title: (await root.locator('.result-title').textContent())?.trim() ?? '',
    summary: (await root.locator('.result-summary').textContent())?.trim() ?? '',
    question: (await root.getByTestId('result-question').textContent())?.trim() ?? '',
    cards,
    synthesis: (await root.locator('[data-block="synthesis"] .section-copy').textContent())?.trim() ?? '',
    actions: await list('actions'),
    cautions: await list('cautions'),
    progressSignal: (await root.locator('[data-block="progress"] .section-copy').textContent())?.trim() ?? '',
    reflections: await list('reflection'),
    blocks: await root.locator('[data-block]').evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute('data-block') ?? ''),
    ),
  }
}

async function readCache(page: Page): Promise<CachedEntry | null> {
  const raw = await page.evaluate((key) => window.localStorage.getItem(key), AI_READING_CACHE_KEY)
  return raw === null ? null : (JSON.parse(raw) as CachedEntry)
}

async function readStorageValue(page: Page, key: string): Promise<string | null> {
  return page.evaluate((storageKey) => window.localStorage.getItem(storageKey), key)
}

async function visibleBox(page: Page, selector: string) {
  const box = await page.locator(selector).boundingBox()
  expect(box, `${selector} should be visible`).not.toBeNull()
  return box!
}

async function expectAiReadingReady(page: Page) {
  const root = page.getByTestId('reading-result')
  await expect(root).toBeVisible({ timeout: 15_000 })
  await expect(root.locator('.result-summary')).toHaveText(patch.summary)
  await expect(page.getByTestId('reading-facts')).toHaveCount(0)
  await expect(page.getByTestId('ai-loading')).toHaveCount(0)
  await expect(page.locator('.ai-status')).toHaveCount(0)
  await expect(page.getByTestId('ai-ready')).toHaveCount(0)
  await expect(page.getByTestId('result-source-badge')).toHaveCount(0)
  await expect(page.locator('body')).not.toContainText('本次解读由 AI 生成')
}

async function openResult(
  page: Page,
  origin: string,
  session: ReadingSession,
  storage: Readonly<Record<string, string>> = {},
  legacy = false,
): Promise<void> {
  // 只写入一次，刷新必须恢复实际保存的状态，不能由 init script 覆盖。
  if (page.url() !== `${origin}/`) await page.goto(`${origin}/`)
  await page.evaluate(
    ({ sessionKey, sessionValue, entries }) => {
      window.localStorage.setItem(sessionKey, sessionValue)
      for (const [key, value] of Object.entries(entries)) window.localStorage.setItem(key, value)
    },
    {
      sessionKey: legacy ? LEGACY_SESSION_STORAGE_KEY : ACTIVE_SESSION_STORAGE_KEY,
      sessionValue: JSON.stringify(legacy ? {
        ...session, schemaVersion: 'tarot-schema-v1', contentVersion: 'tarot-content-v0.3',
        engineVersion: 'tarot-engine-v2', question: { ...session.question, category: 'general' },
      } : session),
      entries: storage,
    },
  )
  await page.goto(`${origin}/result`)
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

async function completeNewReading(
  page: Page,
  origin: string,
  options: {
    question: string
    consent: boolean
    tracker: ApiTracker
    expectedRequestsBeforeFinalReveal?: number
  },
): Promise<void> {
  const { question, consent, tracker } = options
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(`${origin}/`)
  await page.getByTestId('home-start').click()
  await expect(page).toHaveURL(/\/question$/)

  const disclosure = page.getByTestId('ai-disclosure-notice')
  await expect(disclosure).toBeVisible()
  const privacy = disclosure.getByTestId('ai-privacy-details')
  await expect(privacy).not.toHaveAttribute('open')
  await expect(disclosure.getByTestId('ai-provider-name')).toBeHidden()
  await disclosure.getByText(COPY.ai.privacyDetailsLabel).click()
  await expect(privacy).toHaveAttribute('open')
  await expect(disclosure.getByTestId('ai-provider-name')).toBeVisible()
  await expect(disclosure).toContainText('本地端到端测试假供应商')
  await expect(disclosure).toContainText('仅用于本地自动测试')

  const checkbox = page.getByTestId('ai-consent')
  await expect(checkbox).toBeVisible()
  await expect(checkbox).toBeChecked()
  if (!consent) {
    await checkbox.uncheck()
    await expect(checkbox).not.toBeChecked()
  }
  await page.getByTestId('question-input').fill(question)
  await page.getByTestId('question-submit').click()
  await expect(page).toHaveURL(/\/reading$/)
  await waitForReadingPhase(page, '准备开始')

  const created = await readStoredSession(page)
  expect(created?.aiDisclosureVersion).toBe(consent ? 4 : undefined)
  expect(created?.result).toBeNull()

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
  expect(tracker.requests).toHaveLength(options.expectedRequestsBeforeFinalReveal ?? 0)

  // 第三张翻牌直接完成牌局并进入结果页；活动快照不再保存任何解读正文。
  await page.getByTestId('slot-advice').click()
  await expect(page).toHaveURL(/\/result$/)
  const completed = await readStoredSession(page)
  expect(completed?.phase).toBe('completed')
  expect(completed?.result).toBeNull()
}

test.describe('经独立 Worker 的自动 AI 解读链路', () => {
  test('桌面提问页：默认勾选且示例默认展开，展开隐私详情后下推提交区且不遮挡', async ({
    page,
  }) => {
    await withServer({ name: 'question-layout-desktop', mode: 'fake', delayMs: 0 }, async (server) => {
      await page.goto(`${server.origin}/question`)
      await expect(page.getByTestId('question-input')).toBeVisible()
      await expect(page.getByTestId('ai-consent')).toBeChecked()
      await expect(page.locator('.example-disclosure')).toHaveJSProperty('open', true)

      const disclosure = page.getByTestId('ai-disclosure-notice')
      for (const [width, height] of [[1848, 1112], [1024, 768], [1280, 720]] as const) {
        await page.setViewportSize({ width, height })
        const inputSection = await visibleBox(page, '.question-form__input')
        const examples = await visibleBox(page, '.question-form__examples')
        const actions = await visibleBox(page, '.question-form__actions')
        const button = await visibleBox(page, '[data-testid="question-submit"]')
        const card = await visibleBox(page, '[data-testid="ai-disclosure-notice"]')
        expect(Math.abs(inputSection.width - examples.width)).toBeLessThanOrEqual(2)
        expect(Math.abs(inputSection.y - examples.y)).toBeLessThanOrEqual(2)
        expect(examples.x).toBeGreaterThan(inputSection.x + inputSection.width)
        expect(card.y + card.height).toBeLessThanOrEqual(actions.y + 1)
        expect(button.y + button.height).toBeLessThanOrEqual(height)
        expect(await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        )).toBe(true)
      }

      await disclosure.getByText(COPY.ai.privacyDetailsLabel).click()
      await expect(disclosure.getByTestId('ai-provider-name')).toBeVisible()

      const form = await visibleBox(page, '.question-form')
      const inputSection = await visibleBox(page, '.question-form__input')
      const guidance = await visibleBox(page, '.question-form__guidance')
      const actions = await visibleBox(page, '.question-form__actions')
      const notice = await visibleBox(page, '[data-testid="ai-disclosure-notice"]')
      const submit = await visibleBox(page, '[data-testid="question-submit"]')

      expect(notice.x).toBeLessThan(form.x + form.width / 2)
      expect(Math.abs(notice.x - inputSection.x)).toBeLessThanOrEqual(2)
      expect(guidance.x).toBeGreaterThanOrEqual(form.x + form.width / 2)
      expect(notice.x + notice.width).toBeLessThanOrEqual(guidance.x)
      expect(notice.y + notice.height).toBeLessThanOrEqual(actions.y + 1)
      expect(submit.y).toBeGreaterThanOrEqual(notice.y + notice.height - 1)
      await page.getByTestId('question-submit').scrollIntoViewIfNeeded()
      await expect(page.getByTestId('question-submit')).toBeVisible()
      expect(await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      )).toBe(true)
    })
  })

  test('手机提问页：默认勾选且示例默认展开，取消勾选并展开隐私详情后按单列顺序换行', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await withServer({ name: 'question-layout-mobile', mode: 'fake', delayMs: 0 }, async (server) => {
      await page.goto(`${server.origin}/question`)
      const checkbox = page.getByTestId('ai-consent')
      await expect(checkbox).toBeChecked()
      await expect(page.locator('.example-disclosure')).toHaveJSProperty('open', true)
      await checkbox.uncheck()
      await expect(checkbox).not.toBeChecked()

      const disclosure = page.getByTestId('ai-disclosure-notice')
      await disclosure.getByText(COPY.ai.privacyDetailsLabel).click()
      await expect(disclosure.getByTestId('ai-provider-name')).toBeVisible()

      const inputSection = await visibleBox(page, '.question-form__input')
      const examples = await visibleBox(page, '.question-form__examples')
      const guidance = await visibleBox(page, '.question-form__guidance')
      const notice = await visibleBox(page, '[data-testid="ai-disclosure-notice"]')
      const submit = await visibleBox(page, '[data-testid="question-submit"]')

      expect(notice.y).toBeGreaterThanOrEqual(inputSection.y + inputSection.height - 1)
      expect(submit.y).toBeGreaterThanOrEqual(notice.y + notice.height - 1)
      expect(examples.y).toBeGreaterThanOrEqual(submit.y + submit.height - 1)
      expect(guidance.y).toBeGreaterThanOrEqual(examples.y + examples.height - 1)
      expect(await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      )).toBe(true)
    })
  })

  test('解读页布局：移除两处来源提示，桌面标题自适应并与摘要并排居中，手机纵排且无溢出', async ({
    page,
  }) => {
    await withServer({ name: 'result-layout', mode: 'fake', delayMs: 0 }, async (server) => {
      await page.setViewportSize({ width: 1440, height: 900 })
      await openResult(page, server.origin, authorizedSession('e2e-result-layout'))
      await expectAiReadingReady(page)

      for (const { width, height, desktop } of VIEWPORTS) {
        await page.setViewportSize({ width, height })
        await expectAiLayout(page, desktop)
        const question = await visibleBox(page, '.result-question')
        const heading = await visibleBox(page, '.result-heading')
        const title = await visibleBox(page, '.result-title')
        const summary = await visibleBox(page, '.result-summary')

        if (desktop) {
          expect(Math.abs(heading.y - (question.y + question.height) - 16)).toBeLessThanOrEqual(1)
          expect(Math.abs(title.y + title.height / 2 - summary.y - summary.height / 2)).toBeLessThanOrEqual(1)
          const gap = width >= 1280 ? 40 : 24
          expect(Math.abs(summary.x - title.x - title.width - gap)).toBeLessThanOrEqual(1)
          expect(Math.abs(summary.x + summary.width - (heading.x + heading.width - 4))).toBeLessThanOrEqual(1)
          expect(await page.locator('.result-title').evaluate((el) => {
            const range = document.createRange()
            range.selectNodeContents(el)
            return Math.abs(el.getBoundingClientRect().width - range.getBoundingClientRect().width)
          })).toBeLessThanOrEqual(1)
        } else {
          expect(summary.y).toBeGreaterThanOrEqual(title.y + title.height + 7)
          expect(summary.y).toBeLessThanOrEqual(title.y + title.height + 9)
          expect(Math.abs(summary.x - title.x)).toBeLessThanOrEqual(1)
        }
        expect(await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        )).toBe(true)
        await expect(page.getByTestId('ai-ready')).toHaveCount(0)
        await expect(page.getByTestId('result-source-badge')).toHaveCount(0)
        await expect(page.locator('.ai-status')).toHaveCount(0)
      }
    })
  })

  test('取消勾选：默认勾选后可取消，不写授权，第三张翻牌后只展示本地牌义并零请求', async ({
    page,
  }) => {
    await withServer({ name: 'no-consent', mode: 'fake', delayMs: 0 }, async (server) => {
      const tracker = trackApiRequests(page)
      await completeNewReading(page, server.origin, {
        question: QUESTION,
        consent: false,
        tracker,
      })

      await expect(page.getByTestId('reading-facts')).toBeVisible()
      await expect(page.getByTestId('ai-loading')).toHaveCount(0)
      await expect(page.getByTestId('reading-result')).toHaveCount(0)
      await expect(page.getByTestId('ai-skipped')).toHaveText(COPY.ai.skippedNote)
      await expect(page.getByTestId('ai-retry')).toHaveCount(0)
      await expect(page.getByTestId('ai-start')).toHaveCount(0)

      const baseline = await readLocalFacts(page)
      expect(baseline.title).toBe(COPY.result.factsTitle)
      expect(baseline.note).toContain(COPY.result.fixedMeaningLabel)
      expect(baseline.question).toBe(QUESTION)
      expect(baseline.cards.map((card) => card.positionId)).toEqual([...READING_POSITIONS])
      for (const card of baseline.cards) {
        expect(card.position.length).toBeGreaterThan(0)
        expect(card.card.length).toBeGreaterThan(0)
        expect(['正位', '逆位']).toContain(card.orientation)
        expect(card.keywords.length).toBeGreaterThan(0)
        expect(card.meaning.length).toBeGreaterThan(0)
      }

      const stored = await readStoredSession(page)
      expect(stored?.phase).toBe('completed')
      expect(stored?.result).toBeNull()
      expect(stored?.aiDisclosureVersion).toBeUndefined()
      expect(JSON.stringify(stored)).not.toContain(patch.summary)
      expect(await readCache(page)).toBeNull()
      await page.waitForTimeout(500)
      expect(tracker.requests).toEqual([])
      expect(tracker.failed).toEqual([])
      expect(readMetrics(server.logPath)).toEqual([])

      await page.reload()
      await expect(page.getByTestId('reading-facts')).toBeVisible()
      await expect(page.getByTestId('ai-skipped')).toHaveText(COPY.ai.skippedNote)
      await expect(page.getByTestId('reading-result')).toHaveCount(0)
      await expect(page.getByTestId('ai-retry')).toHaveCount(0)
      expect(await readLocalFacts(page)).toEqual(baseline)
      const reloaded = await readStoredSession(page)
      expect(reloaded?.result).toBeNull()
      expect(reloaded?.aiDisclosureVersion).toBeUndefined()
      expect(await readCache(page)).toBeNull()
      await page.waitForTimeout(400)
      expect(tracker.requests).toEqual([])
      expect(readMetrics(server.logPath)).toEqual([])
    })
  })

  test('勾选授权为 v4：自动请求一次，加载时本地牌义可读，成功后展示 AI 正文与本地固定元数据，刷新复用缓存', async ({
    page,
  }) => {
    const pageErrors: string[] = []
    page.on('pageerror', (error) => pageErrors.push(error.message))

    await withServer({ name: 'auto-ok', mode: 'fake', delayMs: 3_000 }, async (server) => {
      const tracker = trackApiRequests(page)
      await completeNewReading(page, server.origin, {
        question: QUESTION,
        consent: true,
        tracker,
      })

      const initial = await readStoredSession(page)
      expect(initial?.phase).toBe('completed')
      expect(initial?.result).toBeNull()
      expect(initial?.aiDisclosureVersion).toBe(4)
      expect(initial?.sessionId).toBeTruthy()
      const sessionId = initial?.sessionId ?? ''

      await expect(page.getByTestId('ai-loading')).toBeVisible()
      await expect(page.getByTestId('ai-start')).toHaveCount(0)
      await expect(page.getByTestId('reading-facts')).toBeVisible()
      await expect(page.getByTestId('reading-result')).toHaveCount(0)
      const baseline = await readLocalFacts(page)
      expect(baseline.title).toBe(COPY.result.factsTitle)
      expect(baseline.question).toBe(QUESTION)
      expect(baseline.cards.map((card) => card.positionId)).toEqual([...READING_POSITIONS])
      await expect.poll(() => tracker.requests.length).toBe(1)

      const pendingRaw = await readStorageValue(page, AI_READING_CACHE_KEY)
      expect(pendingRaw).not.toBeNull()
      expect(pendingRaw).not.toContain(QUESTION)
      const pending = await readCache(page)
      expect(pending?.version).toBe(5)
      expect(pending?.sessionId).toBe(sessionId)
      expect(pending?.status).toBe('pending')
      expect(pending?.basisKey).toMatch(BASIS_PATTERN)

      await expectAiReadingReady(page)

      const enhanced = await readAiReading(page)
      expect(enhanced.question).toBe(QUESTION)
      expect(enhanced.title).toBe(TAROT_READING_COPY.title)
      expect(enhanced.summary).toBe(patch.summary)
      expect(enhanced.synthesis).toBe(patch.synthesis)
      expect(enhanced.actions).toEqual([patch.action])
      expect(enhanced.cautions).toEqual([patch.caution])
      expect(enhanced.progressSignal).toBe(patch.progressSignal)
      expect(enhanced.reflections).toEqual(
        READING_POSITIONS.map((positionId) => patch.reflections[positionId]),
      )
      expect(enhanced.blocks).toEqual([
        'heading',
        'synthesis',
        'cards',
        'actions',
        'cautions',
        'progress',
        'reflection',
        'controls',
      ])
      expect(enhanced.cards).toHaveLength(3)
      for (const [index, positionId] of READING_POSITIONS.entries()) {
        const card = enhanced.cards[index]
        const fact = baseline.cards[index]
        expect(card?.positionId).toBe(positionId)
        expect(card?.position).toBe(fact?.position)
        expect(card?.card).toBe(fact?.card)
        expect(card?.orientation).toBe(fact?.orientation)
        expect(card?.keywords).toEqual(fact?.keywords)
        expect(card?.interpretation).toBe(patch.interpretations[positionId])
      }

      const cacheRaw = await readStorageValue(page, AI_READING_CACHE_KEY)
      expect(cacheRaw).not.toBeNull()
      expect(cacheRaw).toContain(patch.summary)
      expect(cacheRaw).not.toContain(QUESTION)
      const cache = await readCache(page)
      expect(cache?.version).toBe(5)
      expect(cache?.sessionId).toBe(sessionId)
      expect(cache?.status).toBe('ready')
      expect(cache?.basisKey).toMatch(BASIS_PATTERN)
      expect(cache?.result?.source).toBe('ai')
      expect(cache?.result?.summary).toBe(patch.summary)
      expect(cache?.result?.disclaimer).toBe(TAROT_DISCLAIMER)
      expect(cache?.result?.versionMetadata.promptVersion).toBe(READING_PROMPT_VERSION)
      expect(cache?.result?.versionMetadata.modelId).toBe('fake-preview-model')
      expect(cache?.result?.cards.map((card) => card.positionId)).toEqual([
        ...READING_POSITIONS,
      ])
      expect(cache?.result?.cards.map((card) => card.cardName)).toEqual(
        baseline.cards.map((card) => card.card),
      )
      expect(cache?.result?.cards.map((card) => card.keywords)).toEqual(
        baseline.cards.map((card) => card.keywords),
      )

      const stored = await readStoredSession(page)
      expect(stored?.result).toBeNull()
      expect(stored?.aiDisclosureVersion).toBe(4)
      const storedText = JSON.stringify(stored)
      expect(storedText).not.toContain(patch.summary)
      expect(storedText).not.toContain(patch.synthesis)
      expect(storedText).not.toContain(patch.action)
      expect(storedText).not.toContain(patch.interpretations.situation)

      await expect.poll(() => readMetrics(server.logPath).length).toBe(1)
      const metrics = readMetrics(server.logPath)
      expect(metrics[0]).toEqual(
        expect.objectContaining({
          status: 200,
          modelId: 'fake-preview-model',
          promptVersion: READING_PROMPT_VERSION,
        }),
      )
      expect(upstreamInvocations(metrics)).toHaveLength(1)
      expect(tracker.requests).toHaveLength(1)

      await page.reload()
      await expectAiReadingReady(page)
      expect(await readAiReading(page)).toEqual(enhanced)
      await page.waitForTimeout(600)
      expect(tracker.requests).toHaveLength(1)
      expect(readMetrics(server.logPath)).toHaveLength(1)
      expect((await readStoredSession(page))?.result).toBeNull()

      await page.getByTestId('result-restart').click()
      await expect(page).toHaveURL(/\/question$/)
      await expect(page.getByTestId('ai-consent')).toBeChecked()
      expect(await readStoredSession(page)).toBeNull()
      expect(await readCache(page)).toBeNull()
      expect(await readStorageValue(page, AI_READING_CACHE_KEY)).toBeNull()
      expect(pageErrors).toEqual([])
    })
  })

  for (const status of ['pending', 'blocked'] as const) {
    test(`旧键迁移 ${status}：保留牌局与安全边界，刷新不自动请求`, async ({ page }) => {
      await withServer({ name: `migrate-${status}`, mode: 'fake', delayMs: 0 }, async (server) => {
        const tracker = trackApiRequests(page)
        const session = { ...createCompletedSession(), aiDisclosureVersion: 3 as const }
        await openResult(page, server.origin, session, {
          [LEGACY_AI_CACHE_KEY]: JSON.stringify({
            version: 3, sessionId: session.sessionId, basisKey: 'facts-v3-0ebe69d3e415e1', status,
            ...(status === 'blocked' ? { category: 'crisis' } : {}),
          }),
        }, true)
        const target = page.getByTestId(status === 'blocked' ? 'result-ai-blocked' : 'ai-reauthorize')
        await expect(target).toBeVisible()
        expect(await readStoredSession(page)).toEqual(session)
        expect(await readStorageValue(page, LEGACY_SESSION_STORAGE_KEY)).toBeNull()
        expect(await readStorageValue(page, LEGACY_AI_CACHE_KEY)).toBeNull()
        await page.reload()
        await expect(target).toBeVisible()
        expect(tracker.requests).toEqual([])
        if (status === 'blocked') {
          expect(await readCache(page)).toMatchObject({ status, category: 'crisis' })
          for (const id of ['reading-facts', 'reading-result', 'ai-retry', 'ai-reauthorize']) {
            await expect(page.getByTestId(id)).toHaveCount(0)
          }
          expect(readMetrics(server.logPath)).toEqual([])
          return
        }
        expect(await readCache(page)).toMatchObject({ status: 'failed', code: 'INTERRUPTED' })
        await expect(target).toBeDisabled()
        await page.getByTestId('ai-consent').check()
        expect(tracker.requests).toEqual([])
        const posted = page.waitForRequest(req => req.url().endsWith(AI_PATH) && req.method() === 'POST')
        await target.click()
        expect((await posted).postDataJSON().question).toEqual(session.question)
        await expectAiReadingReady(page)
        expect((await readStoredSession(page))?.aiDisclosureVersion).toBe(4)
        await page.reload()
        await expectAiReadingReady(page)
        expect(tracker.requests).toHaveLength(1)
      })
    })
  }

  for (const version of [undefined, 1, 2] as const) {
    test(`旧牌局（AI 披露版本：${version ?? '无'}）不视为已授权：仅本地牌义、零请求且不写缓存`, async ({
      page,
    }) => {
      await withServer({ name: `legacy-auth-${version ?? 'none'}`, mode: 'fake', delayMs: 0 }, async (server) => {
        const tracker = trackApiRequests(page)
        const label = version === undefined ? 'none' : `v${version}`
        const session: ReadingSession = {
          ...createCompletedSession(),
          sessionId: `e2e-legacy-auth-${label}`,
          question: { text: QUESTION },
          ...(version === undefined ? {} : { aiDisclosureVersion: version }),
        }
        await openResult(page, server.origin, session)

        await expect(page.getByTestId('reading-facts')).toBeVisible()
        await expect(page.getByTestId('reading-result')).toHaveCount(0)
        await expect(page.getByTestId('ai-skipped')).toHaveText(COPY.ai.skippedNote)
        await expect(page.getByTestId('ai-retry')).toHaveCount(0)
        await expect(page.getByTestId('ai-start')).toHaveCount(0)
        await expect(page.getByTestId('ai-loading')).toHaveCount(0)
        await expect(page.getByTestId('ai-disclosure-notice')).toHaveCount(0)
        expect((await readLocalFacts(page)).cards).toHaveLength(3)

        const stored = await readStoredSession(page)
        expect(stored?.result).toBeNull()
        expect(stored?.aiDisclosureVersion).toBe(version)
        expect(await readCache(page)).toBeNull()
        await page.waitForTimeout(400)
        expect(tracker.requests).toEqual([])
        expect(readMetrics(server.logPath)).toEqual([])
      })
    })
  }

  for (const [source, version] of [
    ['rules', undefined],
    ['hybrid', 1],
    ['ai', 2],
  ] as const) {
    test(`旧版 ${source} 结果在恢复时被剥离（授权版本 ${version ?? '无'}）：不展示旧解读、不自动请求 AI`, async ({
      page,
    }) => {
      await withServer({ name: `legacy-result-${source}`, mode: 'fake', delayMs: 0 }, async (server) => {
        const tracker = trackApiRequests(page)
        const session: ReadingSession = {
          ...createCompletedSession(),
          sessionId: `e2e-legacy-result-${source}`,
          question: { text: QUESTION },
          ...(version === undefined ? {} : { aiDisclosureVersion: version }),
          result: legacyResult(source),
        }
        await openResult(page, server.origin, session)

        await expect(page.getByTestId('reading-facts')).toBeVisible()
        await expect(page.getByTestId('reading-result')).toHaveCount(0)
        await expect(page.getByTestId('ai-skipped')).toHaveText(COPY.ai.skippedNote)
        await expect(page.getByTestId('ai-retry')).toHaveCount(0)
        expect((await readLocalFacts(page)).cards).toHaveLength(3)
        const body = await page.locator('body').innerText()
        expect(body).not.toContain(LEGACY_SUMMARY)
        expect(body).not.toContain(patch.summary)

        const stored = await readStoredSession(page)
        expect(stored?.result).toBeNull()
        expect(stored?.phase).toBe('completed')
        expect(stored?.aiDisclosureVersion).toBe(version)
        expect(JSON.stringify(stored)).not.toContain(LEGACY_SUMMARY)
        expect(await readCache(page)).toBeNull()
        await page.waitForTimeout(400)
        expect(tracker.requests).toEqual([])
        expect(readMetrics(server.logPath)).toEqual([])
      })
    })
  }

  test('旧版 v2 缓存被忽略：v4 授权牌局自动请求一次并写入 v5 缓存，不展示旧规则正文', async ({
    page,
  }) => {
    await withServer({ name: 'legacy-cache', mode: 'fake', delayMs: 800 }, async (server) => {
      const tracker = trackApiRequests(page)
      const session = authorizedSession('e2e-legacy-cache')
      const legacyV2 = {
        version: 2,
        sessionId: session.sessionId,
        basisKey: 'facts-v2-old',
        status: 'ready',
        result: legacyResult('rules'),
      }
      await openResult(page, server.origin, session, {
        [LEGACY_CACHE_KEY]: JSON.stringify(legacyV2),
      })

      await expect(page.getByTestId('reading-facts')).toBeVisible()
      await expect(page.getByTestId('ai-loading')).toBeVisible()
      await expect(page.getByTestId('reading-result')).toHaveCount(0)
      expect(await page.locator('body').innerText()).not.toContain(LEGACY_SUMMARY)
      await expect.poll(() => tracker.requests.length).toBe(1)

      await expectAiReadingReady(page)
      const enhanced = await readAiReading(page)
      expect(enhanced.summary).toBe(patch.summary)
      expect(enhanced.cards.map((card) => card.interpretation)).toEqual(
        READING_POSITIONS.map((positionId) => patch.interpretations[positionId]),
      )
      expect(await page.locator('body').innerText()).not.toContain(LEGACY_SUMMARY)

      const cache = await readCache(page)
      expect(cache?.version).toBe(5)
      expect(cache?.sessionId).toBe(session.sessionId)
      expect(cache?.status).toBe('ready')
      expect(cache?.basisKey).toMatch(BASIS_PATTERN)
      expect(cache?.result?.source).toBe('ai')
      expect(cache?.result?.summary).toBe(patch.summary)
      const legacyRaw = await readStorageValue(page, LEGACY_CACHE_KEY)
      expect(JSON.parse(legacyRaw ?? 'null')).toMatchObject({
        version: 2,
        status: 'ready',
        basisKey: 'facts-v2-old',
      })

      await expect.poll(() => readMetrics(server.logPath).length).toBe(1)
      expect(readMetrics(server.logPath)).toEqual([
        expect.objectContaining({
          status: 200,
          modelId: 'fake-preview-model',
          promptVersion: READING_PROMPT_VERSION,
        }),
      ])
      expect(tracker.requests).toHaveLength(1)
    })
  })

  test('当前 v5 缓存已失效：显示可重试的中断错误且零自动请求，手动重试后才发送并重写缓存', async ({
    page,
  }) => {
    await withServer({ name: 'stale-v4-cache', mode: 'fake', delayMs: 0 }, async (server) => {
      const tracker = trackApiRequests(page)
      const session = authorizedSession('e2e-stale-v4-cache')
      const staleEntry = {
        version: 5,
        sessionId: session.sessionId,
        basisKey: 'facts-v5-stale',
        status: 'ready',
        result: legacyResult('rules'),
      }
      await openResult(page, server.origin, session, {
        [AI_READING_CACHE_KEY]: JSON.stringify(staleEntry),
      })

      await expect(page.getByTestId('ai-error')).toBeVisible()
      await expect(page.getByTestId('ai-error-message')).toHaveText(COPY.ai.errors.interrupted)
      await expect(page.getByTestId('ai-retry')).toBeVisible()
      await expect(page.getByTestId('reading-facts')).toBeVisible()
      await expect(page.getByTestId('reading-result')).toHaveCount(0)
      expect(await page.locator('body').innerText()).not.toContain(LEGACY_SUMMARY)
      const baseline = await readLocalFacts(page)
      await page.waitForTimeout(500)
      expect(tracker.requests).toEqual([])
      expect(readMetrics(server.logPath)).toEqual([])

      await page.reload()
      await expect(page.getByTestId('ai-error-message')).toHaveText(COPY.ai.errors.interrupted)
      await expect(page.getByTestId('ai-retry')).toBeVisible()
      await expect(page.getByTestId('reading-result')).toHaveCount(0)
      expect(await readLocalFacts(page)).toEqual(baseline)
      await page.waitForTimeout(400)
      expect(tracker.requests).toEqual([])

      await page.getByTestId('ai-retry').click()
      await expect.poll(() => tracker.requests.length).toBe(1)
      await expectAiReadingReady(page)
      expect(await page.locator('body').innerText()).not.toContain(LEGACY_SUMMARY)
      const enhanced = await readAiReading(page)
      expect(enhanced.summary).toBe(patch.summary)

      const cache = await readCache(page)
      expect(cache?.version).toBe(5)
      expect(cache?.sessionId).toBe(session.sessionId)
      expect(cache?.status).toBe('ready')
      expect(cache?.basisKey).toMatch(BASIS_PATTERN)
      expect(cache?.result?.source).toBe('ai')
      expect(cache?.result?.summary).toBe(patch.summary)
      await expect.poll(() => readMetrics(server.logPath).length).toBe(1)
      expect(readMetrics(server.logPath)[0]?.status).toBe(200)
      expect(tracker.requests).toHaveLength(1)
    })
  })

  test('自动请求遇非法输出：无规则结果、显示可重试错误；刷新不重发，只有手动重试才再发一次', async ({
    page,
  }) => {
    await withServer({ name: 'invalid-output', mode: 'fake', scenario: 'invalid-json', delayMs: 0 }, async (server) => {
      const tracker = trackApiRequests(page)
      const session = authorizedSession('e2e-invalid-output')
      await openResult(page, server.origin, session)

      await expect(page.getByTestId('ai-error')).toBeVisible({ timeout: 15_000 })
      await expect(page.getByTestId('ai-error-message')).toHaveText(COPY.ai.errors.invalidResponse)
      await expect(page.getByTestId('ai-retry')).toBeVisible()
      await expect(page.getByTestId('reading-facts')).toBeVisible()
      await expect(page.getByTestId('reading-result')).toHaveCount(0)
      const baseline = await readLocalFacts(page)
      expect(baseline.cards).toHaveLength(3)
      await expect.poll(() => tracker.requests.length).toBe(1)
      await expect.poll(() => readMetrics(server.logPath).length).toBe(1)
      expect(readMetrics(server.logPath)).toEqual([
        expect.objectContaining({
          status: 502,
          code: 'INVALID_OUTPUT',
          modelId: 'fake-preview-model',
          promptVersion: READING_PROMPT_VERSION,
        }),
      ])
      expect(upstreamInvocations(readMetrics(server.logPath))).toHaveLength(1)

      const failedRaw = await readStorageValue(page, AI_READING_CACHE_KEY)
      expect(failedRaw).not.toBeNull()
      expect(failedRaw).not.toContain(QUESTION)
      expect(failedRaw).not.toContain(patch.summary)
      const failed = await readCache(page)
      expect(failed?.version).toBe(5)
      expect(failed?.sessionId).toBe(session.sessionId)
      expect(failed?.status).toBe('failed')
      expect(failed?.code).toBe('INVALID_OUTPUT')
      expect(failed?.basisKey).toMatch(BASIS_PATTERN)
      expect((await readStoredSession(page))?.result).toBeNull()
      await page.waitForTimeout(500)
      expect(tracker.requests).toHaveLength(1)

      await page.reload()
      await expect(page.getByTestId('ai-error-message')).toHaveText(COPY.ai.errors.invalidResponse)
      await expect(page.getByTestId('ai-retry')).toBeVisible()
      await expect(page.getByTestId('reading-facts')).toBeVisible()
      await expect(page.getByTestId('reading-result')).toHaveCount(0)
      expect(await readLocalFacts(page)).toEqual(baseline)
      await page.waitForTimeout(400)
      expect(tracker.requests).toHaveLength(1)
      expect(readMetrics(server.logPath)).toHaveLength(1)

      await page.getByTestId('ai-retry').click()
      await expect.poll(() => tracker.requests.length).toBe(2)
      await expect(page.getByTestId('ai-error-message')).toHaveText(COPY.ai.errors.invalidResponse)
      await expect(page.getByTestId('reading-result')).toHaveCount(0)
      expect(await readLocalFacts(page)).toEqual(baseline)
      await expect.poll(() => readMetrics(server.logPath).length).toBe(2)
      expect(readMetrics(server.logPath).map((metric) => metric.status)).toEqual([502, 502])
      expect((await readStoredSession(page))?.result).toBeNull()
      expect(tracker.requests).toHaveLength(2)
    })
  })

  test('自动请求超时：显示超时错误与重试入口且无规则结果，只有手动重试才再次发送', async ({
    page,
  }) => {
    test.setTimeout(60_000)
    await withServer({ name: 'timeout-auto', mode: 'fake', scenario: 'timeout', delayMs: 0 }, async (server) => {
      const tracker = trackApiRequests(page)
      const session = authorizedSession('e2e-timeout-auto')
      await openResult(page, server.origin, session)

      await expect(page.getByTestId('ai-loading')).toBeVisible()
      await expect(page.getByTestId('reading-facts')).toBeVisible()
      const baseline = await readLocalFacts(page)
      await expect(page.getByTestId('ai-error-message')).toHaveText(COPY.ai.errors.timeout, {
        timeout: 25_000,
      })
      await expect(page.getByTestId('ai-retry')).toBeVisible()
      await expect(page.getByTestId('reading-result')).toHaveCount(0)
      expect(await readLocalFacts(page)).toEqual(baseline)
      expect(tracker.requests).toHaveLength(1)
      await expect.poll(() => readMetrics(server.logPath).length, { timeout: 5_000 }).toBe(1)
      expect(readMetrics(server.logPath)).toEqual([
        expect.objectContaining({
          status: 504,
          code: 'TIMEOUT',
          modelId: 'fake-preview-model',
          promptVersion: READING_PROMPT_VERSION,
        }),
      ])
      expect(upstreamInvocations(readMetrics(server.logPath))).toHaveLength(1)
      const failed = await readCache(page)
      expect(failed?.status).toBe('failed')
      expect(failed?.code).toBe('TIMEOUT')
      expect((await readStoredSession(page))?.result).toBeNull()

      await page.getByTestId('ai-retry').click()
      await expect.poll(() => tracker.requests.length).toBe(2)
      await expect(page.getByTestId('ai-loading')).toBeVisible()
      await expect(page.getByTestId('reading-result')).toHaveCount(0)
      await expect(page.getByTestId('reading-facts')).toBeVisible()
    })
  })

  test('服务端安全阻断：隐藏本地牌义与 AI 正文，刷新命中 blocked 缓存零请求且无重试', async ({
    page,
  }) => {
    await withServer({ name: 'blocked', mode: 'fake', scenario: 'blocked', delayMs: 0 }, async (server) => {
      const tracker = trackApiRequests(page)
      const session = authorizedSession('e2e-blocked')
      await openResult(page, server.origin, session)

      await expect(page.getByTestId('result-ai-blocked')).toBeVisible({ timeout: 15_000 })
      await expect(page.getByTestId('result-ai-blocked-note')).toHaveText(COPY.ai.blockedNote)
      await expect(page.getByTestId('result-safety-block')).toBeVisible()
      await expect(page.getByTestId('reading-result')).toHaveCount(0)
      await expect(page.getByTestId('reading-facts')).toHaveCount(0)
      await expect(page.getByTestId('ai-retry')).toHaveCount(0)
      await expect(page.getByTestId('reading-facts')).toHaveCount(0)
      await expect.poll(() => tracker.requests.length).toBe(1)
      await expect.poll(() => readMetrics(server.logPath).length).toBe(1)
      expect(readMetrics(server.logPath)).toEqual([
        expect.objectContaining({
          status: 422,
          code: 'QUESTION_BLOCKED',
          modelId: 'fake-preview-model',
          promptVersion: READING_PROMPT_VERSION,
        }),
      ])
      expect(upstreamInvocations(readMetrics(server.logPath))).toHaveLength(1)

      const cache = await readCache(page)
      expect(cache?.version).toBe(5)
      expect(cache?.sessionId).toBe(session.sessionId)
      expect(cache?.status).toBe('blocked')
      expect(cache?.category).toBe('future-prediction')
      expect(cache?.basisKey).toMatch(BASIS_PATTERN)
      expect(cache?.result).toBeUndefined()
      expect((await readStoredSession(page))?.result).toBeNull()

      await page.reload()
      await expect(page.getByTestId('result-ai-blocked')).toBeVisible()
      await expect(page.getByTestId('result-ai-blocked-note')).toHaveText(COPY.ai.blockedNote)
      await expect(page.getByTestId('reading-result')).toHaveCount(0)
      await expect(page.getByTestId('reading-facts')).toHaveCount(0)
      await expect(page.getByTestId('ai-retry')).toHaveCount(0)
      await page.waitForTimeout(500)
      expect(tracker.requests).toHaveLength(1)
      expect(readMetrics(server.logPath)).toHaveLength(1)
    })
  })

  test('在途刷新命中 pending 缓存：显示中断错误与重试，不自动重发，仅保留本地牌义', async ({
    page,
  }) => {
    await withServer({ name: 'reload-pending', mode: 'fake', delayMs: 5_000 }, async (server) => {
      const tracker = trackApiRequests(page)
      const session = authorizedSession('e2e-reload-pending')
      await openResult(page, server.origin, session)

      await expect(page.getByTestId('ai-loading')).toBeVisible()
      await expect(page.getByTestId('reading-facts')).toBeVisible()
      const baseline = await readLocalFacts(page)
      await expect.poll(() => tracker.requests.length).toBe(1)
      const pending = await readCache(page)
      expect(pending?.status).toBe('pending')
      expect(pending?.version).toBe(5)
      expect(pending?.sessionId).toBe(session.sessionId)
      expect(pending?.basisKey).toMatch(BASIS_PATTERN)

      await page.reload()
      await expect(page.getByTestId('ai-error')).toBeVisible()
      await expect(page.getByTestId('ai-retry')).toBeVisible()
      await expect(page.getByTestId('reading-facts')).toBeVisible()
      await expect(page.getByTestId('reading-result')).toHaveCount(0)
      // Chromium 可能在卸载旧文档前先拒绝 fetch，也可能直接留下 pending。
      const saved = await readCache(page)
      if (saved?.status === 'failed') {
        expect(saved.code).toBe('NETWORK_ERROR')
        await expect(page.getByTestId('ai-error-message')).toHaveText(COPY.ai.errors.network)
      } else {
        expect(saved?.status).toBe('pending')
        await expect(page.getByTestId('ai-error-message')).toHaveText(COPY.ai.errors.interrupted)
      }
      expect(await readLocalFacts(page)).toEqual(baseline)
      await expect.poll(() => upstreamInvocations(readMetrics(server.logPath)).length).toBe(1)
      await page.waitForTimeout(600)
      expect(tracker.requests).toHaveLength(1)
      expect((await readStoredSession(page))?.result).toBeNull()
    })
  })

  test('加载中「清除本次」：中止旧请求并清空会话与缓存，迟到响应不能呈现', async ({
    page,
  }) => {
    await withServer({ name: 'clear-pending', mode: 'fake', scenario: 'ok', delayMs: 5_000 }, async (server) => {
      const tracker = trackApiRequests(page)
      const session = authorizedSession('e2e-clear-pending')
      await openResult(page, server.origin, session)

      await expect(page.getByTestId('ai-loading')).toBeVisible()
      await expect(page.getByTestId('reading-facts')).toBeVisible()
      await expect.poll(() => tracker.requests.length).toBe(1)
      expect((await readCache(page))?.status).toBe('pending')

      await page.getByTestId('result-clear').click()
      await page.getByTestId('confirm-dialog-confirm').click()
      await expect(page).toHaveURL(`${server.origin}/`)
      await expect.poll(() => readStoredSession(page)).toBeNull()
      await expect.poll(() => readCache(page)).toBeNull()
      await expect.poll(() => tracker.failed.length).toBe(1)

      await page.waitForTimeout(5_600)
      await expect(page.getByTestId('reading-result')).toHaveCount(0)
      await expect(page.getByTestId('reading-facts')).toHaveCount(0)
      expect(await readStoredSession(page)).toBeNull()
      expect(await readCache(page)).toBeNull()
      expect(tracker.requests).toHaveLength(1)
      await expect.poll(() => upstreamInvocations(readMetrics(server.logPath)).length).toBe(1)
    })
  })

  test('加载中「重新开始」并完成新牌局：旧请求被中止，新牌局独立自动请求并只保存自己的 AI 解读', async ({
    page,
  }) => {
    await withServer({ name: 'new-reading', mode: 'fake', delayMs: 2_500 }, async (server) => {
      const tracker = trackApiRequests(page)
      const pageErrors: string[] = []
      page.on('pageerror', (error) => pageErrors.push(error.message))

      await completeNewReading(page, server.origin, {
        question: QUESTION,
        consent: true,
        tracker,
      })
      await expect(page.getByTestId('ai-loading')).toBeVisible()
      await expect.poll(() => tracker.requests.length).toBe(1)
      const firstSession = await readStoredSession(page)
      const firstSessionId = firstSession?.sessionId ?? ''
      expect(firstSessionId.length).toBeGreaterThan(0)
      expect((await readCache(page))?.sessionId).toBe(firstSessionId)

      await page.getByTestId('result-restart').click()
      await expect(page).toHaveURL(/\/question$/)
      await expect.poll(() => tracker.failed.length).toBe(1)
      expect(await readStoredSession(page)).toBeNull()
      expect(await readCache(page)).toBeNull()

      await completeNewReading(page, server.origin, {
        question: SECOND_QUESTION,
        consent: true,
        tracker,
        expectedRequestsBeforeFinalReveal: 1,
      })

      await expect(page.getByTestId('ai-loading')).toBeVisible()
      await expect.poll(() => tracker.requests.length).toBe(2)
      const secondSession = await readStoredSession(page)
      const secondSessionId = secondSession?.sessionId ?? ''
      expect(secondSessionId.length).toBeGreaterThan(0)
      expect(secondSessionId).not.toBe(firstSessionId)
      expect(secondSession?.result).toBeNull()
      expect(secondSession?.aiDisclosureVersion).toBe(4)
      expect(tracker.failed).toHaveLength(1)
      expect((await readCache(page))?.sessionId).toBe(secondSessionId)

      await expectAiReadingReady(page)
      const enhanced = await readAiReading(page)
      expect(enhanced.question).toBe(SECOND_QUESTION)
      expect(enhanced.summary).toBe(patch.summary)
      expect(enhanced.cards.map((card) => card.interpretation)).toEqual(
        READING_POSITIONS.map((positionId) => patch.interpretations[positionId]),
      )

      const cache = await readCache(page)
      expect(cache?.version).toBe(5)
      expect(cache?.sessionId).toBe(secondSessionId)
      expect(cache?.status).toBe('ready')
      expect(cache?.basisKey).toMatch(BASIS_PATTERN)
      expect(cache?.result?.source).toBe('ai')
      expect(cache?.result?.summary).toBe(patch.summary)
      const stored = await readStoredSession(page)
      expect(stored?.sessionId).toBe(secondSessionId)
      expect(stored?.result).toBeNull()
      expect(JSON.stringify(stored)).not.toContain(patch.summary)

      // 客户端中止第一局请求后，Worker 可能已完成并记账，也可能尚未收到请求；
      // 因此上游日志允许 1~2 条，但最多只能有两次调用，且第二局必须拿到成功结果。
      await expect
        .poll(() => readMetrics(server.logPath).length, { timeout: 5_000 })
        .toBeGreaterThanOrEqual(1)
      const finalMetrics = readMetrics(server.logPath)
      expect(finalMetrics.length).toBeLessThanOrEqual(2)
      expect(finalMetrics.filter((metric) => metric.status === 200).length).toBeGreaterThanOrEqual(1)
      for (const metric of finalMetrics.filter((entry) => entry.status === 200)) {
        expect(metric).toEqual(
          expect.objectContaining({
            status: 200,
            modelId: 'fake-preview-model',
            promptVersion: READING_PROMPT_VERSION,
          }),
        )
      }
      expect(tracker.requests).toHaveLength(2)
      // 只有第一局被中止的请求失败；第二局请求成功完成。
      expect(tracker.failed).toHaveLength(1)
      expect(pageErrors).toEqual([])
    })
  })

  test('自动请求遇限流：说明原因且不展示规则结果，刷新不继续增加上游调用', async ({
    page,
  }) => {
    await withServer({ name: 'rate-limit-auto', mode: 'fake', delayMs: 0 }, async (server) => {
      const tracker = trackApiRequests(page)
      const session = authorizedSession('e2e-rate-limit-auto')
      const built = buildEnhancementRequest(session)
      expect(built.ok).toBe(true)
      if (!built.ok) return

      // 先耗尽真实 Worker 限额，再首次打开结果页；不能靠删缓存触发重复自动请求。
      await page.goto(`${server.origin}/`)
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

      await openResult(page, server.origin, session)
      await expect(page.getByTestId('ai-error')).toBeVisible({ timeout: 15_000 })
      await expect(page.getByTestId('ai-error-message')).toHaveText(COPY.ai.errors.rateLimited)
      await expect(page.getByTestId('ai-retry')).toBeVisible()
      await expect(page.getByTestId('reading-facts')).toBeVisible()
      await expect(page.getByTestId('reading-result')).toHaveCount(0)
      const baseline = await readLocalFacts(page)
      expect(baseline.cards).toHaveLength(3)
      expect(await page.locator('body').innerText()).not.toContain(patch.summary)
      expect(tracker.requests).toHaveLength(4)
      await expect.poll(() => readMetrics(server.logPath).length).toBe(4)
      const metrics = readMetrics(server.logPath)
      expect(metrics.map((metric) => metric.status)).toEqual([200, 200, 200, 429])
      expect(metrics[3]?.code).toBe('RATE_LIMITED')
      expect(upstreamInvocations(metrics)).toHaveLength(3)
      const failed = await readCache(page)
      expect(failed?.status).toBe('failed')
      expect(failed?.code).toBe('RATE_LIMITED')

      await page.reload()
      await expect(page.getByTestId('ai-error-message')).toHaveText(COPY.ai.errors.rateLimited)
      await page.waitForTimeout(400)
      expect(await readLocalFacts(page)).toEqual(baseline)
      expect(tracker.requests).toHaveLength(4)
      expect(readMetrics(server.logPath)).toHaveLength(4)
      expect((await readStoredSession(page))?.result).toBeNull()
    })
  })

  test('服务端关闭：自动请求显示不可用且无规则结果，零上游调用，刷新不重发', async ({
    page,
  }) => {
    await withServer({ name: 'disabled-auto', mode: 'disabled' }, async (server) => {
      const tracker = trackApiRequests(page)
      const session = authorizedSession('e2e-disabled-auto')
      await openResult(page, server.origin, session)

      await expect(page.getByTestId('ai-error')).toBeVisible({ timeout: 15_000 })
      await expect(page.getByTestId('ai-error-message')).toHaveText(COPY.ai.errors.disabled)
      await expect(page.getByTestId('ai-retry')).toBeVisible()
      await expect(page.getByTestId('reading-facts')).toBeVisible()
      await expect(page.getByTestId('reading-result')).toHaveCount(0)
      const baseline = await readLocalFacts(page)
      expect(baseline.cards).toHaveLength(3)
      await expect.poll(() => readMetrics(server.logPath).length).toBe(1)
      const metrics = readMetrics(server.logPath)
      expect(metrics[0]).toEqual(expect.objectContaining({ status: 503, code: 'DISABLED' }))
      expect(metrics[0]?.modelId).toBeUndefined()
      expect(upstreamInvocations(metrics)).toHaveLength(0)
      expect(tracker.requests).toHaveLength(1)
      const failed = await readCache(page)
      expect(failed?.status).toBe('failed')
      expect(failed?.code).toBe('DISABLED')

      await page.reload()
      await expect(page.getByTestId('ai-error-message')).toHaveText(COPY.ai.errors.disabled)
      await expect(page.getByTestId('reading-facts')).toBeVisible()
      await expect(page.getByTestId('reading-result')).toHaveCount(0)
      expect(await readLocalFacts(page)).toEqual(baseline)
      await page.waitForTimeout(400)
      expect(readMetrics(server.logPath)).toHaveLength(1)
      expect(tracker.requests).toHaveLength(1)
      expect((await readStoredSession(page))?.result).toBeNull()
    })
  })
})
