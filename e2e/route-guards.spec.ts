import { expect, test } from '@playwright/test'
import {
  createCompletedSession,
  createCuttingSession,
} from '../src/test/component/fixtures'
import { expectLocalFacts, seedSession } from './helpers'

test.describe('步骤 9 · 直链守卫', () => {
  test.use({ viewport: { width: 1280, height: 900 } })

  test('私人应用壳直链返回 200、不重定向且携带 noindex', async ({ request }) => {
    for (const path of ['/question', '/reading?from=direct', '/result', '/app', '/app.html']) {
      const response = await request.get(path, { maxRedirects: 0 })
      expect(response.status(), path).toBe(200)
      expect(response.headers()['x-robots-tag'], path).toBe('noindex, nofollow, noarchive')
      expect(await response.text(), path).toMatch(/<div id="app" data-site-links="[^"]+"><\/div>/)
    }
  })

  test('提问直链保持地址并渲染表单', async ({ page }) => {
    await page.goto('/question')

    await expect(page).toHaveURL(/\/question$/)
    await expect(page.getByTestId('question-input')).toBeVisible()
  })

  test('活动牌局直链保持地址并恢复切牌舞台', async ({ page }) => {
    await seedSession(page, createCuttingSession())
    await page.goto('/reading')

    await expect(page).toHaveURL(/\/reading$/)
    await expect(page.getByTestId('reading-phase')).toContainText('切牌中')
  })

  test('无活动牌局直链 /reading 回首页并提示', async ({ page }) => {
    await page.goto('/reading')

    await expect(page).toHaveURL(/\/$/)
    await expect(page.getByTestId('app-toast')).toContainText('当前没有可以恢复的活动牌局。')
    await expect(page.locator('a[href="/cards/"]')).toHaveCount(1)
    await expect(page.getByTestId('home-start')).toBeVisible()
  })

  test('无活动牌局直链 /result 回首页并提示', async ({ page }) => {
    await page.goto('/result')

    await expect(page).toHaveURL(/\/$/)
    await expect(page.getByTestId('app-toast')).toContainText(
      '当前还不能查看结果，请先完成一次牌局。',
    )
  })

  test('未知路径返回真实 404 页面且不回落首页', async ({ page }) => {
    const response = await page.goto('/unknown-route')

    expect(response?.status()).toBe(404)
    await expect(page).toHaveURL(/\/unknown-route$/)
    await expect(page.locator('h1')).toHaveText('页面没有找到')
    await expect(page.getByTestId('home-start')).toHaveCount(0)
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
    await expectLocalFacts(page)
  })

  test('已完成的牌局直链 /result 正常渲染', async ({ page }) => {
    await seedSession(page, createCompletedSession())
    await page.goto('/result')

    await expect(page).toHaveURL(/\/result$/)
    await expectLocalFacts(page)
  })
})
