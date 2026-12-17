/**
 * 展牌区的几何计算。
 *
 * 牌仍然由视图按 session.deckOrder 完整渲染；这里只把可用宽度换算成
 * 多排牌带的列数、行数、单张尺寸与浅弧幅度，不参与抽牌与随机逻辑。
 */
export const DECK_COLUMN_LIMIT = 26
export const MIN_MOUSE_TARGET = 28
export const MIN_TOUCH_TARGET = 44
export const DECK_HORIZONTAL_PADDING = 12

export interface DeckLayoutInput {
  readonly width: number
  readonly touch: boolean
  readonly total?: number
}

export interface DeckFanLayout {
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

const FALLBACK_LAYOUT: DeckFanLayout = {
  touch: false,
  columns: 26,
  rows: 3,
  cellWidth: 48,
  cardWidth: 36,
  cardHeight: 64,
  rowGap: 8,
  arcDepth: 8,
  maxTilt: 3.4,
}

function balancedColumns(upperBound: number, total: number): number {
  const upper = Math.max(1, Math.min(upperBound, total))
  for (let columns = upper; columns > Math.max(1, Math.floor(upper / 2)); columns -= 1) {
    const lastRow = total % columns || columns
    if (total <= columns || lastRow >= columns / 2) return columns
  }
  return upper
}

export function computeDeckFanLayout({
  width,
  touch,
  total = 78,
}: DeckLayoutInput): DeckFanLayout {
  if (!Number.isFinite(width) || width <= 0 || total <= 0) {
    return { ...FALLBACK_LAYOUT, touch }
  }

  const usableWidth = Math.max(1, width - DECK_HORIZONTAL_PADDING * 2)
  const minimumCell = touch ? MIN_TOUCH_TARGET : MIN_MOUSE_TARGET
  const fitColumns = Math.max(1, Math.floor(usableWidth / minimumCell))
  const columns = balancedColumns(Math.min(DECK_COLUMN_LIMIT, fitColumns, total), total)
  const rows = Math.ceil(total / columns)
  const cellWidth = usableWidth / columns
  const gap = Math.max(2, Math.min(10, cellWidth * 0.18))
  // 9:16 牌身比旧 5:8 牌身窄 10%，高度保持不变，因此不改变牌带行高与弧线空间。
  const cardWidth = Math.max(12, (cellWidth - gap) * 0.9)
  const cardHeight = (cardWidth * 16) / 9
  const rowGap = Math.max(4, Math.min(10, cardHeight * 0.1))

  return {
    touch,
    columns,
    rows,
    cellWidth,
    cardWidth,
    cardHeight,
    rowGap,
    arcDepth: Math.max(3, Math.min(10, cardHeight * 0.12)),
    maxTilt: Math.max(2.2, Math.min(4.4, 2.4 + columns * 0.08)),
  }
}

/** 从可选的连续牌号中选取一个，已抽走的牌不占键盘焦点。 */
export function moveBySelectableOrder(
  candidates: readonly number[],
  current: number,
  direction: -1 | 1,
): number | null {
  if (candidates.length === 0) return null
  const position = candidates.indexOf(current)
  if (position < 0) {
    return direction > 0 ? candidates[0]! : candidates[candidates.length - 1]!
  }
  return candidates[Math.min(candidates.length - 1, Math.max(0, position + direction))]!
}

/**
 * 垂直换行：末行较短时按水平比例对齐，若目标位置已经抽走则在该行找最近的可选牌。
 * 这里只接收逻辑牌号（deckIndex），不改变任何持久化顺序。
 */
export function findVerticalNeighbor(
  currentIndex: number,
  columns: number,
  total: number,
  selectable: (index: number) => boolean,
  direction: -1 | 1,
): number | null {
  if (columns <= 0 || total <= 0 || currentIndex < 0 || currentIndex >= total) return null
  const currentRow = Math.floor(currentIndex / columns)
  const currentRowStart = currentRow * columns
  const currentRowLength = Math.min(columns, total - currentRowStart)
  const currentColumn = currentIndex - currentRowStart
  let row = currentRow + direction

  while (row >= 0 && row * columns < total) {
    const rowStart = row * columns
    const rowLength = Math.min(columns, total - rowStart)
    const preferred =
      currentRowLength <= 1 || rowLength <= 1
        ? 0
        : Math.round((currentColumn / (currentRowLength - 1)) * (rowLength - 1))
    for (let offset = 0; offset < rowLength; offset += 1) {
      for (const column of [preferred - offset, preferred + offset]) {
        if (column < 0 || column >= rowLength) continue
        const candidate = rowStart + column
        if (selectable(candidate)) return candidate
      }
    }
    row += direction
  }
  return null
}
