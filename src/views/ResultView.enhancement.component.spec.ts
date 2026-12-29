import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import ResultView from '@/views/ResultView.vue'
import { COPY } from '@/content/copy'
import { TAROT_CARD_DEFINITIONS, TAROT_DISCLAIMER } from '@/content/tarot'
import { dismissToast } from '@/components/ui/toast'
import { settleConfirm } from '@/components/ui/confirm'
import { useReadingStore } from '@/stores/reading'
import { HARNESS_ROUTES, mountWebComponent } from '@/test/component/harness'
import { SITE_LINKS_KEY } from '@/site/links'
import { createCompletedSession } from '@/test/component/fixtures'
import {
  READING_AI_DISCLOSURE_VERSION,
  type ReadingResult,
  type ReadingSession,
} from '@/domain/tarot'
import {
  AI_READING_CACHE_KEY,
  LocalAiReadingCacheRepository,
  type AiReadingCacheRepository,
  type AiReadingCacheValue,
} from '@/features/reading/ai-reading-cache'
import type { SyncStoragePort } from '@/adapters/storage/active-session'
import type { EnhancementEntryConfig } from '@/features/reading/enhancement-config'
import {
  AI_TEST_CONFIG,
  createControlledEnhancer,
  flushView,
} from '@/features/reading/enhancement-component-helpers'
import {
  ENHANCEMENT_TEST_PATCH,
  createEnhancementResponse,
} from '@/features/reading/enhancement-test-fixtures'

class MemoryAiCache implements AiReadingCacheRepository {
  sessionId?: string
  value: AiReadingCacheValue | null = null
  saves = 0
  loads = 0

  load(session: ReadingSession): AiReadingCacheValue | null {
    this.loads += 1
    if (this.sessionId && this.sessionId !== session.sessionId) return null
    return this.value
  }

  save(session: ReadingSession, value: AiReadingCacheValue): void {
    this.sessionId = session.sessionId
    this.saves += 1
    this.value = value
  }

  clear(): void {
    this.value = null
  }
}

class MemoryStorage implements SyncStoragePort {
  readonly values = new Map<string, unknown>()

  getStorageSync<T = unknown>(key: string): T {
    return this.values.get(key) as T
  }

  setStorageSync(key: string, value: unknown): void {
    this.values.set(key, value)
  }

  removeStorageSync(key: string): void {
    this.values.delete(key)
  }
}

function eligibleSession(): ReadingSession {
  return {
    ...createCompletedSession(),
    aiDisclosureVersion: READING_AI_DISCLOSURE_VERSION,
  }
}

async function mountResultView(
  session: ReadingSession | null = eligibleSession(),
  props: Record<string, unknown> = {},
  stubActions = true,
) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [...HARNESS_ROUTES],
  })
  void router.push('/result')
  await router.isReady()
  const replace = vi.spyOn(router, 'replace').mockResolvedValue(undefined)
  const { wrapper, pinia } = await mountWebComponent(ResultView, {
    global: {
      provide: {
        [SITE_LINKS_KEY]: {
          byCard: Object.fromEntries((session?.drawnCards ?? []).map(({ cardId }) => [cardId, `/cards/${cardId}/`])),
        },
      },
    },
    initialState: {
      reading: { session, recoveryStatus: 'idle', recoveryMessage: null },
    },
    router,
    props,
    stubActions,
  })
  return {
    wrapper,
    router,
    replace,
    pinia,
    readingStore: useReadingStore(pinia),
    session,
  }
}

type ResultWrapper = Awaited<ReturnType<typeof mountResultView>>['wrapper']

/** 未进入 ready 时只展示本地牌面与固定牌义，没有规则版正文兜底。 */
function expectLocalFacts(wrapper: ResultWrapper, session: ReadingSession) {
  expect(wrapper.find('[data-testid="reading-facts"]').exists()).toBe(true)
  expect(wrapper.find('[data-testid="reading-result"]').exists()).toBe(false)
  expect(wrapper.text()).not.toContain(ENHANCEMENT_TEST_PATCH.summary)
  expect(wrapper.get('[data-testid="result-question"]').text()).toBe(session.question.text)
  expect(wrapper.findAll('[data-testid^="result-card-"]')).toHaveLength(3)
  for (const drawn of session.drawnCards) {
    const definition = TAROT_CARD_DEFINITIONS.find((card) => card.id === drawn.cardId)!
    const rendered = wrapper.get(`[data-testid="result-card-${drawn.positionId}"]`)
    expect(rendered.get('.fact-name').text()).toContain(definition.name)
    expect(rendered.get('.fact-meaning').text().length).toBeGreaterThan(0)
  }
}

/** AI ready 后展示完整 AI 文本 + 固定牌名/关键词/免责声明，source 为 ai。 */
function expectAiResult(
  wrapper: ResultWrapper,
  session: ReadingSession,
  cache: MemoryAiCache,
) {
  expect(wrapper.find('[data-testid="reading-result"]').exists()).toBe(true)
  expect(wrapper.find('[data-testid="reading-facts"]').exists()).toBe(false)
  expect(wrapper.find('[data-testid="AI-placeholder"]').exists()).toBe(false)
  expect(wrapper.find('[data-testid="ai-ready"]').exists()).toBe(false)
  expect(wrapper.find('[data-testid="result-source-badge"]').exists()).toBe(false)
  expect(wrapper.findAll('[data-block]')).toHaveLength(8)
  expect(wrapper.get('.result-summary').text()).toBe(ENHANCEMENT_TEST_PATCH.summary)
  expect(wrapper.get('[data-block="synthesis"] .section-copy').text()).toBe(
    ENHANCEMENT_TEST_PATCH.synthesis,
  )
  expect(wrapper.get('[data-block="progress"] .section-copy').text()).toBe(
    ENHANCEMENT_TEST_PATCH.progressSignal,
  )
  for (const drawn of session.drawnCards) {
    const definition = TAROT_CARD_DEFINITIONS.find((card) => card.id === drawn.cardId)!
    const rendered = wrapper.get(`[data-testid="result-card-${drawn.positionId}"]`)
    expect(rendered.get('.interpretation').text()).toBe(
      ENHANCEMENT_TEST_PATCH.interpretations[drawn.positionId as 'situation' | 'obstacle' | 'advice'],
    )
    expect(rendered.get('.card-asset-name').text()).toBe(definition.name)
    expect(rendered.findAll('.keyword').map((item) => item.text())).toEqual(definition.keywords)
  }
  expect(cache.value?.status).toBe('ready')
  if (cache.value?.status === 'ready') {
    const result: ReadingResult = cache.value.result
    expect(result.source).toBe('ai')
    expect(result.disclaimer).toBe(TAROT_DISCLAIMER)
    expect(result.cards.map((card) => card.cardName)).toEqual(
      session.drawnCards.map((drawn) => TAROT_CARD_DEFINITIONS.find((card) => card.id === drawn.cardId)!.name),
    )
  }
}

describe('ResultView · 逐局 AI 解读', () => {
  beforeEach(() => dismissToast())
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('进入结果页自动请求一次：加载时只有本地牌面与固定牌义，ready 后展示完整 AI 文本', async () => {
    const session = eligibleSession()
    const cache = new MemoryAiCache()
    const controlled = createControlledEnhancer()
    const { wrapper } = await mountResultView(session, {
      enhancer: controlled.enhancer,
      aiConfig: AI_TEST_CONFIG,
      aiCache: cache,
    })

    expect(controlled.enhance).toHaveBeenCalledTimes(1)
    expect(wrapper.find('[data-testid="ai-start"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="ai-confirm"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="ai-loading"]').text()).toContain(COPY.ai.loading)
    expectLocalFacts(wrapper, session)
    expect(wrapper.find('[data-testid="result-clear"]').exists()).toBe(true)
    expect(cache.value).toEqual({ status: 'pending' })
    expect(cache.saves).toBe(1)

    await flushView()
    expect(controlled.enhance).toHaveBeenCalledTimes(1)
    const call = controlled.latest()
    expect(call.request.question.text).toBe(session.question.text)
    call.resolve(createEnhancementResponse(call.request))
    await flushView()

    expectAiResult(wrapper, session, cache)
    expect(cache.saves).toBe(2)
    expect(wrapper.find('[data-testid="ai-retry"]').exists()).toBe(false)
  })

  it('未配置公开站点密钥时只展示本地牌面与固定牌义，不加载 SDK 或请求模型', async () => {
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', '')
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const session = eligibleSession()
    const cache = new MemoryAiCache()
    const { wrapper } = await mountResultView(session, { aiConfig: AI_TEST_CONFIG, aiCache: cache })
    await flushView()
    expect(fetch).not.toHaveBeenCalled()
    expect(document.querySelector('script[src*="challenges.cloudflare.com"]')).toBeNull()
    expect(wrapper.get('[data-testid="ai-error-message"]').text()).toContain(COPY.ai.errors.verification)
    expectLocalFacts(wrapper, session)
    expect(cache.value).toMatchObject({ status: 'failed', code: 'FORBIDDEN' })
  })

  it('安全验证渲染失败时只展示本地牌面与固定牌义，不提交解读请求', async () => {
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', 'public-key')
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const render = vi.fn(() => {
      throw new Error('render failed')
    })
    vi.stubGlobal('turnstile', { render, remove: vi.fn() })
    const session = eligibleSession()
    const cache = new MemoryAiCache()
    const { wrapper } = await mountResultView(session, { aiConfig: AI_TEST_CONFIG, aiCache: cache })
    await flushView()
    expect(fetch).not.toHaveBeenCalled()
    expect(render).toHaveBeenCalledTimes(1)
    expect(cache.value).toMatchObject({ status: 'failed', code: 'FORBIDDEN' })
    expect(wrapper.find('[data-testid="ai-error"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="ai-error-message"]').text()).toContain(COPY.ai.errors.verification)
    expectLocalFacts(wrapper, session)
  })

  it('自动请求过期或被拒绝时重新申请凭证，离开时中止并销毁组件', async () => {
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', 'public-key')
    type Callbacks = { callback: (token: string) => void; 'expired-callback': () => void }
    const render = vi.fn<(_: HTMLElement, options: Callbacks) => string>(() => 'widget')
    const remove = vi.fn()
    vi.stubGlobal('turnstile', { render, remove })
    const fetch = vi.fn(async () => ({ status: 403, text: async () => '{"code":"FORBIDDEN"}' }))
    vi.stubGlobal('fetch', fetch)
    const cache = new MemoryAiCache()
    const { wrapper } = await mountResultView(eligibleSession(), { aiConfig: AI_TEST_CONFIG, aiCache: cache })
    await flushView()
    expect(render).toHaveBeenCalledTimes(1)
    expect(cache.value).toEqual({ status: 'pending' })
    expect(render.mock.calls[0]![1]).toMatchObject({
      sitekey: 'public-key', action: 'ai_interpretation', appearance: 'always', execution: 'render',
    })
    const loading = wrapper.get('[data-testid="ai-loading"]')
    expect(loading.text()).toContain(COPY.ai.loading)
    expect(loading.text()).not.toContain('验证')
    expect(render.mock.calls[0]![0].closest('[data-testid="turnstile-prewarm"]')?.getAttribute('aria-hidden')).toBe('true')

    render.mock.calls[0]![1]['expired-callback']()
    await flushView()
    expect(fetch).not.toHaveBeenCalled()
    expect(remove).toHaveBeenCalledWith('widget')
    expect(cache.value).toEqual({ status: 'failed', code: 'FORBIDDEN' })
    expect(wrapper.find('[data-testid="ai-retry"]').exists()).toBe(true)

    await wrapper.get('[data-testid="ai-retry"]').trigger('click')
    await flushView()
    expect(render).toHaveBeenCalledTimes(2)
    render.mock.calls[1]![1].callback('one-time-token')
    await flushView()
    expect(fetch).toHaveBeenCalledWith('/api/v1/interpretations', expect.objectContaining({
      headers: expect.objectContaining({ 'X-Turnstile-Token': 'one-time-token' }),
    }))
    expect(cache.value).toEqual({ status: 'failed', code: 'FORBIDDEN' })

    await wrapper.get('[data-testid="ai-retry"]').trigger('click')
    await flushView()
    expect(render).toHaveBeenCalledTimes(3)
    wrapper.unmount()
    await flushView()
    render.mock.calls[2]![1].callback('too-late')
    await flushView()
    expect(remove).toHaveBeenCalledTimes(3)
    expect(fetch).toHaveBeenCalledTimes(1)
    // 卸载中止后保持 pending：刷新时按中断提示处理，不会自动重发。
    expect(cache.value).toEqual({ status: 'pending' })
  })

  it.each([undefined, 1, 2] as const)('旧授权或未授权（版本 %s）零请求，仅展示本地牌面与固定牌义', async (version) => {
    const base = createCompletedSession()
    const session = version ? { ...base, aiDisclosureVersion: version } : base
    const controlled = createControlledEnhancer()
    const cache = new MemoryAiCache()
    const { wrapper } = await mountResultView(session, {
      enhancer: controlled.enhancer,
      aiConfig: AI_TEST_CONFIG,
      aiCache: cache,
    })
    await flushView()

    expect(controlled.enhance).not.toHaveBeenCalled()
    expect(cache.loads).toBe(1)
    expect(cache.saves).toBe(0)
    expect(cache.value).toBeNull()
    expect(wrapper.get('[data-testid="ai-skipped"]').text()).toBe(COPY.ai.skippedNote)
    expect(wrapper.find('[data-testid="ai-start"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="ai-confirm"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="ai-retry"]').exists()).toBe(false)
    expect(session.result).toBeNull()
    expectLocalFacts(wrapper, session)
  })

  it('只有旧版本 3 可主动重新授权：先勾选再点击，持久化新版授权并仅发一次', async () => {
    const cache = new MemoryAiCache()
    cache.value = { status: 'failed', code: 'INTERRUPTED' }
    const controlled = createControlledEnhancer()
    const session = { ...createCompletedSession(), aiDisclosureVersion: 3 as const }
    const { wrapper, readingStore } = await mountResultView(session, {
      enhancer: controlled.enhancer, aiConfig: AI_TEST_CONFIG, aiCache: cache,
    }, false)
    const save = vi.fn()
    readingStore.configureDependencies({ repository: { save, load: () => session, clear: vi.fn() }, aiCache: cache })
    const checkbox = wrapper.get('[data-testid="ai-consent"]')
    expect((checkbox.element as HTMLInputElement).checked).toBe(false)
    const button = wrapper.get('[data-testid="ai-reauthorize"]')
    expect(button.attributes('disabled')).toBeDefined()
    await checkbox.setValue(true)
    expect(controlled.enhance).not.toHaveBeenCalled()
    await button.trigger('click')
    await flushView()
    expect(save).toHaveBeenCalledWith({ ...session, aiDisclosureVersion: 4 })
    expect(controlled.enhance).toHaveBeenCalledTimes(1)
    expect(cache.value).toEqual({ status: 'pending' })
    expect(wrapper.find('[data-testid="ai-reauthorize"]').exists()).toBe(false)
    controlled.latest().resolve(createEnhancementResponse(controlled.latest().request))
    await flushView()
    expectAiResult(wrapper, session, cache)
  })

  it('技术失败不暴露原始错误，只展示固定说明与本地牌面，不回退到规则版且不会自动重试', async () => {
    const session = eligibleSession()
    const controlled = createControlledEnhancer()
    const { wrapper } = await mountResultView(session, {
      enhancer: controlled.enhancer,
      aiConfig: AI_TEST_CONFIG,
      aiCache: new MemoryAiCache(),
    })
    controlled.latest().reject(Object.assign(new Error('upstream stack: secret-provider-body'), {
      code: 'NETWORK_ERROR',
    }))
    await flushView()

    expect(wrapper.get('[data-testid="ai-error"]').text()).toContain(COPY.ai.errorTitle)
    expect(wrapper.get('[data-testid="ai-error-message"]').text()).toBe(COPY.ai.errors.network)
    expect(wrapper.text()).not.toContain('secret-provider-body')
    expect(wrapper.get('button[data-testid="ai-retry"]').text()).toBe(COPY.ai.retry)
    expectLocalFacts(wrapper, session)
    expect(controlled.enhance).toHaveBeenCalledTimes(1)
  })

  it.each(['NETWORK_ERROR', 'CLIENT_TIMEOUT', 'RATE_LIMITED', 'INVALID_OUTPUT', 'UPSTREAM_ERROR'])('失败码 %s 都只保留本地牌面与固定牌义', async (code) => {
    const session = eligibleSession()
    const controlled = createControlledEnhancer()
    const { wrapper } = await mountResultView(session, {
      enhancer: controlled.enhancer,
      aiConfig: AI_TEST_CONFIG,
      aiCache: new MemoryAiCache(),
    })
    controlled.latest().reject({ code })
    await flushView()
    expect(wrapper.find('[data-testid="ai-error"]').exists()).toBe(true)
    expectLocalFacts(wrapper, session)
  })

  it('刷新后同局命中本地 AI 缓存：零新请求并直接展示增强版', async () => {
    const cache = new MemoryAiCache()
    const first = createControlledEnhancer()
    const mounted = await mountResultView(eligibleSession(), {
      enhancer: first.enhancer,
      aiConfig: AI_TEST_CONFIG,
      aiCache: cache,
    })
    const related = '[data-testid="result-related"] a'
    const paths = mounted.wrapper.findAll(related).map(link => link.attributes('href'))
    expect(paths).toHaveLength(3)
    first.latest().resolve(createEnhancementResponse(first.latest().request))
    await flushView()
    expect(cache.value?.status).toBe('ready')
    expect(mounted.wrapper.findAll(related).map(link => link.attributes('href'))).toEqual(paths)
    mounted.wrapper.unmount()

    const second = createControlledEnhancer()
    const refreshed = await mountResultView(mounted.session, {
      enhancer: second.enhancer,
      aiConfig: AI_TEST_CONFIG,
      aiCache: cache,
    })
    expect(second.enhance).not.toHaveBeenCalled()
    expect(refreshed.wrapper.findAll(related).map(link => link.attributes('href'))).toEqual(paths)
    expect(refreshed.wrapper.find('[data-testid="ai-ready"]').exists()).toBe(false)
    expect(refreshed.wrapper.find('[data-testid="result-source-badge"]').exists()).toBe(false)
    expect(refreshed.wrapper.get('.result-summary').text()).toBe(ENHANCEMENT_TEST_PATCH.summary)
  })

  it('旧版缓存 key（v2）不会被复用，重新解析为无缓存并请求一次', async () => {
    const storage = new MemoryStorage()
    const session = eligibleSession()
    storage.values.set('tarot.ai-reading-cache.v2', JSON.stringify({
      version: 2,
      sessionId: session.sessionId,
      basisKey: 'facts-v2-old',
      status: 'ready',
      result: { ...createCompletedSession(), source: 'rules', summary: '旧规则版正文' },
    }))
    const cache = new LocalAiReadingCacheRepository(storage)
    const controlled = createControlledEnhancer()
    const { wrapper } = await mountResultView(session, {
      enhancer: controlled.enhancer,
      aiConfig: AI_TEST_CONFIG,
      aiCache: cache,
    })
    expect(controlled.enhance).toHaveBeenCalledTimes(1)
    expect(wrapper.text()).not.toContain('旧规则版正文')
    expectLocalFacts(wrapper, session)
    controlled.latest().resolve(createEnhancementResponse(controlled.latest().request))
    await flushView()
    expect(wrapper.get('.result-summary').text()).toBe(ENHANCEMENT_TEST_PATCH.summary)
    expect(JSON.parse(storage.values.get(AI_READING_CACHE_KEY) as string)).toMatchObject({
      version: 5,
      status: 'ready',
      result: { source: 'ai' },
    })
    const basisKey = (JSON.parse(storage.values.get(AI_READING_CACHE_KEY) as string) as { basisKey: string }).basisKey
    expect(basisKey).toMatch(/^facts-v5-/)
  })

  it('当前版本缓存内容无效（如旧规则结果）时视为中断，不自动重发也不回退规则版', async () => {
    const storage = new MemoryStorage()
    const session = eligibleSession()
    storage.values.set(AI_READING_CACHE_KEY, JSON.stringify({
      version: 4,
      sessionId: session.sessionId,
      basisKey: 'facts-v5-stale',
      status: 'ready',
      result: { source: 'rules', summary: '旧规则版正文' },
    }))
    const cache = new LocalAiReadingCacheRepository(storage)
    const controlled = createControlledEnhancer()
    const { wrapper } = await mountResultView(session, {
      enhancer: controlled.enhancer,
      aiConfig: AI_TEST_CONFIG,
      aiCache: cache,
    })
    await flushView()
    expect(controlled.enhance).not.toHaveBeenCalled()
    expect(wrapper.get('[data-testid="ai-error-message"]').text()).toBe(COPY.ai.errors.interrupted)
    expect(wrapper.text()).not.toContain('旧规则版正文')
    expectLocalFacts(wrapper, session)
  })

  it.each(['pending', 'failed'])('%s 状态刷新不重发；仅显式重试一次，成功后展示 AI 版', async (status) => {
    const cache = new MemoryAiCache()
    const controlled = createControlledEnhancer()
    const props = { enhancer: controlled.enhancer, aiConfig: AI_TEST_CONFIG, aiCache: cache }
    const first = await mountResultView(eligibleSession(), props)
    if (status === 'failed') {
      controlled.latest().reject({ code: 'CLIENT_TIMEOUT' })
      await flushView()
    }
    expect(cache.value?.status).toBe(status)
    first.wrapper.unmount()
    const { wrapper } = await mountResultView(first.session, props)
    expect(controlled.enhance).toHaveBeenCalledTimes(1)
    expectLocalFacts(wrapper, first.session!)
    expect(wrapper.get('[data-testid="ai-error-message"]').text()).toBe(
      status === 'failed' ? COPY.ai.errors.timeout : COPY.ai.errors.interrupted,
    )
    const retry = wrapper.get('[data-testid="ai-retry"]')
    await Promise.all([retry.trigger('click'), retry.trigger('click')])
    expect(controlled.enhance).toHaveBeenCalledTimes(2)
    expect(cache.value?.status).toBe('pending')
    controlled.latest().resolve(createEnhancementResponse(controlled.latest().request))
    await flushView()
    expect(wrapper.find('[data-testid="ai-retry"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="ai-ready"]').exists()).toBe(false)
    expect(wrapper.get('.result-summary').text()).toBe(ENHANCEMENT_TEST_PATCH.summary)
    expect(cache.value?.status).toBe('ready')
  })

  it('卸载立即中止在途请求；迟到结果不覆盖防重标记', async () => {
    const cache = new MemoryAiCache()
    const controlled = createControlledEnhancer()
    const { wrapper } = await mountResultView(eligibleSession(), {
      enhancer: controlled.enhancer,
      aiConfig: AI_TEST_CONFIG,
      aiCache: cache,
    })
    const call = controlled.latest()
    wrapper.unmount()
    expect(call.signal.aborted).toBe(true)
    call.resolve(createEnhancementResponse(call.request))
    await flushView()
    expect(cache.saves).toBe(1)
    expect(cache.value).toEqual({ status: 'pending' })
  })

  it('清局会中止请求；清局失败时仍保留本地牌面、固定牌义与当前状态', async () => {
    const session = eligibleSession()
    const controlled = createControlledEnhancer()
    const mounted = await mountResultView(session, {
      enhancer: controlled.enhancer,
      aiConfig: AI_TEST_CONFIG,
      aiCache: new MemoryAiCache(),
    })
    const call = controlled.latest()
    mounted.readingStore.clearActiveSession = vi.fn(() => {
      throw new Error('storage blocked')
    })
    await mounted.wrapper.get('[data-testid="result-clear"]').trigger('click')
    settleConfirm(true)
    await flushView()
    expect(call.signal.aborted).toBe(false)
    expect(mounted.wrapper.find('[data-testid="result-message"]').text()).toBe(COPY.result.errors.clearFailed)
    expect(mounted.wrapper.find('[data-testid="ai-loading"]').exists()).toBe(true)
    expectLocalFacts(mounted.wrapper, session)

    call.resolve(createEnhancementResponse(call.request))
    await flushView()
    expect(mounted.wrapper.get('.result-summary').text()).toBe(ENHANCEMENT_TEST_PATCH.summary)

    mounted.readingStore.clearActiveSession = vi.fn(() => {
      mounted.readingStore.$patch({ session: null })
    })
    await mounted.wrapper.get('[data-testid="result-clear"]').trigger('click')
    settleConfirm(true)
    await flushView()
    expect(mounted.readingStore.currentSession).toBeNull()
    expect(mounted.wrapper.find('[data-testid="reading-result"]').exists()).toBe(false)
  })

  it('清局成功会中止在途请求', async () => {
    const session = eligibleSession()
    const controlled = createControlledEnhancer()
    const mounted = await mountResultView(session, {
      enhancer: controlled.enhancer,
      aiConfig: AI_TEST_CONFIG,
      aiCache: new MemoryAiCache(),
    })
    const call = controlled.latest()
    mounted.readingStore.clearActiveSession = vi.fn(() => {
      mounted.readingStore.$patch({ session: null })
    })
    await mounted.wrapper.get('[data-testid="result-clear"]').trigger('click')
    settleConfirm(true)
    await flushView()
    expect(call.signal.aborted).toBe(true)
    expect(mounted.readingStore.currentSession).toBeNull()
    call.resolve(createEnhancementResponse(call.request))
    await flushView()
    expect(mounted.wrapper.find('[data-testid="reading-result"]').exists()).toBe(false)
  })

  it('服务端安全阻断隐藏所有正常解读、本地牌面与重试入口', async () => {
    const session = eligibleSession()
    const controlled = createControlledEnhancer()
    const { wrapper } = await mountResultView(session, {
      enhancer: controlled.enhancer,
      aiConfig: AI_TEST_CONFIG,
      aiCache: new MemoryAiCache(),
    })
    controlled.latest().reject({ code: 'QUESTION_BLOCKED', category: 'high-risk' })
    await flushView()

    expect(wrapper.find('[data-testid="result-ai-blocked"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="result-safety-block"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="result-ai-blocked-note"]').text()).toBe(COPY.ai.blockedNote)
    expect(wrapper.find('[data-testid="reading-result"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="reading-facts"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="ai-retry"]').exists()).toBe(false)
    expect(wrapper.text()).toContain(COPY.safety.highRisk)
    expect(wrapper.text()).not.toContain(ENHANCEMENT_TEST_PATCH.summary)
    expect(controlled.enhance).toHaveBeenCalledTimes(1)
  })

  it('新牌局替换基准时旧响应被中止，新牌局独立自动发起请求', async () => {
    const firstSession = eligibleSession()
    const secondSession = {
      ...eligibleSession(),
      sessionId: 'next-session',
    }
    const controlled = createControlledEnhancer()
    const mounted = await mountResultView(firstSession, {
      enhancer: controlled.enhancer,
      aiConfig: AI_TEST_CONFIG,
      aiCache: new MemoryAiCache(),
    })
    const firstCall = controlled.latest()
    mounted.readingStore.session = secondSession
    await nextTick()
    await flushView()
    expect(firstCall.signal.aborted).toBe(true)
    expect(controlled.enhance).toHaveBeenCalledTimes(2)
    expect(controlled.latest().request.question.text).toBe(secondSession.question.text)

    firstCall.resolve(createEnhancementResponse(firstCall.request))
    await flushView()
    expect(mounted.wrapper.find('[data-testid="ai-loading"]').exists()).toBe(true)
    expect(mounted.wrapper.find('[data-testid="reading-result"]').exists()).toBe(false)
    expect(mounted.wrapper.find('[data-testid="reading-facts"]').exists()).toBe(true)
    expect(mounted.wrapper.get('[data-testid="result-question"]').text()).toBe(
      secondSession.question.text,
    )
    controlled.latest().resolve(createEnhancementResponse(controlled.latest().request))
    await flushView()
    expect(mounted.wrapper.get('[data-testid="result-question"]').text()).toBe(secondSession.question.text)
    expect(mounted.wrapper.find('[data-testid="ai-ready"]').exists()).toBe(false)
    expect(mounted.wrapper.get('.result-summary').text()).toBe(ENHANCEMENT_TEST_PATCH.summary)
  })

  it.each([AI_TEST_CONFIG, null])('旧授权牌局仍遵守已缓存的安全阻断，零请求、无重试（配置 %j）', async aiConfig => {
    const cache = new MemoryAiCache()
    cache.value = { status: 'blocked', category: 'crisis' }
    const controlled = createControlledEnhancer()
    const session = { ...createCompletedSession(), aiDisclosureVersion: 3 as const }
    const { wrapper } = await mountResultView(session, {
      aiConfig,
      aiCache: cache,
      enhancer: controlled.enhancer,
    })
    expect(wrapper.find('[data-testid="result-ai-blocked"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="result-related"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="ai-reauthorize"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="result-ai-blocked"]').text()).toContain(COPY.ai.blockedNote)
    expect(wrapper.find('[data-testid="reading-result"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="reading-facts"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="ai-retry"]').exists()).toBe(false)
    expect(controlled.enhance).not.toHaveBeenCalled()
  })

  it('配置未启用时零请求，只展示本地牌面与固定牌义', async () => {
    const controlled = createControlledEnhancer()
    const cache = new MemoryAiCache()
    const session = eligibleSession()
    const { wrapper } = await mountResultView(session, {
      enhancer: controlled.enhancer,
      aiConfig: null as EnhancementEntryConfig | null,
      aiCache: cache,
    })
    await flushView()
    expect(controlled.enhance).not.toHaveBeenCalled()
    expect(cache.loads).toBe(1)
    expect(wrapper.get('[data-testid="ai-disabled"]').text()).toBe(COPY.ai.disabledNote)
    expectLocalFacts(wrapper, session)
  })
})
