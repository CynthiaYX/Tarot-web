import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { COPY } from '@/content/copy'
import { THREE_CARD_SPREAD } from '@/content/tarot'
import type { ReadingSession } from '@/domain/tarot'
import { BUNDLED_TAROT_ASSET_PATHS } from '@/features/reading/view-runtime'
import { computeCutGeometry, cutRatioFromValue } from '@/features/reading/cut-layout'
import { getBrowserStubs } from '@/test/component/browser-stubs'
import {
  createCompletedSession,
  createCuttingSession,
  createPendingSelection,
  createPlacedSession,
  createQuestionSession,
  createReadySession,
  createRevealingSession,
  createSelectingSession,
  createShufflingSession,
  createSpreadingSession,
} from '@/test/component/fixtures'
import { mountWebComponent, type WebMountResult } from '@/test/component/harness'
import TarotDeck from './TarotDeck.vue'

const propsFor = (session: ReadingSession) => ({
  session,
  spread: THREE_CARD_SPREAD,
  pendingDrawnCard: null,
  animationMode: 'off' as const,
  assets: {},
})

const ORIGINAL_INNER_WIDTH = window.innerWidth
const attachedWrappers: Array<WebMountResult['wrapper']> = []

afterEach(() => {
  for (const wrapper of attachedWrappers.splice(0)) wrapper.unmount()
  vi.useRealTimers()
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    writable: true,
    value: ORIGINAL_INNER_WIDTH,
  })
})

function cssVariable(target: Element | { element: Element }, name: string): string {
  const element = 'element' in target ? target.element : target
  return (element as HTMLElement).style.getPropertyValue(name)
}

function cssNumber(target: Element | { element: Element }, name: string): number {
  return Number.parseFloat(cssVariable(target, name))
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

function stubCutArenaRect(arena: Element, left = 100, width = 760): void {
  const rect = {
    x: left,
    y: 10,
    top: 10,
    left,
    width,
    height: 200,
    right: left + width,
    bottom: 210,
    toJSON: () => ({}),
  } as DOMRect
  vi.spyOn(arena, 'getBoundingClientRect').mockReturnValue(rect)
}

function cutGeometryFor(width = 760) {
  return computeCutGeometry({
    width,
    total: 78,
    ratio: 0.5,
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
  })
}

/** 按真实有效行程取点，测试不再假设整条舞台宽度都是滑杆行程。 */
function cutClientX(preview: number, left = 100, width = 760): number {
  const geometry = cutGeometryFor(width)
  const ratio = cutRatioFromValue(preview, 78)
  return left + geometry.seamMinX + geometry.travel * ratio
}

/** 切点前/后数量、滑杆读屏状态、舞台比例与背景双柔光都由同一个 cutPreview 推导。 */
function expectCutPreview(wrapper: WebMountResult['wrapper'], preview: number): void {
  const total = 78
  const after = total - preview
  const ratio = (preview - 1) / (total - 2)
  const arena = wrapper.get('[data-testid="cut-arena"]')
  expect(arena.attributes('aria-valuenow')).toBe(String(preview))
  expect(arena.attributes('aria-valuetext')).toBe(`切点前 ${preview} 张，切点后 ${after} 张`)
  expect(wrapper.get('[data-testid="cut-before-count"]').text()).toBe(`前 ${preview} 张`)
  expect(wrapper.get('[data-testid="cut-after-count"]').text()).toBe(`后 ${after} 张`)
  const background = wrapper.get('[data-testid="deck-celestial-background"]')
  expect(cssNumber(background, '--cut-left-x')).toBe(Number((9 + ratio * 45).toFixed(2)))
  expect(cssNumber(background, '--cut-right-x')).toBe(Number((91 - ratio * 41).toFixed(2)))
  expect(cssNumber(wrapper.get('[data-testid="cut-stage"]'), '--cut-ratio')).toBe(
    Number(ratio.toFixed(4)),
  )
}

function selectingWithLockedDeckIndexes(...deckIndexes: number[]): ReadingSession {
  const base = createSelectingSession(1)
  const template = base.drawnCards[0]
  if (!template) throw new Error('expected a drawn-card template in fixture')
  return {
    ...base,
    drawnCards: deckIndexes.map((deckIndex, index) => ({
      ...template,
      cardId: base.deckOrder[deckIndex] ?? template.cardId,
      deckIndex,
      drawOrder: index + 1,
      positionId: THREE_CARD_SPREAD.positions[index]?.id ?? 'situation',
    })),
  }
}

/** 从展牌阶段进入选牌阶段，模拟真实父子流里会触发的阶段/锁定 watcher 与布局测量。 */
async function mountSelectingViaSpread(
  session: ReadingSession,
  options: { attach?: boolean } = {},
): Promise<WebMountResult['wrapper']> {
  const { wrapper } = await mountWebComponent(TarotDeck, {
    props: propsFor(createSpreadingSession()),
    ...(options.attach ? { attachTo: document.body } : {}),
  })
  if (options.attach) attachedWrappers.push(wrapper)
  await wrapper.setProps({ session })
  await flushPromises()
  return wrapper
}

function focusCard(wrapper: WebMountResult['wrapper'], deckIndex: number): HTMLElement {
  const element = wrapper.get(`[data-testid="deck-card-${deckIndex}"]`).element as HTMLElement
  element.focus()
  return element
}

describe('TarotDeck component', () => {
  describe('card backs, slots and the celestial backdrop', () => {
    it('uses bundled PNG card backs for the decorative cards, piles and visible slots', async () => {
      const phases = [
        [createReadySession(), 11],
        [createCuttingSession(), 18],
        [createSpreadingSession(), 78],
        [createSelectingSession(), 78],
        [createPlacedSession(), 3],
        [createRevealingSession(), 3],
      ] as const

      for (const [session, expectedCount] of phases) {
        const { wrapper } = await mountWebComponent(TarotDeck, { props: propsFor(session) })
        const images = wrapper.findAll('.card-back-image')
        expect(images).toHaveLength(expectedCount)
        expect(
          images.every((image) => image.attributes('src') === BUNDLED_TAROT_ASSET_PATHS.cardBack),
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
      expect(empty.findAll('.spread-slot .flip-card')).toHaveLength(3)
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

      expect(oneDrawn.findAll('.spread-slot .flip-card')).toHaveLength(3)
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
      'keeps the %s celestial backdrop mounted on the deck across spread, selection, reveal and interpretation',
      async (animationMode) => {
        vi.useFakeTimers()
        const { wrapper } = await mountWebComponent(TarotDeck, {
          props: { ...propsFor(createSpreadingSession()), animationMode },
        })

        const root = wrapper.get('[data-testid="tarot-deck"]')
        const background = wrapper.get('[data-testid="deck-celestial-background"]')
        const backgroundElement = background.element
        expect(root.classes()).toEqual(
          expect.arrayContaining([
            `mode-${animationMode}`,
            'phase-spreading',
            'has-celestial-background',
          ]),
        )
        expect(background.attributes('aria-hidden')).toBe('true')
        expect(background.classes()).toEqual(
          expect.arrayContaining([`mode-${animationMode}`, 'phase-spreading']),
        )
        expect(background.element.parentElement).toBe(root.element)
        expect(background.findAll('.cut-light--before')).toHaveLength(1)
        expect(background.findAll('.cut-light--after')).toHaveLength(1)
        expect(wrapper.findAll('[data-testid^="deck-card-"]')).toHaveLength(78)
        expect(wrapper.get('.visual-hint').text()).toBe('牌阵正在展开…')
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
        // 展牌阶段牌已全部渲染但不可选，点击牌位/牌背都不会产生语义事件。
        expect(
          wrapper
            .findAll('[data-testid^="deck-card-"]')
            .every((card) => card.attributes('disabled') !== undefined),
        ).toBe(true)
        await wrapper.get('[data-testid="slot-situation"]').trigger('click')
        await wrapper.get('[data-testid="deck-card-0"]').trigger('click')
        expect(wrapper.emitted('event')).toBeUndefined()

        await wrapper.setProps({ session: createSelectingSession() })
        expect(wrapper.get('[data-testid="deck-celestial-background"]').element).toBe(
          backgroundElement,
        )
        expect(root.classes()).toEqual(
          expect.arrayContaining([`mode-${animationMode}`, 'phase-selecting']),
        )
        expect(
          wrapper
            .findAll('.spread-slot')
            .every((slot, index) => slot.element === spreadingSlotElements[index]),
        ).toBe(true)
        expect(wrapper.findAll('[data-testid^="deck-card-"]')).toHaveLength(78)
        for (const deckIndex of [0, 39, 77]) {
          expect(wrapper.get('[data-testid="deck-celestial-background"]').element).toBe(
            backgroundElement,
          )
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
        expect(root.classes()).toContain('phase-placed')
        expect(wrapper.find('[data-testid="deck-scroll"]').exists()).toBe(false)
        expect(wrapper.findAll('[data-testid^="deck-card-"]')).toHaveLength(0)
        expect(wrapper.findAll('[data-testid^="slot-"]')).toHaveLength(3)

        await wrapper.setProps({ session: createRevealingSession() })
        expect(wrapper.get('[data-testid="deck-celestial-background"]').element).toBe(
          backgroundElement,
        )
        expect(root.classes()).toContain('phase-revealing')
        // 第三张翻牌完成后直接 completed，不再经过 interpreting 展示阶段。
        await wrapper.setProps({ session: createCompletedSession() })
        expect(wrapper.find('[data-testid="deck-celestial-background"]').exists()).toBe(false)
        expect(root.classes()).toContain('phase-completed')
        expect(root.classes()).not.toContain('has-celestial-background')
        wrapper.unmount()
      },
    )

    it('shows the celestial backdrop in every active table phase and hides it for question/completed', async () => {
      vi.useFakeTimers()
      const activePhases = [
        ['ready', createReadySession()],
        ['shuffling', createShufflingSession()],
        ['cutting', createCuttingSession()],
        ['spreading', createSpreadingSession()],
        ['selecting', createSelectingSession()],
        ['placed', createPlacedSession()],
        ['revealing', createRevealingSession()],
      ] as const

      for (const [phase, session] of activePhases) {
        const { wrapper } = await mountWebComponent(TarotDeck, { props: propsFor(session) })
        const background = wrapper.find('[data-testid="deck-celestial-background"]')
        expect(background.exists(), `${phase} should keep the celestial backdrop`).toBe(true)
        expect(background.classes()).toContain(`phase-${phase}`)
        expect(background.element.parentElement).toBe(
          wrapper.get('[data-testid="tarot-deck"]').element,
        )
        expect(wrapper.get('[data-testid="tarot-deck"]').classes()).toContain(
          'has-celestial-background',
        )
        wrapper.unmount()
      }

      for (const session of [createQuestionSession(), createCompletedSession()]) {
        const { wrapper } = await mountWebComponent(TarotDeck, { props: propsFor(session) })
        expect(wrapper.find('[data-testid="deck-celestial-background"]').exists()).toBe(false)
        expect(wrapper.get('[data-testid="tarot-deck"]').classes()).not.toContain(
          'has-celestial-background',
        )
        wrapper.unmount()
      }
    })

    it('updates background and deck root motion mode without emitting reading events', async () => {
      vi.useFakeTimers()
      const { wrapper } = await mountWebComponent(TarotDeck, {
        props: propsFor(createSelectingSession()),
      })
      const background = wrapper.get('[data-testid="deck-celestial-background"]')
      const root = wrapper.get('[data-testid="tarot-deck"]')
      for (const animationMode of ['full', 'reduced', 'off'] as const) {
        await wrapper.setProps({ animationMode })
        expect(background.classes()).toContain(`mode-${animationMode}`)
        expect(background.classes()).toContain('phase-selecting')
        expect(root.classes()).toContain(`mode-${animationMode}`)
        expect(root.classes()).toContain('phase-selecting')
        await vi.advanceTimersByTimeAsync(30000)
        expect(wrapper.emitted('event')).toBeUndefined()
      }
      wrapper.unmount()
    })
  })

  describe('shuffle', () => {
    it.each([
      ['full', 3000],
      ['reduced', 180],
      ['off', 0],
    ] as const)(
      'keeps the 11-card decorative stack idle in ready and completes %s shuffle once after %i ms',
      async (animationMode, duration) => {
        vi.useFakeTimers()
        const ready = createReadySession()
        const originalDeckOrder = [...ready.deckOrder]
        const { wrapper } = await mountWebComponent(TarotDeck, {
          props: { ...propsFor(ready), animationMode },
        })
        const root = wrapper.get('[data-testid="tarot-deck"]')
        const stage = wrapper.get('[data-testid="shuffle-stage"]')
        const stack = wrapper.get('[data-testid="shuffle-stack"]').element
        const cards = wrapper.findAll('[data-testid="shuffle-stack"] .shuffle-card')

        expect(cards).toHaveLength(11)
        expect(
          wrapper.findAll('[data-testid="shuffle-stack"] .shuffle-card .card-back-image'),
        ).toHaveLength(11)
        expect(stage.attributes('role')).toBe('img')
        expect(stage.attributes('aria-label')).toBe(COPY.phases.ready)
        expect(wrapper.get('[data-testid="shuffle-stack"]').attributes('aria-hidden')).toBe('true')
        const delays = [0, 0, 28, 28, 56, 56, 84, 84, 112, 112, 140]
        cards.forEach((card, index) => {
          const lane = Math.floor(index / 2)
          expect(card.classes()).toContain(
            `shuffle-card--${index % 2 === 0 ? 'left' : 'right'}`,
          )
          expect(card.attributes('data-testid')).toBe(`shuffle-card-${index}`)
          expect(cssNumber(card.element, '--shuffle-delay')).toBe(delays[index])
          expect(cssNumber(card.element, '--shuffle-delay')).toBe(lane * 28)
          expect(cssNumber(card.element, '--shuffle-duration')).toBe(3000 - delays[index]!)
          // 每张装饰牌的延迟 + 时长都恰为 3s，语义完成事件仍按整体 3s 调度一次。
          expect(
            cssNumber(card.element, '--shuffle-delay') +
              cssNumber(card.element, '--shuffle-duration'),
          ).toBe(3000)
        })
        expect(root.classes()).toEqual(
          expect.arrayContaining([`mode-${animationMode}`, 'phase-ready']),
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
        expect(root.classes()).toEqual(
          expect.arrayContaining([`mode-${animationMode}`, 'phase-shuffling']),
        )
        expect(stage.attributes('aria-label')).toBe(COPY.phases.shuffling)
        expect(wrapper.findAll('[data-testid="shuffle-stack"] .shuffle-card')).toHaveLength(11)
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

    it('retryAnimationEvent reschedules a pending shuffle once and is inert in other phases', async () => {
      vi.useFakeTimers()
      const { wrapper } = await mountWebComponent(TarotDeck, {
        props: { ...propsFor(createShufflingSession()), animationMode: 'full' },
      })
      const exposed = wrapper.vm as unknown as { retryAnimationEvent: () => void }

      await vi.advanceTimersByTimeAsync(3000)
      expect(wrapper.emitted('event')).toEqual([
        [{ type: 'SHUFFLE_ANIMATION_FINISHED' }],
      ])

      exposed.retryAnimationEvent()
      await vi.advanceTimersByTimeAsync(2999)
      expect(wrapper.emitted('event')).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(1)
      expect(wrapper.emitted('event')).toEqual([
        [{ type: 'SHUFFLE_ANIMATION_FINISHED' }],
        [{ type: 'SHUFFLE_ANIMATION_FINISHED' }],
      ])

      await wrapper.setProps({ session: createCuttingSession() })
      exposed.retryAnimationEvent()
      await vi.advanceTimersByTimeAsync(10000)
      expect(wrapper.emitted('event')).toHaveLength(2)
      wrapper.unmount()
    })
  })

  describe('cut arena', () => {
    it('exposes the cut arena as a focusable slider with paired piles and accessible readouts', async () => {
      const { wrapper } = await mountWebComponent(TarotDeck, {
        props: propsFor(createCuttingSession()),
      })
      const arena = wrapper.get('[data-testid="cut-arena"]')
      const stage = wrapper.get('[data-testid="cut-stage"]')
      const background = wrapper.get('[data-testid="deck-celestial-background"]')
      const confirm = wrapper.get('[data-testid="cut-confirm"]')

      expect(arena.attributes('role')).toBe('slider')
      expect(arena.attributes('tabindex')).toBe('0')
      expect(arena.attributes('aria-label')).toBe('选择切牌位置')
      expect(arena.attributes('aria-valuemin')).toBe('1')
      expect(arena.attributes('aria-valuemax')).toBe('77')
      expect(arena.attributes('aria-disabled')).toBe('false')
      expect(arena.attributes('aria-valuetext')).toBe('切点前 39 张，切点后 39 张')
      expect(wrapper.findAll('.cut-pile--before .pile-blade')).toHaveLength(9)
      expect(wrapper.findAll('.cut-pile--after .pile-blade')).toHaveLength(9)
      expect(wrapper.findAll('.cut-arena .card-back-image')).toHaveLength(18)
      expect(wrapper.findAll('.pile-blade')).toHaveLength(18)
      expect(confirm.text()).toBe('确认切牌')
      expect(confirm.attributes('disabled')).toBeUndefined()
      expect(wrapper.get('.visual-hint').text()).toBe(COPY.deck.cutHint)
      expect(stage.classes()).not.toContain('is-dragging')
      expect(stage.classes()).not.toContain('is-confirmed')
      expect(background.classes()).toContain('phase-cutting')
      expect(background.element.parentElement).toBe(
        wrapper.get('[data-testid="tarot-deck"]').element,
      )
      expectCutPreview(wrapper, 39)
      expect(cssVariable(background, '--cut-left-x')).not.toBe('')
      expect(cssVariable(background, '--cut-right-x')).not.toBe('')
      expect(wrapper.emitted('event')).toBeUndefined()
      wrapper.unmount()
    })

    it('maps ArrowLeft/Down to -1, ArrowRight/Up to +1, Home to 1 and End to 77, clamping preview and lights without committing', async () => {
      const { wrapper } = await mountWebComponent(TarotDeck, {
        props: propsFor(createCuttingSession()),
      })
      const arena = wrapper.get('[data-testid="cut-arena"]')

      await arena.trigger('keydown', { key: 'Home' })
      expectCutPreview(wrapper, 1)
      await arena.trigger('keydown', { key: 'ArrowLeft' })
      expectCutPreview(wrapper, 1)
      await arena.trigger('keydown', { key: 'ArrowDown' })
      expectCutPreview(wrapper, 1)
      await arena.trigger('keydown', { key: 'ArrowRight' })
      expectCutPreview(wrapper, 2)
      await arena.trigger('keydown', { key: 'ArrowUp' })
      expectCutPreview(wrapper, 3)
      await arena.trigger('keydown', { key: 'ArrowDown' })
      expectCutPreview(wrapper, 2)
      await arena.trigger('keydown', { key: 'End' })
      expectCutPreview(wrapper, 77)
      await arena.trigger('keydown', { key: 'ArrowRight' })
      expectCutPreview(wrapper, 77)
      await arena.trigger('keydown', { key: 'ArrowUp' })
      expectCutPreview(wrapper, 77)
      await arena.trigger('keydown', { key: 'ArrowDown' })
      expectCutPreview(wrapper, 76)
      await arena.trigger('keydown', { key: 'ArrowLeft' })
      expectCutPreview(wrapper, 75)
      await arena.trigger('keydown', { key: 'arrowLeft' })
      expectCutPreview(wrapper, 75)
      await arena.trigger('keydown', { key: 'a' })
      await arena.trigger('keydown', { key: 'Tab' })
      expectCutPreview(wrapper, 75)

      // 极端切点的双柔光比例：切点 1 → 9%/91%，切点 77 → 54%/50%。
      const background = wrapper.get('[data-testid="deck-celestial-background"]')
      await arena.trigger('keydown', { key: 'Home' })
      expect(cssNumber(background, '--cut-left-x')).toBe(9)
      expect(cssNumber(background, '--cut-right-x')).toBe(91)
      await arena.trigger('keydown', { key: 'End' })
      expect(cssNumber(background, '--cut-left-x')).toBe(54)
      expect(cssNumber(background, '--cut-right-x')).toBe(50)

      expect(wrapper.emitted('event')).toBeUndefined()
      expect(wrapper.get('[data-testid="cut-confirm"]').attributes('disabled')).toBeUndefined()
      wrapper.unmount()
    })

    it('previews horizontal pointer drags live in counts and lights, then keeps the preview on pointerup without committing', async () => {
      const { wrapper } = await mountWebComponent(TarotDeck, {
        props: propsFor(createCuttingSession()),
      })
      const arena = wrapper.get('[data-testid="cut-arena"]').element
      const stage = wrapper.get('[data-testid="cut-stage"]')
      stubCutArenaRect(arena, 100, 760)

      // 按下只进入待定态，不能因为手指落得偏一点就瞬间改切点。
      arena.dispatchEvent(pointerEvent('pointerdown', { clientX: cutClientX(12), pointerId: 1 }))
      await flushPromises()
      expectCutPreview(wrapper, 39)
      expect(stage.classes()).not.toContain('is-dragging')
      expect(stage.classes()).not.toContain('is-confirmed')
      expect(wrapper.emitted('event')).toBeUndefined()

      // 横向越过分界阈值后，整片牌面都能直接拖到指针所在的切点。
      arena.dispatchEvent(pointerEvent('pointermove', { clientX: cutClientX(20), pointerId: 1 }))
      await flushPromises()
      expectCutPreview(wrapper, 20)
      expect(stage.classes()).toContain('is-dragging')
      arena.dispatchEvent(pointerEvent('pointermove', { clientX: cutClientX(39), pointerId: 1 }))
      await flushPromises()
      expectCutPreview(wrapper, 39)
      arena.dispatchEvent(pointerEvent('pointermove', { clientX: cutClientX(58), pointerId: 1 }))
      await flushPromises()
      expectCutPreview(wrapper, 58)
      expect(stage.classes()).toContain('is-dragging')
      expect(wrapper.emitted('event')).toBeUndefined()

      arena.dispatchEvent(pointerEvent('pointerup', { clientX: cutClientX(58), pointerId: 1 }))
      await flushPromises()
      // pointerup 只结束拖动，不提交；预览停在拖动终点。
      expectCutPreview(wrapper, 58)
      expect(stage.classes()).not.toContain('is-dragging')
      expect(stage.classes()).not.toContain('is-confirmed')
      expect(wrapper.emitted('event')).toBeUndefined()
      expect(wrapper.get('[data-testid="cut-confirm"]').attributes('disabled')).toBeUndefined()

      await wrapper.get('[data-testid="cut-confirm"]').trigger('click')
      expect(wrapper.emitted('event')).toEqual([
        [{ type: 'CUT_CONFIRMED', cutIndex: 58 }],
      ])
      expect(stage.classes()).toContain('is-confirmed')
      expect(wrapper.get('[data-testid="cut-confirm"]').attributes('disabled')).toBeDefined()
      expect(wrapper.get('[data-testid="cut-confirm"]').text()).toBe('已确认切牌')
      expect(wrapper.get('[data-testid="cut-arena"]').attributes('aria-disabled')).toBe('true')

      // 确认后再次点击或拖动都被忽略，不会重复提交。
      await wrapper.get('[data-testid="cut-confirm"]').trigger('click')
      arena.dispatchEvent(pointerEvent('pointerdown', { clientX: 120, pointerId: 2 }))
      arena.dispatchEvent(pointerEvent('pointermove', { clientX: 800, pointerId: 2 }))
      arena.dispatchEvent(pointerEvent('pointerup', { clientX: 800, pointerId: 2 }))
      await flushPromises()
      expect(wrapper.emitted('event')).toHaveLength(1)
      expectCutPreview(wrapper, 58)
      wrapper.unmount()
    })

    it('selects a cut point on pointer tap without dragging and clamps coordinates outside the arena', async () => {
      const { wrapper } = await mountWebComponent(TarotDeck, {
        props: propsFor(createCuttingSession()),
      })
      const arena = wrapper.get('[data-testid="cut-arena"]').element
      stubCutArenaRect(arena, 100, 760)

      // 非主按钮/非主指针不启动拖动。
      arena.dispatchEvent(pointerEvent('pointerdown', { clientX: cutClientX(16), button: 2 }))
      arena.dispatchEvent(pointerEvent('pointerdown', { clientX: cutClientX(16), isPrimary: false }))
      await flushPromises()
      expectCutPreview(wrapper, 39)
      expect(wrapper.get('[data-testid="cut-stage"]').classes()).not.toContain('is-dragging')

      // 按下不改值；没有横移时在抬起位置落点，不提交。
      arena.dispatchEvent(pointerEvent('pointerdown', { clientX: cutClientX(16), pointerId: 3 }))
      await flushPromises()
      expectCutPreview(wrapper, 39)
      expect(wrapper.get('[data-testid="cut-stage"]').classes()).not.toContain('is-dragging')
      arena.dispatchEvent(pointerEvent('pointermove', { clientX: cutClientX(16) + 6, pointerId: 3 }))
      await flushPromises()
      expectCutPreview(wrapper, 39)
      expect(wrapper.get('[data-testid="cut-stage"]').classes()).not.toContain('is-dragging')
      arena.dispatchEvent(pointerEvent('pointerup', { clientX: cutClientX(16), pointerId: 3 }))
      await flushPromises()
      expectCutPreview(wrapper, 16)
      expect(wrapper.emitted('event')).toBeUndefined()

      // 超出左右边界时夹到 1 与 77。
      arena.dispatchEvent(pointerEvent('pointerdown', { clientX: -400, pointerId: 4 }))
      await flushPromises()
      expectCutPreview(wrapper, 16)
      arena.dispatchEvent(pointerEvent('pointerup', { clientX: -400, pointerId: 4 }))
      await flushPromises()
      expectCutPreview(wrapper, 1)
      arena.dispatchEvent(pointerEvent('pointerdown', { clientX: -400, pointerId: 7 }))
      arena.dispatchEvent(pointerEvent('pointermove', { clientX: 5000, pointerId: 7 }))
      await flushPromises()
      expectCutPreview(wrapper, 77)
      arena.dispatchEvent(pointerEvent('pointerup', { clientX: 5000, pointerId: 7 }))
      await flushPromises()
      expectCutPreview(wrapper, 77)
      expect(wrapper.emitted('event')).toBeUndefined()

      await wrapper.get('[data-testid="cut-confirm"]').trigger('click')
      expect(wrapper.emitted('event')).toEqual([
        [{ type: 'CUT_CONFIRMED', cutIndex: 77 }],
      ])
      wrapper.unmount()
    })

    it.each(['pointercancel', 'lostpointercapture', 'Escape', 'blur'] as const)(
      'restores the preview captured at drag start on %s',
      async (cancelKind) => {
        const { wrapper } = await mountWebComponent(TarotDeck, {
          props: propsFor(createCuttingSession()),
        })
        const arena = wrapper.get('[data-testid="cut-arena"]')
        stubCutArenaRect(arena.element, 100, 760)

        // 开始值先由键盘从 39 调到 41；按下后滑到 20，再拖到 58。
        await arena.trigger('keydown', { key: 'ArrowRight' })
        await arena.trigger('keydown', { key: 'ArrowRight' })
        expectCutPreview(wrapper, 41)
        arena.element.dispatchEvent(pointerEvent('pointerdown', { clientX: cutClientX(20), pointerId: 5 }))
        arena.element.dispatchEvent(pointerEvent('pointermove', { clientX: cutClientX(58), pointerId: 5 }))
        await flushPromises()
        expectCutPreview(wrapper, 58)
        expect(wrapper.get('[data-testid="cut-stage"]').classes()).toContain('is-dragging')

        if (cancelKind === 'Escape') {
          const cancelEvent = new KeyboardEvent('keydown', {
            key: 'Escape',
            bubbles: true,
            cancelable: true,
          })
          arena.element.dispatchEvent(cancelEvent)
          expect(cancelEvent.defaultPrevented).toBe(true)
        } else if (cancelKind === 'blur') {
          window.dispatchEvent(new Event('blur'))
        } else {
          arena.element.dispatchEvent(pointerEvent(cancelKind, { clientX: cutClientX(58), pointerId: 5 }))
        }
        await flushPromises()

        // 恢复的是开始值 41，而不是默认 39，也不是拖动终点。
        expectCutPreview(wrapper, 41)
        expect(wrapper.get('[data-testid="cut-stage"]').classes()).not.toContain('is-dragging')
        expect(wrapper.emitted('event')).toBeUndefined()
        expect(wrapper.get('[data-testid="cut-confirm"]').attributes('disabled')).toBeUndefined()

        // 取消后还能重新确认，提交的是恢复后的预览值。
        await wrapper.get('[data-testid="cut-confirm"]').trigger('click')
        expect(wrapper.emitted('event')).toEqual([
          [{ type: 'CUT_CONFIRMED', cutIndex: 41 }],
        ])
        wrapper.unmount()
      },
    )

    it('ignores cancellation from another pointer, survives late cancel after pointerup, and restores start preview on window blur', async () => {
      const { wrapper } = await mountWebComponent(TarotDeck, {
        props: propsFor(createCuttingSession()),
      })
      const arena = wrapper.get('[data-testid="cut-arena"]').element
      const stage = wrapper.get('[data-testid="cut-stage"]')
      stubCutArenaRect(arena, 100, 760)

      arena.dispatchEvent(pointerEvent('pointerdown', { clientX: cutClientX(20), pointerId: 1 }))
      arena.dispatchEvent(pointerEvent('pointermove', { clientX: cutClientX(58), pointerId: 1 }))
      await flushPromises()
      expectCutPreview(wrapper, 58)

      // 其他指针的 cancel/lostpointercapture 不影响当前拖动。
      arena.dispatchEvent(pointerEvent('pointercancel', { clientX: 100, pointerId: 2 }))
      arena.dispatchEvent(pointerEvent('lostpointercapture', { clientX: 100, pointerId: 2 }))
      await flushPromises()
      expectCutPreview(wrapper, 58)
      expect(stage.classes()).toContain('is-dragging')

      // 窗口失去焦点视为取消，恢复拖动开始值 39。
      window.dispatchEvent(new Event('blur'))
      await flushPromises()
      expectCutPreview(wrapper, 39)
      expect(stage.classes()).not.toContain('is-dragging')

      // 正常抬起后再收到迟到的 lostpointercapture/pointercancel 不应把预览改回开始值 39。
      arena.dispatchEvent(pointerEvent('pointerdown', { clientX: cutClientX(20), pointerId: 6 }))
      arena.dispatchEvent(pointerEvent('pointermove', { clientX: cutClientX(58), pointerId: 6 }))
      arena.dispatchEvent(pointerEvent('pointerup', { clientX: cutClientX(58), pointerId: 6 }))
      await flushPromises()
      expectCutPreview(wrapper, 58)
      expect(stage.classes()).not.toContain('is-dragging')
      arena.dispatchEvent(pointerEvent('lostpointercapture', { clientX: 100, pointerId: 6 }))
      arena.dispatchEvent(pointerEvent('pointercancel', { clientX: 100, pointerId: 6 }))
      await flushPromises()
      expectCutPreview(wrapper, 58)
      expect(wrapper.emitted('event')).toBeUndefined()

      await wrapper.get('[data-testid="cut-confirm"]').trigger('click')
      expect(wrapper.emitted('event')).toEqual([
        [{ type: 'CUT_CONFIRMED', cutIndex: 58 }],
      ])
      wrapper.unmount()
    })

    it('confirms the current preview when confirm is activated before an active drag ends', async () => {
      const { wrapper } = await mountWebComponent(TarotDeck, {
        props: propsFor(createCuttingSession()),
      })
      const arena = wrapper.get('[data-testid="cut-arena"]').element
      stubCutArenaRect(arena, 100, 760)

      arena.dispatchEvent(pointerEvent('pointerdown', { clientX: cutClientX(20), pointerId: 9 }))
      arena.dispatchEvent(pointerEvent('pointermove', { clientX: cutClientX(58), pointerId: 9 }))
      await flushPromises()
      expectCutPreview(wrapper, 58)
      expect(wrapper.get('[data-testid="cut-stage"]').classes()).toContain('is-dragging')

      // 触控时第二根手指可直接点确认；此时第一根手指的拖动尚未抬起。
      await wrapper.get('[data-testid="cut-confirm"]').trigger('click')
      expect(wrapper.emitted('event')).toEqual([
        [{ type: 'CUT_CONFIRMED', cutIndex: 58 }],
      ])
      expectCutPreview(wrapper, 58)
      expect(wrapper.get('[data-testid="cut-stage"]').classes()).not.toContain('is-dragging')
      expect(wrapper.get('[data-testid="cut-confirm"]').attributes('disabled')).toBeDefined()

      // 已释放的旧指针后来抬起或被取消，不能覆盖已确认预览或重复提交。
      arena.dispatchEvent(pointerEvent('pointerup', { clientX: 100, pointerId: 9 }))
      arena.dispatchEvent(pointerEvent('lostpointercapture', { clientX: 100, pointerId: 9 }))
      await flushPromises()
      expectCutPreview(wrapper, 58)
      expect(wrapper.emitted('event')).toHaveLength(1)
      wrapper.unmount()
    })
    it('ignores pointer gestures when the arena has no measurable layout', async () => {
      const { wrapper } = await mountWebComponent(TarotDeck, {
        props: propsFor(createCuttingSession()),
      })
      const arena = wrapper.get('[data-testid="cut-arena"]').element

      // happy-dom 默认 getBoundingClientRect().width === 0。
      arena.dispatchEvent(pointerEvent('pointerdown', { clientX: 252, pointerId: 1 }))
      arena.dispatchEvent(pointerEvent('pointermove', { clientX: 500, pointerId: 1 }))
      arena.dispatchEvent(pointerEvent('pointerup', { clientX: 500, pointerId: 1 }))
      await flushPromises()
      expectCutPreview(wrapper, 39)
      expect(wrapper.get('[data-testid="cut-stage"]').classes()).not.toContain('is-dragging')
      expect(wrapper.emitted('event')).toBeUndefined()
      wrapper.unmount()
    })

    it('confirms a cut once, locks the arena/button, and emits nothing outside the cutting phase', async () => {
      const { wrapper } = await mountWebComponent(TarotDeck, {
        props: propsFor(createCuttingSession()),
      })

      await wrapper.get('[data-testid="cut-arena"]').trigger('keydown', { key: 'End' })
      expectCutPreview(wrapper, 77)
      expect(wrapper.get('.visual-hint').text()).toBe(COPY.deck.cutHint)
      await wrapper.get('[data-testid="cut-confirm"]').trigger('click')
      await wrapper.get('[data-testid="cut-confirm"]').trigger('click')
      await wrapper.get('[data-testid="cut-confirm"]').trigger('click')
      expect(wrapper.get('[data-testid="cut-confirm"]').text()).toContain('已确认切牌')
      expect(wrapper.get('[data-testid="cut-confirm"]').attributes('disabled')).toBeDefined()
      expect(wrapper.get('[data-testid="cut-arena"]').attributes('aria-disabled')).toBe('true')
      expect(wrapper.emitted('event')).toEqual([
        [{ type: 'CUT_CONFIRMED', cutIndex: 77 }],
      ])
      wrapper.unmount()

      for (const session of [
        createReadySession(),
        createSpreadingSession(),
        createPlacedSession(),
        createRevealingSession(),
      ]) {
        const { wrapper: inactive } = await mountWebComponent(TarotDeck, { props: propsFor(session) })
        const firstCard = inactive.find('[data-testid="deck-card-0"]')
        if (firstCard.exists()) await firstCard.trigger('click')
        const confirm = inactive.find('[data-testid="cut-confirm"]')
        if (confirm.exists()) await confirm.trigger('click')
        expect(inactive.emitted('event')).toBeUndefined()
        inactive.unmount()
      }
    })

    it('uses a stored cutIndex for the initial cut preview and re-locks after every failure serial increment', async () => {
      const prefilled = { ...createCuttingSession(), cutIndex: 20 }
      const { wrapper } = await mountWebComponent(TarotDeck, {
        props: { ...propsFor(prefilled), actionFailureSerial: 0 },
      })
      expectCutPreview(wrapper, 20)

      await wrapper.get('[data-testid="cut-confirm"]').trigger('click')
      await wrapper.get('[data-testid="cut-confirm"]').trigger('click')
      expect(wrapper.emitted('event')).toEqual([
        [{ type: 'CUT_CONFIRMED', cutIndex: 20 }],
      ])
      expect(wrapper.get('[data-testid="cut-confirm"]').attributes('disabled')).toBeDefined()

      // 第一次失败：父级递增 serial，内部确认锁释放；预览保持不变。
      await wrapper.setProps({ actionFailureSerial: 1 })
      expect(wrapper.get('[data-testid="cut-confirm"]').text()).toBe('确认切牌')
      expect(wrapper.get('[data-testid="cut-confirm"]').attributes('disabled')).toBeUndefined()
      expect(wrapper.get('[data-testid="cut-arena"]').attributes('aria-disabled')).toBe('false')
      expectCutPreview(wrapper, 20)
      await wrapper.get('[data-testid="cut-confirm"]').trigger('click')
      await wrapper.get('[data-testid="cut-confirm"]').trigger('click')
      expect(wrapper.emitted('event')).toHaveLength(2)
      expect(wrapper.emitted('event')?.[1]).toEqual([{ type: 'CUT_CONFIRMED', cutIndex: 20 }])
      expect(wrapper.get('[data-testid="cut-confirm"]').attributes('disabled')).toBeDefined()

      // serial 不变不会解锁；再次失败（递增到 2）解锁，且重试可使用新的切点值。
      await wrapper.setProps({ actionFailureSerial: 1 })
      await wrapper.get('[data-testid="cut-confirm"]').trigger('click')
      expect(wrapper.emitted('event')).toHaveLength(2)
      await wrapper.setProps({ actionFailureSerial: 2 })
      expect(wrapper.get('[data-testid="cut-confirm"]').attributes('disabled')).toBeUndefined()
      await wrapper.get('[data-testid="cut-arena"]').trigger('keydown', { key: 'End' })
      expectCutPreview(wrapper, 77)
      await wrapper.get('[data-testid="cut-confirm"]').trigger('click')
      expect(wrapper.emitted('event')).toEqual([
        [{ type: 'CUT_CONFIRMED', cutIndex: 20 }],
        [{ type: 'CUT_CONFIRMED', cutIndex: 20 }],
        [{ type: 'CUT_CONFIRMED', cutIndex: 77 }],
      ])
      wrapper.unmount()
    })
  })

  describe('multi-row deck layout and selection', () => {
    it('renders every logical card and emits only selectable, unlocked deck indexes', async () => {
      const { wrapper } = await mountWebComponent(TarotDeck, {
        props: propsFor(createSelectingSession(1)),
      })

      expect(wrapper.findAll('[data-testid^="deck-card-"]')).toHaveLength(78)
      expect(wrapper.get('.visual-hint').text()).toContain('从牌背中选择一张')
      expect(wrapper.get('[data-testid="deck-scroll"]').attributes('aria-label')).toBe(
        '共 78 张可选牌',
      )
      await wrapper.get('[data-testid="deck-card-0"]').trigger('click')
      await wrapper.get('[data-testid="deck-card-2"]').trigger('click')

      expect(wrapper.emitted('event')).toEqual([
        [{ type: 'CARD_SELECTED', deckIndex: 2 }],
      ])
      expect(wrapper.get('[data-testid="deck-card-0"]').text()).toContain('已选')
      wrapper.unmount()
    })

    it('marks already-selected cards as disabled dim slots with stateful labels', async () => {
      const { wrapper } = await mountWebComponent(TarotDeck, {
        props: propsFor(createSelectingSession(2)),
      })
      const root = wrapper.get('[data-testid="tarot-deck"]')
      const scroller = wrapper.get('[data-testid="deck-scroll"]')
      const cards = wrapper.findAll('[data-testid^="deck-card-"]')

      expect(cards).toHaveLength(78)
      expect(root.classes()).not.toContain('is-selecting')
      expect(scroller.attributes('aria-busy')).toBe('false')
      expect(wrapper.get('.visual-hint').text()).toBe(COPY.deck.selecting)
      expect(wrapper.get('.visual-hint').attributes('role')).toBe('status')
      expect(wrapper.get('.visual-hint').attributes('aria-live')).toBe('polite')
      expect(wrapper.get('[data-testid="deck-browser-hint"]').text()).toBe(COPY.deck.keyboardHint)
      expect(wrapper.findAll('.deck-item.locked')).toHaveLength(2)
      expect(wrapper.findAll('.deck-item.locked .card-back-image')).toHaveLength(2)

      const lockedFirst = wrapper.get('[data-testid="deck-card-0"]')
      expect(lockedFirst.classes()).toContain('locked')
      expect(lockedFirst.attributes('disabled')).toBeDefined()
      expect(lockedFirst.attributes('aria-label')).toBe('第 1 张牌，已选中')
      expect(lockedFirst.get('.deck-lock').text()).toBe('已选')

      const lockedSecond = wrapper.get('[data-testid="deck-card-1"]')
      expect(lockedSecond.classes()).toContain('locked')
      expect(lockedSecond.attributes('disabled')).toBeDefined()
      expect(lockedSecond.attributes('aria-label')).toBe('第 2 张牌，已选中')

      const available = wrapper.get('[data-testid="deck-card-2"]')
      expect(available.classes()).not.toContain('locked')
      expect(available.attributes('disabled')).toBeUndefined()
      expect(available.attributes('aria-label')).toBe('第 3 张牌，选择它')
      expect(available.get('.deck-lock').text()).toBe('牌背')
      expect(
        wrapper
          .findAll('[data-testid^="deck-card-"]')
          .slice(2)
          .every((card) => card.attributes('disabled') === undefined),
      ).toBe(true)
      wrapper.unmount()
    })

    it('lays all 78 cards into measured rows using real deck-scroll widths (606/332/1084), without paging or dropping cards', async () => {
      const wrapper = await mountSelectingViaSpread(createSelectingSession())
      const scroller = wrapper.get('[data-testid="deck-scroll"]')
      const scrollerElement = scroller.element as HTMLElement
      const root = wrapper.get('[data-testid="tarot-deck"]').element

      // 初始测量为 0 时回退 26 列 × 3 行，仍渲染全部 78 张。
      expect(scroller.attributes('data-columns')).toBe('26')
      expect(scroller.attributes('data-rows')).toBe('3')
      expect(wrapper.findAll('.deck-row')).toHaveLength(3)
      expect(wrapper.findAll('[data-testid^="deck-card-"]')).toHaveLength(78)

      const setDeckWidth = (width: number): void => {
        Object.defineProperty(scrollerElement, 'clientWidth', {
          configurable: true,
          get: () => width,
        })
      }
      const resize = async (): Promise<void> => {
        window.dispatchEvent(new Event('resize'))
        await flushPromises()
      }
      const rowSizes = (): number[] =>
        wrapper.findAll('.deck-row').map((row) => row.findAll('.deck-item').length)
      const renderedIndexes = (): number[] =>
        wrapper
          .findAll('.deck-row .deck-item')
          .map((item) => Number(item.attributes('data-deck-index')))
      const expectedIndexes = Array.from({ length: 78 }, (_, index) => index)

      // Playwright 实测 1024 视口右栏：deck-scroll clientWidth 606（不是 636）。
      // (606 - 24) / 28 = 20 列，78 = 20*3 + 18 → 20 列 × 4 行，尾行 18 张。
      Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1024 })
      setDeckWidth(606)
      await resize()
      expect(scroller.attributes('data-columns')).toBe('20')
      expect(scroller.attributes('data-rows')).toBe('4')
      expect(wrapper.findAll('.deck-row').map((row) => row.attributes('data-row'))).toEqual(['0', '1', '2', '3'])
      expect(rowSizes()).toEqual([20, 20, 20, 18])
      expect(renderedIndexes()).toEqual(expectedIndexes)
      expect(wrapper.findAll('[data-testid^="deck-card-"]')).toHaveLength(78)
      expect(wrapper.get('[data-testid="deck-browser-hint"]').text()).toBe(COPY.deck.keyboardHint)
      expect(cssVariable(root, '--fan-cell-width').trim()).not.toBe('')
      expect(cssNumber(root, '--fan-cell-width')).toBeCloseTo(29.1, 4)
      expect(cssNumber(root, '--fan-card-width')).toBeCloseTo(21.4758, 4)
      expect(cssNumber(root, '--fan-card-height')).toBeCloseTo(38.1792, 4)
      expect(cssNumber(root, '--fan-row-gap')).toBeCloseTo(4, 4)
      expect(cssNumber(root, '--fan-arc-depth')).toBeCloseTo(4.5815, 3)
      expect(cssNumber(root, '--fan-max-tilt')).toBeCloseTo(4, 2)
      expect(cssNumber(root, '--fan-cell-width')).toBeGreaterThanOrEqual(28)

      // 同一宽度改用触控指针：44px 目标下 13 列，78 = 13*6 → 13 列 × 6 行。
      getBrowserStubs().mediaQuery.setMatches('(pointer: coarse)', true)
      await resize()
      expect(scroller.attributes('data-columns')).toBe('13')
      expect(scroller.attributes('data-rows')).toBe('6')
      expect(rowSizes()).toEqual([13, 13, 13, 13, 13, 13])
      expect(renderedIndexes()).toEqual(expectedIndexes)
      expect(wrapper.get('[data-testid="deck-browser-hint"]').text()).toBe(COPY.deck.touchHint)
      expect(cssNumber(root, '--fan-cell-width')).toBeCloseTo(44.7692, 3)
      expect(cssNumber(root, '--fan-card-width')).toBeCloseTo(33.0397, 3)
      expect(cssNumber(root, '--fan-cell-width')).toBeGreaterThanOrEqual(44)
      expect(cssNumber(root, '--fan-max-tilt')).toBeCloseTo(3.44, 2)

      // 390 视口：innerWidth < 768 同样进入触控布局；实测牌带宽 332 → (332-24)/44=7 列，
      // 但 78=7*11+1 尾行仅 1 张，平衡为 6 列 × 13 行。
      getBrowserStubs().mediaQuery.setMatches('(pointer: coarse)', false)
      Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 390 })
      setDeckWidth(332)
      await resize()
      expect(scroller.attributes('data-columns')).toBe('6')
      expect(scroller.attributes('data-rows')).toBe('13')
      expect(wrapper.findAll('.deck-row')).toHaveLength(13)
      expect(rowSizes()).toEqual([6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6])
      expect(renderedIndexes()).toEqual(expectedIndexes)
      expect(wrapper.get('[data-testid="deck-browser-hint"]').text()).toBe(COPY.deck.touchHint)
      expect(cssNumber(root, '--fan-cell-width')).toBeCloseTo(51.3333, 3)
      expect(cssNumber(root, '--fan-card-width')).toBeCloseTo(37.884, 3)
      expect(cssNumber(root, '--fan-cell-width')).toBeGreaterThanOrEqual(44)

      // 1920 视口右栏：实测牌带内宽 1084 → 26 列上限 × 3 行，牌格 ≥ 28px。
      Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1920 })
      setDeckWidth(1084)
      await resize()
      expect(scroller.attributes('data-columns')).toBe('26')
      expect(scroller.attributes('data-rows')).toBe('3')
      expect(rowSizes()).toEqual([26, 26, 26])
      expect(renderedIndexes()).toEqual(expectedIndexes)
      expect(wrapper.get('[data-testid="deck-browser-hint"]').text()).toBe(COPY.deck.keyboardHint)
      expect(cssNumber(root, '--fan-cell-width')).toBeCloseTo(40.7692, 3)
      expect(cssNumber(root, '--fan-card-width')).toBeCloseTo(30.0877, 3)
      expect(cssNumber(root, '--fan-cell-width')).toBeGreaterThanOrEqual(28)
      expect(wrapper.findAll('[data-testid^="deck-card-"]')).toHaveLength(78)
      wrapper.unmount()
    })

    it('accepts real scroll offsets on the deck without hiding any cards', async () => {
      const { wrapper } = await mountWebComponent(TarotDeck, {
        props: propsFor(createSelectingSession()),
      })
      const scroller = wrapper.get('[data-testid="deck-scroll"]')
      const element = scroller.element as HTMLElement
      Object.defineProperty(element, 'scrollHeight', { configurable: true, value: 1000 })
      Object.defineProperty(element, 'clientHeight', { configurable: true, value: 300 })
      element.scrollTop = 4600
      element.scrollLeft = 4600
      await scroller.trigger('scroll')
      expect(wrapper.findAll('[data-testid^="deck-card-"]')).toHaveLength(78)
      await wrapper.get('[data-testid="deck-card-77"]').trigger('click')
      expect(wrapper.emitted('event')).toEqual([
        [{ type: 'CARD_SELECTED', deckIndex: 77 }],
      ])
      wrapper.unmount()
    })

    it('skips selected cards horizontally, wraps no further than Home/End, and moves focus with the arrow keys', async () => {
      const wrapper = await mountSelectingViaSpread(
        selectingWithLockedDeckIndexes(0, 2),
        { attach: true },
      )
      expect(wrapper.findAll('[data-testid^="deck-card-"]')).toHaveLength(78)
      // 展牌→选牌的自然切换触发初始同步，焦点标记落到第一张可选牌（牌 0、2 已选）。
      expect(wrapper.get('[data-testid="deck-card-0"]').attributes('tabindex')).toBe('-1')
      expect(wrapper.get('[data-testid="deck-card-1"]').attributes('tabindex')).toBe('0')
      expect(wrapper.get('[data-testid="deck-card-2"]').attributes('tabindex')).toBe('-1')

      const first = focusCard(wrapper, 1)
      await flushPromises()
      expect(document.activeElement).toBe(first)

      await wrapper.get('[data-testid="deck-card-1"]').trigger('keydown', { key: 'ArrowRight' })
      await flushPromises()
      // 跳过已选的 2，落到 3。
      expect(document.activeElement).toBe(wrapper.get('[data-testid="deck-card-3"]').element)
      expect(wrapper.get('[data-testid="deck-card-3"]').attributes('tabindex')).toBe('0')
      expect(wrapper.get('[data-testid="deck-card-1"]').attributes('tabindex')).toBe('-1')

      await wrapper.get('[data-testid="deck-card-3"]').trigger('keydown', { key: 'ArrowLeft' })
      await flushPromises()
      // 反向也跳过 2，落到 1。
      expect(document.activeElement).toBe(wrapper.get('[data-testid="deck-card-1"]').element)
      await wrapper.get('[data-testid="deck-card-1"]').trigger('keydown', { key: 'ArrowLeft' })
      await flushPromises()
      // 已到第一张可选牌，端点不再前进。
      expect(document.activeElement).toBe(wrapper.get('[data-testid="deck-card-1"]').element)

      await wrapper.get('[data-testid="deck-card-1"]').trigger('keydown', { key: 'Home' })
      await flushPromises()
      expect(document.activeElement).toBe(wrapper.get('[data-testid="deck-card-1"]').element)
      await wrapper.get('[data-testid="deck-card-1"]').trigger('keydown', { key: 'End' })
      await flushPromises()
      expect(document.activeElement).toBe(wrapper.get('[data-testid="deck-card-77"]').element)
      await wrapper.get('[data-testid="deck-card-77"]').trigger('keydown', { key: 'ArrowRight' })
      await flushPromises()
      expect(document.activeElement).toBe(wrapper.get('[data-testid="deck-card-77"]').element)
      await wrapper.get('[data-testid="deck-card-77"]').trigger('keydown', { key: 'ArrowLeft' })
      await flushPromises()
      expect(document.activeElement).toBe(wrapper.get('[data-testid="deck-card-76"]').element)

      expect(wrapper.emitted('event')).toBeUndefined()
    })

    it('moves focus across rows with ArrowUp/ArrowDown, skips selected targets and stops at row edges', async () => {
      const wrapper = await mountSelectingViaSpread(
        selectingWithLockedDeckIndexes(0, 27),
        { attach: true },
      )
      // 回退布局 26 列：行 0=0..25，行 1=26..51，行 2=52..77；0 与 27 已选。
      expect(wrapper.get('[data-testid="deck-scroll"]').attributes('data-columns')).toBe('26')
      expect(wrapper.get('[data-testid="deck-scroll"]').attributes('data-rows')).toBe('3')
      const focusIndex = async (deckIndex: number): Promise<void> => {
        focusCard(wrapper, deckIndex)
        await flushPromises()
      }
      const press = async (deckIndex: number, key: string): Promise<void> => {
        await wrapper.get(`[data-testid="deck-card-${deckIndex}"]`).trigger('keydown', { key })
        await flushPromises()
      }

      await focusIndex(1)
      // 1↓ 首选同列 27 已选：同行邻近的 26 可用，落到 26。
      await press(1, 'ArrowDown')
      expect(document.activeElement).toBe(wrapper.get('[data-testid="deck-card-26"]').element)
      // 26↓ 跨行到 52。
      await press(26, 'ArrowDown')
      expect(document.activeElement).toBe(wrapper.get('[data-testid="deck-card-52"]').element)
      // 末行 52↓ 无目标：焦点不动。
      await press(52, 'ArrowDown')
      expect(document.activeElement).toBe(wrapper.get('[data-testid="deck-card-52"]').element)
      // 52↑ 回到上一行同列 26。
      await press(52, 'ArrowUp')
      expect(document.activeElement).toBe(wrapper.get('[data-testid="deck-card-26"]').element)
      // 26↑ 首选同列 0 已选：同行邻近的 1 可用，落到 1。
      await press(26, 'ArrowUp')
      expect(document.activeElement).toBe(wrapper.get('[data-testid="deck-card-1"]').element)
      // 行首 1↑ 已无上一行：焦点不动。
      await press(1, 'ArrowUp')
      expect(document.activeElement).toBe(wrapper.get('[data-testid="deck-card-1"]').element)

      await focusIndex(77)
      await press(77, 'ArrowUp')
      expect(document.activeElement).toBe(wrapper.get('[data-testid="deck-card-51"]').element)
      await press(51, 'ArrowUp')
      expect(document.activeElement).toBe(wrapper.get('[data-testid="deck-card-25"]').element)
      await press(25, 'ArrowUp')
      expect(document.activeElement).toBe(wrapper.get('[data-testid="deck-card-25"]').element)
      await press(25, 'ArrowDown')
      expect(document.activeElement).toBe(wrapper.get('[data-testid="deck-card-51"]').element)

      await focusIndex(3)
      await press(3, 'ArrowDown')
      expect(document.activeElement).toBe(wrapper.get('[data-testid="deck-card-29"]').element)
      expect(wrapper.emitted('event')).toBeUndefined()
    })

    it('skips a selected preferred target in the short last row (14 columns, last row 8) and stops at the bottom edge', async () => {
      getBrowserStubs().mediaQuery.setMatches('(pointer: coarse)', true)
      const wrapper = await mountSelectingViaSpread(
        selectingWithLockedDeckIndexes(70, 71),
        { attach: true },
      )
      const scroller = wrapper.get('[data-testid="deck-scroll"]')
      Object.defineProperty(scroller.element, 'clientWidth', { configurable: true, get: () => 720 })
      window.dispatchEvent(new Event('resize'))
      await flushPromises()
      // 720 触控：可用 696，15 列尾行 3 张偏短 → 平衡 14 列 × 6 行，最后一行 70..77（8 张）。
      expect(scroller.attributes('data-columns')).toBe('14')
      expect(scroller.attributes('data-rows')).toBe('6')
      expect(wrapper.findAll('.deck-row').at(-1)?.findAll('.deck-item')).toHaveLength(8)

      const focusIndex = async (deckIndex: number): Promise<void> => {
        focusCard(wrapper, deckIndex)
        await flushPromises()
      }
      const press = async (deckIndex: number, key: string): Promise<void> => {
        await wrapper.get(`[data-testid="deck-card-${deckIndex}"]`).trigger('keydown', { key })
        await flushPromises()
      }

      // 58 位于行 4（56..69）列 2；58↓ 首选末行按比例 col1 → 71 已选；
      // 同行邻近 col0 的 70 也已选 → 继续向外落到 col2 的 72。
      await focusIndex(58)
      await press(58, 'ArrowDown')
      expect(document.activeElement).toBe(wrapper.get('[data-testid="deck-card-72"]').element)
      // 72↓ 已在末行 → 无目标，焦点留在 72。
      await press(72, 'ArrowDown')
      expect(document.activeElement).toBe(wrapper.get('[data-testid="deck-card-72"]').element)
      // 77↑ 从短尾行列 7 按比例对齐到上一行列 13 → 56+13=69。
      await focusIndex(77)
      await press(77, 'ArrowUp')
      expect(document.activeElement).toBe(wrapper.get('[data-testid="deck-card-69"]').element)
      // 69↑ 继续对齐到行 3 列 13 → 42+13=55。
      await press(69, 'ArrowUp')
      expect(document.activeElement).toBe(wrapper.get('[data-testid="deck-card-55"]').element)
      // 70 已选，但它是末行 col0；从行 4 col0 的 56↓ 首选 70 已选 → 同行 col1 的 71 已选 → col2 的 72。
      await focusIndex(56)
      await press(56, 'ArrowDown')
      expect(document.activeElement).toBe(wrapper.get('[data-testid="deck-card-72"]').element)
      expect(wrapper.emitted('event')).toBeUndefined()
    })
  })

  describe('pending placement, retries and semantic timers', () => {
    it('ignores repeated taps on a pending card and keeps it locked after placement', async () => {
      vi.useFakeTimers()
      const pending = createPendingSelection()
      const { wrapper } = await mountWebComponent(TarotDeck, {
        props: {
          ...propsFor(pending.stableSession),
          pendingDrawnCard: pending.pendingDrawnCard,
        },
      })
      const card = wrapper.get(`[data-testid="deck-card-${pending.pendingDrawnCard.deckIndex}"]`)
      expect(card.text()).toContain('已选')
      await card.trigger('click')
      await card.trigger('click')
      expect(wrapper.emitted('event')).toBeUndefined()
      await vi.runAllTimersAsync()
      expect(wrapper.emitted('event')).toEqual([
        [{ type: 'CARD_PLACEMENT_FINISHED', positionId: pending.pendingDrawnCard.positionId }],
      ])
      await wrapper.setProps({ session: createSelectingSession(1), pendingDrawnCard: null })
      await card.trigger('click')
      expect(card.text()).toContain('已选')
      expect(wrapper.emitted('event')).toHaveLength(1)
      wrapper.unmount()
    })

    it('locks the whole deck band and shows the pending flight slot, then removes pending and unlocks after placement', async () => {
      vi.useFakeTimers()
      const pending = createPendingSelection()
      const { wrapper } = await mountWebComponent(TarotDeck, {
        props: {
          ...propsFor(pending.stableSession),
          animationMode: 'full',
          pendingDrawnCard: pending.pendingDrawnCard,
          selectionLocked: true,
        },
      })
      const root = wrapper.get('[data-testid="tarot-deck"]')
      const scroller = wrapper.get('[data-testid="deck-scroll"]')
      const cards = wrapper.findAll('[data-testid^="deck-card-"]')
      const slot = wrapper.get('[data-testid="slot-situation"]')
      const pendingFlip = slot.get('.flip-card')

      expect(root.classes()).toEqual(
        expect.arrayContaining(['mode-full', 'phase-selecting', 'is-selecting']),
      )
      expect(wrapper.find('[data-testid="deck-celestial-background"]').exists()).toBe(true)
      expect(cards).toHaveLength(78)
      expect(wrapper.findAll('.deck-item.locked')).toHaveLength(1)
      expect(cards.every((card) => card.attributes('disabled') !== undefined)).toBe(true)
      expect(scroller.attributes('aria-busy')).toBe('true')
      expect(wrapper.get('.visual-hint').text()).toBe(COPY.deck.placing)
      expect(wrapper.get('[data-testid="deck-card-0"]').classes()).toContain('locked')
      expect(wrapper.get('[data-testid="deck-card-0"]').attributes('aria-label')).toBe('第 1 张牌，已选中')
      expect(wrapper.get('[data-testid="deck-card-1"]').attributes('aria-label')).toBe('第 2 张牌，选择它')

      expect(slot.classes()).not.toContain('is-empty')
      expect(slot.get('.slot-status').text()).toBe('正在落位')
      expect(pendingFlip.classes()).toContain('pending')
      expect(wrapper.findAll('.flip-card.pending')).toHaveLength(1)
      for (const variable of ['--flight-x', '--flight-y', '--flight-scale', '--flight-rotate']) {
        expect(cssVariable(pendingFlip.element, variable), variable).not.toBe('')
      }
      expect(wrapper.findAll('.spread-slot .card-face')).toHaveLength(2)
      expect(wrapper.findAll('.spread-slot .card-back-image')).toHaveLength(1)

      // full 落位语义时长 520ms：飞入未结束前不落位；重复点击牌带也不会产生选择事件。
      await cards[1]!.trigger('click')
      await wrapper.get('[data-testid="deck-card-1"]').trigger('click')
      await vi.advanceTimersByTimeAsync(519)
      expect(wrapper.emitted('event')).toBeUndefined()
      expect(pendingFlip.classes()).toContain('pending')
      await vi.advanceTimersByTimeAsync(1)
      expect(wrapper.emitted('event')).toEqual([
        [{ type: 'CARD_PLACEMENT_FINISHED', positionId: 'situation' }],
      ])

      // 父级提交成功：稳定牌局保留该槽位，pending 类移除，牌带回到可选状态。
      await wrapper.setProps({
        session: createSelectingSession(1),
        pendingDrawnCard: null,
        selectionLocked: false,
      })
      await flushPromises()
      expect(wrapper.findAll('.flip-card.pending')).toHaveLength(0)
      expect(wrapper.get('[data-testid="slot-situation"] .flip-card').classes()).not.toContain('pending')
      expect(
        wrapper.get('[data-testid="slot-situation"] .flip-card').attributes('style') ?? '',
      ).not.toContain('--flight')
      expect(wrapper.get('[data-testid="slot-situation"] .slot-status').text()).toBe('牌背')
      expect(wrapper.get('[data-testid="slot-situation"]').classes()).not.toContain('is-empty')
      expect(root.classes()).not.toContain('is-selecting')
      expect(scroller.attributes('aria-busy')).toBe('false')
      expect(wrapper.findAll('[data-testid^="deck-card-"]')).toHaveLength(78)
      expect(wrapper.findAll('.deck-item.locked')).toHaveLength(1)
      expect(wrapper.get('[data-testid="deck-card-0"]').attributes('disabled')).toBeDefined()
      expect(wrapper.get('[data-testid="deck-card-1"]').attributes('disabled')).toBeUndefined()
      expect(wrapper.get('.visual-hint').text()).toBe(COPY.deck.selecting)

      await wrapper.get('[data-testid="deck-card-1"]').trigger('click')
      expect(wrapper.emitted('event')).toEqual([
        [{ type: 'CARD_PLACEMENT_FINISHED', positionId: 'situation' }],
        [{ type: 'CARD_SELECTED', deckIndex: 1 }],
      ])
      wrapper.unmount()
    })

    it('keeps pending locked across a failed placement and retries by tapping the pending slot until unlocked', async () => {
      vi.useFakeTimers()
      const pending = createPendingSelection()
      const { wrapper } = await mountWebComponent(TarotDeck, {
        props: {
          ...propsFor(pending.stableSession),
          animationMode: 'reduced',
          pendingDrawnCard: pending.pendingDrawnCard,
          selectionLocked: true,
          actionFailureSerial: 0,
        },
      })
      const root = wrapper.get('[data-testid="tarot-deck"]')
      const slot = wrapper.get('[data-testid="slot-situation"]')

      // reduced 落位语义时长 120ms。
      await vi.advanceTimersByTimeAsync(119)
      expect(wrapper.emitted('event')).toBeUndefined()
      await vi.advanceTimersByTimeAsync(1)
      expect(wrapper.emitted('event')).toEqual([
        [{ type: 'CARD_PLACEMENT_FINISHED', positionId: 'situation' }],
      ])

      // 模拟父级提交失败：保持 pending/锁定并递增 actionFailureSerial。
      await wrapper.setProps({ actionFailureSerial: 1, selectionLocked: true })
      await flushPromises()
      expect(root.classes()).toContain('is-selecting')
      expect(wrapper.get('[data-testid="deck-scroll"]').attributes('aria-busy')).toBe('true')
      expect(
        wrapper
          .findAll('[data-testid^="deck-card-"]')
          .every((card) => card.attributes('disabled') !== undefined),
      ).toBe(true)
      expect(slot.get('.flip-card').classes()).toContain('pending')
      expect(slot.get('.slot-status').text()).toBe('正在落位')
      expect(wrapper.get('.visual-hint').text()).toBe(COPY.deck.placing)

      // 失败解锁的是失败序号，不是 pending 锁：点牌带仍被拒绝，点待落位槽可重试。
      await wrapper.get('[data-testid="deck-card-1"]').trigger('click')
      expect(wrapper.emitted('event')).toHaveLength(1)

      await slot.trigger('click')
      await vi.advanceTimersByTimeAsync(119)
      expect(wrapper.emitted('event')).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(1)
      expect(wrapper.emitted('event')).toEqual([
        [{ type: 'CARD_PLACEMENT_FINISHED', positionId: 'situation' }],
        [{ type: 'CARD_PLACEMENT_FINISHED', positionId: 'situation' }],
      ])

      // 重试成功：父级清空 pending 并解除 selectionLocked。
      await wrapper.setProps({
        session: createSelectingSession(1),
        pendingDrawnCard: null,
        selectionLocked: false,
      })
      await flushPromises()
      expect(wrapper.findAll('.flip-card.pending')).toHaveLength(0)
      expect(root.classes()).not.toContain('is-selecting')
      expect(wrapper.get('.visual-hint').text()).toBe(COPY.deck.selecting)
      await wrapper.get('[data-testid="deck-card-1"]').trigger('click')
      expect(wrapper.emitted('event')).toEqual([
        [{ type: 'CARD_PLACEMENT_FINISHED', positionId: 'situation' }],
        [{ type: 'CARD_PLACEMENT_FINISHED', positionId: 'situation' }],
        [{ type: 'CARD_SELECTED', deckIndex: 1 }],
      ])
      wrapper.unmount()
    })

    it('places the third card, folds the deck band and keeps all three filled slots enlarged for revealing', async () => {
      vi.useFakeTimers()
      const selecting = createSelectingSession(2)
      const pendingSelection = createPendingSelection()
      const pendingThird = {
        ...pendingSelection.pendingDrawnCard,
        cardId: selecting.deckOrder[2]!,
        deckIndex: 2,
        positionId: 'advice' as const,
        drawOrder: 3,
      }
      const { wrapper } = await mountWebComponent(TarotDeck, {
        props: {
          ...propsFor(selecting),
          animationMode: 'reduced',
          pendingDrawnCard: pendingThird,
          selectionLocked: true,
        },
      })
      const root = wrapper.get('[data-testid="tarot-deck"]')
      const adviceSlot = wrapper.get('[data-testid="slot-advice"]')
      const adviceElement = adviceSlot.element

      expect(root.classes()).toEqual(expect.arrayContaining(['phase-selecting', 'is-selecting']))
      expect(wrapper.findAll('[data-testid^="deck-card-"]')).toHaveLength(78)
      expect(wrapper.findAll('.deck-item.locked')).toHaveLength(3)
      expect(wrapper.findAll('.spread-slot .card-face')).toHaveLength(6)
      expect(adviceSlot.classes()).not.toContain('is-empty')
      expect(adviceSlot.get('.slot-status').text()).toBe('正在落位')
      expect(adviceSlot.get('.flip-card').classes()).toContain('pending')
      expect(wrapper.findAll('.flip-card.pending')).toHaveLength(1)

      await vi.advanceTimersByTimeAsync(119)
      expect(wrapper.emitted('event')).toBeUndefined()
      await vi.advanceTimersByTimeAsync(1)
      expect(wrapper.emitted('event')).toEqual([
        [{ type: 'CARD_PLACEMENT_FINISHED', positionId: 'advice' }],
      ])

      // 父级完成落位并进入翻牌：牌带收起，原牌位保留，pending 与飞入内联变量移除。
      await wrapper.setProps({
        session: createRevealingSession(),
        pendingDrawnCard: null,
        selectionLocked: false,
      })
      await flushPromises()
      expect(root.classes()).toEqual(
        expect.arrayContaining(['phase-revealing', 'has-celestial-background']),
      )
      expect(root.classes()).not.toContain('is-selecting')
      expect(wrapper.find('[data-testid="deck-scroll"]').exists()).toBe(false)
      expect(wrapper.find('.deck-browser').exists()).toBe(false)
      expect(wrapper.findAll('[data-testid^="deck-card-"]')).toHaveLength(0)
      expect(wrapper.findAll('.spread-slot')).toHaveLength(3)
      expect(wrapper.findAll('.spread-slot.is-empty')).toHaveLength(0)
      expect(wrapper.findAll('.spread-slot .flip-card')).toHaveLength(3)
      expect(wrapper.findAll('.spread-slot .flip-card.pending')).toHaveLength(0)
      expect(wrapper.findAll('.spread-slot .card-back-image')).toHaveLength(3)
      expect(wrapper.findAll('.slot-status').map((item) => item.text())).toEqual([
        '牌背',
        '牌背',
        '牌背',
      ])
      expect(wrapper.get('[data-testid="slot-advice"]').element).toBe(adviceElement)
      expect(wrapper.get('[data-testid="slot-advice"] .flip-card').classes()).not.toContain('pending')
      expect(wrapper.get('[data-testid="slot-advice"] .slot-status').text()).toBe('牌背')
      expect(wrapper.find('[data-testid="deck-celestial-background"]').exists()).toBe(true)
      expect(wrapper.emitted('event')).toHaveLength(1)
      wrapper.unmount()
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

    it.each([
      ['full', 620],
      ['reduced', 160],
      ['off', 0],
    ] as const)(
      'uses the %s semantic reveal timer (%i ms) with mode classes and in-flight de-duplication',
      async (animationMode, duration) => {
        vi.useFakeTimers()
        const { wrapper } = await mountWebComponent(TarotDeck, {
          props: { ...propsFor(createRevealingSession()), animationMode },
        })
        const root = wrapper.get('[data-testid="tarot-deck"]')
        expect(root.classes()).toEqual(
          expect.arrayContaining([`mode-${animationMode}`, 'phase-revealing']),
        )
        expect(wrapper.get('[data-testid="deck-celestial-background"]').classes()).toContain(
          `mode-${animationMode}`,
        )
        await wrapper.get('[data-testid="slot-situation"]').trigger('click')
        await wrapper.get('[data-testid="slot-obstacle"]').trigger('click')
        await wrapper.get('[data-testid="slot-situation"]').trigger('click')
        if (duration > 0) {
          await vi.advanceTimersByTimeAsync(duration - 1)
          expect(wrapper.emitted('event')).toBeUndefined()
          expect(
            wrapper.get('[data-testid="slot-situation"] .flip-card').classes(),
          ).toContain('flipping')
        }
        await vi.advanceTimersByTimeAsync(duration > 0 ? 1 : 0)
        expect(wrapper.emitted('event')).toEqual([
          [{ type: 'CARD_REVEAL_FINISHED', positionId: 'situation' }],
        ])
        await vi.advanceTimersByTimeAsync(2000)
        expect(wrapper.emitted('event')).toHaveLength(1)
        wrapper.unmount()
      },
    )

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
      expect(
        wrapper
          .findAll('[data-testid^="deck-card-"]')
          .every((card) => card.attributes('disabled') !== undefined),
      ).toBe(true)

      await wrapper.get('[data-testid="deck-card-2"]').trigger('click')
      expect(onEvent).not.toHaveBeenCalled()

      await wrapper.setProps({ selectionLocked: false })
      expect(wrapper.classes()).not.toContain('is-selecting')
      expect(wrapper.get('[data-testid="deck-scroll"]').attributes('aria-busy')).toBe('false')
      expect(wrapper.get('[data-testid="deck-card-2"]').attributes('disabled')).toBeUndefined()
      await wrapper.get('[data-testid="deck-card-2"]').trigger('click')
      expect(onEvent).toHaveBeenCalledTimes(1)
      expect(onEvent.mock.calls[0]?.[0]).toEqual({ type: 'CARD_SELECTED', deckIndex: 2 })
      wrapper.unmount()
    })
  })
})
