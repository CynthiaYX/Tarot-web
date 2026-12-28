import { expect, test } from '@playwright/test'
import {
  expectLocalFacts,
  READING_POSITIONS,
  revealSlot,
  selectDeckCard,
  waitForReadingPhase,
} from './helpers'

const QUESTION = '我该如何面对最近的工作压力？'

test.describe('步骤 9 · 全新开局到结果页', () => {
  test.use({ viewport: { width: 1280, height: 900 } })

  test('灵感标签只筛选示例，替换已有草稿必须确认', async ({ page }) => {
    await page.goto('/question')
    const input = page.getByTestId('question-input')
    const filters = page.getByTestId(/^question-inspiration-/)
    const examples = page.getByTestId(/^question-example-/)
    const disclosure = page.locator('.example-disclosure')
    const summary = disclosure.locator('summary')
    await expect(disclosure).toHaveJSProperty('open', true)
    await expect(page.getByTestId('question-example-relationship-1')).toBeVisible()
    await expect(page.getByTestId('question-example-career-1')).toBeVisible()
    await expect(page.getByTestId('question-example-decision-1')).toBeVisible()
    await summary.click()
    await expect(disclosure).toHaveJSProperty('open', false)
    await expect(page.getByTestId('question-example-relationship-1')).toBeHidden()
    await input.fill(QUESTION)
    await expect(disclosure).toHaveJSProperty('open', false)
    await summary.click()
    await expect(disclosure).toHaveJSProperty('open', true)
    await expect(page.getByTestId('question-example-relationship-1')).toBeVisible()
    const featured = ['relationship', 'career', 'decision'].map((id) => `question-example-${id}-1`)
    const ids = () => examples.evaluateAll((buttons) => buttons.map((button) => button.getAttribute('data-testid')))
    await expect(filters).toHaveCount(5)
    for (const filter of await filters.all()) await expect(filter).toHaveAttribute('aria-pressed', 'false')
    expect(await ids()).toEqual(featured)
    for (const id of ['relationship', 'career', 'personal-growth', 'general', 'decision']) {
      const filter = page.getByTestId(`question-inspiration-${id}`)
      await filter.click()
      await expect(filter).toHaveAttribute('aria-pressed', 'true')
      await expect(page.locator('[data-testid^="question-inspiration-"][aria-pressed="true"]')).toHaveCount(1)
      expect(await ids()).toEqual([1, 2, 3].map((n) => `question-example-${id}-${n}`))
      await expect(input).toHaveValue(QUESTION)
    }
    const example = page.getByTestId('question-example-decision-2')
    const replacement = (await example.innerText()).trim()
    await example.click()
    await expect(input).toHaveValue(QUESTION)
    await page.getByRole('dialog').getByRole('button', { name: '取消' }).click()
    await expect(input).toHaveValue(QUESTION)
    await example.click()
    await page.getByTestId('confirm-dialog-confirm').click()
    await expect(input).toHaveValue(replacement)
    await page.getByTestId('question-inspiration-decision').click()
    expect(await ids()).toEqual(featured)
    await expect(input).toHaveValue(replacement)
  })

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
    await expectLocalFacts(page)

    await expect(page.getByTestId('result-question')).toContainText(QUESTION)
    await expect(page.getByTestId('result-disclaimer')).toHaveCount(0)
    await expect(page.getByTestId('result-content-notice')).toHaveCount(0)
    await expect(page.getByTestId('result-version')).toHaveCount(0)

    expect(pageErrors).toEqual([])
  })
})
