import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import ResultView from '@/views/ResultView.vue'
import { COPY } from '@/content/copy'
import { dismissToast } from '@/components/ui/toast'
import { useReadingStore } from '@/stores/reading'
import { HARNESS_ROUTES, mountWebComponent } from '@/test/component/harness'
import { createCompletedSession } from '@/test/component/fixtures'
import {
  READING_AI_DISCLOSURE_VERSION,
  type ReadingResult,
  type ReadingSession,
} from '@/domain/tarot'
import type { AiReadingCacheRepository, AiReadingCacheValue } from '@/features/reading/ai-reading-cache'
import type { EnhancementEntryConfig } from '@/features/reading/enhancement-config'
import {
  AI_TEST_CONFIG,
  createControlledEnhancer,
  flushView,
} from '@/features/reading/enhancement-component-helpers'
import { createEnhancementResponse } from '@/features/reading/enhancement-test-fixtures'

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

function eligibleSession(): ReadingSession {
  return {
    ...createCompletedSession(),
    aiDisclosureVersion: READING_AI_DISCLOSURE_VERSION,
  }
}

async function mountResultView(
  session: ReadingSession | null = eligibleSession(),
  props: Record<string, unknown> = {},
) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [...HARNESS_ROUTES],
  })
  void router.push('/result')
  await router.isReady()
  const replace = vi.spyOn(router, 'replace').mockResolvedValue(undefined)
  const { wrapper, pinia } = await mountWebComponent(ResultView, {
    initialState: {
      reading: { session, recoveryStatus: 'idle', recoveryMessage: null },
    },
    router,
    props,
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

function expectRuleResult(wrapper: Awaited<ReturnType<typeof mountResultView>>['wrapper'], baseline: ReadingResult) {
  expect(wrapper.find('[data-testid="reading-result"]').exists()).toBe(true)
  expect(wrapper.find('[data-testid="result-source-badge"]').exists()).toBe(false)
  expect(wrapper.get('.result-summary').text()).toBe(baseline.summary)
  expect(wrapper.get('[data-block="synthesis"] .section-copy').text()).toBe(baseline.synthesis)
  expect(wrapper.findAll('[data-block]')).toHaveLength(7)
  for (const card of baseline.cards) {
    const rendered = wrapper.get(`[data-testid="result-card-${card.positionId}"]`)
    expect(rendered.get('.interpretation').text()).toBe(card.interpretation)
    expect(rendered.get('.card-asset-name').text()).toBe(card.cardName)
    expect(rendered.findAll('.keyword').map((item) => item.text())).toEqual(card.keywords)
  }
}

describe('ResultView · 逐局 AI 解读', () => {
  beforeEach(() => dismissToast())
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('未配置公开站点密钥时只展示基础解读，不加载 SDK 或请求模型', async () => {
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', '')
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const session = eligibleSession()
    const { wrapper } = await mountResultView(session, { aiConfig: AI_TEST_CONFIG, aiCache: new MemoryAiCache() })
    await wrapper.get('[data-testid="ai-start"]').trigger('click')
    await flushView()
    expect(fetch).not.toHaveBeenCalled()
    expect(document.querySelector('script[src*="challenges.cloudflare.com"]')).toBeNull()
    expect(wrapper.get('[data-testid="ai-error"]').text()).toContain(COPY.ai.errors.verification)
    expectRuleResult(wrapper, session.result!)
  })

  it('Cloudflare 验证脚本加载失败时只展示规则版，不提交解读请求', async () => {
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', 'public-key')
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const cache = new MemoryAiCache()
    const { wrapper } = await mountResultView(eligibleSession(), { aiConfig: AI_TEST_CONFIG, aiCache: cache })
    await wrapper.get('[data-testid="ai-start"]').trigger('click')
    await flushView()
    expect(fetch).not.toHaveBeenCalled()
    expect(cache.value).toMatchObject({ status: 'failed' })
    expect(wrapper.find('[data-testid="ai-error"]').exists()).toBe(true)
    expect(document.querySelector('script[src*="challenges.cloudflare.com"]')).toBeNull()
    wrapper.unmount()
  })

  it('只在主动请求后验证，过期或被拒绝时重新申请凭证，离开时销毁组件', async () => {
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', 'public-key')
    type Callbacks = { callback: (token: string) => void; 'expired-callback': () => void }
    const render = vi.fn<(_: HTMLElement, options: Callbacks) => string>(() => 'widget')
    const remove = vi.fn()
    vi.stubGlobal('turnstile', { render, remove })
    const fetch = vi.fn(async () => ({ status: 403, text: async () => '{"code":"FORBIDDEN"}' }))
    vi.stubGlobal('fetch', fetch)
    const cache = new MemoryAiCache()
    const { wrapper } = await mountResultView(eligibleSession(), { aiConfig: AI_TEST_CONFIG, aiCache: cache })
    expect(render).not.toHaveBeenCalled()
    expect(cache.saves).toBe(0)
    const start = wrapper.get('[data-testid="ai-start"]')
    await Promise.all([start.trigger('click'), start.trigger('click')])
    await flushView()
    expect(render).toHaveBeenCalledTimes(1)
    expect(render.mock.calls[0]![1]).toMatchObject({
      sitekey: 'public-key', action: 'ai_interpretation', appearance: 'interaction-only',
    })
    render.mock.calls[0]![1]['expired-callback']()
    await flushView()
    expect(fetch).not.toHaveBeenCalled()
    expect(remove).toHaveBeenCalledWith('widget')
    await wrapper.get('[data-testid="ai-retry"]').trigger('click')
    await flushView()
    render.mock.calls[1]![1].callback('one-time-token')
    await flushView()
    expect(fetch).toHaveBeenCalledWith('/api/v1/interpretations', expect.objectContaining({
      headers: expect.objectContaining({ 'X-Turnstile-Token': 'one-time-token' }),
    }))
    expect(cache.value).toEqual({ status: 'failed', code: 'FORBIDDEN' })
    await wrapper.get('[data-testid="ai-retry"]').trigger('click')
    await flushView()
    wrapper.unmount()
    render.mock.calls[2]![1].callback('too-late')
    await flushView()
    expect(remove).toHaveBeenCalledTimes(3)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it.each([undefined, 1] as const)('未勾选或旧牌局（版本 %s）零请求，只展示规则版并说明未发送', async (version) => {
    const session = version ? { ...createCompletedSession(), aiDisclosureVersion: version } : createCompletedSession()
    const controlled = createControlledEnhancer()
    const { wrapper } = await mountResultView(session, {
      enhancer: controlled.enhancer,
      aiConfig: AI_TEST_CONFIG,
      aiCache: new MemoryAiCache(),
    })
    await flushView()

    expect(controlled.enhance).not.toHaveBeenCalled()
    expect(wrapper.get('[data-testid="ai-skipped"]').text()).toBe(COPY.ai.skippedNote)
    expect(wrapper.find('[data-testid="ai-start"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="ai-confirm"]').exists()).toBe(false)
    expectRuleResult(wrapper, session.result!)
  })

  it('无需点击确认或填写表单即自动请求；加载时规则正文可读并只发一次', async () => {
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
    expect(wrapper.find('[data-testid="reading-result"]').exists()).toBe(true)
    expect(wrapper.text()).toContain(session.result!.summary)
    expect(wrapper.find('[data-testid="result-source-badge"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="result-clear"]').exists()).toBe(true)
    expect(cache.value).toEqual({ status: 'pending' })

    await flushView()
    expect(controlled.enhance).toHaveBeenCalledTimes(1)
    const call = controlled.latest()
    expect(call.request.question.text).toBe(session.question.text)
    call.resolve(createEnhancementResponse(call.request))
    await flushView()

    expect(wrapper.get('[data-testid="ai-ready"]').text()).toContain(COPY.ai.badge)
    expect(wrapper.get('[data-testid="result-source-badge"]').text()).toBe(COPY.ai.badge)
    expect(wrapper.get('.result-summary').text()).not.toBe(session.result!.summary)
    expect(wrapper.findAll('[data-block]')).toHaveLength(7)
    for (const card of session.result!.cards) {
      const rendered = wrapper.get(`[data-testid="result-card-${card.positionId}"]`)
      expect(rendered.get('.card-asset-name').text()).toBe(card.cardName)
      expect(rendered.findAll('.keyword').map((item) => item.text())).toEqual(card.keywords)
    }
    expect(cache.saves).toBe(2)
    expect(cache.value?.status).toBe('ready')
    expect(wrapper.find('[data-testid="ai-retry"]').exists()).toBe(false)
  })

  it('技术失败不暴露原始错误，只展示固定说明并回退到完整规则版；不会自动重试', async () => {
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
    expectRuleResult(wrapper, session.result!)
    expect(controlled.enhance).toHaveBeenCalledTimes(1)
  })

  it.each(['NETWORK_ERROR', 'CLIENT_TIMEOUT', 'RATE_LIMITED', 'INVALID_OUTPUT', 'UPSTREAM_ERROR'])('失败码 %s 都回到规则版', async (code) => {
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
    expectRuleResult(wrapper, session.result!)
  })

  it('刷新后同局命中本地 AI 缓存：零新请求并直接展示增强版', async () => {
    const cache = new MemoryAiCache()
    const first = createControlledEnhancer()
    const mounted = await mountResultView(eligibleSession(), {
      enhancer: first.enhancer,
      aiConfig: AI_TEST_CONFIG,
      aiCache: cache,
    })
    first.latest().resolve(createEnhancementResponse(first.latest().request))
    await flushView()
    expect(cache.value?.status).toBe('ready')
    mounted.wrapper.unmount()

    const second = createControlledEnhancer()
    const refreshed = await mountResultView(mounted.session, {
      enhancer: second.enhancer,
      aiConfig: AI_TEST_CONFIG,
      aiCache: cache,
    })
    expect(second.enhance).not.toHaveBeenCalled()
    expect(refreshed.wrapper.find('[data-testid="result-source-badge"]').exists()).toBe(true)
    expect(refreshed.wrapper.find('[data-testid="reading-result"]').exists()).toBe(true)
  })

  it.each(['pending', 'failed'])('%s 状态刷新不重发；仅显式重试一次，成功后不再出现重试', async (status) => {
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
    expectRuleResult(wrapper, first.session!.result!)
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

  it('清局会中止请求；清局失败时仍保留规则版与当前状态', async () => {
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
    await flushView()
    expect(call.signal.aborted).toBe(true)
    expect(mounted.readingStore.currentSession).toBeNull()
    call.resolve(createEnhancementResponse(call.request))
    await flushView()
    expect(mounted.wrapper.find('[data-testid="result-source-badge"]').exists()).toBe(false)
  })

  it('服务端安全阻断隐藏所有正常解读；清局失败也不能露出规则版', async () => {
    const session = eligibleSession()
    const controlled = createControlledEnhancer()
    const mounted = await mountResultView(session, {
      enhancer: controlled.enhancer,
      aiConfig: AI_TEST_CONFIG,
      aiCache: new MemoryAiCache(),
    })
    controlled.latest().reject({ code: 'QUESTION_BLOCKED', category: 'high-risk' })
    await flushView()

    expect(mounted.wrapper.find('[data-testid="reading-result"]').exists()).toBe(false)
    expect(mounted.wrapper.text()).toContain(COPY.safety.highRisk)
    expect(mounted.wrapper.text()).not.toContain(session.result!.summary)
    expect(mounted.wrapper.find('[data-testid="result-restart"]').exists()).toBe(true)
    expect(mounted.wrapper.find('[data-testid="result-clear"]').exists()).toBe(true)

    mounted.readingStore.clearActiveSession = vi.fn(() => {
      throw new Error('storage blocked')
    })
    await mounted.wrapper.get('[data-testid="result-clear"]').trigger('click')
    await flushView()
    expect(mounted.wrapper.find('[data-testid="reading-result"]').exists()).toBe(false)
    expect(mounted.wrapper.text()).toContain(COPY.safety.highRisk)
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
    expect(mounted.wrapper.find('[data-testid="reading-result"]').exists()).toBe(true)
    expect(mounted.wrapper.find('[data-testid="result-source-badge"]').exists()).toBe(false)
    expect(mounted.wrapper.get('[data-testid="result-question"]').text()).toBe(
      secondSession.question.text,
    )
    controlled.latest().resolve(createEnhancementResponse(controlled.latest().request))
    await flushView()
    expect(mounted.wrapper.get('[data-testid="result-question"]').text()).toBe(secondSession.question.text)
    expect(mounted.wrapper.find('[data-testid="result-source-badge"]').exists()).toBe(true)
  })

  it('关闭配置或旧局仍遵守已缓存的安全阻断，零请求、无重试', async () => {
    const cache = new MemoryAiCache()
    cache.value = { status: 'blocked', category: 'crisis' }
    const controlled = createControlledEnhancer()
    for (const aiConfig of [null, AI_TEST_CONFIG]) {
      const session = aiConfig ? createCompletedSession() : eligibleSession()
      const { wrapper } = await mountResultView(session, { aiConfig, aiCache: cache, enhancer: controlled.enhancer })
      expect(wrapper.find('[data-testid="result-ai-blocked"]').exists()).toBe(true)
      expect(wrapper.find('[data-testid="reading-result"]').exists()).toBe(false)
      expect(wrapper.find('[data-testid="ai-retry"]').exists()).toBe(false)
      expect(controlled.enhance).not.toHaveBeenCalled()
      wrapper.unmount()
    }
  })

  it('配置未启用时零请求，直接展示规则版', async () => {
    const controlled = createControlledEnhancer()
    const session = eligibleSession()
    const { wrapper } = await mountResultView(session, {
      enhancer: controlled.enhancer,
      aiConfig: null as EnhancementEntryConfig | null,
      aiCache: new MemoryAiCache(),
    })
    await flushView()
    expect(controlled.enhance).not.toHaveBeenCalled()
    expect(wrapper.get('[data-testid="ai-disabled"]').text()).toBe(COPY.ai.disabledNote)
    expectRuleResult(wrapper, session.result!)
  })
})
