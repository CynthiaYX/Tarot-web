import { expect, test } from '@playwright/test'
import {
  READING_POSITIONS,
  revealSlot,
  selectDeckCard,
  waitForReadingPhase,
} from './helpers'

const QUESTION = '我该如何面对最近的工作压力？'

test.describe('步骤 9 · 全新开局到结果页', () => {
  test.use({ viewport: { width: 1280, height: 900 } })

  test('洗牌 → 切牌 → 选三张 → 翻牌 → 结果页', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })

    const pageErrors: string[] = []
    page.on('pageerror', (error) => pageErrors.push(error.message))

    await page.goto('/')
    await expect(page.getByTestId('home-start')).toBeVisible()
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

    // 最后一张翻完会在同一轮里完成解牌并跳转，不能等 is-revealed。
    await page.getByTestId('slot-advice').click()
    await expect(page).toHaveURL(/\/result$/)
    await expect(page.getByTestId('reading-result')).toBeVisible()

    await expect(page.getByTestId('result-question')).toContainText(QUESTION)
    for (const positionId of READING_POSITIONS) {
      await expect(page.getByTestId(`result-card-${positionId}`)).toBeVisible()
    }
    await expect(page.getByTestId('result-disclaimer')).toHaveCount(0)
    await expect(page.getByTestId('result-content-notice')).toHaveCount(0)
    await expect(page.getByTestId('result-version')).toHaveCount(0)

    expect(pageErrors).toEqual([])
  })
})
