/// <reference types="node" />

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const artwork = readFileSync(
  new URL('../../../public/static/tarot/card-back.png', import.meta.url),
)

function pngSize(buffer: Buffer): { width: number; height: number } {
  expect(buffer.subarray(1, 4).toString('ascii')).toBe('PNG')
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
}

describe('共用牌背素材', () => {
  it('画布为 9:16，铺满同比例牌框时不需要留边或拉伸', () => {
    const { width, height } = pngSize(artwork)

    expect({ width, height }).toEqual({ width: 990, height: 1760 })
    expect(width * 16).toBe(height * 9)
  })
})
