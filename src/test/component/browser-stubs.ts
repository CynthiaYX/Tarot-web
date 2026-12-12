/**
 * 浏览器桩（取代原仓库的 `uni-mock.ts`）。
 *
 * 原仓库用 `createUniMock()` / `createWxMock()` 冒充小程序运行时。网页端没有这层
 * 运行时，真正的替身对象换成五个浏览器 API —— 也就是业务代码里唯一会碰到的
 * 「不可控外部世界」：媒体查询、随机源、存储、图片解码、Web Animations。
 *
 * 设计原则：**每个桩都能被测试主动拨动**。桩不是让代码跑得过，而是让失败路径
 * （存储配额超限、随机缓冲耗尽、图片解码超时）在测试里可复现。对应 01 §13.9 的五行。
 *
 * 安装/还原由 `setup.ts` 在 `beforeEach` / `afterEach` 调用；用例通过
 * `getBrowserStubs()` 拿到控制器来拨动状态。
 */
import { vi } from 'vitest'

/* -------------------------------------------------------------------------- */
/* 控制器接口                                                                  */
/* -------------------------------------------------------------------------- */

/** 媒体查询桩：可按 query 指定 `matches`，用于测 `prefers-reduced-motion`。 */
export interface MediaQueryStubController {
  /** 设置某条查询的匹配结果；未设置时回落到默认值（初始 `false`）。 */
  setMatches(query: string, matches: boolean): void
  /** 设置默认匹配结果，覆盖所有未显式设置的 query。 */
  setDefaultMatches(matches: boolean): void
  /** 让已创建的 MediaQueryList 收到一次 `change` 事件（含 `onchange` 与 addEventListener）。 */
  emitChange(query: string, matches: boolean): void
  /** 被调用过的 query，按调用顺序。 */
  calls(): readonly string[]
}

export interface RandomValuesStubController {
  /**
   * 排队一段字节：下一次 `getRandomValues` 从队首取用。
   * 目标数组比这段字节长时用 0 补齐（方便构造「缓冲被读空」的边界）。
   */
  queueBytes(...chunks: readonly Uint8Array[]): void
  /** 让接下来 `count` 次调用抛出错误（默认 `Error('crypto.getRandomValues failed')`）。 */
  failNext(count?: number, error?: Error): void
  /** 每次调用请求的字节长度，按调用顺序。 */
  requestedLengths(): readonly number[]
  /** 已入队但未被消费的字节段数量。 */
  pending(): number
}

export interface LocalStorageStubController {
  /** 让接下来 `count` 次写操作（setItem/removeItem）抛 `QuotaExceededError`。 */
  failNextWrite(count?: number, error?: Error): void
  /** 让接下来 `count` 次读操作（getItem）抛错。 */
  failNextRead(count?: number, error?: Error): void
  /** 当前键值快照（调试/断言用）。 */
  snapshot(): Record<string, string>
}

export type ImageDecodeOutcome = 'success' | 'reject' | 'hang'

export interface ImageStubController {
  /**
   * 设置接下来创建的图片的解码结果。
   * `hang` 表示 `decode()` 永不 settle —— 用来测加载超时。
   */
  setNextDecode(
    outcome: ImageDecodeOutcome,
    options?: { width?: number; height?: number },
  ): void
  /** 让接下来 `count` 个图片元素在 src 赋值后派发 `error` 事件。 */
  failNextLoad(count?: number): void
  /** 已赋过的图片 `src`，按赋值顺序。 */
  createdSources(): readonly string[]
}

export interface AnimateStubController {
  /** 已调用的动画参数，按调用顺序。 */
  calls(): readonly { keyframes: unknown; options: unknown }[]
  /** 默认 `finished` 立即 resolve；传 `'reject'` 则立即 reject。 */
  setOutcome(outcome: 'resolve' | 'reject'): void
}

/** `getBrowserStubs()` 的返回类型：五个桩的控制器集合。 */
export interface BrowserStubs {
  readonly mediaQuery: MediaQueryStubController
  readonly randomValues: RandomValuesStubController
  readonly storage: LocalStorageStubController
  readonly image: ImageStubController
  readonly animate: AnimateStubController
}

/* -------------------------------------------------------------------------- */
/* matchMedia                                                                 */
/* -------------------------------------------------------------------------- */

/** 业务最常问的一条；用例可直接用它，不必手写字符串。 */
export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

type ChangeListener = (event: MediaQueryListEvent) => void

export function createMatchMediaStub(): {
  matchMedia: (query: string) => MediaQueryList
  controller: MediaQueryStubController
} {
  const explicit = new Map<string, boolean>()
  const listenersByQuery = new Map<string, Set<ChangeListener>>()
  const listsByQuery = new Map<string, MediaQueryList>()
  const queryCalls: string[] = []
  let defaultMatches = false

  const matchMedia = (query: string): MediaQueryList => {
    queryCalls.push(query)
    // 同一条 query 复用同一个对象：真实浏览器语义，也让 `emitChange` 找得到监听者。
    const existing = listsByQuery.get(query)
    if (existing) return existing

    const list = {
      get matches() {
        return explicit.get(query) ?? defaultMatches
      },
      media: query,
      onchange: null as ChangeListener | null,
      addEventListener(type: string, listener: EventListenerOrEventListenerObject) {
        if (type !== 'change') return
        const target = typeof listener === 'function' ? listener : listener.handleEvent
        const set = listenersByQuery.get(query) ?? new Set<ChangeListener>()
        set.add(target as ChangeListener)
        listenersByQuery.set(query, set)
      },
      removeEventListener(type: string, listener: EventListenerOrEventListenerObject) {
        if (type !== 'change') return
        const target = typeof listener === 'function' ? listener : listener.handleEvent
        listenersByQuery.get(query)?.delete(target as ChangeListener)
      },
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => true,
    } as unknown as MediaQueryList

    listsByQuery.set(query, list)
    return list
  }

  const controller: MediaQueryStubController = {
    setMatches(query, matches) {
      explicit.set(query, matches)
    },
    setDefaultMatches(matches) {
      defaultMatches = matches
    },
    emitChange(query, matches) {
      explicit.set(query, matches)
      const list = listsByQuery.get(query)
      if (!list) return
      const event = { matches, media: query } as unknown as MediaQueryListEvent
      list.onchange?.(event)
      for (const listener of listenersByQuery.get(query) ?? []) listener(event)
    },
    calls() {
      return queryCalls
    },
  }

  return { matchMedia, controller }
}

/* -------------------------------------------------------------------------- */
/* crypto.getRandomValues                                                     */
/* -------------------------------------------------------------------------- */

function fillFromChunk(target: ArrayBufferView, chunk: Uint8Array): void {
  const view = new Uint8Array(target.buffer, target.byteOffset, target.byteLength)
  view.fill(0)
  view.set(chunk.subarray(0, view.length))
}

export function createRandomValuesStub(): {
  crypto: Crypto
  controller: RandomValuesStubController
} {
  const queue: Uint8Array[] = []
  const requested: number[] = []
  let failuresLeft = 0
  let failure: Error = new Error('crypto.getRandomValues failed')

  const getRandomValues = (array: ArrayBufferView | null): ArrayBufferView | null => {
    if (failuresLeft > 0) {
      failuresLeft -= 1
      throw failure
    }
    if (array === null || !ArrayBuffer.isView(array)) {
      throw new TypeError('crypto.getRandomValues: argument is not an ArrayBufferView')
    }
    requested.push(array.byteLength)
    const chunk = queue.shift()
    fillFromChunk(array, chunk ?? new Uint8Array(array.byteLength))
    return array
  }

  const crypto = {
    getRandomValues: vi.fn(getRandomValues),
    randomUUID: () => '00000000-0000-4000-8000-000000000000',
  } as unknown as Crypto

  const controller: RandomValuesStubController = {
    queueBytes(...chunks) {
      queue.push(...chunks)
    },
    failNext(count = 1, error) {
      failuresLeft = count
      if (error) failure = error
    },
    requestedLengths() {
      return requested
    },
    pending() {
      return queue.length
    },
  }

  return { crypto, controller }
}

/* -------------------------------------------------------------------------- */
/* localStorage                                                               */
/* -------------------------------------------------------------------------- */

/** 构造一个 `name === 'QuotaExceededError'` 的错误：适配器只读 `error.name`。 */
export function quotaExceededError(message = 'The quota has been exceeded.'): Error {
  const error = new Error(message)
  error.name = 'QuotaExceededError'
  return error
}

export function createLocalStorageStub(): {
  storage: Storage
  controller: LocalStorageStubController
} {
  const map = new Map<string, string>()
  let writeFailures = 0
  let readFailures = 0
  let writeFailure: Error = quotaExceededError()
  let readFailure: Error = quotaExceededError()

  const failWrite = (): void => {
    if (writeFailures <= 0) return
    writeFailures -= 1
    throw writeFailure
  }

  const storage = {
    get length() {
      return map.size
    },
    key(index: number) {
      return [...map.keys()][index] ?? null
    },
    getItem(key: string) {
      if (readFailures > 0) {
        readFailures -= 1
        throw readFailure
      }
      return map.get(key) ?? null
    },
    setItem(key: string, value: string) {
      failWrite()
      map.set(key, String(value))
    },
    removeItem(key: string) {
      failWrite()
      map.delete(key)
    },
    clear() {
      map.clear()
    },
  } as unknown as Storage

  const controller: LocalStorageStubController = {
    failNextWrite(count = 1, error) {
      writeFailures = count
      writeFailure = error ?? quotaExceededError()
    },
    failNextRead(count = 1, error) {
      readFailures = count
      readFailure = error ?? quotaExceededError()
    },
    snapshot() {
      return Object.fromEntries(map)
    },
  }

  return { storage, controller }
}

/* -------------------------------------------------------------------------- */
/* Image                                                                      */
/* -------------------------------------------------------------------------- */

interface CreatedImage {
  src: string
  decodeCount: number
}

export function createImageStub(): {
  Image: typeof Image
  controller: ImageStubController
  created(): readonly CreatedImage[]
} {
  const created: CreatedImage[] = []
  const sources: string[] = []
  let nextOutcome: ImageDecodeOutcome = 'success'
  let nextSize = { width: 0, height: 0 }
  let loadFailures = 0

  class ImageStub extends EventTarget {
    naturalWidth = 0
    naturalHeight = 0
    width = 0
    height = 0
    complete = false
    crossOrigin: string | null = null
    decoding = 'auto'
    referrerPolicy = ''
    onload: (() => void) | null = null
    onerror: (() => void) | null = null

    // 直接持有自己的记录对象，避免回查数组时的 O(n) 与身份匹配问题。
    private readonly record: CreatedImage = { src: '', decodeCount: 0 }
    private currentSrc = ''

    constructor() {
      super()
      // 记录每一次实例：方便断言「只创建了 N 个 img」，也让 microtask 里的
      // dispatch 始终有可观察的落点。
      created.push(this.record)
    }

    get src(): string {
      return this.currentSrc
    }

    set src(value: string) {
      this.currentSrc = value
      this.record.src = value
      sources.push(value)
      // 真实浏览器在 src 赋值后异步开始加载；排一次微任务让时序一致。
      queueMicrotask(() => {
        this.complete = true
        if (loadFailures > 0) {
          loadFailures -= 1
          this.onerror?.()
          this.dispatchEvent(new Event('error'))
          return
        }
        this.naturalWidth = nextSize.width
        this.naturalHeight = nextSize.height
        this.onload?.()
        this.dispatchEvent(new Event('load'))
      })
    }

    decode(): Promise<void> {
      this.record.decodeCount += 1
      switch (nextOutcome) {
        case 'success':
          return Promise.resolve()
        case 'reject':
          return Promise.reject(new Error('Image decode failed'))
        case 'hang':
          // 永不 settle：配合加载超时逻辑使用。
          return new Promise<void>(() => {})
      }
    }
  }

  const controller: ImageStubController = {
    setNextDecode(outcome, options) {
      nextOutcome = outcome
      if (options?.width !== undefined && options?.height !== undefined) {
        nextSize = { width: options.width, height: options.height }
      }
    },
    failNextLoad(count = 1) {
      loadFailures = count
    },
    createdSources() {
      return sources
    },
  }

  return { Image: ImageStub as unknown as typeof Image, controller, created: () => created }
}

/* -------------------------------------------------------------------------- */
/* Element.animate                                                            */
/* -------------------------------------------------------------------------- */

export function createAnimateStub(): {
  animate: (element: Element, keyframes: unknown, options?: unknown) => Animation
  controller: AnimateStubController
} {
  const calls: { keyframes: unknown; options: unknown }[] = []
  let outcome: 'resolve' | 'reject' = 'resolve'

  const animate = (_element: Element, keyframes: unknown, options?: unknown): Animation => {
    calls.push({ keyframes, options })
    // 立即 settle：动效在测试里必须零延迟，`off` 模式下也必须能 resolve
    // （业务代码在 reduced-motion 下仍会 await finished）。
    const finished = outcome === 'resolve'
      ? Promise.resolve()
      : Promise.reject(new Error('animation cancelled'))
    // 没人 await 的 rejection 会在 node 里变成 unhandledRejection 炸掉进程；
    // 这里挂一个空 catch 兜住，业务自己 await 时仍能拿到 rejection。
    finished.catch(() => {})

    const stub = {
      finished,
      playState: outcome === 'resolve' ? 'finished' : 'idle',
      currentTime: 0,
      play: () => {},
      pause: () => {},
      cancel: () => {},
      finish: () => {},
      reverse: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      onfinish: null,
      oncancel: null,
    }
    return stub as unknown as Animation
  }

  const controller: AnimateStubController = {
    calls() {
      return calls
    },
    setOutcome(next) {
      outcome = next
    },
  }

  return { animate, controller }
}

/* -------------------------------------------------------------------------- */
/* 统一安装 / 还原                                                            */
/* -------------------------------------------------------------------------- */

interface AnimateDescriptor {
  readonly had: boolean
  readonly descriptor?: PropertyDescriptor
}

interface InstalledStubs {
  readonly stubs: BrowserStubs
  readonly animateDescriptor: AnimateDescriptor
}

let installed: InstalledStubs | null = null

/**
 * 安装五个浏览器桩，返回控制器。由 `setup.ts` 在 `beforeEach` 调用。
 *
 * 用 `vi.stubGlobal` 装全局：它写 `globalThis` 的自有属性，能盖住 happy-dom 挂在
 * `Window` 原型（或自身）上的同名访问器；`afterEach` 里 `unstubAllGlobals()` 揭开。
 */
export function installBrowserStubs(): BrowserStubs {
  const media = createMatchMediaStub()
  const random = createRandomValuesStub()
  const storage = createLocalStorageStub()
  const image = createImageStub()
  const animate = createAnimateStub()

  const animateDescriptor: AnimateDescriptor = {
    had: Object.prototype.hasOwnProperty.call(Element.prototype, 'animate'),
    descriptor: Object.getOwnPropertyDescriptor(Element.prototype, 'animate'),
  }

  vi.stubGlobal('matchMedia', media.matchMedia)
  vi.stubGlobal('crypto', random.crypto)
  vi.stubGlobal('localStorage', storage.storage)
  vi.stubGlobal('sessionStorage', storage.storage)
  vi.stubGlobal('Image', image.Image)
  Object.defineProperty(Element.prototype, 'animate', {
    value: animate.animate,
    configurable: true,
    writable: true,
  })

  const stubs: BrowserStubs = {
    mediaQuery: media.controller,
    randomValues: random.controller,
    storage: storage.controller,
    image: image.controller,
    animate: animate.controller,
  }

  installed = { stubs, animateDescriptor }
  return stubs
}

/** 读取当前桩控制器；未安装时抛错（说明用例绕过了 setupFiles）。 */
export function getBrowserStubs(): BrowserStubs {
  if (!installed) {
    throw new Error(
      'Browser stubs are not installed —— 检查 vitest.component.config.ts 的 setupFiles 是否生效',
    )
  }
  return installed.stubs
}

/** 还原全局与原型改动。由 `setup.ts` 在 `afterEach` 调用。 */
export function uninstallBrowserStubs(): void {
  const record = installed
  installed = null
  vi.unstubAllGlobals()

  if (!record) return
  if (record.animateDescriptor.had && record.animateDescriptor.descriptor) {
    Object.defineProperty(
      Element.prototype,
      'animate',
      record.animateDescriptor.descriptor,
    )
  } else {
    Reflect.deleteProperty(Element.prototype, 'animate')
  }
}
