import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { useReadingStore } from '@/stores/reading'
import { THREE_CARD_SPREAD } from '@/content/tarot'
import { COPY } from '@/content/copy'
import {
  createCuttingSession,
  createReadySession,
  createSelectingSession,
} from '@/test/component/fixtures'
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
    contentVersion: 'tarot-content-v0.3',
    engineVersion: 'tarot-engine-v2',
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
    expect(wrapper.get('[data-testid="reading-empty"]').text()).toContain('当前没有可以恢复的活动牌局')
  })

  it('off 模式从 ready 完整走通洗牌、切牌、选牌、翻牌与完成跳转', async () => {
    const { wrapper, pinia, router } = await mountWebComponent(ReadingView, {
      initialRoute: '/reading',
      stubActions: false,
      initialState: { reading: { session: createReadySession() } },
    })
    const readingStore = useReadingStore(pinia)
    const deck = wrapper.findComponent(TarotDeck)
    expect(deck.findAll('.shuffle-card')).toHaveLength(11)

    await wrapper.get('[data-testid="start-shuffle"]').trigger('click')
    await waitForAssertion(() => {
      expect(readingStore.currentSession?.phase).toBe('cutting')
    })

    // 切牌已从旧的 range 输入改为 role=slider 的拖动/键盘区域：Home=1，再按 4 次 → 5。
    expect(wrapper.find('[data-testid="cut-slider"]').exists()).toBe(false)
    const arena = wrapper.get('[data-testid="cut-arena"]')
    expect(arena.attributes('role')).toBe('slider')
    expect(arena.attributes('aria-valuemin')).toBe('1')
    expect(arena.attributes('aria-valuemax')).toBe('77')
    expect(arena.attributes('aria-valuenow')).toBe('39')
    await arena.trigger('keydown', { key: 'Home' })
    for (let step = 0; step < 4; step += 1) {
      await arena.trigger('keydown', { key: 'ArrowRight' })
    }
    expect(arena.attributes('aria-valuenow')).toBe('5')
    expect(arena.attributes('aria-valuetext')).toBe('切点前 5 张，切点后 73 张')
    expect(wrapper.get('[data-testid="cut-before-count"]').text()).toBe('前 5 张')
    expect(wrapper.get('[data-testid="cut-after-count"]').text()).toBe('后 73 张')
    expect(wrapper.find('.cut-light--before').exists()).toBe(true)
    expect(wrapper.find('.cut-light--after').exists()).toBe(true)

    await wrapper.get('[data-testid="cut-confirm"]').trigger('click')
    await waitForAssertion(() => {
      expect(readingStore.currentSession?.phase).toBe('selecting')
    })
    expect(readingStore.currentSession?.cutIndex).toBe(5)
    expect(wrapper.find('[data-testid="cut-arena"]').exists()).toBe(false)
    expect(wrapper.findAll('[data-testid^="deck-card-"]')).toHaveLength(78)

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
      // 第三张牌翻开即完成：不写规则结果，也不等待任何解读阶段。
      expect(readingStore.currentSession?.result).toBeNull()
      expect(router.currentRoute.value.path).toBe('/result')
    })
    expect(readingStore.currentSession?.revealedPositionIds).toEqual([
      ...THREE_CARD_SPREAD.revealOrder,
    ])
    expect(wrapper.get('[data-testid="reading-phase"]').text()).toBe('解读已完成')
  })

  it('切牌确认连续点击只提交一次切牌转换', async () => {
    const { wrapper, pinia } = await mountWebComponent(ReadingView, {
      initialRoute: '/reading',
      stubActions: false,
      initialState: { reading: { session: createCuttingSession() } },
    })
    const readingStore = useReadingStore(pinia)
    const arena = wrapper.get('[data-testid="cut-arena"]')
    await arena.trigger('keydown', { key: 'Home' })
    await arena.trigger('keydown', { key: 'ArrowRight' })
    await arena.trigger('keydown', { key: 'ArrowRight' })
    expect(arena.attributes('aria-valuenow')).toBe('3')

    const commitSpy = vi.spyOn(readingStore, 'commitSession')
    const confirm = wrapper.get('[data-testid="cut-confirm"]')
    await confirm.trigger('click')
    await confirm.trigger('click')
    await waitForAssertion(() => {
      expect(readingStore.currentSession?.phase).toBe('selecting')
    })

    const cutCommits = commitSpy.mock.calls.filter(([nextSession]) => nextSession.phase === 'spreading')
    expect(cutCommits).toHaveLength(1)
    expect(cutCommits[0]![0].cutIndex).toBe(3)
    expect(readingStore.currentSession?.cutIndex).toBe(3)
    expect(readingStore.currentSession?.drawnCards).toHaveLength(0)
  })

  it('切牌确认失败时递增失败序号并解锁按钮，保留预览，重试成功后进入选牌', async () => {
    const { wrapper, pinia } = await mountWebComponent(ReadingView, {
      initialRoute: '/reading',
      stubActions: false,
      initialState: { reading: { session: createCuttingSession() } },
    })
    const readingStore = useReadingStore(pinia)
    const deck = wrapper.findComponent(TarotDeck)
    expect(deck.props('actionFailureSerial')).toBe(0)

    const arena = wrapper.get('[data-testid="cut-arena"]')
    await arena.trigger('keydown', { key: 'ArrowRight' })
    expect(arena.attributes('aria-valuenow')).toBe('40')

    // testing pinia 的 action 本身已是 vi.fn；spyOn 返回同一个 mock，
    // 因此用 mockImplementationOnce 只让下一次提交失败，之后回落原始 action。
    const commitSpy = vi.spyOn(readingStore, 'commitSession')
    commitSpy.mockImplementationOnce(() => {
      throw new Error('切牌保存失败')
    })

    await wrapper.get('[data-testid="cut-confirm"]').trigger('click')
    await waitForAssertion(() => {
      expect(wrapper.get('[data-testid="session-error"]').text()).toBe('切牌保存失败')
      expect(deck.props('actionFailureSerial')).toBe(1)
      expect(wrapper.get('[data-testid="cut-confirm"]').text()).toBe('确认切牌')
      expect(wrapper.get('[data-testid="cut-confirm"]').attributes('disabled')).toBeUndefined()
      expect(wrapper.get('[data-testid="cut-arena"]').attributes('aria-disabled')).toBe('false')
    })
    // 失败的提交没有推进稳定牌局；切牌预览值保留，错误解除内部确认锁后可原地重试。
    expect(readingStore.currentSession?.phase).toBe('cutting')
    expect(readingStore.currentSession?.cutIndex).toBeNull()
    expect(arena.attributes('aria-valuenow')).toBe('40')
    expect(arena.attributes('aria-valuetext')).toBe('切点前 40 张，切点后 38 张')
    expect(wrapper.get('[data-testid="cut-before-count"]').text()).toBe('前 40 张')
    expect(wrapper.get('[data-testid="cut-after-count"]').text()).toBe('后 38 张')
    expect(commitSpy).toHaveBeenCalledTimes(1)

    await wrapper.get('[data-testid="cut-confirm"]').trigger('click')
    await waitForAssertion(() => {
      expect(readingStore.currentSession?.phase).toBe('selecting')
    })
    expect(readingStore.currentSession?.cutIndex).toBe(40)
    expect(readingStore.currentSession?.drawnCards).toHaveLength(0)
    expect(deck.props('actionFailureSerial')).toBe(1)
    expect(wrapper.find('[data-testid="session-error"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="cut-confirm"]').exists()).toBe(false)
    const cutCommits = commitSpy.mock.calls.filter(([nextSession]) => nextSession.phase === 'spreading')
    expect(cutCommits).toHaveLength(2)
    expect(cutCommits.every(([nextSession]) => nextSession.cutIndex === 40)).toBe(true)
  })

  it('选牌落位提交失败时保留 pending 并锁定牌带，递增失败序号，点击 pending 槽位重试成功', async () => {
    const { wrapper, pinia } = await mountWebComponent(ReadingView, {
      initialRoute: '/reading',
      stubActions: false,
      initialState: { reading: { session: createSelectingSession(0) } },
    })
    await flushPromises()
    const readingStore = useReadingStore(pinia)
    const deck = wrapper.findComponent(TarotDeck)
    expect(deck.props('actionFailureSerial')).toBe(0)
    expect(wrapper.findAll('[data-testid^="deck-card-"]')).toHaveLength(78)

    const commitSpy = vi.spyOn(readingStore, 'commitSession')
    commitSpy.mockImplementationOnce(() => {
      throw new Error('落位保存失败')
    })

    await wrapper.get('[data-testid="deck-card-0"]').trigger('click')
    await waitForAssertion(() => {
      expect(wrapper.get('[data-testid="session-error"]').text()).toBe('落位保存失败')
      expect(deck.props('actionFailureSerial')).toBe(1)
    })

    expect(readingStore.currentSession?.phase).toBe('selecting')
    expect(readingStore.currentSession?.drawnCards).toHaveLength(0)
    expect(deck.props('pendingDrawnCard')).not.toBeNull()
    expect(deck.props('selectionLocked')).toBe(true)
    expect(wrapper.get('[data-testid="deck-scroll"]').attributes('aria-busy')).toBe('true')
    expect(wrapper.get('[data-testid="slot-situation"] .flip-card').classes()).toContain('pending')
    expect(wrapper.get('[data-testid="slot-situation"] .slot-status').text()).toBe('正在落位')
    const cards = wrapper.findAll('[data-testid^="deck-card-"]')
    expect(cards).toHaveLength(78)
    expect(cards.every((card) => card.attributes('disabled') !== undefined)).toBe(true)
    expect(wrapper.get('[data-testid="deck-card-0"]').classes()).toContain('locked')
    expect(wrapper.get('[data-testid="deck-card-0"]').attributes('aria-label')).toBe(
      '第 1 张牌，已选中',
    )
    expect(commitSpy).toHaveBeenCalledTimes(1)

    // 失败后 pending 仍在 Flow 投影里；点击 pending 槽位重新提交落位。
    await wrapper.get('[data-testid="slot-situation"]').trigger('click')
    await waitForAssertion(() => {
      expect(readingStore.currentSession?.drawnCards).toHaveLength(1)
    })
    expect(readingStore.currentSession?.phase).toBe('selecting')
    expect(deck.props('pendingDrawnCard')).toBeNull()
    expect(deck.props('selectionLocked')).toBe(false)
    expect(deck.props('actionFailureSerial')).toBe(1)
    expect(wrapper.find('[data-testid="session-error"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="slot-situation"] .flip-card').classes()).not.toContain(
      'pending',
    )
    expect(wrapper.get('[data-testid="slot-situation"] .slot-status').text()).toBe('牌背')
    expect(wrapper.get('[data-testid="deck-card-0"]').classes()).toContain('locked')
    expect(wrapper.get('[data-testid="deck-card-1"]').attributes('disabled')).toBeUndefined()
    expect(commitSpy).toHaveBeenCalledTimes(2)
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

  describe('长问题展开', () => {
    it('超过 120 字时默认折叠为 120 字加省略号，按钮展开完整问题并可收起', async () => {
      const longQuestion = `${'甲'.repeat(120)}乙丙丁`
      const { wrapper } = await mountWebComponent(ReadingView, {
        initialRoute: '/reading',
        initialState: {
          reading: { session: createReadySession(longQuestion), recoveryStatus: 'restored' },
        },
      })
      const questionCopy = wrapper.get('#reading-question-copy')
      const toggle = wrapper.get('[data-testid="toggle-question"]')

      expect(questionCopy.text()).toBe(`${'甲'.repeat(120)}…`)
      expect(questionCopy.classes()).not.toContain('is-expanded')
      expect(toggle.text()).toBe(COPY.reading.expandQuestion)
      expect(toggle.text()).toBe('展开完整问题')
      expect(toggle.attributes('type')).toBe('button')
      expect(toggle.attributes('aria-expanded')).toBe('false')
      expect(toggle.attributes('aria-controls')).toBe('reading-question-copy')
      expect(toggle.attributes('aria-controls')).toBe(questionCopy.attributes('id'))

      await toggle.trigger('click')
      expect(questionCopy.text()).toBe(longQuestion)
      expect(questionCopy.classes()).toContain('is-expanded')
      expect(toggle.text()).toBe(COPY.reading.collapseQuestion)
      expect(toggle.text()).toBe('收起问题')
      expect(toggle.attributes('aria-expanded')).toBe('true')

      await toggle.trigger('click')
      expect(questionCopy.text()).toBe(`${'甲'.repeat(120)}…`)
      expect(questionCopy.classes()).not.toContain('is-expanded')
      expect(toggle.text()).toBe(COPY.reading.expandQuestion)
      expect(toggle.attributes('aria-expanded')).toBe('false')
    })

    it('按规范化后的 120 字边界决定是否显示按钮，额外空白不计入长度', async () => {
      const exactly120 = `  ${'甲'.repeat(120)}\n\t `
      const short = await mountWebComponent(ReadingView, {
        initialRoute: '/reading',
        initialState: { reading: { session: createReadySession(exactly120) } },
      })
      expect(short.wrapper.find('[data-testid="toggle-question"]').exists()).toBe(false)
      expect(short.wrapper.get('#reading-question-copy').text()).toBe('甲'.repeat(120))
      expect(short.wrapper.get('#reading-question-copy').classes()).not.toContain('is-expanded')
      short.wrapper.unmount()

      const over = await mountWebComponent(ReadingView, {
        initialRoute: '/reading',
        initialState: {
          reading: { session: createReadySession(`${'甲'.repeat(120)}乙`) },
        },
      })
      expect(over.wrapper.find('[data-testid="toggle-question"]').exists()).toBe(true)
      const toggle = over.wrapper.get('[data-testid="toggle-question"]')
      expect(toggle.text()).toBe(COPY.reading.expandQuestion)
      expect(toggle.attributes('aria-expanded')).toBe('false')
      expect(over.wrapper.get('#reading-question-copy').text()).toBe(`${'甲'.repeat(120)}…`)
      over.wrapper.unmount()
    })
  })
})
