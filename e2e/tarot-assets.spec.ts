import { expect, test } from '@playwright/test'
import { TAROT_ASSET_FILES, TAROT_ASSET_RELEASE } from '../src/content/tarot/asset-release'
import { TAROT_CARD_DEFINITIONS } from '../src/content/tarot/cards'
import {
  READING_POSITIONS,
  revealSlot,
  selectDeckCard,
  waitForReadingPhase,
} from './helpers'

/**
 * 牌面素材的端到端验收。
 *
 * 为什么必须走真实 Worker（`npm run preview:assets`）而不是 vite preview：
 * 生产环境开了 SPA 回退，缺图会返回 **200 + index.html**，任何只看状态码的
 * 检查都会假绿。所以这里两条断言缺一不可：
 *   1. 78 个 URL 逐个请求，Content-Type 必须是 image/webp；
 *   2. 页面里真的把 <img> 解码出来了（naturalWidth === 640）。
 * 只做第 1 条会漏掉 manifest 拼错路径，只做第 2 条只会覆盖当次抽到的 3 张。
 */

const CARD_URLS = Object.entries(TAROT_ASSET_FILES).map(([imageKey, path]) => ({
  imageKey,
  url: `/${path}`,
}))

test.describe('牌面素材 · 78 张全部可加载', () => {
  test('发布清单与牌库一一对应', () => {
    expect(CARD_URLS).toHaveLength(78)
    expect(TAROT_ASSET_RELEASE.cardCount).toBe(78)
    expect(new Set(CARD_URLS.map((card) => card.imageKey)).size).toBe(78)

    // 只比集合，不比顺序：牌库按「权杖→圣杯→宝剑→星币」编码，
    // 发布清单按「圣杯→星币→宝剑→权杖」生成，键序不同但集合必须一致。
    // 清单键序由构建脚本决定，改它会重算内容哈希、让 78 条已落盘路径全部失效。
    const manifestKeys = TAROT_CARD_DEFINITIONS.map((card) => card.imageKey)
    expect(new Set(CARD_URLS.map((card) => card.imageKey))).toEqual(new Set(manifestKeys))

    // 路径必须带版本与内容哈希：否则 CDN 上会把旧图当新图缓存一年。
    for (const card of CARD_URLS) {
      expect(card.url).toContain(TAROT_ASSET_RELEASE.version)
      expect(card.url).toContain(TAROT_ASSET_RELEASE.hash)
      expect(card.url.endsWith('.webp')).toBe(true)
    }
  })

  test('每个 URL 都返回真正的 WebP，而不是 SPA 回退的 HTML', async ({ request }) => {
    test.setTimeout(120_000)

    const failures: string[] = []
    for (const card of CARD_URLS) {
      const response = await request.get(card.url)
      const contentType = response.headers()['content-type'] ?? ''
      if (response.status() !== 200 || !contentType.includes('image/webp')) {
        failures.push(`${card.imageKey} → ${response.status()} ${contentType}`)
      }
    }

    expect(failures).toEqual([])
  })

  test('抽到的三张牌在结果页渲染出 640 宽的牌面', async ({ page }) => {
    // 视口必须在用例外设置：test.use() 只能在文件顶层调用，
    // 写在用例里会让整条用例抛 "test.use() can only be called here"。
    await page.setViewportSize({ width: 375, height: 812 })
    await page.emulateMedia({ reducedMotion: 'reduce' })

    const pageErrors: string[] = []
    page.on('pageerror', (error) => pageErrors.push(error.message))

    await page.goto('/')
    await page.getByTestId('home-start').click()
    await page.getByTestId('question-input').fill('我该如何看待最近反复出现的犹豫？')
    await page.getByTestId('question-submit').click()
    await waitForReadingPhase(page, '准备开始')

    await page.getByTestId('start-shuffle').click()
    await waitForReadingPhase(page, '切牌中')
    await page.getByTestId('cut-confirm').click()
    await waitForReadingPhase(page, '选牌中')

    for (const [index, positionId] of READING_POSITIONS.entries()) {
      await selectDeckCard(page, index, positionId, index + 1)
    }
    await waitForReadingPhase(page, '翻牌中')
    // 前两张必须等翻牌动画真的落定再翻下一张：连点会被流程以 busy 静默拒绝，
    // 第三张点完就停在 /reading 不动（与 full-reading.spec.ts 保持同一手法）。
    await revealSlot(page, 'situation')
    await revealSlot(page, 'obstacle')
    // 最后一张在同一轮里完成解牌并跳转，不能等 is-revealed。
    await page.getByTestId('slot-advice').click()

    await expect(page).toHaveURL(/\/result$/)

    for (const positionId of READING_POSITIONS) {
      const image = page.getByTestId(`result-card-${positionId}`).getByTestId('asset-image')
      await expect(image).toBeVisible()
      // 先等真的解码完，再判定文案：`asset-status` 在 loading 阶段也存在，
      // 顺序反过来会在图还没解码时就断言"没有占位文案"而必挂。
      await expect
        .poll(
          () => image.evaluate((node) => (node as HTMLImageElement).naturalWidth),
          { timeout: 10_000 },
        )
        .toBe(640)
      // 解码完成后仍无「占位/不可用」文案：牌面真的加载成功了。
      await expect(
        page.getByTestId(`result-card-${positionId}`).getByTestId('asset-status'),
      ).toHaveCount(0)
    }

    expect(pageErrors).toEqual([])
  })

  test('共用牌背为 9:16，浏览器解码后按铺满方式展示', async ({ page }) => {
    await page.goto('/')
    const oracleCard = page.locator('.oracle-card').first()

    await expect
      .poll(() =>
        oracleCard.evaluate((node) => {
          const image = node as HTMLImageElement
          return {
            width: image.naturalWidth,
            height: image.naturalHeight,
            fit: getComputedStyle(image).objectFit,
          }
        }),
      )
      .toEqual({ width: 990, height: 1760, fit: 'cover' })
  })

  test('缓存头按路径分清：牌面永久、占位短缓存、页面 no-cache', async ({ request }) => {
    // 契约在 public/_headers 里；只有真的经 Worker 命中才能证明规则写法合法
    // （Cloudflare 每条规则只允许一个 `*`，写错会静默失效）。
    const cardResponse = await request.get(CARD_URLS[0].url)
    const cardCacheControl = cardResponse.headers()['cache-control'] ?? ''
    expect(cardCacheControl).toContain('max-age=31536000')
    expect(cardCacheControl).toContain('immutable')

    // 窄规则不能误伤 static/tarot 根部无哈希的占位图。
    const placeholderResponse = await request.get('/static/tarot/card-back.png')
    expect(placeholderResponse.headers()['cache-control']).toBe('public, max-age=3600')

    // 页面仍必须是 no-cache，否则新版本发布后会长期停在旧 HTML 上。
    const pageResponse = await request.get('/result')
    expect(pageResponse.headers()['cache-control']).toBe('no-cache')
  })
})
