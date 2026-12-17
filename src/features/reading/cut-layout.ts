export interface CutGeometryInput {
  /** 切牌舞台的可用宽度，单位为 CSS 像素。 */
  readonly width: number
  /** 牌堆总张数，决定滑杆的合法范围。 */
  readonly total: number
  /** 当前切点的连续比例；拖动时允许落在两个整数切点之间。 */
  readonly ratio: number
  readonly viewportWidth?: number
  readonly viewportHeight?: number
}

export interface CutGeometry {
  readonly width: number
  readonly cardWidth: number
  readonly cardHeight: number
  readonly gap: number
  readonly edge: number
  readonly ratio: number
  /** 切缝中心从切点 1 移到切点 total - 1 的可用行程。 */
  readonly travel: number
  readonly seamMinX: number
  readonly seamMaxX: number
  readonly seamX: number
  readonly beforeX: number
  readonly beforeWidth: number
  readonly afterX: number
  readonly afterWidth: number
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/**
 * 两侧先各留一张完整牌，剩余空间才按切点分配。
 * 这样 1 / 77 时窄的一侧仍是一张牌，而不是被压成负间距的九张牌。
 */
export function computeCutGeometry(input: CutGeometryInput): CutGeometry {
  const width = Number.isFinite(input.width) ? Math.max(0, input.width) : 0
  const ratio = Number.isFinite(input.ratio) ? clamp(input.ratio, 0, 1) : 0.5
  const gap = clamp(width * 0.018, 10, 22)
  const edge = clamp(width * 0.018, 10, 24)
  let cardWidth = clamp(width * 0.219, 58, 126)

  if (
    input.viewportWidth !== undefined &&
    input.viewportHeight !== undefined &&
    input.viewportWidth > input.viewportHeight &&
    input.viewportHeight <= 760
  ) {
    // 与矮横屏媒体查询一致：用可用高度限制牌高，避免牌角越出舞台。
    cardWidth = Math.min(
      cardWidth,
      clamp(input.viewportHeight * 0.1665, 64.8, 100.8),
    )
  }

  if (width > 0) {
    cardWidth = Math.min(cardWidth, Math.max(24, (width - gap - edge * 2) / 2))
  } else {
    cardWidth = 0
  }

  const cardHeight = cardWidth * (16 / 9)
  const travel = Math.max(0, width - edge * 2 - cardWidth * 2 - gap)
  const beforeX = edge
  const beforeWidth = cardWidth + travel * ratio
  const seamMinX = edge + cardWidth + gap / 2
  const seamMaxX = seamMinX + travel
  const seamX = seamMinX + travel * ratio
  const afterX = seamX + gap / 2
  const afterWidth = Math.max(cardWidth, width - edge - afterX)

  return {
    width,
    cardWidth,
    cardHeight,
    gap,
    edge,
    ratio,
    travel,
    seamMinX,
    seamMaxX,
    seamX,
    beforeX,
    beforeWidth,
    afterX,
    afterWidth,
  }
}

/** 将舞台内的指针横坐标映射为连续切点比例。 */
export function cutRatioFromX(x: number, geometry: CutGeometry): number {
  if (
    geometry.width <= 0 ||
    geometry.travel <= 0 ||
    !Number.isFinite(x)
  ) {
    return geometry.ratio
  }
  return clamp((x - geometry.seamMinX) / geometry.travel, 0, 1)
}

/** 连续比例与整数切点互转；1 与 total - 1 都是合法边界。 */
export function cutValueFromRatio(ratio: number, total: number): number {
  const max = Math.max(1, Math.trunc(total) - 1)
  const safeRatio = Number.isFinite(ratio) ? clamp(ratio, 0, 1) : 0.5
  return clamp(Math.round(1 + safeRatio * (max - 1)), 1, max)
}

export function cutRatioFromValue(value: number, total: number): number {
  const max = Math.max(1, Math.trunc(total) - 1)
  if (max <= 1) return 0.5
  return clamp((clamp(Math.round(value), 1, max) - 1) / (max - 1), 0, 1)
}
