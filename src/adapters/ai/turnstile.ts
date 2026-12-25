interface Turnstile {
  render(container: HTMLElement, options: {
    sitekey: string
    action: string
    appearance: 'always'
    execution: 'render'
    theme: 'dark'
    language: 'zh-cn'
    retry: 'never'
    callback(token: string): void
    'expired-callback'(): void
    'timeout-callback'(): void
    'error-callback'(code?: string): boolean
  }): string
  remove(id: string): void
}

export const fakeTurnstile = import.meta.env.MODE === 'ai-test' &&
  import.meta.env.VITE_TURNSTILE_FAKE === 'true'

let loading: Promise<Turnstile> | undefined

function loadSdk(): Promise<Turnstile> {
  const sdk = () => (window as Window & { turnstile?: Turnstile }).turnstile
  const existing = sdk()
  if (existing) return Promise.resolve(existing)
  if (loading) return loading
  loading = new Promise<Turnstile>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
    script.async = true
    const timeout = window.setTimeout(fail, 12_000)
    function fail() {
      window.clearTimeout(timeout)
      script.onload = script.onerror = null
      script.remove()
      loading = undefined
      reject(new Error('SDK'))
    }
    script.onerror = fail
    script.onload = () => {
      const api = sdk()
      if (!api) return fail()
      window.clearTimeout(timeout)
      resolve(api)
    }
    document.head.append(script)
  })
  return loading
}

/** 每次请求创建新组件；仅复用 SDK，不缓存凭证。 */
export function requestTurnstileToken(container: HTMLElement | null, signal: AbortSignal): Promise<string> {
  const sitekey = import.meta.env.VITE_TURNSTILE_SITE_KEY?.trim()
  if (!sitekey || !container || signal.aborted) return Promise.reject(new Error('INIT'))

  let widget: { api: Turnstile; id: string } | undefined
  let timeout: number
  let cancel: () => void
  let finished = false
  return new Promise<string>((resolve, reject) => {
    cancel = () => reject(new Error('EXPIRED'))
    signal.addEventListener('abort', cancel, { once: true })
    timeout = window.setTimeout(cancel, 120_000)
    void loadSdk().then((api) => {
      if (finished || signal.aborted) return
      const id = api.render(container, {
        sitekey, action: 'ai_interpretation', appearance: 'always', execution: 'render',
        theme: 'dark', language: 'zh-cn', retry: 'never',
        callback: resolve,
        'expired-callback': cancel,
        'timeout-callback': cancel,
        'error-callback': (code) => {
          reject(new Error(code && /^\d{6}$/.test(code) ? code : 'WIDGET'))
          return true
        },
      })
      widget = { api, id }
    }).catch((error: unknown) => reject(new Error(error instanceof Error && error.message === 'SDK' ? 'SDK' : 'RENDER')))
  }).finally(() => {
    finished = true
    signal.removeEventListener('abort', cancel)
    window.clearTimeout(timeout)
    if (widget) {
      try { widget.api.remove(widget.id) } catch { /* 容器卸载时可能已被移除。 */ }
    }
  })
}
