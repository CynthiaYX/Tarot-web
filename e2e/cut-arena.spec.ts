import { expect, test, type Page } from '@playwright/test'
import { createCuttingSession } from '../src/test/component/fixtures'
import { readStoredSession, seedSession, waitForReadingPhase } from './helpers'

const TOTAL = 78

async function openCut(page: Page, reducedMotion = false): Promise<void> {
  if (reducedMotion) await page.emulateMedia({ reducedMotion: 'reduce' })
  await seedSession(page, createCuttingSession())
  await page.goto('/reading')
  await waitForReadingPhase(page, '切牌中')
  await expect(page.getByTestId('cut-arena')).toBeVisible()
}

async function readArenaLayout(page: Page) {
  return page.evaluate(() => {
    const arena = document.querySelector<HTMLElement>('[data-testid="cut-arena"]')
    const stage = document.querySelector<HTMLElement>('[data-testid="cut-stage"]')
    if (!arena || !stage) throw new Error('切牌舞台尚未渲染')
    const arenaRect = arena.getBoundingClientRect()
    const style = getComputedStyle(arena)
    const px = (name: string) => Number.parseFloat(style.getPropertyValue(name))
    const relativeRect = (node: Element) => {
      const rect = node.getBoundingClientRect()
      return {
        left: rect.left - arenaRect.left,
        top: rect.top - arenaRect.top,
        right: rect.right - arenaRect.left,
        bottom: rect.bottom - arenaRect.top,
        width: rect.width,
        height: rect.height,
      }
    }
    const before = arena.querySelector<HTMLElement>('[data-testid="cut-pile-before"]')
    const after = arena.querySelector<HTMLElement>('[data-testid="cut-pile-after"]')
    const handle = arena.querySelector<HTMLElement>('[data-testid="cut-handle"]')
    if (!before || !after || !handle) throw new Error('切牌组件结构不完整')
    return {
      arena: {
        left: arenaRect.left,
        top: arenaRect.top,
        width: arenaRect.width,
        height: arenaRect.height,
      },
      dragging: stage.classList.contains('is-dragging'),
      style: {
        cardWidth: px('--cut-card-width'),
        cardHeight: px('--cut-card-height'),
        gap: px('--cut-gap'),
        edge: px('--cut-edge'),
        beforeX: px('--cut-before-x'),
        beforeWidth: px('--cut-before-width'),
        afterX: px('--cut-after-x'),
        afterWidth: px('--cut-after-width'),
        seamX: px('--cut-seam-x'),
      },
      beforeCount: Number(before.dataset.count),
      afterCount: Number(after.dataset.count),
      beforeBlades: before.querySelectorAll('.pile-blade').length,
      afterBlades: after.querySelectorAll('.pile-blade').length,
      blades: [...arena.querySelectorAll('.pile-blade')].map(relativeRect),
      handle: relativeRect(handle),
    }
  })
}

function expectArenaGeometry(
  report: Awaited<ReturnType<typeof readArenaLayout>>,
  preview: number,
): void {
  const { arena, style } = report
  expect(style.cardWidth).toBeGreaterThan(0)
  expect(style.cardHeight).toBeCloseTo(style.cardWidth * (16 / 9), 1)
  expect(style.beforeWidth).toBeGreaterThanOrEqual(style.cardWidth - 0.1)
  expect(style.afterWidth).toBeGreaterThanOrEqual(style.cardWidth - 0.1)
  expect(style.beforeX).toBeGreaterThanOrEqual(style.edge - 0.1)
  expect(style.afterX).toBeGreaterThanOrEqual(style.beforeX + style.beforeWidth + style.gap - 0.1)
  expect(style.afterX + style.afterWidth).toBeLessThanOrEqual(arena.width - style.edge + 0.5)
  expect(style.seamX).toBeCloseTo(style.beforeX + style.beforeWidth + style.gap / 2, 1)
  expect(report.beforeCount).toBe(Math.min(9, preview))
  expect(report.afterCount).toBe(Math.min(9, TOTAL - preview))
  expect(report.beforeBlades).toBe(report.beforeCount)
  expect(report.afterBlades).toBe(report.afterCount)
  expect(report.blades).toHaveLength(report.beforeBlades + report.afterBlades)
  for (const blade of report.blades) {
    expect(blade.left).toBeGreaterThanOrEqual(-3)
    expect(blade.right).toBeLessThanOrEqual(arena.width + 3)
    expect(blade.top).toBeGreaterThanOrEqual(-3)
    expect(blade.bottom).toBeLessThanOrEqual(arena.height + 3)
  }
  expect(report.handle.width).toBeGreaterThanOrEqual(44)
  expect(report.handle.height).toBeGreaterThanOrEqual(44)
  expect(report.handle.left).toBeGreaterThanOrEqual(-1)
  expect(report.handle.right).toBeLessThanOrEqual(arena.width + 1)
  expect(report.handle.top).toBeGreaterThanOrEqual(-1)
  expect(report.handle.bottom).toBeLessThanOrEqual(arena.height + 1)
}

test.describe('切牌舞台几何矩阵', () => {
  test('桌面、矮横屏与窄屏手机的五个切点均保留完整窄叠且不越界', async ({ page }) => {
    test.setTimeout(60_000)
    await seedSession(page, createCuttingSession())
    for (const viewport of [
      { width: 1533, height: 678 },
      { width: 844, height: 390 },
      { width: 320, height: 568 },
      { width: 1440, height: 900 },
    ]) {
      await page.setViewportSize(viewport)
      await page.goto('/reading')
      await waitForReadingPhase(page, '切牌中')
      await expect
        .poll(async () => (await readArenaLayout(page)).style.cardWidth)
        .toBeGreaterThan(0)
      const arena = page.getByTestId('cut-arena')
      const report = async () => readArenaLayout(page)
      expectArenaGeometry(await report(), 39)

      await arena.focus()
      await page.keyboard.press('Home')
      await expect(arena).toHaveAttribute('aria-valuenow', '1')
      expectArenaGeometry(await report(), 1)
      for (let step = 0; step < 3; step += 1) await page.keyboard.press('ArrowRight')
      await expect(arena).toHaveAttribute('aria-valuenow', '4')
      expectArenaGeometry(await report(), 4)
      await page.keyboard.press('End')
      await expect(arena).toHaveAttribute('aria-valuenow', '77')
      expectArenaGeometry(await report(), 77)
      for (let step = 0; step < 3; step += 1) await page.keyboard.press('ArrowLeft')
      await expect(arena).toHaveAttribute('aria-valuenow', '74')
      expectArenaGeometry(await report(), 74)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
      expect((await readStoredSession(page))?.cutIndex).toBeNull()
    }
  })
})

test.describe('触控切牌', () => {
  test.use({ viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true })

  test('轻点选切点、真实横向滑动微调、纵向滑动留给页面滚动，再确认所选切点', async ({ page, context }) => {
    await openCut(page)
    const session = createCuttingSession()
    const cdp = await context.newCDPSession(page)
    const readNow = async () => Number(await page.getByTestId('cut-arena').getAttribute('aria-valuenow'))
    const first = await readArenaLayout(page)
    expectArenaGeometry(first, 39)
    const { style } = first
    const seamMin = style.edge + style.cardWidth + style.gap / 2
    const travel = first.arena.width - style.edge * 2 - style.cardWidth * 2 - style.gap
    const pointFor = (preview: number, y: number) => ({
      x: first.arena.left + seamMin + travel * ((preview - 1) / (TOTAL - 2)),
      y,
    })
    const midY = first.arena.top + 6 + style.cardHeight / 2

    // 原生 touch tap：按下不改值，抬起落在目标切点。
    await page.touchscreen.tap(pointFor(60, midY).x, midY)
    await expect.poll(readNow).toBe(60)
    await expect(page.getByTestId('cut-stage')).not.toHaveClass(/is-dragging/)
    expect(await page.getByTestId('cut-pile-after').getAttribute('data-count')).toBe('9')
    expect(await page.getByTestId('cut-pile-before').getAttribute('data-count')).toBe('9')

    // 原生 touch 横向拖动：手指落下时不跳位，越过分界阈值后由绝对指针位置控制切缝。
    const from = pointFor(20, midY)
    const to = pointFor(60, midY)
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: from.x, y: from.y, id: 1 }],
    })
    await expect(page.getByTestId('cut-stage')).not.toHaveClass(/is-dragging/)
    expect(await readNow()).toBe(60)
    for (let step = 1; step <= 6; step += 1) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: from.x + ((to.x - from.x) * step) / 6, y: from.y, id: 1 }],
      })
      await page.waitForTimeout(16)
    }
    await expect(page.getByTestId('cut-stage')).toHaveClass(/is-dragging/)
    expect(await readNow()).toBeGreaterThan(45)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await expect(page.getByTestId('cut-stage')).not.toHaveClass(/is-dragging/)
    const adjusted = await readNow()
    expect(adjusted).toBeGreaterThanOrEqual(56)
    expect(adjusted).toBeLessThanOrEqual(64)
    expect((await readStoredSession(page))?.cutIndex).toBeNull()

    // 在牌面上纵向刷动必须滚动页面，不改变切点，也不在抬起时误点选。
    const metricsBefore = await page.evaluate(() => ({
      scrollY: window.scrollY,
      scrollHeight: document.scrollingElement?.scrollHeight ?? document.documentElement.scrollHeight,
      innerHeight: window.innerHeight,
    }))
    expect(metricsBefore.scrollHeight).toBeGreaterThan(metricsBefore.innerHeight)
    const scrollStart = {
      x: first.arena.left + first.arena.width * 0.5,
      y: first.arena.top + first.arena.height * 0.36,
    }
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: scrollStart.x, y: scrollStart.y, id: 2 }],
    })
    for (let step = 1; step <= 8; step += 1) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: scrollStart.x, y: scrollStart.y - step * 11, id: 2 }],
      })
      await page.waitForTimeout(16)
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(metricsBefore.scrollY + 10)
    expect(await readNow()).toBe(adjusted)
    await expect(page.getByTestId('cut-stage')).not.toHaveClass(/is-dragging/)
    expect((await readStoredSession(page))?.cutIndex).toBeNull()

    // 确认后按所选切点进入铺牌与选牌，78 张牌全部可用。
    await page.getByTestId('cut-confirm').click()
    await waitForReadingPhase(page, '铺牌中')
    await waitForReadingPhase(page, '选牌中')
    await expect(page.locator('[data-testid^="deck-card-"]')).toHaveCount(TOTAL)
    const stored = await readStoredSession(page)
    expect(stored?.cutIndex).toBe(adjusted)
    expect(stored?.deckOrder).toEqual([
      ...session.deckOrder.slice(adjusted),
      ...session.deckOrder.slice(0, adjusted),
    ])
  })

  test('减弱动效下切牌不播放过渡也不等待确认收拢', async ({ page }) => {
    await openCut(page, true)
    const arena = page.getByTestId('cut-arena')
    await arena.focus()
    await page.keyboard.press('End')
    await expect(arena).toHaveAttribute('aria-valuenow', '77')
    const motion = await page.evaluate(() => {
      const pile = document.querySelector<HTMLElement>('.cut-pile')
      const seam = document.querySelector<HTMLElement>('.cut-seam')
      if (!pile || !seam) throw new Error('切牌组件不存在')
      return {
        pile: getComputedStyle(pile).transitionDuration,
        seam: getComputedStyle(seam).transitionDuration,
      }
    })
    expect(motion).toEqual({ pile: '0s', seam: '0s' })
    const startedAt = Date.now()
    await page.getByTestId('cut-confirm').click()
    await waitForReadingPhase(page, '选牌中')
    expect(Date.now() - startedAt).toBeLessThan(700)
    expect((await readStoredSession(page))?.cutIndex).toBe(77)
    await expect(page.locator('[data-testid^="deck-card-"]')).toHaveCount(TOTAL)
  })
})
