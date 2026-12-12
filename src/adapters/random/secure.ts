import type { RandomSource } from '@/domain/tarot'

/**
 * 浏览器安全随机源适配器。
 *
 * 对照参考实现（小程序的异步安全随机 API）逐条保留契约：四个错误码、
 * `PreparedRandomSource.prepare()` 的预取调用点、`MathRandomSource` 兜底、
 * 以及「降级必须可读、不得静默」的 `getMode()`。
 *
 * 与小程序侧唯一的语义差异：`crypto.getRandomValues` 是**同步** API，但 `prepare()`
 * 仍保持 `Promise` 形状，这样 `ReadingFlow.startShuffle()` 里那句
 * `await prepareRandom(256)` 一行都不用改。
 */
export type SecureRandomErrorCode =
  | 'UNAVAILABLE'
  | 'PROVIDER_FAILED'
  | 'BUFFER_EXHAUSTED'
  | 'INVALID_DATA'

export class SecureRandomError extends Error {
  readonly code: SecureRandomErrorCode

  constructor(code: SecureRandomErrorCode, message: string) {
    super(message)
    this.name = 'SecureRandomError'
    this.code = code
  }
}

const UINT32_SPACE = 0x100000000

/** 兜底随机源：把 `Math.random()` 的 `[0, 1)` 映射到 uint32 空间。 */
export class MathRandomSource implements RandomSource {
  constructor(private readonly random: () => number = Math.random) {}

  nextUint32(): number {
    const value = this.random()
    if (!Number.isFinite(value) || value < 0 || value >= 1) {
      throw new SecureRandomError(
        'INVALID_DATA',
        '普通随机源必须返回 0（含）至 1（不含）之间的有限数值',
      )
    }
    return Math.floor(value * UINT32_SPACE)
  }

  nextBoolean(): boolean {
    return (this.nextUint32() & 1) === 1
  }
}

/**
 * Web Crypto 熵来源。
 *
 * 抽成接口而不是直接读 `globalThis.crypto`，是为了让测试能把「没有 API」
 * 「同步抛错」「返回长度不对」这几种失败注入进来 —— 这几种情况在真实浏览器里
 * 无法稳定复现，却正是降级路径的触发条件。
 */
export interface WebCryptoValuesProvider {
  getRandomValues?(array: Uint32Array): Uint32Array
}

export interface PreparedRandomSource extends RandomSource {
  prepare(count: number): Promise<void>
}

export type RuntimeRandomMode = 'web-crypto' | 'pseudo-random'

/** 契约常量：与参考实现同值（迁移计划 §3.3 要求保留）。 */
export const MAX_RANDOM_BYTES_PER_REQUEST = 1024 * 1024
export const BYTES_PER_UINT32 = 4

/**
 * Web Crypto 的**硬上限**：单次 `getRandomValues` 最多 65536 字节。
 *
 * 实测依据（Node 24.19，与规范一致）：
 * `new Uint32Array(16384)`（65536 字节）成功；
 * `new Uint32Array(16385)` 抛 `QuotaExceededError: The requested length exceeds 65,536 bytes`。
 *
 * 因此 `MAX_RANDOM_BYTES_PER_REQUEST` 只能作为**对外契约值**保留，实际单次请求量
 * 必须按这个上限分块，否则每一次 `prepare()` 都会失败并把整个随机源降级。
 */
export const WEB_CRYPTO_MAX_BYTES_PER_REQUEST = 65_536

const MAX_UINT32_PER_REQUEST = Math.floor(
  Math.min(MAX_RANDOM_BYTES_PER_REQUEST, WEB_CRYPTO_MAX_BYTES_PER_REQUEST) /
    BYTES_PER_UINT32,
)

function assertPrepareCount(count: number): void {
  if (!Number.isInteger(count) || count < 0) {
    throw new SecureRandomError('INVALID_DATA', '随机预取数量必须是非负整数')
  }
}

function describeError(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  return '未知错误'
}

/**
 * 解析默认熵来源。**在调用时**读取 `globalThis.crypto`，不在模块顶层捕获，
 * 这样测试桩替换全局后依然生效。地址不可用时返回空 provider，
 * 由 `requestWebCryptoValues` 归类为 `UNAVAILABLE` 并触发降级 —— 构造函数不抛错。
 */
export function defaultWebCryptoProvider(): WebCryptoValuesProvider {
  const source = (globalThis as {
    crypto?: { getRandomValues?: (array: Uint32Array) => Uint32Array }
  }).crypto
  const getRandomValues = source?.getRandomValues

  if (!source || typeof getRandomValues !== 'function') return {}

  return {
    // 箭头函数包一层，保证 `this` 仍指向真实 crypto 对象（它有品牌校验）。
    getRandomValues: (array: Uint32Array): Uint32Array =>
      getRandomValues.call(source, array),
  }
}

function requestWebCryptoValues(
  provider: WebCryptoValuesProvider,
  uint32Count: number,
): readonly number[] {
  const getRandomValues = provider.getRandomValues
  if (typeof getRandomValues !== 'function') {
    throw new SecureRandomError(
      'UNAVAILABLE',
      '当前浏览器环境没有可用的 getRandomValues API',
    )
  }

  const buffer = new Uint32Array(uint32Count)

  let filled: Uint32Array
  try {
    filled = getRandomValues.call(provider, buffer)
  } catch (error) {
    throw new SecureRandomError(
      'PROVIDER_FAILED',
      `浏览器安全随机源调用失败：${describeError(error)}`,
    )
  }

  if (!(filled instanceof Uint32Array) || filled.length !== uint32Count) {
    throw new SecureRandomError(
      'INVALID_DATA',
      '浏览器安全随机源返回的数据长度不正确',
    )
  }

  return Array.from(filled)
}

export class WebCryptoBufferedRandomSource implements PreparedRandomSource {
  private values: number[] = []
  private cursor = 0

  constructor(
    private readonly provider: WebCryptoValuesProvider = defaultWebCryptoProvider(),
  ) {}

  available(): number {
    return this.values.length - this.cursor
  }

  async prepare(count: number): Promise<void> {
    assertPrepareCount(count)

    while (this.available() < count) {
      const missing = count - this.available()
      const requestCount = Math.min(missing, MAX_UINT32_PER_REQUEST)
      const values = requestWebCryptoValues(this.provider, requestCount)
      this.values.push(...values)
    }
  }

  nextUint32(): number {
    if (this.cursor >= this.values.length) {
      throw new SecureRandomError(
        'BUFFER_EXHAUSTED',
        '浏览器安全随机缓冲区已耗尽，请先调用 prepare()',
      )
    }
    const value = this.values[this.cursor] as number
    this.cursor += 1
    if (this.cursor === this.values.length) {
      this.values = []
      this.cursor = 0
    }
    return value
  }

  nextBoolean(): boolean {
    return (this.nextUint32() & 1) === 1
  }
}

/**
 * 带降级的随机源：安全源任何失败都**永久**切到 `fallbackSource`，
 * 并把模式暴露给调用方（迁移计划 §3.3 规则 2：不得静默降级）。
 */
export class WebCryptoFallbackRandomSource implements PreparedRandomSource {
  private readonly secureSource: WebCryptoBufferedRandomSource
  private mode: RuntimeRandomMode = 'web-crypto'

  constructor(
    provider: WebCryptoValuesProvider = defaultWebCryptoProvider(),
    private readonly fallbackSource: RandomSource = new MathRandomSource(),
  ) {
    this.secureSource = new WebCryptoBufferedRandomSource(provider)
  }

  getMode(): RuntimeRandomMode {
    return this.mode
  }

  async prepare(count: number): Promise<void> {
    // 内部的参数错误不能伪装成平台降级，所以断言在 try 之外。
    assertPrepareCount(count)
    if (this.mode === 'pseudo-random') return

    try {
      await this.secureSource.prepare(count)
    } catch {
      this.mode = 'pseudo-random'
    }
  }

  nextUint32(): number {
    if (this.mode === 'pseudo-random') {
      return this.fallbackSource.nextUint32()
    }

    try {
      return this.secureSource.nextUint32()
    } catch {
      this.mode = 'pseudo-random'
      return this.fallbackSource.nextUint32()
    }
  }

  nextBoolean(): boolean {
    return (this.nextUint32() & 1) === 1
  }
}
