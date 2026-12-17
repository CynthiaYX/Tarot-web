import { describe, expect, it } from 'vitest'
import {
  computeCutGeometry,
  cutRatioFromValue,
  cutRatioFromX,
  cutValueFromRatio,
} from './cut-layout'

describe('cut geometry', () => {
  it.each([240, 280, 320, 760, 1120, 1220])(
    'keeps one full card on both sides and a non-negative gap at %ipx',
    (width) => {
      for (const preview of [1, 4, 20, 39, 58, 74, 77]) {
        const geometry = computeCutGeometry({
          width,
          total: 78,
          ratio: cutRatioFromValue(preview, 78),
        })
        expect(geometry.cardWidth).toBeGreaterThan(0)
        expect(geometry.beforeWidth).toBeGreaterThanOrEqual(geometry.cardWidth - 1e-9)
        expect(geometry.afterWidth).toBeGreaterThanOrEqual(geometry.cardWidth - 1e-9)
        expect(geometry.beforeX).toBeGreaterThanOrEqual(geometry.edge)
        expect(geometry.afterX + geometry.afterWidth).toBeLessThanOrEqual(width - geometry.edge + 1e-9)
        expect(geometry.afterX - (geometry.beforeX + geometry.beforeWidth)).toBeCloseTo(geometry.gap)
      }
    },
  )

  it('collapses the wide side proportionally while the narrow side remains a single card', () => {
    const nearStart = computeCutGeometry({
      width: 1120,
      total: 78,
      ratio: cutRatioFromValue(4, 78),
    })
    const nearEnd = computeCutGeometry({
      width: 1120,
      total: 78,
      ratio: cutRatioFromValue(74, 78),
    })
    const end = computeCutGeometry({ width: 1120, total: 78, ratio: cutRatioFromValue(77, 78) })
    expect(nearStart.beforeWidth).toBeCloseTo(nearEnd.afterWidth)
    expect(nearStart.afterWidth).toBeCloseTo(nearEnd.beforeWidth)
    expect(nearStart.afterWidth).toBeGreaterThan(nearStart.beforeWidth)
    expect(end.beforeWidth).toBeCloseTo(1120 - 2 * end.edge - end.gap - end.cardWidth)
    expect(end.afterWidth).toBeCloseTo(end.cardWidth)
  })

  it('maps the pointer across the seam travel only and clamps outside it', () => {
    const geometry = computeCutGeometry({ width: 760, total: 78, ratio: 0.5 })
    expect(geometry.travel).toBeGreaterThan(0)
    expect(cutRatioFromX(geometry.seamMinX, geometry)).toBe(0)
    expect(cutRatioFromX(geometry.seamMinX + geometry.travel / 2, geometry)).toBe(0.5)
    expect(cutRatioFromX(geometry.seamMaxX, geometry)).toBe(1)
    expect(cutRatioFromX(-1000, geometry)).toBe(0)
    expect(cutRatioFromX(10000, geometry)).toBe(1)
    expect(cutRatioFromX(0, geometry)).toBe(0)
    expect(cutValueFromRatio(cutRatioFromX(geometry.seamMinX, geometry), 78)).toBe(1)
    expect(cutValueFromRatio(cutRatioFromX(geometry.seamMaxX, geometry), 78)).toBe(77)
  })

  it('keeps the handle travel inside the arena at extreme cut values', () => {
    for (const width of [280, 760, 1120]) {
      const start = computeCutGeometry({ width, total: 78, ratio: 0 })
      const end = computeCutGeometry({ width, total: 78, ratio: 1 })
      expect(start.seamX - start.cardWidth / 2).toBeGreaterThanOrEqual(0)
      expect(end.seamX + end.cardWidth / 2).toBeLessThanOrEqual(width)
      expect(end.seamX - start.seamX).toBeCloseTo(start.travel)
    }
  })

  it('bounds the card height for short landscape viewports without changing portrait sizing', () => {
    const short = computeCutGeometry({
      width: 1100,
      total: 78,
      ratio: 0.5,
      viewportWidth: 1440,
      viewportHeight: 600,
    })
    const tall = computeCutGeometry({
      width: 1100,
      total: 78,
      ratio: 0.5,
      viewportWidth: 1440,
      viewportHeight: 900,
    })
    expect(short.cardWidth).toBeLessThanOrEqual(100.8)
    expect(short.cardHeight).toBeCloseTo(short.cardWidth * (16 / 9))
    expect(tall.cardWidth).toBe(126)
  })

  it('handles unmeasurable or single-card decks without negative dimensions', () => {
    const empty = computeCutGeometry({ width: 0, total: 78, ratio: 0.5 })
    expect(empty.cardWidth).toBe(0)
    expect(empty.travel).toBe(0)
    expect(empty.beforeWidth).toBe(0)
    expect(cutValueFromRatio(0.2, 1)).toBe(1)
    expect(cutRatioFromValue(1, 1)).toBe(0.5)
  })
})
