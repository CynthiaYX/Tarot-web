import { mkdir } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import {
  READING_POSITIONS,
  revealSlot,
  selectDeckCard,
  waitForReadingPhase,
} from './helpers'

const QUESTION = '我该如何面对最近的工作压力？'
const SCREENSHOT_DIR = 'output/page-transitions'

/** 只拖慢目标页的代码分包，保持入口、样式和牌图照常加载。 */
async function delayViewChunk(
  page: Page,
  view: 'ReadingView' | 'ResultView',
  delayMs: number,
): Promise<void> {
  const chunk = new RegExp(`/assets/${view}-[^/]+\\.js$`)
  await page.route(chunk, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, delayMs))
    await route.continue()
  })
}

test.describe('提问、抽牌与解读之间的过渡', () => {
  test.use({ viewport: { width: 1280, height: 900 } })

  test('慢加载时两段过渡持续反馈，最后一张牌翻完才进入解读过渡', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    const pageErrors: string[] = []
    page.on('pageerror', (error) => pageErrors.push(error.message))
    await mkdir(SCREENSHOT_DIR, { recursive: true })

    await page.goto('/')
    await page.getByTestId('home-start').click()
    await expect(page).toHaveURL(/\/question$/)
    const backdrop = page.getByTestId('celestial-backdrop')
    const originalBackdrop = await backdrop.elementHandle()

    await page.getByTestId('question-input').fill(QUESTION)
    await delayViewChunk(page, 'ReadingView', 1400)
    await page.getByTestId('question-submit').click()

    const overlay = page.getByTestId('page-transition')
    const main = page.getByTestId('app-main')
    await expect(overlay).toHaveAttribute('data-kind', 'reading')
    await expect(overlay).toHaveAttribute('data-phase', 'entering')
    await expect(page).toHaveURL(/\/question$/)
    await expect(main).toHaveAttribute('aria-busy', 'true')
    expect(await main.evaluate((node) => (node as HTMLElement).inert)).toBe(true)
    await expect(overlay.locator('.reading-card')).toHaveCount(3)

    const hint = page.getByTestId('page-transition-hint')
    await expect(hint).toHaveText('正在准备牌阵…')
    await expect(overlay).toHaveAttribute('data-phase', 'loading')
    await expect(page).toHaveURL(/\/question$/)
    expect(
      await overlay.evaluate((node) => {
        const style = getComputedStyle(node)
        return {
          opacity: style.opacity,
          visibility: style.visibility,
          pointerEvents: style.pointerEvents,
        }
      }),
    ).toEqual({ opacity: '1', visibility: 'visible', pointerEvents: 'auto' })
    await page.screenshot({ path: `${SCREENSHOT_DIR}/desktop-reading-loading.png` })
    await expect(overlay).toHaveAttribute('data-phase', 'loading')

    await expect(page).toHaveURL(/\/reading$/, { timeout: 7000 })
    await expect(page.getByTestId('reading-phase')).toBeVisible()
    await expect(overlay).toHaveAttribute('data-phase', 'idle')
    expect(await main.evaluate((node) => (node as HTMLElement).inert)).toBe(false)
    await expect(main).not.toHaveAttribute('aria-busy', 'true')
    await expect(backdrop).toHaveCount(1)
    expect(await originalBackdrop!.evaluate((node) => node.isConnected)).toBe(true)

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

    await delayViewChunk(page, 'ResultView', 1400)
    const lastSlot = page.getByTestId('slot-advice')
    await lastSlot.click()
    await expect(lastSlot.locator('.flip-card')).toHaveClass(/flipping/)
    await expect(overlay).toHaveAttribute('data-phase', 'idle')
    await expect(main).not.toHaveAttribute('aria-busy', 'true')
    expect(await main.evaluate((node) => (node as HTMLElement).inert)).toBe(false)

    await expect(overlay).toHaveAttribute('data-kind', 'result', { timeout: 3000 })
    await expect(overlay.locator('.gather-star')).toHaveCount(3)
    await expect(overlay).toHaveAttribute('data-phase', /^(entering|loading)$/)
    await expect(page).toHaveURL(/\/reading$/)
    await expect(hint).toHaveText('正在打开解读…')
    await expect(overlay).toHaveAttribute('data-phase', 'loading')
    expect(
      await page.locator('.mode-full.is-loading .result-ritual__core').evaluate(
        (node) => getComputedStyle(node).animationName,
      ),
    ).toMatch(/^result-glow(-[\w-]+)?$/)
    await page.screenshot({ path: `${SCREENSHOT_DIR}/desktop-result-loading.png` })
    await expect(overlay).toHaveAttribute('data-phase', 'loading')

    await expect(page).toHaveURL(/\/result$/, { timeout: 7000 })
    await expect(page.getByTestId('reading-result')).toBeVisible()
    await expect(overlay).toHaveAttribute('data-phase', 'idle')
    expect(await main.evaluate((node) => (node as HTMLElement).inert)).toBe(false)
    await expect(page.getByTestId('result-question')).toContainText(QUESTION)
    for (const positionId of READING_POSITIONS) {
      await expect(page.getByTestId(`result-card-${positionId}`)).toBeVisible()
    }
    await page.screenshot({ path: `${SCREENSHOT_DIR}/desktop-result-ready.png` })
    expect(pageErrors).toEqual([])
  })
})

test.describe('移动视口与减少动态效果', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('幕布覆盖整个视口，短淡化期间图案保持静止，不引入横向滚动', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const pageErrors: string[] = []
    page.on('pageerror', (error) => pageErrors.push(error.message))
    await mkdir(SCREENSHOT_DIR, { recursive: true })

    await page.goto('/question')
    await page.getByTestId('question-input').fill(QUESTION)
    await delayViewChunk(page, 'ReadingView', 2000)
    // 进入态的 100ms 淡化可能很快切到 loading；在 DOM 提交的同一观察回调里读取，
    // 避免先断言 phase 再异步 evaluate 时跨阶段采到 loading 的基础时长。
    await page.evaluate(() => {
      type SnapshotWindow = Window & {
        __transitionEnteringSnapshot?: { duration: string; cardAnimation: string } | null
      }
      const target = window as SnapshotWindow
      target.__transitionEnteringSnapshot = null
      const observer = new MutationObserver(() => {
        const node = document.querySelector<HTMLElement>('[data-testid="page-transition"]')
        const card = node?.querySelector<HTMLElement>('.reading-card')
        if (
          !node ||
          !card ||
          !node.classList.contains('mode-reduced') ||
          !node.classList.contains('is-entering')
        ) {
          return
        }
        target.__transitionEnteringSnapshot = {
          duration: getComputedStyle(node).transitionDuration,
          cardAnimation: getComputedStyle(card).animationName,
        }
        observer.disconnect()
      })
      observer.observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['class', 'data-phase'],
      })
    })
    await page.getByTestId('question-submit').click()

    const overlay = page.getByTestId('page-transition')
    await expect(overlay).toHaveClass(/mode-reduced/)
    const fadeHandle = await page.waitForFunction(() => {
      const target = window as Window & {
        __transitionEnteringSnapshot?: { duration: string; cardAnimation: string } | null
      }
      return target.__transitionEnteringSnapshot ?? false
    })
    const fade = await fadeHandle.jsonValue()
    await fadeHandle.dispose()
    expect(fade).toEqual({ duration: '0.1s', cardAnimation: 'none' })
    await expect(overlay).toHaveAttribute('data-phase', /^(entering|loading)$/)

    await expect(page.getByTestId('page-transition-hint')).toHaveText('正在准备牌阵…')
    const geometry = await overlay.evaluate((node) => {
      const rect = node.getBoundingClientRect()
      return {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        viewportWidth: innerWidth,
        viewportHeight: innerHeight,
        documentWidth: document.documentElement.scrollWidth,
      }
    })
    expect(geometry).toEqual({
      left: 0,
      top: 0,
      right: geometry.viewportWidth,
      bottom: geometry.viewportHeight,
      viewportWidth: 390,
      viewportHeight: 844,
      documentWidth: geometry.viewportWidth,
    })
    await expect(overlay).toHaveAttribute('data-phase', 'loading')
    await page.screenshot({ path: `${SCREENSHOT_DIR}/mobile-reduced-loading.png` })
    await expect(overlay).toHaveAttribute('data-phase', 'loading')

    await expect(page).toHaveURL(/\/reading$/, { timeout: 7000 })
    await expect(overlay).toHaveAttribute('data-phase', 'idle')
    expect(
      await page.getByTestId('app-main').evaluate((node) => (node as HTMLElement).inert),
    ).toBe(false)
    expect(pageErrors).toEqual([])
  })
})
