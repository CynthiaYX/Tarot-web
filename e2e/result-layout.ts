import { expect, type Locator, type Page } from '@playwright/test'

export const VIEWPORTS = [
  { name: '320x568', width: 320, height: 568, desktop: false },
  { name: '390x844', width: 390, height: 844, desktop: false },
  { name: '768x1024', width: 768, height: 1024, desktop: false },
  { name: '1024x768', width: 1024, height: 768, desktop: true },
  { name: '1280x800', width: 1280, height: 800, desktop: true },
  { name: '1440x900', width: 1440, height: 900, desktop: true },
  { name: '1536x864', width: 1536, height: 864, desktop: true },
  { name: '1920x1080', width: 1920, height: 1080, desktop: true },
] as const

type Box = { x: number; y: number; width: number; height: number }

export async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox()
  expect(box, '目标元素应具有可见布局框').not.toBeNull()
  return box!
}

export function fontSize(locator: Locator): Promise<number> {
  return locator.evaluate((node) => Number.parseFloat(getComputedStyle(node).fontSize))
}

export function expectTopOrder(boxes: readonly { name: string; box: Box }[]) {
  for (let index = 1; index < boxes.length; index += 1) {
    const previous = boxes[index - 1]!
    const current = boxes[index]!
    expect(
      current.box.y,
      `${current.name} 应排在 ${previous.name} 之后`,
    ).toBeGreaterThanOrEqual(previous.box.y + previous.box.height - 1)
  }
}

async function expectMobileResult(page: Page) {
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
    'heading', 'synthesis', 'cards', 'actions', 'cautions', 'progress', 'reflection', 'controls',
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

async function expectDesktopResult(page: Page) {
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
    const visual = visuals[index]!
    const text = interpretations[index]!
    // 假供应商的短正文不需要固定高度，但图文都必须完整落在卡片内。
    expect(visual.y).toBeGreaterThanOrEqual(card.y)
    expect(Math.max(visual.y + visual.height, text.y + text.height)).toBeLessThanOrEqual(card.y + card.height)
    expect(visual.width).toBeGreaterThanOrEqual(90)
    expect(visual.height / visual.width).toBeGreaterThan(1.75)
    expect(visual.height / visual.width).toBeLessThan(1.8)
    expect(text.x).toBeGreaterThan(visual.x + visual.width)
    expect(text.x + text.width).toBeLessThanOrEqual(card.x + card.width)
    expect(text.y).toBeLessThan(card.y + card.height)
  }

  // 首段：综合解读在牌面前通栏展示；第二段：尝试与留意按信息量分栏同排，留给自己的问题横跨整行。
  const synthesis = await boxOf(page.locator('.reading-result__primary [data-block="synthesis"]'))
  const cardsBlock = await boxOf(page.locator('.reading-result__primary [data-block="cards"]'))
  const actions = await boxOf(page.locator('.reading-result__secondary [data-block="actions"]'))
  const cautions = await boxOf(page.locator('.reading-result__secondary [data-block="cautions"]'))
  const progress = await boxOf(page.locator('.reading-result__secondary [data-block="progress"]'))
  expect(synthesis.y + synthesis.height).toBeLessThanOrEqual(cardsBlock.y + 1)
  expect(Math.abs(synthesis.width - cardsBlock.width)).toBeLessThanOrEqual(2)
  expect(cautions.y).toBeGreaterThanOrEqual(cardsBlock.y + cardsBlock.height - 1)
  expect(actions.x).toBeLessThan(cautions.x)
  expect(cautions.x).toBeGreaterThan(actions.x + actions.width - 1)
  expect(progress.x).toBeGreaterThan(cautions.x + cautions.width - 1)
  expect(Math.abs(actions.y - cautions.y)).toBeLessThanOrEqual(2)
  expect(Math.abs(actions.y - progress.y)).toBeLessThanOrEqual(2)
  expect(Math.abs(actions.height - cautions.height)).toBeLessThanOrEqual(2)
  expect(Math.abs(actions.height - progress.height)).toBeLessThanOrEqual(2)
  expect(actions.width).toBeGreaterThan(cautions.width)
  expect(progress.width).toBeGreaterThan(actions.width)
  expect(page.locator('.reading-result__secondary [data-block="synthesis"]')).toHaveCount(0)

  const reflection = await boxOf(page.locator('.reading-result__secondary [data-block="reflection"]'))
  const middleBottom = Math.max(
    actions.y + actions.height,
    cautions.y + cautions.height,
    progress.y + progress.height,
  )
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
    'heading', 'synthesis', 'cards', 'actions', 'cautions', 'progress', 'reflection', 'controls',
  ])
  expect(await fontSize(page.locator('.result-title'))).toBeGreaterThanOrEqual(34)
  expect(await fontSize(page.locator('.reading-result__primary [data-block="synthesis"] .section-copy'))).toBeGreaterThanOrEqual(16)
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

export async function expectAiLayout(page: Page, desktop: boolean) {
  if (desktop) await expectDesktopResult(page)
  else await expectMobileResult(page)
}
