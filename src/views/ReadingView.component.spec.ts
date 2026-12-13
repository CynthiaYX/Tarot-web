import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { useReadingStore } from '@/stores/reading'
import { THREE_CARD_SPREAD } from '@/content/tarot'
import { createSelectingSession, createReadySession } from '@/test/component/fixtures'
import { mountWebComponent } from '@/test/component/harness'
import type { ReadingSession } from '@/domain/tarot'
import ReadingView from '@/views/ReadingView.vue'
import TarotDeck from '@/components/tarot-deck/TarotDeck.vue'

/**
 * 牌局页编排用例：真实 ReadingFlow + 真实 Store action（不 stub），
 * 动画固定在 off 模式，用 0ms 定时器走完整个牌局。
 */
function session(phase: ReadingSession['phase']): ReadingSession {
  return {
    sessionId: 'session-reading-1',
    schemaVersion: 'tarot-schema-v1',
    contentVersion: 'tarot-content-v0.1-draft',
    engineVersion: 'tarot-engine-v1',
    phase,
    question: { category: 'general', text: '我该先处理哪件事？' },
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

async function waitForAssertion(assertion: () => void): Promise<void> {
  await vi.waitFor(
    async () => {
      await flushPromises()
      assertion()
    },
    { timeout: 4000, interval: 10 },
  )
}

beforeEach(() => {
  vi.stubEnv('VITE_TAROT_ANIMATION_MODE', 'off')
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

describe('ReadingView', () => {
  it('显示当前阶段的中文标签', async () => {
    const { wrapper } = await mountWebComponent(ReadingView, {
      initialRoute: '/reading',
      initialState: { reading: { session: session('revealing'), recoveryStatus: 'restored' } },
    })

    expect(wrapper.get('[data-testid="reading-phase"]').text()).toBe('翻牌中')
  })

  it('没有牌局时不渲染阶段行', async () => {
    const { wrapper } = await mountWebComponent(ReadingView, {
      initialRoute: '/reading',
      initialState: { reading: { session: null, recoveryStatus: 'empty', recoveryMessage: null } },
    })

    expect(wrapper.find('[data-testid="reading-phase"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="reading-empty"]').text()).toContain('当前没有可以继续的活动牌局')
  })

  it('off 模式从 ready 完整走通洗牌、切牌、选牌、翻牌与完成跳转', async () => {
    const { wrapper, pinia, router } = await mountWebComponent(ReadingView, {
      initialRoute: '/reading',
      stubActions: false,
      initialState: { reading: { session: createReadySession() } },
    })
    const readingStore = useReadingStore(pinia)

    await wrapper.get('[data-testid="start-shuffle"]').trigger('click')
    await waitForAssertion(() => {
      expect(readingStore.currentSession?.phase).toBe('cutting')
    })

    await wrapper.get('[data-testid="cut-slider"]').setValue('10')
    await wrapper.get('[data-testid="cut-confirm"]').trigger('click')
    await waitForAssertion(() => {
      expect(readingStore.currentSession?.phase).toBe('selecting')
    })

    for (const deckIndex of [0, 1, 2]) {
      await wrapper.get(`[data-testid="deck-card-${deckIndex}"]`).trigger('click')
      await waitForAssertion(() => {
        expect(readingStore.currentSession?.drawnCards).toHaveLength(deckIndex + 1)
      })
    }

    await waitForAssertion(() => {
      expect(readingStore.currentSession?.phase).toBe('revealing')
    })

    for (const positionId of THREE_CARD_SPREAD.revealOrder) {
      await wrapper.get(`[data-testid="slot-${positionId}"]`).trigger('click')
      await waitForAssertion(() => {
        expect(
          readingStore.currentSession?.revealedPositionIds.length,
        ).toBeGreaterThan(
          THREE_CARD_SPREAD.revealOrder.indexOf(positionId),
        )
      })
    }

    await waitForAssertion(() => {
      expect(readingStore.currentSession?.phase).toBe('completed')
      expect(readingStore.currentSession?.result).not.toBeNull()
      expect(router.currentRoute.value.path).toBe('/result')
    })
    expect(wrapper.get('[data-testid="reading-phase"]').text()).toBe('解读已完成')
  })

  it('从 placed 稳定牌局重建后自动进入翻牌且不重复请求', async () => {
    const placed = createSelectingSession(3)
    const { wrapper, pinia } = await mountWebComponent(ReadingView, {
      initialRoute: '/reading',
      stubActions: false,
      initialState: { reading: { session: placed } },
    })
    const readingStore = useReadingStore(pinia)

    await waitForAssertion(() => {
      expect(readingStore.currentSession?.phase).toBe('revealing')
    })
    expect(wrapper.get('[data-testid="reading-phase"]').text()).toBe('翻牌中')
    expect(wrapper.find('[data-testid="retry-start-reveal"]').exists()).toBe(false)
  })

  it('重复的落位事件不会再次触发翻牌转换', async () => {
    const selecting = createSelectingSession(2)
    const { wrapper, pinia } = await mountWebComponent(ReadingView, {
      initialRoute: '/reading',
      stubActions: false,
      initialState: { reading: { session: selecting } },
    })
    const readingStore = useReadingStore(pinia)
    const deck = wrapper.findComponent(TarotDeck)
    const commitSpy = vi.spyOn(readingStore, 'commitSession')

    await wrapper.get('[data-testid="deck-card-2"]').trigger('click')
    await waitForAssertion(() => {
      expect(readingStore.currentSession?.phase).toBe('revealing')
    })
    const commitsAfterTransition = commitSpy.mock.calls.length
    const phases = commitSpy.mock.calls.map(([nextSession]) => nextSession.phase)
    expect(phases).toEqual(['placed', 'revealing'])

    deck.vm.$emit('event', {
      type: 'CARD_PLACEMENT_FINISHED',
      positionId: 'advice',
    })
    await flushPromises()
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(commitSpy.mock.calls.length).toBe(commitsAfterTransition)
    expect(readingStore.currentSession?.phase).toBe('revealing')
  })

  it('部分翻牌后卸载重挂，从稳定牌局继续且不重复翻已开牌位', async () => {
    const revealing = createSelectingSession(3)
    const first = await mountWebComponent(ReadingView, {
      initialRoute: '/reading',
      stubActions: false,
      initialState: { reading: { session: { ...revealing, phase: 'revealing' } } },
    })
    const firstStore = useReadingStore(first.pinia)

    await first.wrapper.get('[data-testid="slot-situation"]').trigger('click')
    await waitForAssertion(() => {
      expect(firstStore.currentSession?.revealedPositionIds).toEqual(['situation'])
    })
    const stableAfterFirstReveal = firstStore.currentSession
    if (!stableAfterFirstReveal) throw new Error('expected stable session')
    first.wrapper.unmount()

    const second = await mountWebComponent(ReadingView, {
      initialRoute: '/reading',
      stubActions: false,
      initialState: { reading: { session: stableAfterFirstReveal } },
    })
    const secondStore = useReadingStore(second.pinia)
    expect(second.wrapper.get('[data-testid="reading-phase"]').text()).toBe('翻牌中')

    await second.wrapper.get('[data-testid="slot-situation"]').trigger('click')
    await flushPromises()
    expect(secondStore.currentSession?.revealedPositionIds).toEqual(['situation'])

    await second.wrapper.get('[data-testid="slot-obstacle"]').trigger('click')
    await waitForAssertion(() => {
      expect(secondStore.currentSession?.revealedPositionIds).toEqual([
        'situation',
        'obstacle',
      ])
    })
  })
})
