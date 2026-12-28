import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import ResultView from '@/views/ResultView.vue'
import { dismissToast } from '@/components/ui/toast'
import { HARNESS_ROUTES, mountWebComponent } from '@/test/component/harness'
import { createCompletedSession } from '@/test/component/fixtures'
import {
  READING_AI_DISCLOSURE_VERSION,
  type ReadingSession,
} from '@/domain/tarot'
import {
  type AiReadingCacheRepository,
  type AiReadingCacheValue,
} from '@/features/reading/ai-reading-cache'
import { AI_TEST_CONFIG, createControlledEnhancer, flushView } from '@/features/reading/enhancement-component-helpers'
import { createEnhancementResponse } from '@/features/reading/enhancement-test-fixtures'
import { createProductRuntime, setProductRuntimeForTests, type ProductRuntimeController } from '@/features/product/runtime'
import { MemoryProductStore } from '@/features/product/memory-store'

class MemoryAiCache implements AiReadingCacheRepository {
  value: AiReadingCacheValue | null = null
  load(): AiReadingCacheValue | null { return this.value }
  save(_session: ReadingSession, value: AiReadingCacheValue): void { this.value = value }
  clear(): void { this.value = null }
}

function eligibleSession(): ReadingSession {
  return { ...createCompletedSession(), aiDisclosureVersion: READING_AI_DISCLOSURE_VERSION }
}

function makeRuntime(flags: { analyticsEnabled: boolean; feedbackEnabled: boolean }) {
  const analyticsCalls: Record<string, unknown>[] = []
  const feedbackCalls: { path: string; body: Record<string, unknown> }[] = []
  const runtime = createProductRuntime({
    flags,
    consentStorage: null,
    store: new MemoryProductStore(),
    attachListeners: false,
    analyticsTransport: {
      async send(_path, body) {
        analyticsCalls.push(body as unknown as Record<string, unknown>)
        return { status: 204 }
      },
    },
    feedbackTransport: {
      async send(path, body) {
        feedbackCalls.push({ path, body: body as Record<string, unknown> })
        return { status: 204 }
      },
    },
  })
  return { runtime, analyticsCalls, feedbackCalls }
}

function eventNames(calls: Record<string, unknown>[]): string[] {
  return calls.flatMap((call) =>
    ((call.events as { name?: string }[] | undefined) ?? []).map((event) => event.name ?? ''),
  )
}

async function settle(runtime: ProductRuntimeController): Promise<void> {
  await flushView()
  await runtime.analytics?.flush()
  await flushView()
}

async function mountResult(
  session: ReadingSession,
  props: Record<string, unknown>,
) {
  const router = createRouter({ history: createMemoryHistory(), routes: [...HARNESS_ROUTES] })
  void router.push('/result')
  await router.isReady()
  const cache = new MemoryAiCache()
  const { wrapper } = await mountWebComponent(ResultView, {
    initialState: { reading: { session, recoveryStatus: 'idle', recoveryMessage: null } },
    router,
    props: { aiConfig: AI_TEST_CONFIG, aiCache: cache, ...props },
    stubActions: true,
  })
  return { wrapper, cache }
}

const disposers: (() => void)[] = []
beforeEach(() => dismissToast())
afterEach(() => {
  setProductRuntimeForTests(null)
  while (disposers.length > 0) disposers.pop()?.()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('ResultView 产品统计与评价接线', () => {
  it('只有完整 AI 正文就绪才展示评价并记录 ai_result_shown；加载中不展示', async () => {
    const { runtime, analyticsCalls, feedbackCalls } = makeRuntime({ analyticsEnabled: true, feedbackEnabled: true })
    runtime.consent.decide('granted')
    await flushView()
    setProductRuntimeForTests(runtime)
    disposers.push(() => runtime.dispose())
    const session = eligibleSession()
    runtime.sessionConfirmed(session.sessionId, true)
    runtime.syncSession(session)
    const controlled = createControlledEnhancer()
    const { wrapper } = await mountResult(session, { enhancer: controlled.enhancer })
    await settle(runtime)

    expect(wrapper.find('[data-testid="reading-result"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="reading-feedback"]').exists()).toBe(false)
    expect(eventNames(analyticsCalls)).toContain('reading_completed')
    expect(eventNames(analyticsCalls)).not.toContain('ai_result_shown')

    const call = controlled.latest()
    call.resolve(createEnhancementResponse(call.request))
    await settle(runtime)

    expect(wrapper.find('[data-testid="reading-result"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="reading-feedback"]').exists()).toBe(true)
    expect(eventNames(analyticsCalls)).toContain('ai_result_shown')
    expect(wrapper.find('[data-testid="product-consent-prompt"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="product-privacy-toggle"]').exists()).toBe(true)

    await wrapper.get('[data-testid="feedback-rating-helpful"]').trigger('click')
    await flushView()
    expect(feedbackCalls).toHaveLength(1)
    expect(wrapper.find('[data-testid="feedback-thanks"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('技术失败计入 ai_technical_failure，安全验证失败与中断不计入', async () => {
    for (const [code, expected] of [['UPSTREAM_ERROR', true], ['FORBIDDEN', false], ['INTERRUPTED', false]] as const) {
      const { runtime, analyticsCalls } = makeRuntime({ analyticsEnabled: true, feedbackEnabled: false })
      runtime.consent.decide('granted')
      await flushView()
      setProductRuntimeForTests(runtime)
      const session = eligibleSession()
      runtime.sessionConfirmed(session.sessionId, true)
      runtime.syncSession(session)
      const controlled = createControlledEnhancer()
      const { wrapper } = await mountResult(session, { enhancer: controlled.enhancer })
      await settle(runtime)
      controlled.latest().reject({ code, message: 'x' })
      await settle(runtime)
      expect(wrapper.find('[data-testid="reading-feedback"]').exists()).toBe(false)
      expect(eventNames(analyticsCalls).includes('ai_technical_failure')).toBe(expected)
      wrapper.unmount()
      setProductRuntimeForTests(null)
      runtime.dispose()
    }
  })

  it('仅开启反馈时无需统计同意即可评价；规则版结果不出现评价', async () => {
    const { runtime, feedbackCalls, analyticsCalls } = makeRuntime({ analyticsEnabled: false, feedbackEnabled: true })
    setProductRuntimeForTests(runtime)
    disposers.push(() => runtime.dispose())
    const session = eligibleSession()
    const controlled = createControlledEnhancer()
    const { wrapper } = await mountResult(session, { enhancer: controlled.enhancer })
    await flushView()
    const call = controlled.latest()
    call.resolve(createEnhancementResponse(call.request))
    await flushView()
    expect(runtime.consent.choice.value).toBeNull()
    expect(wrapper.find('[data-testid="product-consent-prompt"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="product-privacy-toggle"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="reading-feedback"]').exists()).toBe(true)
    await wrapper.get('[data-testid="feedback-rating-partly_helpful"]').trigger('click')
    await flushView()
    expect(feedbackCalls).toHaveLength(1)
    expect(analyticsCalls).toHaveLength(0)
    wrapper.unmount()

    // 无 AI 授权的新局：不自动请求也不展示评价
    const ruleSession = createCompletedSession()
    const second = await mountResult(ruleSession, {})
    await flushView()
    expect(second.wrapper.find('[data-testid="reading-result"]').exists()).toBe(false)
    expect(second.wrapper.find('[data-testid="reading-feedback"]').exists()).toBe(false)
    second.wrapper.unmount()
  })
})
