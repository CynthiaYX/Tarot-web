// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  hasFreshTurnstileToken,
  prewarmTurnstile,
  resetTurnstilePrewarm,
  takeTurnstileToken,
} from './turnstile-prewarm'

interface RenderOptions {
  sitekey: string
  action: string
  appearance: string
  execution: string
  theme: string
  language: string
  retry: string
  callback(token: string): void
  'expired-callback'(): void
  'timeout-callback'(): void
  'error-callback'(code?: string): boolean
}

const SITE_KEY = 'test-site-key'
const START_AT = new Date('2026-12-25T00:00:00.000Z').getTime()

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

function host(): HTMLElement | null {
  return document.querySelector('[data-testid="turnstile-prewarm"]')
}

function setupTurnstile() {
  let sequence = 0
  const render = vi.fn<(container: HTMLElement, options: RenderOptions) => string>(
    () => `widget-${++sequence}`,
  )
  const remove = vi.fn<(id: string) => void>()
  vi.stubGlobal('turnstile', { render, remove })
  return { render, remove }
}

describe('Turnstile 全程不可见的后台验证', () => {
  beforeEach(() => {
    resetTurnstilePrewarm()
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', SITE_KEY)
    document.body.innerHTML = ''
  })

  afterEach(async () => {
    resetTurnstilePrewarm()
    await flush()
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
  })

  it('后台在无文本、不可交互的隐藏宿主中渲染一次，凭证只可消费一次', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const { render, remove } = setupTurnstile()

    prewarmTurnstile()
    prewarmTurnstile()
    prewarmTurnstile()
    await flush()

    expect(render).toHaveBeenCalledTimes(1)
    const [container, options] = render.mock.calls[0]!
    expect(container.closest('[data-testid="turnstile-prewarm"]')).toBe(host())
    expect(host()!.textContent).toBe('')
    expect(host()!.getAttribute('role')).toBeNull()
    expect(host()!.getAttribute('aria-hidden')).toBe('true')
    expect(host()!.hasAttribute('inert')).toBe(true)
    expect(host()!.style.opacity).toBe('0')
    expect(host()!.style.left).not.toBe('')
    expect(host()!.style.pointerEvents).toBe('none')
    expect(options).toMatchObject({
      sitekey: SITE_KEY,
      action: 'ai_interpretation',
      appearance: 'always',
      execution: 'render',
    })
    expect(hasFreshTurnstileToken()).toBe(false)

    options.callback('background-token')
    await flush()

    expect(host()).toBeNull()
    expect(remove).toHaveBeenCalledWith('widget-1')
    expect(hasFreshTurnstileToken()).toBe(true)
    expect(fetch).not.toHaveBeenCalled()

    await expect(takeTurnstileToken(new AbortController().signal)).resolves.toBe('background-token')
    expect(hasFreshTurnstileToken()).toBe(false)
    expect(render).toHaveBeenCalledTimes(1)
    const again = takeTurnstileToken(new AbortController().signal)
    await flush()
    expect(render).toHaveBeenCalledTimes(2)
    expect(host()!.getAttribute('aria-hidden')).toBe('true')
    expect(host()!.textContent).toBe('')
    render.mock.calls[1]![1].callback('second-token')
    await expect(again).resolves.toBe('second-token')
    expect(hasFreshTurnstileToken()).toBe(false)
  })

  it('后台验证进行时进入结果页等待同一任务，不重复渲染', async () => {
    const { render, remove } = setupTurnstile()
    prewarmTurnstile()
    const taking = takeTurnstileToken(new AbortController().signal)
    await flush()
    expect(render).toHaveBeenCalledTimes(1)

    render.mock.calls[0]![1].callback('background-token')
    await expect(taking).resolves.toBe('background-token')
    await flush()
    expect(remove).toHaveBeenCalledWith('widget-1')
    expect(render).toHaveBeenCalledTimes(1)
    expect(host()).toBeNull()
    expect(hasFreshTurnstileToken()).toBe(false)
  })

  it('并发消费只发放一个凭证，未取得凭证的调用方只会在后台重新验证', async () => {
    const { render } = setupTurnstile()
    prewarmTurnstile()
    const first = takeTurnstileToken(new AbortController().signal)
    const second = takeTurnstileToken(new AbortController().signal)
    await flush()
    render.mock.calls[0]![1].callback('one-token')
    await expect(first).resolves.toBe('one-token')
    await flush()
    expect(render).toHaveBeenCalledTimes(2)
    expect(host()!.textContent).toBe('')
    render.mock.calls[1]![1].callback('two-token')
    await expect(second).resolves.toBe('two-token')
    await flush()
    expect(host()).toBeNull()
  })

  it('后台凭证超过有效期后作废，取凭证只在新的隐藏宿主中重验', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(START_AT)
    const { render } = setupTurnstile()
    prewarmTurnstile()
    await flush()
    render.mock.calls[0]![1].callback('stale-token')
    await flush()
    expect(hasFreshTurnstileToken()).toBe(true)

    vi.setSystemTime(START_AT + 269_999)
    expect(hasFreshTurnstileToken()).toBe(true)

    vi.setSystemTime(START_AT + 270_000)
    expect(hasFreshTurnstileToken()).toBe(false)

    const taking = takeTurnstileToken(new AbortController().signal)
    await flush()
    expect(render).toHaveBeenCalledTimes(2)
    expect(render.mock.calls[1]![0]).toBe(host()!.querySelector('div'))
    expect(host()!.getAttribute('aria-hidden')).toBe('true')
    render.mock.calls[1]![1].callback('fresh-token')
    await expect(taking).resolves.toBe('fresh-token')
    expect(hasFreshTurnstileToken()).toBe(false)
  })

  it('过期凭证作废后可重新预热', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(START_AT)
    const { render } = setupTurnstile()
    prewarmTurnstile()
    await flush()
    render.mock.calls[0]![1].callback('old-token')
    await flush()
    expect(render).toHaveBeenCalledTimes(1)

    prewarmTurnstile()
    await flush()
    expect(render).toHaveBeenCalledTimes(1)

    vi.setSystemTime(START_AT + 300_000)
    expect(hasFreshTurnstileToken()).toBe(false)
    prewarmTurnstile()
    await flush()
    expect(render).toHaveBeenCalledTimes(2)
    expect(host()).not.toBeNull()
    render.mock.calls[1]![1].callback('new-token')
    await flush()
    expect(host()).toBeNull()
    await expect(takeTurnstileToken(new AbortController().signal)).resolves.toBe('new-token')
  })

  it('后台组件报错后清理宿主且不留凭证，进入结果页重试也只走隐藏宿主', async () => {
    const { render, remove } = setupTurnstile()
    prewarmTurnstile()
    await flush()
    expect(host()).not.toBeNull()

    expect(render.mock.calls[0]![1]['error-callback']('300001')).toBe(true)
    await flush()

    expect(host()).toBeNull()
    expect(remove).toHaveBeenCalledWith('widget-1')
    expect(hasFreshTurnstileToken()).toBe(false)

    const taking = takeTurnstileToken(new AbortController().signal)
    await flush()
    expect(render).toHaveBeenCalledTimes(2)
    expect(render.mock.calls[1]![0]).toBe(host()!.querySelector('div'))
    expect(host()!.textContent).toBe('')
    render.mock.calls[1]![1].callback('background-retry-token')
    await expect(taking).resolves.toBe('background-retry-token')
  })

  it('结果页收到组件错误时只收到错误，不尝试创建可见回退控件', async () => {
    const { render } = setupTurnstile()
    render.mockImplementationOnce((container, options) => {
      queueMicrotask(() => options['error-callback']('300001'))
      return 'failing-widget'
    })
    const taking = takeTurnstileToken(new AbortController().signal)
    await expect(taking).rejects.toThrow('300001')
    await flush()
    expect(render).toHaveBeenCalledTimes(1)
    expect(render.mock.calls[0]![0].closest('[data-testid="turnstile-prewarm"]')?.getAttribute('aria-hidden')).toBe('true')
    expect(host()).toBeNull()
  })

  it('abort 只取消当前等待，不销毁后台验证；随后完成的凭证仍可被消费', async () => {
    const { render } = setupTurnstile()
    prewarmTurnstile()
    const controller = new AbortController()
    const taking = takeTurnstileToken(controller.signal)
    await flush()
    controller.abort()
    await expect(taking).rejects.toThrow('ABORTED')
    expect(render).toHaveBeenCalledTimes(1)
    expect(host()).not.toBeNull()

    render.mock.calls[0]![1].callback('background-token')
    await flush()
    expect(host()).toBeNull()
    expect(hasFreshTurnstileToken()).toBe(true)
    await expect(takeTurnstileToken(new AbortController().signal)).resolves.toBe('background-token')
    expect(render).toHaveBeenCalledTimes(1)
  })

  it('resetTurnstilePrewarm 中止后台验证并移除宿主，之后重新开始隐藏验证', async () => {
    const { render, remove } = setupTurnstile()
    prewarmTurnstile()
    await flush()
    expect(host()).not.toBeNull()
    expect(render).toHaveBeenCalledTimes(1)
    expect(remove).not.toHaveBeenCalled()

    resetTurnstilePrewarm()
    await flush()

    expect(host()).toBeNull()
    expect(hasFreshTurnstileToken()).toBe(false)
    expect(remove).toHaveBeenCalledWith('widget-1')

    const taking = takeTurnstileToken(new AbortController().signal)
    await flush()
    expect(render).toHaveBeenCalledTimes(2)
    expect(render.mock.calls[1]![0].closest('[data-testid="turnstile-prewarm"]')?.getAttribute('aria-hidden')).toBe('true')
    render.mock.calls[1]![1].callback('background-token')
    await expect(taking).resolves.toBe('background-token')
  })

  it('已中止的信号直接拒绝，不渲染也不创建宿主', async () => {
    const { render } = setupTurnstile()
    const controller = new AbortController()
    controller.abort()
    await expect(takeTurnstileToken(controller.signal)).rejects.toThrow('ABORTED')
    await flush()
    expect(render).not.toHaveBeenCalled()
    expect(host()).toBeNull()
  })

  it('缺少公开站点密钥时不预热也不留存凭证，取凭证报初始化失败且不留下宿主', async () => {
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', '   ')
    const { render } = setupTurnstile()
    prewarmTurnstile()
    await flush()
    expect(render).not.toHaveBeenCalled()
    expect(host()).toBeNull()
    expect(hasFreshTurnstileToken()).toBe(false)
    await expect(takeTurnstileToken(new AbortController().signal)).rejects.toThrow('INIT')
    await flush()
    expect(host()).toBeNull()
  })
})
