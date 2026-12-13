import { expect, test } from '@playwright/test'
import {
  createShufflingSession,
  createSpreadingSession,
} from '../src/test/component/fixtures'
import { readStoredSession, seedSession, waitForReadingPhase } from './helpers'

test.describe('步骤 9 · 刷新恢复', () => {
  test.use({ viewport: { width: 1280, height: 900 } })

  test('切牌阶段刷新后停留原阶段，牌序不变', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })

    await page.goto('/')
    await page.getByTestId('home-start').click()
    await expect(page).toHaveURL(/\/question$/)

    await page.getByTestId('question-input').fill('刷新恢复验证：我应该先做哪一步？')
    await page.getByTestId('question-submit').click()
    await expect(page).toHaveURL(/\/reading$/)
    await waitForReadingPhase(page, '准备开始')

    await page.getByTestId('start-shuffle').click()
    await waitForReadingPhase(page, '切牌中')

    const before = await readStoredSession(page)
    expect(before?.phase).toBe('cutting')
    expect(before?.deckOrder).toHaveLength(78)

    await page.reload()
    await expect(page).toHaveURL(/\/reading$/)
    await waitForReadingPhase(page, '切牌中')

    // 洗牌动画在 reduced 模式下 180ms；等待后仍停在切牌，说明没有重播或重随机。
    await page.waitForTimeout(700)
    await waitForReadingPhase(page, '切牌中')

    const after = await readStoredSession(page)
    expect(after?.phase).toBe('cutting')
    expect(after?.deckOrder).toEqual(before?.deckOrder)

    await page.getByTestId('cut-confirm').click()
    await waitForReadingPhase(page, '选牌中')
    await expect(page.locator('.control-hint')).toContainText('已选择 0/3 张')
  })

  test('shuffling 快照刷新后直接进入切牌', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await seedSession(page, createShufflingSession())

    await page.goto('/reading')
    await waitForReadingPhase(page, '切牌中')

    await page.waitForTimeout(700)
    await waitForReadingPhase(page, '切牌中')
  })

  test('spreading 快照刷新后直接进入选牌', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await seedSession(page, createSpreadingSession())

    await page.goto('/reading')
    await waitForReadingPhase(page, '选牌中')
    await expect(page.locator('.control-hint')).toContainText('已选择 0/3 张')
  })
})
