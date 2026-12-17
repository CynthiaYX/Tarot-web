import { describe, expect, it, vi } from 'vitest'
import {
  DECK_COLUMN_LIMIT,
  DECK_HORIZONTAL_PADDING,
  MIN_MOUSE_TARGET,
  MIN_TOUCH_TARGET,
  computeDeckFanLayout,
  findVerticalNeighbor,
  moveBySelectableOrder,
  type DeckFanLayout,
} from './deck-layout'

const TOTAL_CARDS = 78

type LayoutCase = {
  readonly viewport: number
  readonly deckWidth: number
  readonly touch: boolean
  readonly columns: number
  readonly rows: number
  readonly cellWidth: number
  readonly cardWidth: number
  readonly cardHeight: number
  readonly rowGap: number
  readonly arcDepth: number
  readonly maxTilt: number
}

/**
 * 牌带布局的输入是 `.deck-scroll` 的 clientWidth（box-sizing:border-box，含左右 12px padding），
 * 不是 ReadingView `.content` / `.reading-stage` 的外宽。下面这些宽度由 Playwright
 * 在桌面 Chromium 对应视口实测得到：
 *   1920 右栏 → 1084，1440 右栏 → 973，1024 右栏 → 606，390 单列 → 332，320 单列 → 262。
 * 例如 1024 的 `.reading-stage` 外宽是 636，但牌带内宽只有 606：
 * (606 - 24) / 28 = 20.78 → 鼠标 20 列 × 4 行（旧稿按 636 推算成 21 列，与线上不符）。
 * 320 触控：(262 - 24) / 44 = 5.41 → 5 列 × 16 行（旧稿按 288 推算成 6 列，与线上不符）。
 * 768 暂未有 Playwright 实测值：按单列 content 上限 720 减去移动端同构的 26px 内距推算为 694，
 * 仅作为中间档回归输入，不宣称是实测值。
 */
const MEASURED_DECK_SCROLL_WIDTHS: Readonly<Record<number, number>> = {
  1920: 1084,
  1440: 973,
  1024: 606,
  390: 332,
  320: 262,
}
const UNMEASURED_768_DECK_WIDTH = 694

function readingDeckWidth(viewport: number): number {
  if (viewport in MEASURED_DECK_SCROLL_WIDTHS) return MEASURED_DECK_SCROLL_WIDTHS[viewport]!
  if (viewport === 768) return UNMEASURED_768_DECK_WIDTH
  throw new Error(`no deck-scroll width recorded for viewport ${viewport}`)
}

/** 1920/1440/1024 右栏与 390/320 为实测 deck-scroll 内宽；768 为标注过的推算中间档。 */
const READING_LAYOUT_CASES: readonly LayoutCase[] = [
  { viewport: 1920, deckWidth: 1084, touch: false, columns: 26, rows: 3, cellWidth: 40.7692, cardWidth: 30.0877, cardHeight: 53.4892, rowGap: 5.3489, arcDepth: 6.4187, maxTilt: 4.4 },
  { viewport: 1920, deckWidth: 1084, touch: true, columns: 22, rows: 4, cellWidth: 48.1818, cardWidth: 35.5582, cardHeight: 63.2145, rowGap: 6.3215, arcDepth: 7.5857, maxTilt: 4.16 },
  { viewport: 1440, deckWidth: 973, touch: false, columns: 26, rows: 3, cellWidth: 36.5, cardWidth: 26.937, cardHeight: 47.888, rowGap: 4.7888, arcDepth: 5.7466, maxTilt: 4.4 },
  { viewport: 1440, deckWidth: 973, touch: true, columns: 21, rows: 4, cellWidth: 45.1905, cardWidth: 33.3506, cardHeight: 59.2899, rowGap: 5.929, arcDepth: 7.1148, maxTilt: 4.08 },
  { viewport: 1024, deckWidth: 606, touch: false, columns: 20, rows: 4, cellWidth: 29.1, cardWidth: 21.4758, cardHeight: 38.1792, rowGap: 4, arcDepth: 4.5815, maxTilt: 4 },
  { viewport: 1024, deckWidth: 606, touch: true, columns: 13, rows: 6, cellWidth: 44.7692, cardWidth: 33.0397, cardHeight: 58.7372, rowGap: 5.8737, arcDepth: 7.0485, maxTilt: 3.44 },
  { viewport: 768, deckWidth: 694, touch: false, columns: 22, rows: 4, cellWidth: 30.4545, cardWidth: 22.4755, cardHeight: 39.9564, rowGap: 4, arcDepth: 4.7948, maxTilt: 4.16 },
  { viewport: 768, deckWidth: 694, touch: true, columns: 14, rows: 6, cellWidth: 47.8571, cardWidth: 35.3186, cardHeight: 62.7886, rowGap: 6.2789, arcDepth: 7.5346, maxTilt: 3.52 },
  { viewport: 390, deckWidth: 332, touch: false, columns: 10, rows: 8, cellWidth: 30.8, cardWidth: 22.7304, cardHeight: 40.4096, rowGap: 4.041, arcDepth: 4.8492, maxTilt: 3.2 },
  { viewport: 390, deckWidth: 332, touch: true, columns: 6, rows: 13, cellWidth: 51.3333, cardWidth: 37.884, cardHeight: 67.3493, rowGap: 6.7349, arcDepth: 8.0819, maxTilt: 2.88 },
  { viewport: 320, deckWidth: 262, touch: false, columns: 8, rows: 10, cellWidth: 29.75, cardWidth: 21.9555, cardHeight: 39.032, rowGap: 4, arcDepth: 4.6838, maxTilt: 3.04 },
  { viewport: 320, deckWidth: 262, touch: true, columns: 5, rows: 16, cellWidth: 47.6, cardWidth: 35.1288, cardHeight: 62.4512, rowGap: 6.2451, arcDepth: 7.4941, maxTilt: 2.8 },
]

const FALLBACK = {
  columns: 26,
  rows: 3,
  cellWidth: 48,
  cardWidth: 36,
  cardHeight: 64,
  rowGap: 8,
  arcDepth: 8,
  maxTilt: 3.4,
} as const

function expectClose(actual: number, expected: number): void {
  expect(actual).toBeCloseTo(expected, 3)
}

function expectWithinGeometryBounds(layout: DeckFanLayout, total = TOTAL_CARDS): void {
  expect(Number.isInteger(layout.columns)).toBe(true)
  expect(Number.isInteger(layout.rows)).toBe(true)
  expect(layout.columns).toBeGreaterThanOrEqual(1)
  expect(layout.columns).toBeLessThanOrEqual(DECK_COLUMN_LIMIT)
  expect(layout.rows).toBe(Math.ceil(total / layout.columns))
  expect(layout.cellWidth).toBeGreaterThanOrEqual(1)
  expect(layout.cardWidth).toBeGreaterThanOrEqual(12)
  expect(layout.cardHeight).toBeCloseTo((layout.cardWidth * 16) / 9, 8)
  expect(layout.cardHeight).toBeGreaterThanOrEqual(21.3333)
  expect(layout.rowGap).toBeGreaterThanOrEqual(4)
  expect(layout.rowGap).toBeLessThanOrEqual(10)
  expect(layout.arcDepth).toBeGreaterThanOrEqual(3)
  expect(layout.arcDepth).toBeLessThanOrEqual(10)
  expect(layout.maxTilt).toBeGreaterThanOrEqual(2.2)
  expect(layout.maxTilt).toBeLessThanOrEqual(4.4)
  // 牌面按 9:16 缩窄并保留原列间距后，牌格与牌宽之差还包含两侧留白。
  // 仅当牌宽未被抬到 12px 下限时，才能反推出原始列间距。
  if (layout.cardWidth > 12) {
    const gap = layout.cellWidth - layout.cardWidth / 0.9
    expect(gap).toBeGreaterThanOrEqual(2)
    expect(gap).toBeLessThanOrEqual(10)
  }
}

function excluding(...locked: readonly number[]): (index: number) => boolean {
  const lockedSet = new Set(locked)
  return (index) => !lockedSet.has(index)
}

function range(start: number, endInclusive: number): number[] {
  const result: number[] = []
  for (let value = start; value <= endInclusive; value += 1) result.push(value)
  return result
}

describe('deck-layout constants', () => {
  it('固定 26 列上限、鼠标 28px 与触控 44px 的最小目标以及 12px 水平内边距', () => {
    expect(DECK_COLUMN_LIMIT).toBe(26)
    expect(MIN_MOUSE_TARGET).toBe(28)
    expect(MIN_TOUCH_TARGET).toBe(44)
    expect(DECK_HORIZONTAL_PADDING).toBe(12)
    expect(MIN_TOUCH_TARGET).toBeGreaterThan(MIN_MOUSE_TARGET)
  })
})

describe('computeDeckFanLayout across viewports', () => {
  it('使用 Playwright 实测的 deck-scroll clientWidth（1920/1440/1024/390/320），768 仅为标注过的推算值', () => {
    expect(MEASURED_DECK_SCROLL_WIDTHS).toEqual({
      1920: 1084,
      1440: 973,
      1024: 606,
      390: 332,
      320: 262,
    })
    expect(readingDeckWidth(768)).toBe(UNMEASURED_768_DECK_WIDTH)
    expect(readingDeckWidth(1024)).not.toBe(636)
    expect(readingDeckWidth(320)).not.toBe(288)
  })

  it('实测宽度下的列行数与线上一致：1024 鼠标 20×4、390 触控 6×13、320 触控 5×16', () => {
    const at1024Mouse = computeDeckFanLayout({ width: 606, touch: false })
    expect([at1024Mouse.columns, at1024Mouse.rows]).toEqual([20, 4])
    expect(78 % at1024Mouse.columns).toBe(18)

    const at390Touch = computeDeckFanLayout({ width: 332, touch: true })
    expect([at390Touch.columns, at390Touch.rows]).toEqual([6, 13])
    expect(at390Touch.cellWidth).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET)

    const at320Touch = computeDeckFanLayout({ width: 262, touch: true })
    expect([at320Touch.columns, at320Touch.rows]).toEqual([5, 16])
    expect(78 % at320Touch.columns).toBe(3)
    expect(at320Touch.cellWidth).toBeCloseTo(47.6, 8)
    expect(at320Touch.cellWidth).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET)

    expect([
      computeDeckFanLayout({ width: 1084, touch: false }),
      computeDeckFanLayout({ width: 973, touch: false }),
    ].map((layout) => [layout.columns, layout.rows])).toEqual([
      [26, 3],
      [26, 3],
    ])
  })

  it.each(READING_LAYOUT_CASES)(
    '视口 $viewport（牌带宽 $deckWidth，$touch）→ $columns 列 × $rows 行',
    (layoutCase) => {
      const layout = computeDeckFanLayout({
        width: layoutCase.deckWidth,
        touch: layoutCase.touch,
      })

      expect(layout.touch).toBe(layoutCase.touch)
      expect(layout.columns).toBe(layoutCase.columns)
      expect(layout.rows).toBe(layoutCase.rows)
      expectClose(layout.cellWidth, layoutCase.cellWidth)
      expectClose(layout.cardWidth, layoutCase.cardWidth)
      expectClose(layout.cardHeight, layoutCase.cardHeight)
      expectClose(layout.rowGap, layoutCase.rowGap)
      expectClose(layout.arcDepth, layoutCase.arcDepth)
      expect(layout.maxTilt).toBeCloseTo(layoutCase.maxTilt, 2)

      expectWithinGeometryBounds(layout)
      // 牌带宽度足够时，鼠标牌格不小于 28px、触控牌格不小于 44px。
      expect(layout.cellWidth).toBeGreaterThanOrEqual(
        layoutCase.touch ? MIN_TOUCH_TARGET : MIN_MOUSE_TARGET,
      )
      // 78 张牌全部排完，尾行不能只剩孤零零的一张。
      const tailCount = TOTAL_CARDS % layout.columns || layout.columns
      expect(tailCount).toBeGreaterThanOrEqual(layout.columns / 2)
      expect(layout.cellWidth * layout.columns).toBeCloseTo(
        layoutCase.deckWidth - DECK_HORIZONTAL_PADDING * 2,
        6,
      )
    },
  )

  it.each([
    { width: 1920, mouseColumns: 26, mouseRows: 3, touchColumns: 26, touchRows: 3 },
    { width: 1440, mouseColumns: 26, mouseRows: 3, touchColumns: 26, touchRows: 3 },
    { width: 1024, mouseColumns: 26, mouseRows: 3, touchColumns: 22, touchRows: 4 },
    { width: 768, mouseColumns: 26, mouseRows: 3, touchColumns: 16, touchRows: 5 },
    { width: 390, mouseColumns: 13, mouseRows: 6, touchColumns: 8, touchRows: 10 },
    { width: 320, mouseColumns: 10, mouseRows: 8, touchColumns: 6, touchRows: 13 },
  ])(
    '直接把 $width px 作为牌带宽时，鼠标与触控各自满足最小目标',
    ({ width, mouseColumns, mouseRows, touchColumns, touchRows }) => {
      const mouse = computeDeckFanLayout({ width, touch: false })
      const touch = computeDeckFanLayout({ width, touch: true })

      expect([mouse.columns, mouse.rows]).toEqual([mouseColumns, mouseRows])
      expect([touch.columns, touch.rows]).toEqual([touchColumns, touchRows])
      expect(mouse.cellWidth).toBeGreaterThanOrEqual(MIN_MOUSE_TARGET)
      expect(touch.cellWidth).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET)
      expect(touch.columns).toBeLessThanOrEqual(mouse.columns)
      expect(mouse.touch).toBe(false)
      expect(touch.touch).toBe(true)
      expectWithinGeometryBounds(mouse)
      expectWithinGeometryBounds(touch)
    },
  )

  it('同一宽度下触控布局换行更早、牌格更宽且不超过 26 列', () => {
    const mouse = computeDeckFanLayout({ width: 800, touch: false })
    const touch = computeDeckFanLayout({ width: 800, touch: true })

    expect(mouse.columns).toBe(26)
    expect(mouse.rows).toBe(3)
    expect(mouse.cellWidth).toBeCloseTo(776 / 26, 6)
    expect(touch.columns).toBe(17)
    expect(touch.rows).toBe(5)
    expect(touch.cellWidth).toBeCloseTo(776 / 17, 6)
    expect(touch.cellWidth).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET)
    expect(touch.maxTilt).toBeCloseTo(2.4 + 17 * 0.08, 6)
    expect(mouse.maxTilt).toBe(4.4)
  })
})

describe('computeDeckFanLayout balanced tail row', () => {
  it('首选列数留下过短尾行时回退到平衡列数（78 张）', () => {
    // 740：可用 716，鼠标按 28px 可放 25 列，但 78=25*3+3 尾行仅 3 张 → 22 列（3*22+12）。
    const droppedFrom25 = computeDeckFanLayout({ width: 740, touch: false })
    expect(droppedFrom25.columns).toBe(22)
    expect(droppedFrom25.rows).toBe(4)
    expectClose(droppedFrom25.cellWidth, 32.5455)
    expectClose(droppedFrom25.cardWidth, 24.0185)
    expectClose(droppedFrom25.cardHeight, 42.6996)
    expect(droppedFrom25.rowGap).toBeCloseTo(4.27, 4)
    expect(droppedFrom25.arcDepth).toBeCloseTo(5.124, 4)
    expect(droppedFrom25.maxTilt).toBeCloseTo(4.16, 2)

    // 720：可放 24 列；24→6 张尾行、23→9 张尾行都偏短，最终 22 列。
    const droppedFrom24 = computeDeckFanLayout({ width: 720, touch: false })
    expect([droppedFrom24.columns, droppedFrom24.rows]).toEqual([22, 4])

    // 触控 358：可放 7 列，但 78=7*11+1 尾行只剩 1 张 → 6 列 13 行。
    const touch358 = computeDeckFanLayout({ width: 358, touch: true })
    expect([touch358.columns, touch358.rows]).toEqual([6, 13])

    // 触控 720：可放 15 列（尾行 3 张偏短）→ 14 列 6 行（尾行 8 张）。
    const touch720 = computeDeckFanLayout({ width: 720, touch: true })
    expect([touch720.columns, touch720.rows]).toEqual([14, 6])
  })

  it.each([
    { total: 4, columns: 4, rows: 1 },
    { total: 5, columns: 3, rows: 2 },
    { total: 6, columns: 4, rows: 2 },
    { total: 7, columns: 4, rows: 2 },
    { total: 9, columns: 3, rows: 3 },
    { total: 10, columns: 4, rows: 3 },
    { total: 30, columns: 4, rows: 8 },
  ])('total=$total 时选择 $columns 列 $rows 行，尾行不少于一半', ({ total, columns, rows }) => {
    const layout = computeDeckFanLayout({ width: 140, touch: false, total })
    expect(layout.columns).toBe(columns)
    expect(layout.rows).toBe(rows)
    const tail = total % layout.columns || layout.columns
    expect(tail).toBeGreaterThanOrEqual(layout.columns / 2)
    expectWithinGeometryBounds(layout, total)
  })

  it('单行可容纳全部牌时不再拆行；宽度扫频中尾行始终至少半满', () => {
    const singleRow = computeDeckFanLayout({ width: 140, touch: false, total: 3 })
    expect([singleRow.columns, singleRow.rows]).toEqual([3, 1])

    for (const touch of [false, true]) {
      for (let width = 1; width <= 2400; width += 1) {
        const layout = computeDeckFanLayout({ width, touch })
        const tail = TOTAL_CARDS % layout.columns || layout.columns
        expect(layout.rows).toBe(Math.ceil(TOTAL_CARDS / layout.columns))
        expect(layout.columns).toBeLessThanOrEqual(DECK_COLUMN_LIMIT)
        if (layout.columns > 1) {
          expect(tail).toBeGreaterThanOrEqual(layout.columns / 2)
        }
        const usableWidth = Math.max(1, width - DECK_HORIZONTAL_PADDING * 2)
        const minimumCell = touch ? MIN_TOUCH_TARGET : MIN_MOUSE_TARGET
        if (usableWidth >= minimumCell) {
          expect(layout.cellWidth).toBeGreaterThanOrEqual(minimumCell)
        }
      }
    }
  })
})

describe('computeDeckFanLayout size bounds and fallback', () => {
  it.each([false, true])('极窄宽度命中尺寸下界（touch=%s）', (touch) => {
    const layout = computeDeckFanLayout({ width: 1, touch })
    expect(layout).toMatchObject({
      touch,
      columns: 1,
      rows: 78,
      cellWidth: 1,
      cardWidth: 12,
      rowGap: 4,
      arcDepth: 3,
    })
    expect(layout.cardHeight).toBeCloseTo(64 / 3, 8)
    expect(layout.maxTilt).toBeCloseTo(2.48, 8)
    expect(layout.cellWidth).toBeLessThan(MIN_MOUSE_TARGET)
    expectWithinGeometryBounds(layout)
  })

  it('极宽宽度命中 26 列上限与最大间距、深度、倾角', () => {
    const wide = computeDeckFanLayout({ width: 5000, touch: false })
    expect(wide).toEqual({
      touch: false,
      columns: 26,
      rows: 3,
      cellWidth: 191.3846153846154,
      cardWidth: 163.24615384615385,
      cardHeight: 290.2153846153846,
      rowGap: 10,
      arcDepth: 10,
      maxTilt: 4.4,
    })

    const hugeTouch = computeDeckFanLayout({ width: 100000, touch: true })
    expect(hugeTouch.touch).toBe(true)
    expect(hugeTouch.columns).toBe(26)
    expect(hugeTouch.rows).toBe(3)
    expect(hugeTouch.cellWidth).toBeCloseTo((100000 - 24) / 26, 8)
    expect(hugeTouch.cellWidth - hugeTouch.cardWidth / 0.9).toBeCloseTo(10, 8)
    expect(hugeTouch.cardWidth).toBeGreaterThan(3000)
    expect(hugeTouch.rowGap).toBe(10)
    expect(hugeTouch.arcDepth).toBe(10)
    expect(hugeTouch.maxTilt).toBe(4.4)
  })

  it.each([
    { width: 0, touch: false, total: undefined },
    { width: -24, touch: true, total: undefined },
    { width: Number.NaN, touch: false, total: undefined },
    { width: Number.POSITIVE_INFINITY, touch: true, total: undefined },
    { width: 800, touch: false, total: 0 },
    { width: 800, touch: true, total: -3 },
  ])('width=$width touch=$touch total=$total 时返回安全回退布局且保留触控标记', ({ width, touch, total }) => {
    const layout = computeDeckFanLayout({ width, touch, total })
    expect(layout).toEqual({ ...FALLBACK, touch })
  })

  it('中间档位也满足全部尺寸上下界', () => {
    for (const width of [1, 24, 25, 40, 100, 288, 358, 636, 720, 1020.16, 1136, 5000]) {
      for (const touch of [false, true]) {
        expectWithinGeometryBounds(computeDeckFanLayout({ width, touch }))
      }
    }
  })
})

describe('moveBySelectableOrder', () => {
  it('前后移动跳过已选牌并保持候选顺序', () => {
    // 已选 0、1、5 后剩下的可选牌。
    const candidates = [2, 3, 4, 6, 7]
    expect(moveBySelectableOrder(candidates, 4, 1)).toBe(6)
    expect(moveBySelectableOrder(candidates, 4, -1)).toBe(3)
    expect(moveBySelectableOrder(candidates, 3, 1)).toBe(4)
    expect(moveBySelectableOrder(candidates, 6, -1)).toBe(4)
    expect(moveBySelectableOrder(candidates, 2, 1)).toBe(3)
    expect(moveBySelectableOrder(candidates, 7, -1)).toBe(6)
  })

  it.each([
    { candidates: [2, 4, 6], current: 2, direction: -1 as const, expected: 2 },
    { candidates: [2, 4, 6], current: 2, direction: 1 as const, expected: 4 },
    { candidates: [2, 4, 6], current: 4, direction: 1 as const, expected: 6 },
    { candidates: [2, 4, 6], current: 4, direction: -1 as const, expected: 2 },
    { candidates: [2, 4, 6], current: 6, direction: 1 as const, expected: 6 },
    { candidates: [2, 4, 6], current: 6, direction: -1 as const, expected: 4 },
    { candidates: [1, 77], current: 1, direction: -1 as const, expected: 1 },
    { candidates: [1, 77], current: 77, direction: 1 as const, expected: 77 },
    { candidates: [9], current: 9, direction: -1 as const, expected: 9 },
    { candidates: [9], current: 9, direction: 1 as const, expected: 9 },
    { candidates: [], current: 4, direction: -1 as const, expected: null },
    { candidates: [], current: 4, direction: 1 as const, expected: null },
  ])('候选=$candidates 当前=$current 方向=$direction → $expected', ({ candidates, current, direction, expected }) => {
    expect(moveBySelectableOrder(candidates, current, direction)).toBe(expected)
  })

  it('当前牌不在可选列表时，向前落到首张、向后落到末张', () => {
    const candidates = [2, 3, 6, 7]
    expect(moveBySelectableOrder(candidates, 0, 1)).toBe(2)
    expect(moveBySelectableOrder(candidates, 0, -1)).toBe(7)
    expect(moveBySelectableOrder(candidates, 4, 1)).toBe(2)
    expect(moveBySelectableOrder(candidates, 4, -1)).toBe(7)
    expect(moveBySelectableOrder(candidates, 77, 1)).toBe(2)
    expect(moveBySelectableOrder(candidates, 77, -1)).toBe(7)
  })
})

describe('findVerticalNeighbor', () => {
  it('26 列满行牌带：上下跨行、列对齐与首末行边界', () => {
    const all = vi.fn(() => true)
    expect(findVerticalNeighbor(0, 26, 78, all, 1)).toBe(26)
    expect(findVerticalNeighbor(12, 26, 78, all, 1)).toBe(38)
    expect(findVerticalNeighbor(25, 26, 78, all, 1)).toBe(51)
    expect(findVerticalNeighbor(26, 26, 78, all, 1)).toBe(52)
    expect(findVerticalNeighbor(51, 26, 78, all, 1)).toBe(77)
    expect(findVerticalNeighbor(77, 26, 78, all, -1)).toBe(51)
    expect(findVerticalNeighbor(52, 26, 78, all, -1)).toBe(26)
    expect(findVerticalNeighbor(26, 26, 78, all, -1)).toBe(0)
    expect(findVerticalNeighbor(12, 26, 78, all, -1)).toBeNull()
    expect(findVerticalNeighbor(0, 26, 78, all, -1)).toBeNull()
    expect(findVerticalNeighbor(52, 26, 78, all, 1)).toBeNull()
    expect(findVerticalNeighbor(77, 26, 78, all, 1)).toBeNull()
  })

  it('目标位置已选时优先找同列附近的可选牌（先上后下、逐步外扩）', () => {
    // 12↓ 期望 38（行 26..51，列 12）。
    expect(findVerticalNeighbor(12, 26, 78, excluding(38), 1)).toBe(37)
    expect(findVerticalNeighbor(12, 26, 78, excluding(38, 37), 1)).toBe(39)
    expect(findVerticalNeighbor(12, 26, 78, excluding(38, 37, 39), 1)).toBe(36)
    expect(findVerticalNeighbor(12, 26, 78, excluding(38, 37, 39, 36), 1)).toBe(40)
    // 第 2 列的 39 被选时向下仍应落到 37；向上移动时同理跳过已选。
    expect(findVerticalNeighbor(12, 26, 78, excluding(39), 1)).toBe(38)
    expect(findVerticalNeighbor(64, 26, 78, excluding(38), -1)).toBe(37)
    expect(findVerticalNeighbor(64, 26, 78, excluding(38, 37), -1)).toBe(39)
  })

  it('整行已选时继续越过该行寻找下一行（两个方向）', () => {
    const firstRowLocked = range(0, 25)
    const middleRowLocked = range(26, 51)

    // 从第 1 行的 12 向下，整行 26..51 被选 → 行 2 的 52+12=64。
    expect(findVerticalNeighbor(12, 26, 78, excluding(...middleRowLocked), 1)).toBe(64)
    // 从第 1 行的 12 向上，整行 0..25 被选 → null。
    expect(findVerticalNeighbor(12, 26, 78, excluding(...firstRowLocked), -1)).toBeNull()
    // 从第 2 行的 38 向上，整行 26..51 被选 → 行 0 的 12。
    expect(findVerticalNeighbor(38, 26, 78, excluding(...middleRowLocked), -1)).toBe(12)
    // 从第 0 行的 5 向下，整行 26..51 被选 → 行 2 的 57。
    expect(findVerticalNeighbor(5, 26, 78, excluding(...middleRowLocked), 1)).toBe(57)
    // 从 0 向下，整行 26..51 被选 → 行 2 的 52。
    expect(findVerticalNeighbor(0, 26, 78, excluding(...middleRowLocked), 1)).toBe(52)
    // 第 0、1 行全选后从 0 向下直接到 52。
    expect(findVerticalNeighbor(0, 26, 78, excluding(...firstRowLocked, ...middleRowLocked), 1)).toBe(52)
  })

  it('末行较短时按水平比例对齐，越界列不会命中', () => {
    // 8 列 30 张：行 0=0..7，行 1=8..15，行 2=16..23，末行 3=24..29（6 张）。
    expect(findVerticalNeighbor(15, 8, 30, excluding(), 1)).toBe(23)
    expect(findVerticalNeighbor(14, 8, 30, excluding(), 1)).toBe(22)
    expect(findVerticalNeighbor(20, 8, 30, excluding(), -1)).toBe(12)
    expect(findVerticalNeighbor(6, 8, 30, excluding(), 1)).toBe(14)
    expect(findVerticalNeighbor(7, 8, 30, excluding(), 1)).toBe(15)
    expect(findVerticalNeighbor(6, 8, 30, excluding(), -1)).toBeNull()
    expect(findVerticalNeighbor(16, 8, 30, excluding(), -1)).toBe(8)
    expect(findVerticalNeighbor(21, 8, 30, excluding(), -1)).toBe(13)
    expect(findVerticalNeighbor(8, 8, 30, excluding(), -1)).toBe(0)
    // 行 2 的列 7（23）向下进入 6 张的末行，比例 7/7→列 5，即 24+5=29。
    expect(findVerticalNeighbor(23, 8, 30, excluding(), 1)).toBe(29)
    expect(findVerticalNeighbor(29, 8, 30, excluding(), -1)).toBe(23)
  })

  it('末行较短且目标已选：跳过越界列并继续在该行找最近可选牌', () => {
    // 23↓ 期望 29（末行列 5）；29 被选→列 4（28）；28 也被选时列 6 越界被跳过→列 3（27）。
    expect(findVerticalNeighbor(23, 8, 30, excluding(29), 1)).toBe(28)
    expect(findVerticalNeighbor(23, 8, 30, excluding(29, 28), 1)).toBe(27)
    expect(findVerticalNeighbor(23, 8, 30, excluding(29, 28, 27), 1)).toBe(26)
    // 20↑ 期望 12（行 1 列 4）；12 被选→列 3（11）；11 也被选→列 5（13）；再被选→列 2（10）。
    expect(findVerticalNeighbor(20, 8, 30, excluding(12), -1)).toBe(11)
    expect(findVerticalNeighbor(20, 8, 30, excluding(12, 11), -1)).toBe(13)
    expect(findVerticalNeighbor(20, 8, 30, excluding(12, 11, 13), -1)).toBe(10)
  })

  it('末行只剩一张时所有列都对齐到它；从这张牌向上对齐到首列', () => {
    // 8 列 9 张：行 0=0..7，行 1 只有 8。
    for (const current of [0, 1, 3, 7]) {
      expect(findVerticalNeighbor(current, 8, 9, excluding(), 1)).toBe(8)
    }
    // 当前行长度 ≤1 时 preferred 为 0，因此 8↑ 对齐到 0 而不是 3。
    expect(findVerticalNeighbor(8, 8, 9, excluding(), -1)).toBe(0)
    expect(findVerticalNeighbor(8, 8, 9, excluding(0), -1)).toBe(1)
    expect(findVerticalNeighbor(8, 8, 9, excluding(), 1)).toBeNull()
  })

  it('单列牌带按行逐张移动', () => {
    expect(findVerticalNeighbor(0, 1, 4, excluding(), 1)).toBe(1)
    expect(findVerticalNeighbor(2, 1, 4, excluding(), -1)).toBe(1)
    expect(findVerticalNeighbor(3, 1, 4, excluding(), 1)).toBeNull()
    expect(findVerticalNeighbor(0, 1, 4, excluding(), -1)).toBeNull()
  })

  it('上下没有可用目标时返回 null：整行/整列已选、单行牌带、全不可选', () => {
    // 末行整行已选：15↓ 无目标。
    expect(findVerticalNeighbor(15, 8, 30, excluding(...range(16, 29)), 1)).toBeNull()
    // 上方全部已选：20↑ 无目标。
    expect(findVerticalNeighbor(20, 8, 30, excluding(...range(0, 15)), -1)).toBeNull()
    // 整个牌带不可选。
    expect(findVerticalNeighbor(12, 26, 78, () => false, 1)).toBeNull()
    expect(findVerticalNeighbor(12, 26, 78, () => false, -1)).toBeNull()
    // 所有牌都在一行。
    expect(findVerticalNeighbor(0, 8, 5, excluding(), 1)).toBeNull()
    expect(findVerticalNeighbor(4, 8, 5, excluding(), 1)).toBeNull()
    expect(findVerticalNeighbor(0, 8, 5, excluding(), -1)).toBeNull()
    expect(findVerticalNeighbor(4, 8, 5, excluding(), -1)).toBeNull()
  })

  it.each([
    { current: -1, columns: 26, total: 78 },
    { current: 78, columns: 26, total: 78 },
    { current: 12, columns: 0, total: 78 },
    { current: 12, columns: -4, total: 78 },
    { current: 0, columns: 26, total: 0 },
    { current: 0, columns: 26, total: -1 },
  ])('非法参数 current=$current columns=$columns total=$total 返回 null 且不调用 selectable', ({ current, columns, total }) => {
    const selectable = vi.fn(() => true)
    expect(findVerticalNeighbor(current, columns, total, selectable, 1)).toBeNull()
    expect(findVerticalNeighbor(current, columns, total, selectable, -1)).toBeNull()
    expect(selectable).not.toHaveBeenCalled()
  })

  it('无垂直邻居时不调用 selectable 回调', () => {
    const singleRow = vi.fn(() => true)
    expect(findVerticalNeighbor(0, 8, 5, singleRow, 1)).toBeNull()
    expect(findVerticalNeighbor(4, 8, 5, singleRow, -1)).toBeNull()
    expect(singleRow).not.toHaveBeenCalled()

    const boundaryDown = vi.fn(() => true)
    expect(findVerticalNeighbor(77, 26, 78, boundaryDown, 1)).toBeNull()
    expect(boundaryDown).not.toHaveBeenCalled()

    const boundaryUp = vi.fn(() => true)
    expect(findVerticalNeighbor(25, 26, 78, boundaryUp, -1)).toBeNull()
    expect(boundaryUp).not.toHaveBeenCalled()
  })
})
