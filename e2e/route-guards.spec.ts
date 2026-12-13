import { expect, test } from '@playwright/test'
import {
  createCompletedSession,
  createCuttingSession,
} from '../src/test/component/fixtures'
import { seedSession } from './helpers'

test.describe('步骤 9 · 直链守卫', () => {
  test.use({ viewport: { width: 1280, height: 900 } })

  test('无活动牌局直链 /reading 回首页并提示', async ({ page }) => {
    await page.goto('/reading')

    await expect(page).toHaveURL(/\/$/)
    await expect(page.getByTestId('app-toast')).toContainText('当前没有可以恢复的活动牌局。')
    await expect(page.getByTestId('home-start')).toBeVisible()
  })

  test('无活动牌局直链 /result 回首页并提示', async ({ page }) => {
    await page.goto('/result')

    await expect(page).toHaveURL(/\/$/)
    await expect(page.getByTestId('app-toast')).toContainText(
      '当前还不能查看结果，请先完成一次牌局。',
    )
  })

  test('未知路径回落到首页', async ({ page }) => {
    await page.goto('/unknown-route')

    await expect(page).toHaveURL(/\/$/)
    await expect(page.getByTestId('home-start')).toBeVisible()
  })

  test('未完成的牌局直链 /result 回首页并提示', async ({ page }) => {
    await seedSession(page, createCuttingSession())
    await page.goto('/result')

    await expect(page).toHaveURL(/\/$/)
    await expect(page.getByTestId('app-toast')).toContainText(
      '当前还不能查看结果，请先完成一次牌局。',
    )
  })

  test('已完成的牌局直链 /reading 跳到结果页', async ({ page }) => {
    await seedSession(page, createCompletedSession())
    await page.goto('/reading')

    await expect(page).toHaveURL(/\/result$/)
    await expect(page.getByTestId('reading-result')).toBeVisible()
  })

  test('已完成的牌局直链 /result 正常渲染', async ({ page }) => {
    await seedSession(page, createCompletedSession())
    await page.goto('/result')

    await expect(page).toHaveURL(/\/result$/)
    await expect(page.getByTestId('reading-result')).toBeVisible()
    await expect(page.getByTestId('result-card-situation')).toBeVisible()
    await expect(page.getByTestId('result-card-obstacle')).toBeVisible()
    await expect(page.getByTestId('result-card-advice')).toBeVisible()
  })
})
