import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { COPY } from '@/content/copy'
import { THREE_CARD_SPREAD } from '@/content/tarot'
import { createCuttingSession, createSpreadingSession } from '@/test/component/fixtures'
import { mountWebComponent } from '@/test/component/harness'
import {
  computeCutGeometry,
  cutRatioFromValue,
} from '@/features/reading/cut-layout'
import TarotDeck from './TarotDeck.vue'

function propsFor(session = createCuttingSession()) {
  return {
    session,
    spread: THREE_CARD_SPREAD,
    pendingDrawnCard: null,
    animationMode: 'off' as const,
    assets: {},
  }
}

function cssNumber(target: Element, name: string): number {
  return Number.parseFloat((target as HTMLElement).style.getPropertyValue(name))
}

function pointerEvent(type: string, init: Partial<PointerEventInit> = {}): PointerEvent {
  return new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    button: 0,
    buttons: 1,
    clientX: 0,
    clientY: 0,
    isPrimary: true,
    pointerId: 1,
    ...init,
  })
}

function stubArena(arena: Element, left = 100, width = 760): void {
  vi.spyOn(arena, 'getBoundingClientRect').mockReturnValue({
    x: left,
    y: 10,
    top: 10,
    left,
    width,
    height: 200,
    right: left + width,
    bottom: 210,
    toJSON: () => ({}),
  } as DOMRect)
}

function geometry(width = 760) {
  return computeCutGeometry({
    width,
    total: 78,
    ratio: 0.5,
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
  })
}

function clientXForCut(preview: number): number {
  const g = geometry()
  return 100 + g.seamMinX + g.travel * cutRatioFromValue(preview, 78)
}

const mounted: Array<Awaited<ReturnType<typeof mountWebComponent>>['wrapper']> = []

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
  vi.useRealTimers()
})

async function mountDeck(overrides: Record<string, unknown> = {}) {
  const result = await mountWebComponent(TarotDeck, {
    props: { ...propsFor(), ...overrides },
  })
  mounted.push(result.wrapper)
  return result.wrapper
}

describe('cut arena layout and refined gestures', () => {
  it('keeps a full card on the narrow side and only renders blades for represented cards', async () => {
    const wrapper = await mountDeck()
    const arena = wrapper.get('[data-testid="cut-arena"]')
    stubArena(arena.element)
    window.dispatchEvent(new Event('resize'))
    await flushPromises()

    expect(wrapper.findAll('.cut-arena .pile-blade')).toHaveLength(18)
    expect(wrapper.findAll('.cut-arena .card-back-image')).toHaveLength(18)
    expect(wrapper.get('[data-testid="cut-pile-before"]').attributes('data-count')).toBe('9')
    expect(wrapper.get('[data-testid="cut-pile-after"]').attributes('data-count')).toBe('9')

    await arena.trigger('keydown', { key: 'Home' })
    await flushPromises()
    expect(wrapper.findAll('[data-testid="cut-pile-before"] .pile-blade')).toHaveLength(1)
    expect(wrapper.findAll('[data-testid="cut-pile-after"] .pile-blade')).toHaveLength(9)
    expect(wrapper.findAll('.cut-arena .pile-blade')).toHaveLength(10)

    for (let step = 0; step < 3; step += 1) await arena.trigger('keydown', { key: 'ArrowRight' })
    await flushPromises()
    const four = computeCutGeometry({
      width: 760,
      total: 78,
      ratio: cutRatioFromValue(4, 78),
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    })
    expect(wrapper.get('[data-testid="cut-before-count"]').text()).toBe('前 4 张')
    expect(wrapper.findAll('[data-testid="cut-pile-before"] .pile-blade')).toHaveLength(4)
    expect(wrapper.findAll('[data-testid="cut-pile-after"] .pile-blade')).toHaveLength(9)
    expect(cssNumber(arena.element, '--cut-before-width')).toBeCloseTo(four.beforeWidth, 1)
    expect(cssNumber(arena.element, '--cut-after-width')).toBeCloseTo(four.afterWidth, 1)
    expect(cssNumber(arena.element, '--cut-seam-x')).toBeCloseTo(four.seamX, 1)
    expect(four.beforeWidth).toBeGreaterThanOrEqual(four.cardWidth)

    await arena.trigger('keydown', { key: 'End' })
    await flushPromises()
    expect(wrapper.findAll('[data-testid="cut-pile-before"] .pile-blade')).toHaveLength(9)
    expect(wrapper.findAll('[data-testid="cut-pile-after"] .pile-blade')).toHaveLength(1)
    expect(wrapper.findAll('.cut-arena .card-back-image')).toHaveLength(10)
  })

  it('keeps the handle grab offset during continuous drag and settles to the nearest cut on release', async () => {
    const wrapper = await mountDeck()
    const arena = wrapper.get('[data-testid="cut-arena"]').element
    const stage = wrapper.get('[data-testid="cut-stage"]')
    const handle = wrapper.get('[data-testid="cut-handle"]').element
    stubArena(arena)
    const g = geometry()
    const seam = 100 + g.seamMinX + g.travel * 0.5
    const grabOffset = 14

    handle.dispatchEvent(pointerEvent('pointerdown', { clientX: seam + grabOffset, pointerId: 12 }))
    await flushPromises()
    expect(wrapper.get('[data-testid="cut-before-count"]').text()).toBe('前 39 张')
    expect(stage.classes()).toContain('is-dragging')
    expect(cssNumber(stage.element, '--cut-ratio')).toBe(0.5)

    const delta = g.travel * 0.25 + 2
    arena.dispatchEvent(
      pointerEvent('pointermove', { clientX: seam + grabOffset + delta, pointerId: 12 }),
    )
    await flushPromises()
    const continuous = 0.5 + delta / g.travel
    expect(wrapper.get('[data-testid="cut-before-count"]').text()).toBe('前 58 张')
    expect(wrapper.get('[data-testid="cut-after-count"]').text()).toBe('后 20 张')
    expect(wrapper.get('[data-testid="cut-arena"]').attributes('aria-valuenow')).toBe('58')
    expect(cssNumber(stage.element, '--cut-ratio')).toBeCloseTo(continuous, 4)
    expect(cssNumber(arena, '--cut-seam-x')).toBeCloseTo(g.seamMinX + g.travel * continuous, 1)

    arena.dispatchEvent(
      pointerEvent('pointerup', { clientX: seam + grabOffset + delta, pointerId: 12 }),
    )
    await flushPromises()
    expect(stage.classes()).not.toContain('is-dragging')
    expect(wrapper.get('[data-testid="cut-before-count"]').text()).toBe('前 58 张')
    expect(cssNumber(stage.element, '--cut-ratio')).toBeCloseTo(57 / 76, 4)
  })

  it('does not seek on pointerdown, ignores six-pixel jitter, and leaves a vertical gesture to scrolling', async () => {
    const wrapper = await mountDeck()
    const arena = wrapper.get('[data-testid="cut-arena"]').element
    const stage = wrapper.get('[data-testid="cut-stage"]')
    stubArena(arena)
    const x = clientXForCut(20)

    arena.dispatchEvent(pointerEvent('pointerdown', { clientX: x, pointerId: 14 }))
    arena.dispatchEvent(pointerEvent('pointermove', { clientX: x + 6, clientY: 2, pointerId: 14 }))
    await flushPromises()
    expect(wrapper.get('[data-testid="cut-before-count"]').text()).toBe('前 39 张')
    expect(stage.classes()).not.toContain('is-dragging')
    arena.dispatchEvent(pointerEvent('pointerup', { clientX: x + 6, pointerId: 14 }))
    await flushPromises()
    expect(wrapper.get('[data-testid="cut-before-count"]').text()).toBe('前 21 张')

    arena.dispatchEvent(
      pointerEvent('pointerdown', { clientX: clientXForCut(65), clientY: 100, pointerId: 15 }),
    )
    arena.dispatchEvent(
      pointerEvent('pointermove', { clientX: clientXForCut(65) + 3, clientY: 130, pointerId: 15 }),
    )
    arena.dispatchEvent(
      pointerEvent('pointerup', { clientX: clientXForCut(65) + 3, clientY: 130, pointerId: 15 }),
    )
    await flushPromises()
    expect(wrapper.get('[data-testid="cut-before-count"]').text()).toBe('前 21 张')
    expect(stage.classes()).not.toContain('is-dragging')
    expect(wrapper.emitted('event')).toBeUndefined()
  })

  it('updates the hint copy to describe the visible seam handle and tapping behavior', async () => {
    const wrapper = await mountDeck()
    expect(wrapper.get('.visual-hint').text()).toBe(COPY.deck.cutHint)
    expect(wrapper.get('.visual-hint').text()).toContain('轻点牌面')
    expect(wrapper.get('.visual-hint').text()).toContain('左右拖动')
    expect(wrapper.findAll('.cut-seam__arrow')).toHaveLength(2)
    expect(wrapper.get('[data-testid="cut-handle"]').classes()).toContain('cut-seam__handle')
  })

  it('converges for 240ms before emitting once in full mode and commits immediately in reduced or off modes', async () => {
    vi.useFakeTimers()
    const wrapper = await mountDeck({ animationMode: 'full' })
    const confirm = wrapper.get('[data-testid="cut-confirm"]')
    await confirm.trigger('click')
    expect(wrapper.get('[data-testid="cut-stage"]').classes()).toContain('is-confirmed')
    expect(confirm.attributes('disabled')).toBeDefined()
    await vi.advanceTimersByTimeAsync(239)
    expect(wrapper.emitted('event')).toBeUndefined()
    await confirm.trigger('click')
    await vi.advanceTimersByTimeAsync(1)
    expect(wrapper.emitted('event')).toEqual([[{ type: 'CUT_CONFIRMED', cutIndex: 39 }]])
    await vi.advanceTimersByTimeAsync(500)
    expect(wrapper.emitted('event')).toHaveLength(1)
    wrapper.unmount()

    for (const animationMode of ['reduced', 'off'] as const) {
      const immediate = await mountDeck({ animationMode })
      await immediate.get('[data-testid="cut-confirm"]').trigger('click')
      expect(immediate.emitted('event')).toEqual([[{ type: 'CUT_CONFIRMED', cutIndex: 39 }]])
      immediate.unmount()
    }
  })

  it('cancels pending confirmation when leaving cutting, failing, or unmounting', async () => {
    vi.useFakeTimers()
    const wrapper = await mountDeck({ animationMode: 'full', actionFailureSerial: 0 })
    await wrapper.get('[data-testid="cut-confirm"]').trigger('click')
    await vi.advanceTimersByTimeAsync(100)
    await wrapper.setProps({ actionFailureSerial: 1 })
    expect(wrapper.get('[data-testid="cut-confirm"]').text()).toBe('确认切牌')
    await vi.advanceTimersByTimeAsync(500)
    expect(wrapper.emitted('event')).toBeUndefined()

    await wrapper.get('[data-testid="cut-confirm"]').trigger('click')
    await vi.advanceTimersByTimeAsync(80)
    await wrapper.setProps({ session: createSpreadingSession() })
    await vi.advanceTimersByTimeAsync(1000)
    expect(
      wrapper.emitted('event')?.flat().some((event) => (event as { type: string }).type === 'CUT_CONFIRMED'),
    ).toBe(false)
    wrapper.unmount()

    const pending = await mountDeck({ animationMode: 'full' })
    await pending.get('[data-testid="cut-confirm"]').trigger('click')
    pending.unmount()
    await vi.advanceTimersByTimeAsync(500)
    expect(pending.emitted('event')).toBeUndefined()
  })
})
