import { afterEach, describe, expect, it } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { settleConfirm } from '@/components/ui/confirm'
import QuestionView from '@/views/QuestionView.vue'
import { mountWebComponent } from '@/test/component/harness'
import { AI_TEST_CONFIG } from '@/features/reading/enhancement-component-helpers'
import { createProductRuntime, setProductRuntimeForTests } from '@/features/product/runtime'
import { MemoryProductStore } from '@/features/product/memory-store'
import { TAROT_ENGINE_VERSION, type ReadingSession } from '@/domain/tarot'
import { TAROT_SCHEMA_VERSION, TAROT_CONTENT_VERSION } from '@/content/tarot'

function oldSession(): ReadingSession {
  return {
    sessionId: 'old-session',
    schemaVersion: TAROT_SCHEMA_VERSION,
    contentVersion: TAROT_CONTENT_VERSION,
    engineVersion: TAROT_ENGINE_VERSION,
    phase: 'selecting',
    question: { text: '旧的问题是什么？' },
    spreadId: 'situation-obstacle-advice',
    deckOrder: [],
    cutIndex: null,
    drawnCards: [],
    revealedPositionIds: [],
    result: null,
    createdAt: '2026-08-27T00:00:00.000Z',
    updatedAt: '2026-08-27T00:00:00.000Z',
  }
}

afterEach(() => {
  setProductRuntimeForTests(null)
})

describe('QuestionView 产品统计接线', () => {
  it('进入提问页记录一次 question_opened；提交新局确认新局并清理旧局轨迹', async () => {
    const calls: Record<string, unknown>[] = []
    const runtime = createProductRuntime({
      flags: { analyticsEnabled: true, feedbackEnabled: false },
      consentStorage: null,
      store: new MemoryProductStore(),
      attachListeners: false,
      analyticsTransport: {
        async send(_path, body) {
          calls.push(body as unknown as Record<string, unknown>)
          return { status: 204 }
        },
      },
    })
    runtime.consent.decide('granted')
    await flushPromises()
    setProductRuntimeForTests(runtime)
    runtime.sessionConfirmed('old-session', false)
    await runtime.analytics?.flush()
    await flushPromises()
    calls.length = 0

    const { wrapper } = await mountWebComponent(QuestionView, {
      initialRoute: '/question',
      initialState: { reading: { session: oldSession() } },
      props: { aiConfig: AI_TEST_CONFIG },
    })
    await flushPromises()
    await runtime.analytics?.flush()
    await flushPromises()
    const namesAfterMount = calls.flatMap((call) =>
      ((call.events as { name?: string }[] | undefined) ?? []).map((event) => event.name ?? ''),
    )
    expect(namesAfterMount.filter((name) => name === 'question_opened')).toHaveLength(1)

    await wrapper.get('[data-testid="question-example-relationship-1"]').trigger('click')
    await wrapper.get('form').trigger('submit')
    settleConfirm(true)
    await flushPromises()
    await runtime.analytics?.flush()
    await flushPromises()
    const allNames = calls.flatMap((call) =>
      ((call.events as { name?: string }[] | undefined) ?? []).map((event) => event.name ?? ''),
    )
    expect(allNames.filter((name) => name === 'question_opened')).toHaveLength(1)
    expect(allNames.filter((name) => name === 'question_confirmed')).toHaveLength(1)
    // 本次访问已由旧局确认过新局，同一访问不重复计 visit_confirmed_new_session。
    expect(allNames).not.toContain('visit_confirmed_new_session')
    // ai_selected 属于完成里程碑，新局此时尚未完成，不应提前发出。
    expect(allNames).not.toContain('ai_selected')
    wrapper.unmount()
    runtime.dispose()
  })
})
