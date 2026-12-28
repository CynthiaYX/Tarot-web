import { expect, test, type Page } from '@playwright/test'
import {
  expectLocalFacts,
  READING_POSITIONS,
  revealSlot,
  selectDeckCard,
  waitForReadingPhase,
} from './helpers'

const QUESTION = '回看这段时间，我真正想守住的是什么？'

async function expectSharedBackdrop(
  page: Page,
  quiet: boolean,
  continuity = false,
): Promise<void> {
  const backdrop = page.getByTestId('celestial-backdrop')
  await expect(backdrop).toHaveCount(1)
  await expect(backdrop).toBeVisible()
  await expect(backdrop).toHaveAttribute('aria-hidden', 'true')
  if (continuity) {
    await expect(backdrop).toHaveAttribute('data-continuity', 'original-node')
  }
  await expect(backdrop).toHaveClass(quiet ? /is-quiet/ : /^(?!.*is-quiet).*mode-/)
  await expect(page.locator('.app-shell__main [data-testid="celestial-backdrop"]')).toHaveCount(0)

  const geometry = await backdrop.evaluate((node) => {
    const rect = node.getBoundingClientRect()
    const style = getComputedStyle(node)
    const main = getComputedStyle(document.querySelector('.app-shell__main')!)
    return {
      x: rect.x,
      y: rect.y,
      width: Math.abs(rect.width - document.documentElement.clientWidth),
      height: Math.abs(rect.height - document.documentElement.clientHeight),
      position: style.position,
      pointerEvents: style.pointerEvents,
      zIndex: style.zIndex,
      mainZIndex: main.zIndex,
    }
  })
  expect(geometry).toMatchObject({
    x: 0,
    y: 0,
    position: 'fixed',
    pointerEvents: 'none',
    zIndex: '0',
    mainZIndex: '1',
  })
  expect(geometry.width).toBeLessThanOrEqual(1)
  expect(geometry.height).toBeLessThanOrEqual(1)
}

test.describe('步骤 10 · 全流程共享星图', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('同一背景从首页常驻到结果，经过每个牌局阶段且不挡住操作', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const pageErrors: string[] = []
    page.on('pageerror', (error) => pageErrors.push(error.message))

    await page.goto('/')
    await expectSharedBackdrop(page, false)
    await page.evaluate(() => {
      document.querySelector<HTMLElement>('[data-testid="celestial-backdrop"]')!.dataset.continuity =
        'original-node'
    })

    await page.getByTestId('home-start').click()
    await expect(page).toHaveURL(/\/question$/)
    await expectSharedBackdrop(page, true, true)

    const questionBackdrop = page.getByTestId('celestial-backdrop')
    await page.getByTestId('question-input').fill(QUESTION)
    await page.getByTestId('question-input').click()
    await expect(questionBackdrop).toBeVisible()
    await page.getByTestId('question-submit').click()
    await expect(page).toHaveURL(/\/reading$/)
    await waitForReadingPhase(page, '准备开始')
    await expectSharedBackdrop(page, true, true)
    await expect(page.locator('.page')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await expect(page.locator('.page')).toHaveCSS('background-image', 'none')

    await page.getByTestId('start-shuffle').click()
    await waitForReadingPhase(page, '切牌中')
    await expectSharedBackdrop(page, true, true)

    await page.getByTestId('cut-confirm').click()
    await waitForReadingPhase(page, '选牌中')
    await expectSharedBackdrop(page, true, true)

    for (const [index, positionId] of READING_POSITIONS.entries()) {
      await selectDeckCard(page, index, positionId, index + 1)
      await expectSharedBackdrop(page, true, true)
    }
    await waitForReadingPhase(page, '翻牌中')

    await revealSlot(page, 'situation')
    await expectSharedBackdrop(page, true, true)
    await revealSlot(page, 'obstacle')
    await expectSharedBackdrop(page, true, true)

    await page.getByTestId('slot-advice').click()
    await expect(page).toHaveURL(/\/result$/)
    await expectLocalFacts(page)
    await expectSharedBackdrop(page, true, true)

    await page.locator('.fact-details summary').first().click()
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await expectSharedBackdrop(page, true, true)
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0)
    expect(pageErrors).toEqual([])
  })

  test('未要求减少动态效果时，四边装饰在外壳内持续运动并在流程页收暗', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.goto('/')

    const backdrop = page.getByTestId('celestial-backdrop')
    await expect(backdrop).toHaveClass(/mode-full/)
    await expect(backdrop).not.toHaveClass(/is-quiet/)
    await page.evaluate(() => {
      document.querySelector<HTMLElement>('[data-testid="celestial-backdrop"]')!.dataset.continuity =
        'original-node'
    })

    const runningEdgeAnimations = async () =>
      backdrop.evaluate((node) => {
        const selectors = {
          top: '.sky-moon-halo',
          left: '.sky-arc-body',
          right: '.sky-constellation__glints',
          bottom: '.sky-horizon__star',
        } as const
        return Object.fromEntries(
          Object.entries(selectors).map(([edge, selector]) => [
            edge,
            getComputedStyle(node.querySelector(selector)!).animationName,
          ]),
        )
      })

    const homeEdgeAnimations = await runningEdgeAnimations()
    expect(Object.keys(homeEdgeAnimations)).toEqual(['top', 'left', 'right', 'bottom'])
    for (const animationName of Object.values(homeEdgeAnimations)) {
      expect(animationName).not.toBe('none')
      expect(animationName).not.toBe('')
    }

    const homeMoonsOpacity = Number(
      await backdrop.locator('.sky-layer--moons').evaluate((node) => getComputedStyle(node).opacity),
    )
    await page.getByTestId('home-start').click()
    await expect(page).toHaveURL(/\/question$/)
    await expectSharedBackdrop(page, true, true)
    await expect(backdrop).toHaveClass(/mode-full/)
    expect(await runningEdgeAnimations()).toEqual(homeEdgeAnimations)
    const quietMoonsOpacity = Number(
      await backdrop.locator('.sky-layer--moons').evaluate((node) => getComputedStyle(node).opacity),
    )
    expect(quietMoonsOpacity).toBeLessThan(homeMoonsOpacity)
  })
})
