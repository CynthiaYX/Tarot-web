import { expect, test, type Page } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { ACTIVE_SESSION_STORAGE_KEY } from '../src/adapters/storage/active-session'
import {
  createCompletedSession,
  createSelectingSession,
} from '../src/test/component/fixtures'

const VIEWPORTS = [
  { name: '390x844', width: 390, height: 844, columns: 1 },
  { name: '768x1024', width: 768, height: 1024, columns: 1 },
  { name: '1280x800', width: 1280, height: 800, columns: 2 },
  { name: '1920x1080', width: 1920, height: 1080, columns: 2 },
] as const

const PAGES = [
  { slug: 'home', route: '/', session: createCompletedSession() },
  { slug: 'question', route: '/question', session: createCompletedSession() },
  { slug: 'reading', route: '/reading', session: createSelectingSession(1) },
  { slug: 'result', route: '/result', session: createCompletedSession() },
] as const

async function seedSession(page: Page, session: (typeof PAGES)[number]['session']) {
  await page.addInitScript(
    ({ key, value }) => {
      window.localStorage.setItem(key, value)
    },
    {
      key: ACTIVE_SESSION_STORAGE_KEY,
      value: JSON.stringify(session),
    },
  )
}

async function expectNoHorizontalOverflow(page: Page) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    bodyScrollWidth: document.body.scrollWidth,
  }))

  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1)
  expect(metrics.bodyScrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1)
}

async function expectDesktopLayout(page: Page, slug: string) {
  if (slug === 'home') {
    const columns = await page
      .locator('.home-view')
      .evaluate((node) => getComputedStyle(node).gridTemplateColumns.split(' ').length)
    expect(columns).toBe(2)

    const copy = await page.locator('.home-view__copy--lead').boundingBox()
    const oracle = await page.locator('.home-view__oracle').boundingBox()
    expect(copy).not.toBeNull()
    expect(oracle).not.toBeNull()
    expect(oracle!.x).toBeGreaterThan(copy!.x)
    return
  }

  if (slug === 'question') {
    const fields = await page.locator('.question-form__fields').boundingBox()
    const guidance = await page.locator('.question-form__guidance').boundingBox()
    expect(fields).not.toBeNull()
    expect(guidance).not.toBeNull()
    expect(guidance!.x).toBeGreaterThan(fields!.x + 400)
    return
  }

  if (slug === 'reading') {
    const content = await page.locator('.content').boundingBox()
    expect(content).not.toBeNull()
    expect(content!.width).toBeGreaterThan(900)
    return
  }

  const primary = await page.locator('.reading-result__primary').boundingBox()
  const secondary = await page.locator('.reading-result__secondary').boundingBox()
  expect(primary).not.toBeNull()
  expect(secondary).not.toBeNull()
  expect(secondary!.x).toBeGreaterThan(primary!.x)
}

for (const viewport of VIEWPORTS) {
  test.describe(`步骤 8 · ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } })

    test('四个页面无横向溢出，关键布局符合断点', async ({ page }) => {
      await mkdir(path.join('test-results', 'step8'), { recursive: true })

      for (const entry of PAGES) {
        await test.step(`${entry.slug} 无横向溢出`, async () => {
          await seedSession(page, entry.session)
          await page.goto(entry.route)
          await expect(page.locator('body')).toBeVisible()
          await expectNoHorizontalOverflow(page)
          await page.screenshot({
            path: path.join(
              'test-results',
              'step8',
              `${viewport.name}-${entry.slug}.png`,
            ),
          })
          if (viewport.columns === 2) {
            await expectDesktopLayout(page, entry.slug)
          }
        })
      }
    })
  })
}
