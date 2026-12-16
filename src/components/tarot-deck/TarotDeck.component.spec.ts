import { afterEach, describe, expect, it, vi } from 'vitest'
import TarotDeck from './TarotDeck.vue'
import { BUNDLED_TAROT_ASSET_PATHS } from '@/features/reading/view-runtime'
import {
  createCompletedSession,
  createCuttingSession,
  createInterpretingSession,
  createPendingSelection,
  createPlacedSession,
  createReadySession,
  createRevealingSession,
  createSelectingSession,
  createShufflingSession,
  createSpreadingSession,
} from '@/test/component/fixtures'
import type { ReadingSession } from '@/domain/tarot'
import { THREE_CARD_SPREAD } from '@/content/tarot'
import { mountWebComponent } from '@/test/component/harness'

const propsFor = (session: ReadingSession) => ({
  session,
  spread: THREE_CARD_SPREAD,
  pendingDrawnCard: null,
  animationMode: 'off' as const,
  assets: {},
})

afterEach(() => {
  vi.useRealTimers()
})

describe('TarotDeck component', () => {
  it('uses the bundled PNG card back in every visible deck phase', async () => {
    const phases = [
      [createReadySession(), 3],
      [createCuttingSession(), 2],
      [createSpreadingSession(), 78],
      [createSelectingSession(), 78],
      [createPlacedSession(), 3],
      [createRevealingSession(), 3],
    ] as const

    for (const [session, expectedCount] of phases) {
      const { wrapper } = await mountWebComponent(TarotDeck, {
        props: propsFor(session),
      })
      const images = wrapper.findAll('.card-back-image')
      expect(images).toHaveLength(expectedCount)
      expect(
        images.every(
          (image) => image.attributes('src') === BUNDLED_TAROT_ASSET_PATHS.cardBack,
        ),
      ).toBe(true)
      wrapper.unmount()
    }
  })

  it('keeps empty slot geometry while rendering card faces only for drawn slots', async () => {
    const { wrapper: empty } = await mountWebComponent(TarotDeck, {
      props: propsFor(createSelectingSession()),
    })

    expect(empty.findAll('.spread-slot')).toHaveLength(3)
    expect(empty.findAll('.spread-slot.is-empty')).toHaveLength(3)
    expect(empty.findAll('.flip-card')).toHaveLength(3)
    expect(empty.findAll('.spread-slot .card-face')).toHaveLength(0)
    expect(empty.findAll('.spread-slot .card-back-image')).toHaveLength(0)
    expect(empty.findAll('.position-name').map((slot) => slot.text())).toEqual([
      '现状',
      '阻碍',
      '建议',
    ])
    expect(empty.findAll('.slot-status').map((slot) => slot.text())).toEqual([
      '等待抽牌',
      '等待抽牌',
      '等待抽牌',
    ])
    empty.unmount()

    const { wrapper: oneDrawn } = await mountWebComponent(TarotDeck, {
      props: propsFor(createSelectingSession(1)),
    })
    const situation = oneDrawn.get('[data-testid="slot-situation"]')
    const obstacle = oneDrawn.get('[data-testid="slot-obstacle"]')
    const advice = oneDrawn.get('[data-testid="slot-advice"]')

    expect(oneDrawn.findAll('.flip-card')).toHaveLength(3)
    expect(situation.classes()).not.toContain('is-empty')
    expect(obstacle.classes()).toContain('is-empty')
    expect(advice.classes()).toContain('is-empty')
    expect(situation.findAll('.card-face')).toHaveLength(2)
    expect(situation.findAll('.card-back-image')).toHaveLength(1)
    expect(obstacle.findAll('.card-face')).toHaveLength(0)
    expect(advice.findAll('.card-face')).toHaveLength(0)
    expect(oneDrawn.findAll('.slot-status').map((slot) => slot.text())).toEqual([
      '牌背',
      '等待抽牌',
      '等待抽牌',
    ])
    await oneDrawn.setProps({ session: createSelectingSession(2) })
    expect(oneDrawn.findAll('.spread-slot.is-empty')).toHaveLength(1)
    expect(oneDrawn.get('[data-testid="slot-advice"]').classes()).toContain('is-empty')
    oneDrawn.unmount()
  })

  it.each(['full', 'reduced', 'off'] as const)(
    'keeps the %s celestial backdrop through the complete spread flow',
    async (animationMode) => {
      vi.useFakeTimers()
      const { wrapper } = await mountWebComponent(TarotDeck, {
        props: { ...propsFor(createSpreadingSession()), animationMode },
      })

      const background = wrapper.get('[data-testid="deck-celestial-background"]')
      const backgroundElement = background.element
      const spreadStage = wrapper.get('.spread-stage')
      expect(background.attributes('aria-hidden')).toBe('true')
      expect(background.classes()).toContain(`mode-${animationMode}`)
      expect(background.element.parentElement).toBe(spreadStage.element)
      expect(spreadStage.classes()).toContain('has-celestial-background')
      expect(wrapper.findAll('[data-testid^="deck-card-"]')).toHaveLength(78)
      expect(wrapper.text()).toContain('牌阵正在展开')
      const spreadingSlotElements = wrapper
        .findAll('.spread-slot')
        .map((slot) => slot.element)
      expect(spreadingSlotElements).toHaveLength(3)
      expect(wrapper.findAll('.spread-slot.is-empty')).toHaveLength(3)
      expect(wrapper.findAll('.slot-status').map((slot) => slot.text())).toEqual([
        '等待抽牌',
        '等待抽牌',
        '等待抽牌',
      ])
      await wrapper.get('[data-testid="slot-situation"]').trigger('click')
      await wrapper.get('[data-testid="deck-card-0"]').trigger('click')
      expect(wrapper.emitted('event')).toBeUndefined()

      await wrapper.setProps({ session: createSelectingSession() })
      expect(wrapper.get('[data-testid="deck-celestial-background"]').element).toBe(
        backgroundElement,
      )
      expect(
        wrapper
          .findAll('.spread-slot')
          .every((slot, index) => slot.element === spreadingSlotElements[index]),
      ).toBe(true)
      expect(wrapper.findAll('[data-testid^="deck-card-"]')).toHaveLength(78)
      for (const deckIndex of [0, 39, 77]) {
        await wrapper.get('[data-testid="deck-scroll"]').trigger('scroll', {
          detail: { scrollLeft: deckIndex * 104 },
        })
        expect(
          wrapper.get('[data-testid="deck-celestial-background"]').element,
        ).toBe(backgroundElement)
        await wrapper.get(`[data-testid="deck-card-${deckIndex}"]`).trigger('click')
      }
      expect(wrapper.emitted('event')).toEqual([
        [{ type: 'CARD_SELECTED', deckIndex: 0 }],
        [{ type: 'CARD_SELECTED', deckIndex: 39 }],
        [{ type: 'CARD_SELECTED', deckIndex: 77 }],
      ])

      await wrapper.setProps({ session: createPlacedSession() })
      expect(wrapper.get('[data-testid="deck-celestial-background"]').element).toBe(
        backgroundElement,
      )
      expect(wrapper.findAll('[data-testid^="deck-card-"]')).toHaveLength(0)
      expect(wrapper.findAll('[data-testid^="slot-"]')).toHaveLength(3)

      await wrapper.setProps({ session: createRevealingSession() })
      expect(wrapper.get('[data-testid="deck-celestial-background"]').element).toBe(
        backgroundElement,
      )
      await wrapper.setProps({ session: createInterpretingSession() })
      expect(wrapper.get('[data-testid="deck-celestial-background"]').element).toBe(
        backgroundElement,
      )
      wrapper.unmount()
    },
  )

  it('does not render the spread backdrop outside the visible spread flow', async () => {
    vi.useFakeTimers()
    for (const session of [
      createReadySession(),
      createShufflingSession(),
      createCuttingSession(),
      createCompletedSession(),
    ]) {
      const { wrapper } = await mountWebComponent(TarotDeck, {
        props: propsFor(session),
      })
      expect(
        wrapper.find('[data-testid="deck-celestial-background"]').exists(),
      ).toBe(false)
      wrapper.unmount()
    }
  })

  it('updates background motion mode without emitting reading events', async () => {
    vi.useFakeTimers()
    const { wrapper } = await mountWebComponent(TarotDeck, {
      props: propsFor(createSelectingSession()),
    })
    for (const animationMode of ['full', 'reduced', 'off'] as const) {
      await wrapper.setProps({ animationMode })
      expect(
        wrapper.get('[data-testid="deck-celestial-background"]').classes(),
      ).toContain(`mode-${animationMode}`)
      await vi.advanceTimersByTimeAsync(30000)
      expect(wrapper.emitted('event')).toBeUndefined()
    }
    wrapper.unmount()
  })

  it('ignores repeated taps on a pending card and keeps it locked after placement', async () => {
    vi.useFakeTimers()
    const pending = createPendingSelection()
    const { wrapper } = await mountWebComponent(TarotDeck, {
      props: {
        ...propsFor(pending.stableSession),
        pendingDrawnCard: pending.pendingDrawnCard,
      },
    })
    const card = wrapper.get(
      `[data-testid="deck-card-${pending.pendingDrawnCard.deckIndex}"]`,
    )
    expect(card.text()).toContain('已选')
    await card.trigger('click')
    await card.trigger('click')
    expect(wrapper.emitted('event')).toBeUndefined()
    await vi.runAllTimersAsync()
    expect(wrapper.emitted('event')).toEqual([
      [
        {
          type: 'CARD_PLACEMENT_FINISHED',
          positionId: pending.pendingDrawnCard.positionId,
        },
      ],
    ])
    await wrapper.setProps({ session: createSelectingSession(1), pendingDrawnCard: null })
    await card.trigger('click')
    expect(card.text()).toContain('已选')
    expect(wrapper.emitted('event')).toHaveLength(1)
    wrapper.unmount()
  })

  it.each([
    ['full', 3000],
    ['reduced', 180],
    ['off', 0],
  ] as const)(
    'keeps the ready stack idle and completes %s shuffle once after %i ms',
    async (animationMode, duration) => {
      vi.useFakeTimers()
      const ready = createReadySession()
      const originalDeckOrder = [...ready.deckOrder]
      const { wrapper } = await mountWebComponent(TarotDeck, {
        props: { ...propsFor(ready), animationMode },
      })

      const stack = wrapper.get('[data-testid="shuffle-stack"]').element
      expect(
        wrapper.findAll('[data-testid="shuffle-stack"] .card-back'),
      ).toHaveLength(3)
      expect(wrapper.get('[data-testid="tarot-deck"]').classes()).toContain(
        'phase-ready',
      )
      expect(wrapper.find('.shuffle-stage .visual-hint').exists()).toBe(false)
      expect(wrapper.text()).not.toContain('点击下方按钮开始洗牌。')
      expect(wrapper.text()).not.toContain('正在完成洗牌表现')

      await vi.advanceTimersByTimeAsync(4000)
      expect(wrapper.emitted('event')).toBeUndefined()
      expect(ready.phase).toBe('ready')
      expect(ready.deckOrder).toEqual(originalDeckOrder)

      await wrapper.setProps({ session: createShufflingSession() })
      expect(wrapper.get('[data-testid="shuffle-stack"]').element).toBe(stack)
      expect(wrapper.get('[data-testid="tarot-deck"]').classes()).toContain(
        'phase-shuffling',
      )
      expect(wrapper.text()).not.toContain('点击下方按钮开始洗牌。')
      expect(wrapper.find('.shuffle-stage .visual-hint').exists()).toBe(false)
      expect(wrapper.text()).not.toContain('正在完成洗牌表现')

      if (duration > 0) await vi.advanceTimersByTimeAsync(duration - 1)
      expect(wrapper.emitted('event')).toBeUndefined()
      await vi.advanceTimersByTimeAsync(duration > 0 ? 1 : 0)
      expect(wrapper.emitted('event')).toEqual([
        [{ type: 'SHUFFLE_ANIMATION_FINISHED' }],
      ])
      await vi.advanceTimersByTimeAsync(4000)
      expect(wrapper.emitted('event')).toHaveLength(1)
      wrapper.unmount()
    },
  )

  it('cancels shuffle completion when unmounted before three seconds', async () => {
    vi.useFakeTimers()
    const onEvent = vi.fn()
    const { wrapper } = await mountWebComponent(TarotDeck, {
      props: { ...propsFor(createShufflingSession()), animationMode: 'full', onEvent },
    })

    await vi.advanceTimersByTimeAsync(2999)
    expect(onEvent).not.toHaveBeenCalled()
    wrapper.unmount()
    await vi.advanceTimersByTimeAsync(4000)
    expect(onEvent).not.toHaveBeenCalled()
  })

  it('exposes all logical cards and emits only selectable deck indexes', async () => {
    const session = createSelectingSession(1)
    const { wrapper } = await mountWebComponent(TarotDeck, {
      props: propsFor(session),
    })

    expect(wrapper.findAll('[data-testid^="deck-card-"]')).toHaveLength(78)
    expect(wrapper.get('.visual-hint').text()).toContain('从牌背中选择一张')
    await wrapper.get('[data-testid="deck-card-0"]').trigger('click')
    await wrapper.get('[data-testid="deck-card-2"]').trigger('click')

    expect(wrapper.emitted('event')).toEqual([
      [{ type: 'CARD_SELECTED', deckIndex: 2 }],
    ])
    expect(wrapper.get('[data-testid="deck-card-0"]').text()).toContain('已选')

    const pending = createPendingSelection()
    const { wrapper: pendingWrapper } = await mountWebComponent(TarotDeck, {
      props: {
        ...propsFor(pending.stableSession),
        pendingDrawnCard: pending.pendingDrawnCard,
      },
    })
    expect(pendingWrapper.get('[data-testid="slot-situation"]').text()).toContain(
      '正在落位',
    )
    expect(
      pendingWrapper.get('[data-testid="slot-situation"]').classes(),
    ).not.toContain('is-empty')
    expect(
      pendingWrapper.get('[data-testid="slot-situation"] .flip-card').classes(),
    ).toContain('pending')
    expect(pendingWrapper.findAll('.spread-slot .card-face')).toHaveLength(2)
    expect(
      pendingWrapper.findAll('.spread-slot .card-back-image'),
    ).toHaveLength(1)
    expect(
      pendingWrapper
        .get(`[data-testid="deck-card-${pending.pendingDrawnCard.deckIndex}"]`)
        .text(),
    ).toContain('已选')
    pendingWrapper.unmount()
  })

  it('submits placement once, handles pending replacement, and clears timers on unmount', async () => {
    vi.useFakeTimers()
    const pending = createPendingSelection()
    const { wrapper } = await mountWebComponent(TarotDeck, {
      props: {
        ...propsFor(pending.stableSession),
        pendingDrawnCard: pending.pendingDrawnCard,
      },
    })

    await wrapper.get('[data-testid="slot-situation"]').trigger('click')
    await wrapper.get('[data-testid="slot-situation"]').trigger('click')
    await vi.runAllTimersAsync()
    expect(wrapper.emitted('event')).toEqual([
      [{ type: 'CARD_PLACEMENT_FINISHED', positionId: 'situation' }],
    ])

    const secondPending = {
      ...pending.pendingDrawnCard,
      positionId: 'obstacle' as const,
      drawOrder: 2,
      deckIndex: 1,
    }
    await wrapper.setProps({ pendingDrawnCard: secondPending })
    await vi.runAllTimersAsync()
    expect(wrapper.emitted('event')).toEqual([
      [{ type: 'CARD_PLACEMENT_FINISHED', positionId: 'situation' }],
      [{ type: 'CARD_PLACEMENT_FINISHED', positionId: 'obstacle' }],
    ])

    const unmountedPending = await mountWebComponent(TarotDeck, {
      props: {
        ...propsFor(pending.stableSession),
        pendingDrawnCard: pending.pendingDrawnCard,
      },
    })
    unmountedPending.wrapper.unmount()
    await vi.runAllTimersAsync()
    expect(unmountedPending.wrapper.emitted('event')).toBeUndefined()
  })

  it('uses semantic timers consistently for reveal and all animation modes', async () => {
    vi.useFakeTimers()
    for (const animationMode of ['full', 'reduced', 'off'] as const) {
      const session = createRevealingSession()
      const { wrapper } = await mountWebComponent(TarotDeck, {
        props: {
          ...propsFor(session),
          animationMode,
        },
      })
      await wrapper.get('[data-testid="slot-situation"]').trigger('click')
      await wrapper.get('[data-testid="slot-obstacle"]').trigger('click')
      await wrapper.get('[data-testid="slot-situation"]').trigger('click')
      await vi.runAllTimersAsync()
      expect(wrapper.emitted('event')).toEqual([
        [{ type: 'CARD_REVEAL_FINISHED', positionId: 'situation' }],
      ])
      wrapper.unmount()
    }
  })

  it('confirms a valid cut once and ignores non-selecting phases', async () => {
    const { wrapper } = await mountWebComponent(TarotDeck, {
      props: propsFor(createCuttingSession()),
    })

    await wrapper.get('[data-testid="cut-slider"]').setValue('100')
    expect(wrapper.get('.visual-hint').text()).toContain('拖动滑块选择切点')
    await wrapper.get('[data-testid="cut-confirm"]').trigger('click')
    await wrapper.get('[data-testid="cut-confirm"]').trigger('click')
    expect(wrapper.get('[data-testid="cut-confirm"]').text()).toContain('已确认切牌')
    expect(wrapper.emitted('event')).toEqual([
      [{ type: 'CUT_CONFIRMED', cutIndex: 77 }],
    ])

    for (const session of [
      createReadySession(),
      createCuttingSession(),
      createSpreadingSession(),
      createPlacedSession(),
    ]) {
      const { wrapper: inactive } = await mountWebComponent(TarotDeck, {
        props: propsFor(session),
      })
      const firstCard = inactive.find('[data-testid="deck-card-0"]')
      if (firstCard.exists()) await firstCard.trigger('click')
      expect(inactive.emitted('event')).toBeUndefined()
    }
  })

  it('maps the real scroll offset onto the visible window hint', async () => {
    const { wrapper } = await mountWebComponent(TarotDeck, {
      props: propsFor(createSelectingSession()),
    })
    const scroller = wrapper.get('[data-testid="deck-scroll"]')
    scroller.element.scrollLeft = 4600
    await scroller.trigger('scroll')
    await wrapper.get('[data-testid="deck-card-77"]').trigger('click')
    expect(wrapper.emitted('event')).toEqual([
      [{ type: 'CARD_SELECTED', deckIndex: 77 }],
    ])
  })

  it('locks deck selection synchronously while a chosen card is being placed', async () => {
    const onEvent = vi.fn()
    const { wrapper } = await mountWebComponent(TarotDeck, {
      props: {
        ...propsFor(createSelectingSession(1)),
        selectionLocked: true,
        onEvent,
      },
    })

    expect(wrapper.classes()).toContain('is-selecting')
    expect(wrapper.get('[data-testid="deck-scroll"]').attributes('aria-busy')).toBe('true')
    expect(wrapper.get('.visual-hint').text()).toBe('正在落位，请稍候…')

    await wrapper.get('[data-testid="deck-card-2"]').trigger('click')
    expect(onEvent).not.toHaveBeenCalled()

    await wrapper.setProps({ selectionLocked: false })
    expect(wrapper.classes()).not.toContain('is-selecting')
    expect(wrapper.get('[data-testid="deck-scroll"]').attributes('aria-busy')).toBe('false')
    await wrapper.get('[data-testid="deck-card-2"]').trigger('click')
    expect(onEvent).toHaveBeenCalledTimes(1)
    expect(onEvent.mock.calls[0]?.[0]).toEqual({ type: 'CARD_SELECTED', deckIndex: 2 })
  })
})
