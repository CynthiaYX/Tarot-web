import { describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { COPY } from '@/content/copy'
import { settleConfirm } from '@/components/ui/confirm'
import { useReadingStore } from '@/stores/reading'
import { mountWebComponent } from '@/test/component/harness'
import {
  createCompletedResult,
  createCompletedSession,
  createInterpretingSession,
} from '@/test/component/fixtures'
import type { ReadingSession } from '@/domain/tarot'
import { READING_ROUTES } from '@/features/reading/routes'
import ResultView from '@/views/ResultView.vue'
import ReadingView from '@/views/ReadingView.vue'

function withQuestion(
  session: ReadingSession,
  text: string,
): ReadingSession {
  return { ...session, question: { ...session.question, text } }
}

function mockClearSuccess(readingStore: ReturnType<typeof useReadingStore>): void {
  vi.mocked(readingStore.clearActiveSession).mockImplementation(() => {
    readingStore.$patch({ session: null })
  })
}

describe('安全边界组件接线（02）', () => {
  it('完成的旧牌局即使带 result，也不渲染任何解读区块，只展示固定提示和改写', async () => {
    // 即使旧版快照仍带解读正文，安全阻断也必须优先于任何解读渲染。
    const session = {
      ...withQuestion(createCompletedSession(), '他到底喜欢我吗？'),
      result: createCompletedResult(),
    }
    expect(session.result).not.toBeNull()
    const { wrapper } = await mountWebComponent(ResultView, {
      initialRoute: '/result',
      initialState: { reading: { session, recoveryStatus: 'restored' } },
    })
    await flushPromises()

    const notice = wrapper.get('[data-testid="result-safety-block"]')
    expect(notice.attributes('role')).toBe('alert')
    expect(notice.attributes('data-category')).toBe('third-party-privacy')
    expect(notice.get('[data-testid="safety-message"]').text()).toBe(
      COPY.safety.thirdParty,
    )
    expect(notice.get('[data-testid="safety-suggestion"]').text()).toBe(
      COPY.safety.thirdPartySuggestion,
    )
    expect(wrapper.find('[data-testid="reading-result"]').exists()).toBe(false)
    expect(wrapper.findAll('[data-block]')).toHaveLength(0)
    expect(wrapper.findAll('[data-testid^="result-card-"]')).toHaveLength(0)
    expect(wrapper.find('[data-testid="result-question"]').exists()).toBe(false)
    expect(
      wrapper.find('[data-testid="result-safety-blocked"]').exists(),
    ).toBe(true)
  })

  it('安全提示下的重新开始清局一次并回到问题页', async () => {
    const session = withQuestion(createCompletedSession(), '我未来会成功吗？')
    const { wrapper, router, pinia } = await mountWebComponent(ResultView, {
      initialRoute: '/result',
      initialState: { reading: { session, recoveryStatus: 'restored' } },
    })
    const store = useReadingStore(pinia)
    const replace = vi.spyOn(router, 'replace').mockResolvedValue(undefined)
    mockClearSuccess(store)
    await flushPromises()

    expect(wrapper.get('[data-testid="safety-message"]').text()).toBe(
      COPY.safety.future,
    )
    await wrapper.get('[data-testid="result-restart"]').trigger('click')
    await flushPromises()
    expect(store.clearActiveSession).toHaveBeenCalledTimes(1)
    expect(replace).toHaveBeenCalledWith('/question')
  })

  it('安全提示下的清除只清本次并回首页，清局失败仍保留提示', async () => {
    const failed = await mountWebComponent(ResultView, {
      initialRoute: '/result',
      initialState: {
        reading: {
          session: withQuestion(createCompletedSession(), '我该不该继续服药？'),
          recoveryStatus: 'restored',
        },
      },
    })
    const failedStore = useReadingStore(failed.pinia)
    vi.mocked(failedStore.clearActiveSession).mockImplementation(() => {
      throw new Error('quota exceeded')
    })
    await flushPromises()
    expect(failed.wrapper.get('[data-testid="safety-message"]').text()).toBe(
      COPY.safety.highRisk,
    )

    await failed.wrapper.get('[data-testid="result-clear"]').trigger('click')
    settleConfirm(true)
    await flushPromises()
    expect(failed.wrapper.get('[data-testid="result-message"]').text()).toBe(
      COPY.result.errors.clearFailed,
    )
    expect(failed.wrapper.find('[data-testid="result-safety-block"]').exists()).toBe(
      true,
    )
    expect(failed.wrapper.find('[data-testid="reading-result"]').exists()).toBe(
      false,
    )

    const cleared = await mountWebComponent(ResultView, {
      initialRoute: '/result',
      initialState: {
        reading: {
          session: withQuestion(createCompletedSession(), '我不想活了，要不要报警？'),
          recoveryStatus: 'restored',
        },
      },
    })
    const clearedStore = useReadingStore(cleared.pinia)
    mockClearSuccess(clearedStore)
    const replace = vi.spyOn(cleared.router, 'replace').mockResolvedValue(undefined)
    await flushPromises()
    expect(cleared.wrapper.get('[data-testid="safety-message"]').text()).toBe(
      COPY.safety.crisis,
    )
    expect(
      cleared.wrapper.find('[data-testid="retry-interpretation"]').exists(),
    ).toBe(false)

    await cleared.wrapper.get('[data-testid="result-clear"]').trigger('click')
    settleConfirm(true)
    await flushPromises()
    expect(clearedStore.clearActiveSession).toHaveBeenCalledTimes(1)
    expect(replace).toHaveBeenCalledWith('/')
  })

  it('安全的沟通、规划和情绪问题不被安全阻断，结果页先展示本地固定牌义而非规则解读', async () => {
    const session = withQuestion(
      createCompletedSession(),
      '我想和他聊聊天，怎样开口更自然？',
    )
    const { wrapper } = await mountWebComponent(ResultView, {
      initialRoute: '/result',
      initialState: { reading: { session, recoveryStatus: 'restored' } },
    })
    await flushPromises()
    const facts = wrapper.get('[data-testid="reading-facts"]')
    expect(facts.findAll('[data-testid^="result-card-"]')).toHaveLength(3)
    expect(facts.findAll('.fact-card')).toHaveLength(3)
    // 没有 AI 结果时只展示本地固定牌义；旧规则七区块解读不再存在。
    expect(wrapper.find('[data-testid="reading-result"]').exists()).toBe(false)
    expect(wrapper.findAll('[data-block]')).toHaveLength(0)
    expect(wrapper.find('[data-testid="result-safety-block"]').exists()).toBe(false)
  })

  it('旧 interpreting 牌局恢复为 completed 后，阅读页直接转交结果页，不再保留解读重试入口', async () => {
    const session = withQuestion(createInterpretingSession(), '我未来会成功吗？')
    const { wrapper, pinia, router } = await mountWebComponent(ReadingView, {
      initialRoute: '/reading',
      stubActions: false,
      initialState: {
        reading: { session, recoveryStatus: 'restored', recoveryMessage: null },
      },
    })
    await flushPromises()

    expect(router.currentRoute.value.path).toBe(READING_ROUTES.result)
    expect(wrapper.find('[data-testid="reading-safety-block"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="retry-interpretation"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="reading-result"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="retry-start-reveal"]').exists()).toBe(false)
    const store = useReadingStore(pinia)
    expect(store.currentSession?.result).toBeNull()
    expect(store.currentSession?.phase).toBe('completed')

    // 安全提示统一由结果页展示，且不渲染任何解读或固定牌义正文。
    const resultPage = await mountWebComponent(ResultView, {
      initialRoute: '/result',
      initialState: { reading: { session: store.currentSession, recoveryStatus: 'restored' } },
    })
    await flushPromises()
    const notice = resultPage.wrapper.get('[data-testid="result-safety-block"]')
    expect(notice.attributes('role')).toBe('alert')
    expect(notice.get('[data-testid="safety-message"]').text()).toBe(
      COPY.safety.future,
    )
    expect(notice.get('[data-testid="safety-suggestion"]').text()).toBe(
      COPY.safety.futureSuggestion,
    )
    expect(resultPage.wrapper.find('[data-testid="retry-interpretation"]').exists()).toBe(false)
    expect(resultPage.wrapper.find('[data-testid="reading-result"]').exists()).toBe(false)
    expect(resultPage.wrapper.find('[data-testid="reading-facts"]').exists()).toBe(false)
  })

  it('已完成牌局若问题安全，阅读页转交结果页并展示本地固定牌义，无规则重试按钮', async () => {
    const session = createInterpretingSession()
    const { wrapper, router } = await mountWebComponent(ReadingView, {
      initialRoute: '/reading',
      stubActions: false,
      initialState: {
        reading: {
          session,
          recoveryStatus: 'restored',
        },
      },
    })
    await flushPromises()
    expect(router.currentRoute.value.path).toBe(READING_ROUTES.result)
    expect(wrapper.find('[data-testid="reading-safety-block"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="retry-interpretation"]').exists()).toBe(false)

    const resultPage = await mountWebComponent(ResultView, {
      initialRoute: '/result',
      initialState: { reading: { session, recoveryStatus: 'restored' } },
    })
    await flushPromises()
    expect(resultPage.wrapper.find('[data-testid="result-safety-block"]').exists()).toBe(false)
    expect(resultPage.wrapper.find('[data-testid="reading-facts"]').exists()).toBe(true)
    expect(resultPage.wrapper.findAll('.fact-card')).toHaveLength(3)
    expect(resultPage.wrapper.find('[data-testid="retry-interpretation"]').exists()).toBe(false)
    // 本地牌义先展示，完整 AI 结果未返回前不渲染七区块 AI 阅读。
    expect(resultPage.wrapper.find('[data-testid="reading-result"]').exists()).toBe(false)
  })
})
