import { describe, expect, it, vi } from 'vitest'
import {
  BYTES_PER_UINT32,
  MathRandomSource,
  MAX_RANDOM_BYTES_PER_REQUEST,
  SecureRandomError,
  WEB_CRYPTO_MAX_BYTES_PER_REQUEST,
  WebCryptoBufferedRandomSource,
  WebCryptoFallbackRandomSource,
  type WebCryptoValuesProvider,
} from './secure'
import { createRuntimeRandomSource } from './runtime'
import { SeededRandomSource, randomInt, shuffleDeck } from '@/domain/tarot'
import { TAROT_CARD_DEFINITIONS } from '@/content/tarot'

const CARD_IDS = TAROT_CARD_DEFINITIONS.map((card) => card.id)

/** 依次吐出给定值的 provider，并记录每次请求的 uint32 数量。 */
function sequenceProvider(values: readonly number[]): {
  provider: WebCryptoValuesProvider
  requested: number[]
} {
  const requested: number[] = []
  let cursor = 0

  return {
    requested,
    provider: {
      getRandomValues(array: Uint32Array): Uint32Array {
        requested.push(array.length)
        for (let index = 0; index < array.length; index += 1) {
          array[index] = values[cursor] ?? index
          cursor += 1
        }
        return array
      },
    },
  }
}

/** 按索引递增填充，用来验证「不重复、不丢失」；记录请求长度。 */
function countingProvider(): {
  provider: WebCryptoValuesProvider
  requested: number[]
} {
  const requested: number[] = []
  let next = 1

  return {
    requested,
    provider: {
      getRandomValues(array: Uint32Array): Uint32Array {
        requested.push(array.length)
        for (let index = 0; index < array.length; index += 1) {
          array[index] = next
          next += 1
        }
        return array
      },
    },
  }
}

describe('Web Crypto random adapters', () => {
  it('prefetches browser random values and consumes them synchronously', async () => {
    const { provider } = sequenceProvider([0x01020304, 0x0aabbccdd, 0xffffffff])
    const source = new WebCryptoBufferedRandomSource(provider)

    expect(source.available()).toBe(0)
    await source.prepare(2)
    expect(source.available()).toBe(2)

    expect(source.nextUint32()).toBe(0x01020304)
    expect(source.nextUint32()).toBe(0x0aabbccdd)
    // 缓冲已取空并复位，下一次预取从 0 开始。
    expect(source.available()).toBe(0)
  })

  it('keeps 256 shuffling values available after a single prepare(256)', async () => {
    const { provider, requested } = countingProvider()
    const source = new WebCryptoBufferedRandomSource(provider)

    await source.prepare(256)
    expect(source.available()).toBe(256)

    const values = Array.from({ length: 256 }, () => source.nextUint32())
    expect(values.every((value) => Number.isInteger(value) && value >= 0)).toBe(true)
    expect(new Set(values).size).toBe(256)
    expect(source.available()).toBe(0)

    // 256 个 uint32 = 1024 字节，一次请求就够，不必分块。
    expect(requested).toEqual([256])
  })

  it('splits oversized prefetches at the Web Crypto 64 KiB limit', async () => {
    // 契约常量仍是 1 MiB，但 Web Crypto 单次最多 65536 字节（16384 个 uint32）。
    // 实测 Node 24 上 `new Uint32Array(16385)` 抛 QuotaExceededError。
    expect(MAX_RANDOM_BYTES_PER_REQUEST).toBe(1024 * 1024)
    expect(WEB_CRYPTO_MAX_BYTES_PER_REQUEST).toBe(65_536)
    expect(WEB_CRYPTO_MAX_BYTES_PER_REQUEST / BYTES_PER_UINT32).toBe(16_384)

    const { provider, requested } = countingProvider()
    const source = new WebCryptoBufferedRandomSource(provider)

    await source.prepare(20_000)

    expect(requested).toEqual([16_384, 3_616])
    expect(source.available()).toBe(20_000)
    // 分块不改变「顺序取完」的语义：值按填充顺序递进。
    expect(source.nextUint32()).toBe(1)
    expect(source.nextUint32()).toBe(2)
  })

  it('raises BUFFER_EXHAUSTED until prepare() has supplied values', async () => {
    const { provider } = countingProvider()
    const source = new WebCryptoBufferedRandomSource(provider)

    expect(() => source.nextUint32()).toThrow(SecureRandomError)
    try {
      source.nextUint32()
    } catch (error) {
      expect((error as SecureRandomError).code).toBe('BUFFER_EXHAUSTED')
    }

    await source.prepare(1)
    expect(source.nextUint32()).toBe(1)
  })

  it.each([
    ['missing API', {}],
    [
      'synchronous throw',
      {
        getRandomValues(): Uint32Array {
          throw new Error('getRandomValues: security error')
        },
      },
    ],
    [
      'non typed-array result',
      {
        getRandomValues(): Uint32Array {
          return null as unknown as Uint32Array
        },
      },
    ],
    [
      'wrong byte length',
      {
        getRandomValues(): Uint32Array {
          return new Uint32Array(1)
        },
      },
    ],
  ] satisfies readonly (readonly [string, WebCryptoValuesProvider])[])(
    'switches permanently to the pseudo-random source after %s',
    async (_label, provider) => {
      const fallback = new SeededRandomSource(20260829)
      const expected = new SeededRandomSource(20260829)
      const source = new WebCryptoFallbackRandomSource(provider, fallback)

      await source.prepare(2)
      expect(source.getMode()).toBe('pseudo-random')
      expect(source.nextUint32()).toBe(expected.nextUint32())

      // 降级是永久的：再 prepare 也不会回到安全源。
      await source.prepare(10)
      expect(source.nextUint32()).toBe(expected.nextUint32())
      expect(source.getMode()).toBe('pseudo-random')
    },
  )

  it('falls back if the secure buffer is consumed without preparation', () => {
    const fallback = new SeededRandomSource(99)
    const expected = new SeededRandomSource(99)
    const source = new WebCryptoFallbackRandomSource({}, fallback)

    expect(source.nextUint32()).toBe(expected.nextUint32())
    expect(source.getMode()).toBe('pseudo-random')
  })

  it('keeps the fallback fixed across a full deck shuffle and three orientations', async () => {
    const getRandomValues = vi.fn(() => {
      throw new Error('crypto unavailable')
    })
    const source = new WebCryptoFallbackRandomSource(
      { getRandomValues },
      new SeededRandomSource(20260829),
    )

    await source.prepare(256)
    const shuffled = shuffleDeck(CARD_IDS, source)
    const selected = shuffled.slice(0, 3)
    const orientations = Array.from({ length: 3 }, () => source.nextBoolean())
    await source.prepare(256)

    expect(source.getMode()).toBe('pseudo-random')
    expect(getRandomValues).toHaveBeenCalledTimes(1)
    expect(shuffled).toHaveLength(78)
    expect(new Set(shuffled).size).toBe(78)
    expect(new Set(selected).size).toBe(3)
    expect(orientations).toHaveLength(3)
    expect(orientations.every((value) => typeof value === 'boolean')).toBe(true)
  })

  it('rejects an invalid internal prepare count without faking a fallback', async () => {
    const source = new WebCryptoFallbackRandomSource({}, new SeededRandomSource(1))

    await expect(source.prepare(-1)).rejects.toMatchObject({ code: 'INVALID_DATA' })
    await expect(source.prepare(1.5)).rejects.toMatchObject({ code: 'INVALID_DATA' })
    // 参数错误是调用方 bug，不是平台降级，模式必须保持不变。
    expect(source.getMode()).toBe('web-crypto')
  })

  it('rejects sampling instead of taking a raw modulo', async () => {
    // limit = floor(2^32 / 78) * 78 = 4294966674，故 0xffffffff 必须被丢弃两次。
    const { provider } = sequenceProvider([0xffff_ffff, 0xffff_ffff, 5])
    const source = new WebCryptoBufferedRandomSource(provider)
    await source.prepare(3)

    expect(randomInt(78, source)).toBe(5)
    expect(source.available()).toBe(0)

    const { provider: uniformProvider, requested } = countingProvider()
    const uniform = new WebCryptoBufferedRandomSource(uniformProvider)
    await uniform.prepare(78)
    const bounds = Array.from({ length: 78 }, () => randomInt(78, uniform))
    expect(requested).toEqual([78])
    expect(bounds.every((value) => value >= 0 && value < 78)).toBe(true)
  })

  it('maps an injected Math.random value into the uint32 space', () => {
    const source = new MathRandomSource(() => 0.25)

    expect(source.nextUint32()).toBe(0x4000_0000)
    expect(source.nextBoolean()).toBe(false)
  })

  it('rejects invalid pseudo-random values', () => {
    expect(() => new MathRandomSource(() => 1).nextUint32()).toThrow(SecureRandomError)
    expect(() => new MathRandomSource(() => Number.NaN).nextUint32()).toThrow(
      SecureRandomError,
    )
  })

  it('reads the real Web Crypto global when no provider is injected', async () => {
    const source = new WebCryptoBufferedRandomSource()

    await source.prepare(4)
    expect(source.available()).toBe(4)

    const values = Array.from({ length: 4 }, () => source.nextUint32())
    expect(
      values.every(
        (value) => Number.isInteger(value) && value >= 0 && value < 0x1_0000_0000,
      ),
    ).toBe(true)
    // 真实熵来源不应降级。
    const runtime = createRuntimeRandomSource()
    await runtime.prepare(4)
    expect(runtime.getMode()).toBe('web-crypto')
  })
})
