import { fakeTurnstile, requestTurnstileToken } from './turnstile'

/** Turnstile 凭证官方有效期约 5 分钟；预留边界，过期后由结果页重新验证。 */
const TOKEN_MAX_AGE_MS = 270_000

let prepared: { token: string; issuedAt: number } | null = null
let pending: Promise<void> | null = null
let backgroundAbort: AbortController | null = null

function hasFreshPreparedToken(): boolean {
  return prepared !== null && Date.now() - prepared.issuedAt < TOKEN_MAX_AGE_MS
}

function takePreparedToken(): string | null {
  if (!hasFreshPreparedToken()) {
    prepared = null
    return null
  }
  const token = prepared!.token
  prepared = null
  return token
}

/** 不可见宿主；真正的无控件行为来自 Cloudflare Widget 的 Invisible 模式。 */
function createInvisibleHost(): { host: HTMLElement; slot: HTMLElement } {
  const host = document.createElement('div')
  host.dataset.testid = 'turnstile-prewarm'
  host.setAttribute('aria-hidden', 'true')
  host.setAttribute('inert', '')
  host.style.cssText = [
    'position:fixed', 'left:-10000px', 'top:0', 'width:1px', 'height:1px',
    'overflow:hidden', 'opacity:0', 'pointer-events:none', 'z-index:-1',
  ].join(';')
  const slot = document.createElement('div')
  host.append(slot)
  document.body.append(host)
  return { host, slot }
}

function ensureBackgroundAttempt(): Promise<void> {
  if (pending) return pending
  if (hasFreshPreparedToken()) return Promise.resolve()
  prepared = null
  if (typeof document === 'undefined') return Promise.reject(new Error('INIT'))
  const controller = new AbortController()
  backgroundAbort = controller
  const { host, slot } = createInvisibleHost()
  const attempt = requestTurnstileToken(slot, controller.signal)
    .then((token) => {
      prepared = { token, issuedAt: Date.now() }
    })
    .finally(() => {
      host.remove()
      if (backgroundAbort === controller) backgroundAbort = null
      if (pending === attempt) pending = null
    })
  pending = attempt
  // 预验证由页面主动忽略失败；结果页仍可等待同一个任务并取得具体错误。
  void attempt.catch(() => {})
  return attempt
}

/** 离开提问页后在不可见宿主中启动验证；不发起 AI 请求，也不发送问题内容。 */
export function prewarmTurnstile(): void {
  if (fakeTurnstile || pending || hasFreshPreparedToken()) return
  void ensureBackgroundAttempt().catch(() => {
    // 后台失败不打断翻牌；进入结果页后会在新的不可见任务中重试。
  })
}

export function hasFreshTurnstileToken(): boolean {
  return fakeTurnstile || hasFreshPreparedToken()
}

function waitForPending(attempt: Promise<void>, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(new Error('ABORTED'))
  return new Promise<void>((resolve, reject) => {
    const cleanup = () => signal.removeEventListener('abort', abort)
    const abort = () => {
      cleanup()
      reject(new Error('ABORTED'))
    }
    const done = () => {
      cleanup()
      resolve()
    }
    const fail = (error: unknown) => {
      cleanup()
      reject(error)
    }
    signal.addEventListener('abort', abort, { once: true })
    void attempt.then(done, fail)
  })
}

/**
 * 单次消费后台凭证；未就绪时等待或启动同一个隐形流程。
 * 取消只停止当前调用方的等待，不销毁后台任务；SDK/组件错误原样交给结果页。
 */
export async function takeTurnstileToken(signal: AbortSignal): Promise<string> {
  if (fakeTurnstile) return 'ai-test'
  for (;;) {
    const cached = takePreparedToken()
    if (cached) return cached
    if (signal.aborted) throw new Error('ABORTED')
    const attempt = ensureBackgroundAttempt()
    await waitForPending(attempt, signal)
    const token = takePreparedToken()
    if (token) return token
  }
}

/** 仅用于测试隔离或页面销毁；不影响已取出的单次凭证。 */
export function resetTurnstilePrewarm(): void {
  prepared = null
  backgroundAbort?.abort()
  backgroundAbort = null
  pending = null
}
