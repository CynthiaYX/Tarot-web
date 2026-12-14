import { describe, expect, it, vi, afterEach } from 'vitest'
import {
  ImageCardAssetLoader,
  createRuntimeCardAssetAdapter,
  resolveCardAssetBaseUrl,
} from './runtime'
import { CardAssetLoadError } from './card-assets'
import { createCardAssetManifest } from '@/content/tarot/asset-manifest'
import { TAROT_CARD_DEFINITIONS } from '@/content/tarot'

const TIMEOUT_MS = 8_000

class FakeImage {
  naturalWidth = 0
  naturalHeight = 0
  crossOrigin: string | null = null
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  decodeCalls = 0

  private currentSrc = ''
  private readonly decodeResult: () => Promise<void>
  private readonly size: { width: number; height: number }
  private readonly failLoad: boolean
  private readonly dispatchLoadError: boolean

  constructor(options: {
    decodeResult?: () => Promise<void>
    width?: number
    height?: number
    failLoad?: boolean
    dispatchLoadError?: boolean
  } = {}) {
    this.decodeResult = options.decodeResult ?? (() => Promise.resolve())
    this.size = { width: options.width ?? 0, height: options.height ?? 0 }
    this.failLoad = options.failLoad ?? false
    this.dispatchLoadError = options.dispatchLoadError ?? false
  }

  get src(): string {
    return this.currentSrc
  }

  set src(value: string) {
    this.currentSrc = value
    // 真实浏览器在 src 赋值后异步开始加载，这里也排一次微任务对齐时序。
    queueMicrotask(() => {
      if (this.failLoad) {
        this.onerror?.()
        return
      }
      this.naturalWidth = this.size.width
      this.naturalHeight = this.size.height
      this.onload?.()
      if (this.dispatchLoadError) this.onerror?.()
    })
  }

  decode(): Promise<void> {
    this.decodeCalls += 1
    return this.decodeResult()
  }
}

interface LoaderFixture {
  loader: ImageCardAssetLoader
  created: FakeImage[]
  entry: ReturnType<typeof createCardAssetManifest>[number]
}

function installImage(options: ConstructorParameters<typeof FakeImage>[0]): {
  created: FakeImage[]
} {
  const created: FakeImage[] = []

  class RecordedImage extends FakeImage {
    constructor() {
      super(options)
      created.push(this)
    }
  }

  vi.stubGlobal('Image', RecordedImage)
  return { created }
}

function manifestEntry(): ReturnType<typeof createCardAssetManifest>[number] {
  const entry = createCardAssetManifest('https://cdn.example.com/tarot-assets')[0]
  if (!entry) throw new Error('manifest entry missing')
  return entry
}

function fixture(
  options: ConstructorParameters<typeof FakeImage>[0] = {},
): LoaderFixture {
  const { created } = installImage(options)
  return { loader: new ImageCardAssetLoader(), created, entry: manifestEntry() }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('ImageCardAssetLoader', () => {
  it('resolves the manifest path with the natural image size', async () => {
    const { loader, created, entry } = fixture({ width: 640, height: 1024 })

    await expect(loader.load(entry, { timeoutMs: TIMEOUT_MS })).resolves.toEqual({
      path: entry.url,
      width: 640,
      height: 1024,
    })
    expect(created).toHaveLength(1)
    expect(created[0]?.decodeCalls).toBe(1)
    // 3.5 末条：默认不设 crossOrigin。
    expect(created[0]?.crossOrigin).toBeNull()
  })

  it('falls back to the manifest size when the image reports none', async () => {
    const { loader, entry } = fixture()

    await expect(loader.load(entry, { timeoutMs: TIMEOUT_MS })).resolves.toEqual({
      path: entry.url,
      width: entry.width,
      height: entry.height,
    })
  })

  it('rejects with TIMEOUT and stops a pending decode from resolving', async () => {
    // decode() 永不 settle：只有超时能让 Promise 结束。
    const { loader, created, entry } = fixture({
      decodeResult: () => new Promise<void>(() => {}),
      width: 640,
      height: 1024,
    })
    vi.useFakeTimers()

    const pending = loader.load(entry, { timeoutMs: TIMEOUT_MS })
    const assertion = expect(pending).rejects.toMatchObject({ code: 'TIMEOUT' })

    await vi.advanceTimersByTimeAsync(TIMEOUT_MS)
    await assertion

    // 超时后尽力取消在途加载。
    expect(created[0]?.src).toBe('')
    // settled 闸生效：再推进定时器也不会抛未处理 rejection。
    await vi.advanceTimersByTimeAsync(TIMEOUT_MS * 2)
  })

  it('rejects with NOT_FOUND when decode() fails on an already-fetched response', async () => {
    // SPA 回退把缺失图片变成 200 + HTML，只有 decode() 能发现。
    const { loader, entry } = fixture({
      decodeResult: () => Promise.reject(new Error('Image decode failed')),
    })

    await expect(loader.load(entry, { timeoutMs: TIMEOUT_MS })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    })
  })

  it('classifies an error event by navigator.onLine', async () => {
    const online = fixture({ failLoad: true })
    await expect(
      online.loader.load(online.entry, { timeoutMs: TIMEOUT_MS }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })

    vi.unstubAllGlobals()
    vi.stubGlobal('navigator', { onLine: false })
    const offline = fixture({ failLoad: true })
    await expect(
      offline.loader.load(offline.entry, { timeoutMs: TIMEOUT_MS }),
    ).rejects.toMatchObject({ code: 'OFFLINE' })
  })

  it('rejects with UNKNOWN when the Image constructor itself throws', async () => {    vi.stubGlobal(
      'Image',
      class {
        constructor() {
          throw new Error('Image is not constructible')
        }
      } as unknown as typeof Image,
    )

    const loader = new ImageCardAssetLoader()
    const entry = manifestEntry()
    await expect(loader.load(entry, { timeoutMs: TIMEOUT_MS })).rejects.toMatchObject({
      code: 'UNKNOWN',
    })
  })

  it('reports the first settlement only when both load and error fire', async () => {
    // onload 里 `await decode()` 让 resolve 晚一个微任务，同一次 src 赋值后紧跟的
    // error 事件会先到 —— 语义上「加载失败」应胜过「解码成功」，否则会把一张坏图
    // 当成 ready。这里锁死「第一次 settle 生效」。
    const { loader, entry } = fixture({
      width: 640,
      height: 1024,
      dispatchLoadError: true,
    })

    await expect(loader.load(entry, { timeoutMs: TIMEOUT_MS })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    })
  })
})

describe('createRuntimeCardAssetAdapter', () => {
  it('defaults to self-hosted artwork under the site base path', () => {
    // 仓库不带 CDN：变量未定义时必须走这条，否则线上永远是占位牌面。
    expect(resolveCardAssetBaseUrl({})).toBe('/static/tarot')
    expect(resolveCardAssetBaseUrl({ BASE_URL: '/' })).toBe('/static/tarot')
    expect(resolveCardAssetBaseUrl({ BASE_URL: '/tarot/' })).toBe('/tarot/static/tarot')
    expect(resolveCardAssetBaseUrl({ BASE_URL: '/tarot' })).toBe('/tarot/static/tarot')
    // 显式空串是「关掉 CDN」的开关，不能和「没配」混为一谈。
    expect(resolveCardAssetBaseUrl({ VITE_TAROT_ASSET_BASE_URL: '' })).toBe('')
    expect(
      resolveCardAssetBaseUrl({ VITE_TAROT_ASSET_BASE_URL: 'https://cdn.example.com/a' }),
    ).toBe('https://cdn.example.com/a')
  })

  it('loads the real self-hosted paths by default', async () => {
    installImage({ width: 640, height: 1024 })
    const adapter = createRuntimeCardAssetAdapter({})
    const firstCardId = TAROT_CARD_DEFINITIONS[0]?.id
    if (!firstCardId) throw new Error('card definitions missing')

    const [state] = await adapter.preload([firstCardId])

    expect(state?.status).toBe('ready')
    expect(state?.source).toBe('cdn')
    expect(state?.src).toMatch(/^\/static\/tarot\/.+\/tarot\/major\/00-the-fool\.webp$/u)
  })

  it('uses the bundled placeholder without touching Image when the CDN is unconfigured', async () => {
    const { created } = installImage({})
    const adapter = createRuntimeCardAssetAdapter({ VITE_TAROT_ASSET_BASE_URL: '' })
    const firstCardId = TAROT_CARD_DEFINITIONS[0]?.id
    if (!firstCardId) throw new Error('card definitions missing')

    const [state] = await adapter.preload([firstCardId])

    expect(state?.failureReason).toBe('unconfigured')
    expect(state?.source).toBe('bundled-placeholder')
    expect(state?.status).toBe('fallback')
    expect(state?.retryable).toBe(false)
    // unconfigured 时连一次请求都不会发出。
    expect(created).toHaveLength(0)
  })

  it('loads card artwork through the image loader when a base URL is set', async () => {
    installImage({ width: 640, height: 1024 })
    const adapter = createRuntimeCardAssetAdapter({
      VITE_TAROT_ASSET_BASE_URL: 'https://cdn.example.com/tarot-assets',
    })
    const firstCardId = TAROT_CARD_DEFINITIONS[0]?.id
    if (!firstCardId) throw new Error('card definitions missing')

    const [state] = await adapter.preload([firstCardId])

    expect(state?.status).toBe('ready')
    expect(state?.source).toBe('cdn')
    expect(state?.src).toContain('cdn.example.com')
    expect(state?.failureReason).toBeNull()
  })

  it('keeps the fallback placeholder when artwork is missing', async () => {
    installImage({ failLoad: true })
    const adapter = createRuntimeCardAssetAdapter({
      VITE_TAROT_ASSET_BASE_URL: 'https://cdn.example.com/tarot-assets',
    })
    const firstCardId = TAROT_CARD_DEFINITIONS[0]?.id
    if (!firstCardId) throw new Error('card definitions missing')

    const [state] = await adapter.preload([firstCardId])

    expect(state?.status).toBe('failed')
    expect(state?.source).toBe('error-placeholder')
    expect(state?.failureReason).toBe('not-found')
    expect(CardAssetLoadError.prototype instanceof Error).toBe(true)
  })
})
