import { expect, test } from '@playwright/test'
import { createCompletedSession } from '../src/test/component/fixtures'
import { seedSession } from './helpers'

const paths = ['/cards/', '/guides/']
for (const [width, height] of [[360, 640], [390, 844], [510, 864], [1366, 768], [1440, 900]] as const) {
  for (const restore of [false, true]) {
    test(`首页入口 ${width}×${height} 恢复=${restore}`, async ({ page }) => {
      const errors: string[] = []
      page.on('console', msg => {
        if (/hydration/i.test(msg.text())) errors.push(msg.text())
      })
      await page.setViewportSize({ width, height })
      if (restore) await seedSession(page, createCompletedSession())
      await page.goto('/')
      await expect(page.getByTestId(restore ? 'home-continue' : 'home-start')).toBeVisible()
      await page.evaluate(() => document.fonts.ready.then(() => true))
      for (const path of paths) {
        const link = page.locator(`a[href="${path}"]`)
        await expect(link).toHaveCount(1)
        await expect(link).toBeInViewport({ ratio: 1 })
        await expect.poll(() => link.evaluate(a => {
          const r = a.getBoundingClientRect()
          return scrollY === 0 && a.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
        })).toBe(true)
      }
      expect(errors).toEqual([])
      await page.getByTestId('home-start').click()
      await expect(page.getByTestId('question-input')).toBeVisible()
      await expect(page.locator('nav[aria-label="继续阅读"]')).toHaveCount(0)
    })
  }
}

test.describe('静态导航', () => {
  test.use({ javaScriptEnabled: false })
  test('无脚本首页可进入两个索引', async ({ page }) => {
    for (const path of paths) {
      await page.goto('/')
      await page.locator(`a[href="${path}"]`).click()
      await expect(page).toHaveURL(path)
      await expect(page.locator('h1')).toContainText(path === '/cards/' ? '图鉴' : '教程')
    }
  })
})
