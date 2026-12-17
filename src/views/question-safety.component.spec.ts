import { describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { COPY } from '@/content/copy'
import { useReadingStore } from '@/stores/reading'
import { mountWebComponent } from '@/test/component/harness'
import {
  createCompletedSession,
  createInterpretingSession,
} from '@/test/component/fixtures'
import type { ReadingSession } from '@/domain/tarot'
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
    const session = withQuestion(createCompletedSession(), '他到底喜欢我吗？')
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
    await flushPromises()
    expect(clearedStore.clearActiveSession).toHaveBeenCalledTimes(1)
    expect(replace).toHaveBeenCalledWith('/')
  })

  it('安全的沟通、规划和情绪问题仍正常显示原七区块结果', async () => {
    const session = withQuestion(
      createCompletedSession(),
      '我想和他聊聊天，怎样开口更自然？',
    )
    const { wrapper } = await mountWebComponent(ResultView, {
      initialRoute: '/result',
      initialState: { reading: { session, recoveryStatus: 'restored' } },
    })
    await flushPromises()
    expect(wrapper.find('[data-testid="reading-result"]').exists()).toBe(true)
    expect(wrapper.findAll('[data-block]')).toHaveLength(7)
    expect(wrapper.find('[data-testid="result-safety-block"]').exists()).toBe(false)
  })

  it('恢复在生成解读阶段的旧牌局只展示固定提示，不重试解读也不创建解读结果', async () => {
    const session = withQuestion(createInterpretingSession(), '我未来会成功吗？')
    const { wrapper, pinia } = await mountWebComponent(ReadingView, {
      initialRoute: '/reading',
      stubActions: false,
      initialState: {
        reading: { session, recoveryStatus: 'restored', recoveryMessage: null },
      },
    })
    await flushPromises()

    const notice = wrapper.get('[data-testid="reading-safety-block"]')
    expect(notice.attributes('role')).toBe('alert')
    expect(notice.get('[data-testid="safety-message"]').text()).toBe(
      COPY.safety.future,
    )
    expect(notice.get('[data-testid="safety-suggestion"]').text()).toBe(
      COPY.safety.futureSuggestion,
    )
    expect(wrapper.find('[data-testid="retry-interpretation"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="reading-result"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="retry-start-reveal"]').exists()).toBe(false)
    expect(useReadingStore(pinia).currentSession?.result).toBeNull()
    expect(useReadingStore(pinia).currentSession?.phase).toBe('interpreting')
  })

  it('同一解读阶段若问题是安全的，仍保留重试并走正常解读出口', async () => {
    const { wrapper } = await mountWebComponent(ReadingView, {
      initialRoute: '/reading',
      stubActions: false,
      initialState: {
        reading: {
          session: createInterpretingSession(),
          recoveryStatus: 'restored',
        },
      },
    })
    await flushPromises()
    expect(wrapper.find('[data-testid="reading-safety-block"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="retry-interpretation"]').exists()).toBe(true)
  })
})
