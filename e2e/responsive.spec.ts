import { expect, test, type Locator, type Page } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { ACTIVE_SESSION_STORAGE_KEY } from '../src/adapters/storage/active-session'
import {
  createCompletedSession,
  createReadySession,
  createRevealingSession,
  createSelectingSession,
} from '../src/test/component/fixtures'

const VIEWPORTS = [
  { name: '320x568', width: 320, height: 568, desktop: false },
  { name: '390x844', width: 390, height: 844, desktop: false },
  { name: '768x1024', width: 768, height: 1024, desktop: false },
  { name: '1024x768', width: 1024, height: 768, desktop: true },
  { name: '1280x800', width: 1280, height: 800, desktop: true },
  { name: '1440x900', width: 1440, height: 900, desktop: true },
  { name: '1536x864', width: 1536, height: 864, desktop: true },
  { name: '1920x1080', width: 1920, height: 1080, desktop: true },
] as const

const PAGES = [
  { slug: 'home', route: '/', session: createCompletedSession() },
  { slug: 'question', route: '/question', session: createCompletedSession() },
  { slug: 'reading', route: '/reading', session: createSelectingSession(1) },
  { slug: 'result', route: '/result', session: createCompletedSession() },
] as const

type Box = { x: number; y: number; width: number; height: number }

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

async function expectCelestialBackdrop(page: Page, quiet: boolean) {
  const backdrop = page.getByTestId('celestial-backdrop')
  await expect(backdrop).toHaveCount(1)
  await expect(backdrop).toBeVisible()
  await expect(backdrop).toHaveClass(quiet ? /is-quiet/ : /^(?!.*is-quiet).*mode-/)
  expect(
    await backdrop.evaluate((node) => {
      const style = getComputedStyle(node)
      const rect = node.getBoundingClientRect()
      return {
        position: style.position,
        pointerEvents: style.pointerEvents,
        ariaHidden: node.getAttribute('aria-hidden'),
        coversViewport:
          Math.abs(rect.x) <= 1 &&
          Math.abs(rect.y) <= 1 &&
          Math.abs(rect.width - document.documentElement.clientWidth) <= 1 &&
          Math.abs(rect.height - document.documentElement.clientHeight) <= 1,
        hasGradient: style.backgroundImage.includes('linear-gradient'),
      }
    }),
  ).toEqual({
    position: 'fixed',
    pointerEvents: 'none',
    ariaHidden: 'true',
    coversViewport: true,
    hasGradient: true,
  })
}

async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox()
  expect(box, '目标元素应具有可见布局框').not.toBeNull()
  return box!
}

async function expectReadingEdges(page: Page, lastItem: string) {
  const heading = await boxOf(page.locator('.content__controls .page-heading'))
  const bottom = await boxOf(page.locator(`.content__controls > ${lastItem}`))
  const deck = await boxOf(page.getByTestId('tarot-deck'))
  expect(Math.abs(heading.y - deck.y)).toBeLessThanOrEqual(2)
  expect(Math.abs(bottom.y + bottom.height - deck.y - deck.height)).toBeLessThanOrEqual(2)
}

function fontSize(locator: Locator): Promise<number> {
  return locator.evaluate((node) => Number.parseFloat(getComputedStyle(node).fontSize))
}

async function expectFontFloor(page: Page, floor: number) {
  const smallest = await page.evaluate(() => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    let smallest = { size: Number.POSITIVE_INFINITY, text: '' }
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent?.trim() ?? ''
      const parent = node.parentElement
      if (!text || !parent) continue
      const style = getComputedStyle(parent)
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        Number.parseFloat(style.opacity) === 0 ||
        parent.getClientRects().length === 0
      ) continue
      const size = Number.parseFloat(style.fontSize)
      if (size < smallest.size) smallest = { size, text }
    }
    return smallest
  })
  expect(smallest.size, `最小可视文字「${smallest.text}」`).toBeGreaterThanOrEqual(floor)
}

async function expectTouchTargets(page: Page, minimumDeckWidth = 43.5) {
  const undersized = await page.locator('button:visible').evaluateAll((buttons, deckMinWidth) =>
    buttons
      .map((button) => {
        const style = getComputedStyle(button)
        const rect = button.getBoundingClientRect()
        return {
          label: button.textContent?.trim() ?? '',
          height: rect.height,
          width: rect.width,
          pointerEvents: style.pointerEvents,
          isDeck: button.getAttribute('data-testid')?.startsWith('deck-card-') ?? false,
        }
      })
      .filter((item) =>
        item.pointerEvents !== 'none' &&
        (item.isDeck
          ? item.width < deckMinWidth
          : item.height < 43.5 || item.width < 43.5),
      ),
    minimumDeckWidth,
  )
  expect(undersized).toEqual([])
}

function expectTopOrder(boxes: readonly { name: string; box: Box }[]) {
  for (let index = 1; index < boxes.length; index += 1) {
    const previous = boxes[index - 1]!
    const current = boxes[index]!
    expect(
      current.box.y,
      `${current.name} 应排在 ${previous.name} 之后`,
    ).toBeGreaterThanOrEqual(previous.box.y + previous.box.height - 1)
  }
}

async function expectMobileLayout(page: Page, slug: (typeof PAGES)[number]['slug']) {
  if (slug === 'home') {
    // 星轨容器本身占满单列，但真正的几何舞台保持手机固定尺寸，不随宽度膨胀。
    const stageWidth = (await boxOf(page.locator('.home-view__oracle .celestial-stage'))).width
    expect(stageWidth).toBeGreaterThanOrEqual(90)
    expect(stageWidth).toBeLessThanOrEqual(200)
    const oracle = await boxOf(page.locator('.home-view__oracle'))
    const session = await boxOf(page.locator('[data-testid="home-session"]'))
    expect(session.y).toBeGreaterThanOrEqual(oracle.y + oracle.height - 1)
    expect(await fontSize(page.locator('.home-view__title'))).toBeGreaterThanOrEqual(30)
    return
  }

  if (slug === 'question') {
    const ordered = await Promise.all(
      [
        ['类别', '.category-grid'],
        ['输入框', '.question-input'],
        ['示例问题', '.question-form__examples'],
        ['自我观察边界', '.question-page__boundary'],
        ['提交按钮', '.question-form__actions'],
      ].map(async ([name, selector]) => ({ name, box: await boxOf(page.locator(selector)) })),
    )
    expectTopOrder(ordered)
    expect((await boxOf(page.locator('.question-input'))).height).toBeGreaterThanOrEqual(120)
    expect(await fontSize(page.locator('.question-page__title'))).toBeGreaterThanOrEqual(30)
    return
  }

  if (slug === 'reading') {
    expect(await page.locator('.page-scroll').evaluate((node) => getComputedStyle(node).overflowY)).toBe('visible')
    expect(await page.locator('.content').evaluate((node) => getComputedStyle(node).overflowY)).toBe('visible')
    const ordered = await Promise.all(
      [
        ['标题与问题', '.page-heading'],
        ['本次问题卡', '.question-card'],
        ['抽牌与落位舞台', '.reading-stage'],
        ['选牌提示面板', '.control-panel'],
      ].map(async ([name, selector]) => ({ name, box: await boxOf(page.locator(selector)) })),
    )
    expectTopOrder(ordered)
    expect((await boxOf(page.locator('.spread-slot').first())).width).toBeGreaterThanOrEqual(80)
    expect((await boxOf(page.locator('.content .card-face').first())).width).toBeGreaterThanOrEqual(60)
    expect(await fontSize(page.locator('.title'))).toBeGreaterThanOrEqual(28)
    expect(await fontSize(page.locator('.question-copy'))).toBeGreaterThanOrEqual(15)
    expect(await fontSize(page.locator('.control-hint'))).toBeGreaterThanOrEqual(15)
    return
  }

  expect(await page.locator('.reading-result__primary').evaluate((node) => getComputedStyle(node).display)).toBe('contents')
  expect(await page.locator('.reading-result__secondary').evaluate((node) => getComputedStyle(node).display)).toBe('contents')
  expect(await page.locator('.result-controls').evaluate((node) => getComputedStyle(node).position)).toBe('static')

  const blocks = await page.locator('.reading-result [data-block]').evaluateAll((nodes) =>
    nodes.map((node) => {
      const rect = node.getBoundingClientRect()
      return { name: node.getAttribute('data-block') ?? '', box: { x: rect.x, y: rect.y, width: rect.width, height: rect.height } }
    }),
  )
  expect(blocks.map((block) => block.name)).toEqual([
    'heading', 'cards', 'synthesis', 'actions', 'cautions', 'reflection', 'controls',
  ])
  expectTopOrder(blocks)

  const visual = page.locator('.card-visual .card-asset-image').first()
  const visualBox = await boxOf(visual)
  const visualOwner = await boxOf(page.locator('.card-visual').first())
  expect(visualBox.width).toBeGreaterThanOrEqual(140)
  expect(visualBox.height / visualBox.width).toBeGreaterThan(1.75)
  expect(visualBox.height / visualBox.width).toBeLessThan(1.8)
  expect(Math.abs((visualBox.x + visualBox.width / 2) - (visualOwner.x + visualOwner.width / 2))).toBeLessThan(2)
  expect(await fontSize(page.locator('.result-title'))).toBeGreaterThanOrEqual(28)
  expect(await fontSize(page.locator('.interpretation').first())).toBeGreaterThanOrEqual(15)
}

async function expectDesktopLayout(page: Page, slug: (typeof PAGES)[number]['slug']) {
  if (slug === 'home') {
    const columns = await page
      .locator('.home-view')
      .evaluate((node) => getComputedStyle(node).gridTemplateColumns.split(' ').length)
    expect(columns).toBe(2)

    const copy = await boxOf(page.locator('.home-view__copy--lead'))
    const oracle = await boxOf(page.locator('.home-view__oracle'))
    expect(oracle.x).toBeGreaterThan(copy.x)
    expect((await boxOf(page.locator('.home-view__oracle .celestial-stage'))).width).toBeGreaterThanOrEqual(260)
    expect(await fontSize(page.locator('.home-view__title'))).toBeGreaterThanOrEqual(40)
    return
  }

  if (slug === 'question') {
    const input = await boxOf(page.locator('.question-input'))
    const examples = await boxOf(page.locator('.question-form__examples'))
    const guidance = await boxOf(page.locator('.question-form__guidance'))
    const category = await boxOf(page.locator('.question-form__category'))
    const submit = await boxOf(page.getByTestId('question-submit'))
    const form = await boxOf(page.locator('.question-form'))
    const title = await boxOf(page.locator('.question-page__title'))

    // 标题与整张表单共用中轴；左侧填写、右侧从示例开始，两栏顶端对齐。
    expect(Math.abs((title.x + title.width / 2) - (form.x + form.width / 2))).toBeLessThanOrEqual(2)
    expect(Math.abs(category.y - examples.y)).toBeLessThanOrEqual(2)
    expect(Math.abs(category.width - examples.width)).toBeLessThanOrEqual(2)
    expect(examples.x).toBeGreaterThan(input.x + input.width)
    expect(guidance.x).toBeGreaterThanOrEqual(examples.x - 1)
    expect(guidance.y).toBeGreaterThanOrEqual(examples.y + examples.height - 1)
    expect(guidance.y - (examples.y + examples.height)).toBeLessThanOrEqual(40)
    expect(examples.width).toBeGreaterThanOrEqual(280)
    expect(guidance.width).toBeGreaterThanOrEqual(280)
    expect(input.height).toBeGreaterThanOrEqual(160)
    expect(await fontSize(page.locator('.question-page__title'))).toBeGreaterThanOrEqual(40)
    expect(submit.y + submit.height).toBeLessThanOrEqual(page.viewportSize()!.height)
    expect(await page.locator('.question-page__disclaimer').count()).toBe(0)
    return
  }

  if (slug === 'reading') {
    expect(await page.locator('.page-scroll').evaluate((node) => getComputedStyle(node).overflowY)).toBe('visible')
    expect(await page.locator('.content').evaluate((node) => getComputedStyle(node).overflowY)).toBe('visible')
    const content = await boxOf(page.locator('.content'))
    expect(content.width).toBeGreaterThan(900)
    const panel = await boxOf(page.locator('.control-panel'))
    const stage = await boxOf(page.locator('.reading-stage'))
    await expectReadingEdges(page, '.control-panel')
    // 左栏问题卡与操作独立于右侧星盘舞台，保留 28–44px 的清晰呼吸间距。
    const columnGap = stage.x - (panel.x + panel.width)
    expect(columnGap).toBeGreaterThanOrEqual(27)
    expect(columnGap).toBeLessThanOrEqual(45)
    expect(stage.width).toBeGreaterThan(450)
    expect(await page.locator('.spread-slot').count()).toBe(3)
    expect((await boxOf(page.locator('.spread-slot').first())).width).toBeGreaterThanOrEqual(180)
    expect((await boxOf(page.locator('.content .card-face').first())).width).toBeGreaterThanOrEqual(150)
    expect(await fontSize(page.locator('.title'))).toBeGreaterThanOrEqual(32)
    expect(await fontSize(page.locator('.question-copy'))).toBeGreaterThanOrEqual(16)
    return
  }

  const ring = await boxOf(page.locator('.reading-result'))
  expect(await page.locator('.reading-result__secondary').evaluate((node) => getComputedStyle(node).position)).toBe('static')
  expect(await page.locator('.reading-result__secondary').evaluate((node) => getComputedStyle(node).overflowY)).toBe('visible')

  // 首屏三张解读牌：同一行、牌宽近似一致，每张内部是左图右文，不再纵向堆成三行。
  const cards = await page.locator('.card-reading-list > .card-reading').evaluateAll((nodes) =>
    nodes.map((node) => { const rect = node.getBoundingClientRect(); return { x: rect.x, y: rect.y, width: rect.width, height: rect.height } }),
  )
  expect(cards).toHaveLength(3)
  const visuals = await page.locator('.card-reading .card-visual .card-asset-image').evaluateAll((nodes) =>
    nodes.map((node) => { const rect = node.getBoundingClientRect(); return { x: rect.x, y: rect.y, width: rect.width, height: rect.height } }),
  )
  const interpretations = await page.locator('.card-reading .interpretation').evaluateAll((nodes) =>
    nodes.map((node) => { const rect = node.getBoundingClientRect(); return { x: rect.x, y: rect.y, width: rect.width, height: rect.height } }),
  )
  expect(visuals).toHaveLength(3)
  expect(interpretations).toHaveLength(3)
  for (const [index, card] of cards.entries()) {
    if (index > 0) {
      const previous = cards[index - 1]!
      expect(card.x).toBeGreaterThan(previous.x + previous.width + 7)
      expect(Math.abs(card.y - previous.y)).toBeLessThanOrEqual(2)
      expect(Math.abs(card.width - previous.width)).toBeLessThanOrEqual(3)
    }
    expect(card.width).toBeGreaterThanOrEqual(288)
    expect(card.height).toBeGreaterThan(250)
    const visual = visuals[index]!
    const text = interpretations[index]!
    expect(visual.width).toBeGreaterThanOrEqual(90)
    expect(visual.height / visual.width).toBeGreaterThan(1.75)
    expect(visual.height / visual.width).toBeLessThan(1.8)
    expect(text.x).toBeGreaterThan(visual.x + visual.width)
    expect(text.x + text.width).toBeLessThanOrEqual(card.x + card.width)
    expect(text.y).toBeLessThan(card.y + card.height)
  }

  // 第二段：综合/尝试/留意按信息量分栏同排，留给自己的问题横跨整行三列。
  const synthesis = await boxOf(page.locator('.reading-result__secondary [data-block="synthesis"]'))
  const actions = await boxOf(page.locator('.reading-result__secondary [data-block="actions"]'))
  const cautions = await boxOf(page.locator('.reading-result__secondary [data-block="cautions"]'))
  expect(actions.x).toBeGreaterThan(synthesis.x + synthesis.width - 1)
  expect(cautions.x).toBeGreaterThan(actions.x + actions.width - 1)
  expect(Math.abs(actions.y - synthesis.y)).toBeLessThanOrEqual(2)
  expect(Math.abs(cautions.y - synthesis.y)).toBeLessThanOrEqual(2)
  expect(Math.abs(actions.height - synthesis.height)).toBeLessThanOrEqual(2)
  expect(Math.abs(cautions.height - synthesis.height)).toBeLessThanOrEqual(2)
  expect(synthesis.width).toBeGreaterThan(actions.width)
  expect(actions.width).toBeGreaterThan(cautions.width)

  const reflection = await boxOf(page.locator('.reading-result__secondary [data-block="reflection"]'))
  const middleBottom = Math.max(synthesis.y + synthesis.height, actions.y + actions.height, cautions.y + cautions.height)
  expect(reflection.y).toBeGreaterThanOrEqual(middleBottom - 1)
  expect(reflection.y - middleBottom).toBeLessThanOrEqual(40)
  expect(reflection.width).toBeGreaterThanOrEqual(ring.width - 3)
  const questions = await page.locator('.reading-result__secondary [data-block="reflection"] .list-item').evaluateAll((nodes) =>
    nodes.map((node) => { const rect = node.getBoundingClientRect(); return { x: rect.x, y: rect.y, width: rect.width, height: rect.height } }),
  )
  expect(questions).toHaveLength(3)
  for (const [index, question] of questions.entries()) {
    if (index > 0) {
      const previous = questions[index - 1]!
      expect(question.x).toBeGreaterThan(previous.x + previous.width - 1)
      expect(Math.abs(question.y - previous.y)).toBeLessThanOrEqual(2)
    }
    expect(question.width).toBeGreaterThan(220)
    expect(question.y).toBeLessThan(reflection.y + reflection.height)
  }

  // 收尾：操作按钮紧随解读之后，不再展示声明与版本区块。
  const controls = await boxOf(page.locator('.reading-result > .result-controls'))
  expect(controls.y).toBeGreaterThanOrEqual(reflection.y + reflection.height - 1)
  expect(controls.y - (reflection.y + reflection.height)).toBeLessThanOrEqual(40)
  expect(controls.width).toBeGreaterThanOrEqual(ring.width - 3)
  expect(await page.locator('.reading-result [data-block="disclaimer"]').count()).toBe(0)
  expect(await page.locator('.reading-result [data-block="version"]').count()).toBe(0)
  expect(await page.locator('.reading-result__secondary [data-block="controls"]').count()).toBe(0)
  expect(await page.locator('.reading-result > .result-controls').count()).toBe(1)

  expect(await schemaOrder(page)).toEqual([
    'heading', 'cards', 'synthesis', 'actions', 'cautions', 'reflection', 'controls',
  ])
  expect(await fontSize(page.locator('.result-title'))).toBeGreaterThanOrEqual(34)
  expect(await fontSize(page.locator('.reading-result__secondary .section-copy').first())).toBeGreaterThanOrEqual(16)
  expect(await fontSize(page.locator('.card-reading .interpretation').first())).toBeGreaterThanOrEqual(14)
  const pageHeight = await page.evaluate(() => document.documentElement.scrollHeight)
  const viewportHeight = page.viewportSize()!.height
  expect(pageHeight, '结果页应保持整页单滚动，不再接近旧的双栏堆叠长页').toBeLessThanOrEqual(Math.ceil(viewportHeight * 2.2))

}

function schemaOrder(page: Page): Promise<(string | null)[]> {
  return page.locator('.reading-result [data-block]').evaluateAll((nodes) =>
    nodes.map((node) => node.getAttribute('data-block')),
  )
}

for (const viewport of [
  { width: 1024, height: 768 },
  { width: 1366, height: 720 },
  { width: 1920, height: 1080 },
]) {
  test(`Reading ${viewport.width} · 准备到选牌与牌桌上下对齐`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await seedSession(page, createReadySession())
    await page.goto('/reading')
    await expect(page.getByTestId('start-shuffle')).toBeVisible()
    await expectReadingEdges(page, '.text-button')
    await page.getByTestId('start-shuffle').click()
    const deck = page.getByTestId('tarot-deck')
    await expect(deck).toHaveClass(/phase-shuffling/)
    await expectReadingEdges(page, '.question-card')
    await expect(deck).toHaveClass(/phase-cutting/)
    await expectReadingEdges(page, '.control-panel')
    await page.getByTestId('cut-confirm').click()
    await expect(deck).toHaveClass(/phase-spreading/)
    await expectReadingEdges(page, '.control-panel')
    await expect(deck).toHaveClass(/phase-selecting/)
    await expectReadingEdges(page, '.control-panel')
  })

  test(`Reading ${viewport.width} · 翻牌提示与牌桌下沿对齐`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await seedSession(page, createRevealingSession())
    await page.goto('/reading')
    await expect(page.locator('.reveal-panel')).toBeVisible()
    await expectReadingEdges(page, '.reveal-panel')
  })
}

test('Reading · 矮屏展开长问题后操作区与牌桌仍对齐', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 680 })
  await seedSession(page, createReadySession('我可以从哪些方面重新整理近期的工作方向？'.repeat(9)))
  await page.goto('/reading')
  await page.getByTestId('toggle-question').click()
  await expectReadingEdges(page, '.text-button')
  const question = await boxOf(page.locator('.question-card'))
  const panel = await boxOf(page.locator('.control-panel'))
  expect(panel.y).toBeGreaterThan(question.y + question.height)
  await expectNoHorizontalOverflow(page)
})

for (const viewport of VIEWPORTS) {
  test.describe(`步骤 8 · ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } })

    test('四页无溢出、无缩小文字，符合双端视觉基线', async ({ page }) => {
      await mkdir(path.join('test-results', 'step8'), { recursive: true })

      for (const entry of PAGES) {
        await test.step(`${entry.slug} 视觉验收`, async () => {
          await seedSession(page, entry.session)
          await page.goto(entry.route)
          await expect(page.locator('body')).toBeVisible()
          await expectCelestialBackdrop(page, entry.slug !== 'home')
          await expectNoHorizontalOverflow(page)
          await expectFontFloor(page, 13)
          // 多排小牌保留紧凑视觉高度；粗指针/小屏仍须 44px 命中宽度，精确指针桌面可降至 28px。
          await expectTouchTargets(page, viewport.width < 600 ? 44 : 28)
          if (viewport.desktop) {
            await expectDesktopLayout(page, entry.slug)
          } else {
            await expectMobileLayout(page, entry.slug)
          }
          await page.screenshot({
            path: path.join('test-results', 'step8', `${viewport.name}-${entry.slug}.png`),
          })
        })
      }
    })
  })
}
