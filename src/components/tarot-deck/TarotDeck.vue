<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import CardAssetView from '@/components/reading/CardAssetView.vue'
import DeckCelestialBackground from './DeckCelestialBackground.vue'
import type {
  CardId,
  DrawnCard,
  ReadingSession,
  SpreadDefinition,
  SpreadPositionId,
} from '@/domain/tarot'
import {
  animationDuration,
  type AnimationKind,
  type AnimationMode,
} from '@/features/reading/animation'
import {
  createDeckWindow,
  type DeckWindowItem,
} from '@/features/reading/deck-window'
import type { TarotDeckRendererEvent } from '@/features/reading/reading-flow'
import {
  BUNDLED_TAROT_ASSET_PATHS,
  type CardAssetState,
} from '@/features/reading/view-runtime'
import { COPY } from '@/content/copy'
import { getTarotCardDefinition } from '@/content/tarot'

interface TarotDeckProps {
  readonly session: ReadingSession
  readonly spread: SpreadDefinition
  readonly pendingDrawnCard: DrawnCard | null
  readonly animationMode: AnimationMode
  readonly assets: Readonly<Record<string, CardAssetState>>
  readonly selectionLocked?: boolean
}

const props = defineProps<TarotDeckProps>()

const emit = defineEmits<{
  (event: 'event', value: TarotDeckRendererEvent): void
}>()

interface SliderInputEvent {
  readonly detail?: { readonly value?: unknown }
  readonly target?: { readonly value?: unknown }
}

interface ScrollInputEvent {
  readonly detail?: { readonly scrollLeft?: unknown }
  readonly currentTarget?: { readonly scrollLeft?: unknown } | null
}

const cutPreview = ref(39)
const deckCenterIndex = ref(39)
const cutConfirmed = ref(false)
const deckScrollRef = ref<HTMLElement | null>(null)
const visibleDeckStart = ref(0)
const visibleDeckEnd = ref(1)
const focusedDeckIndex = ref(0)
const scheduledPhaseEvent = ref<string | null>(null)
const placementAnimationKey = ref<string | null>(null)
const revealingPositionId = ref<SpreadPositionId | null>(null)
const revealAnimationKey = ref<string | null>(null)
const timers = new Set<ReturnType<typeof setTimeout>>()

const phase = computed(() => props.session.phase)
const showsSpreadBackground = computed(() =>
  ['spreading', 'selecting', 'placed', 'revealing', 'interpreting'].includes(
    phase.value,
  ),
)
const selectedDeckIndexes = computed(() => [
  ...props.session.drawnCards.map((card) => card.deckIndex),
  ...(props.pendingDrawnCard ? [props.pendingDrawnCard.deckIndex] : []),
])

const deckWindow = computed(() =>
  createDeckWindow(
    props.session.deckOrder,
    deckCenterIndex.value,
    selectedDeckIndexes.value,
  ),
)

// The renderer keeps all 78 logical positions in the horizontal scroller. The
// calculated window supplies the same stable identity/lock projection used by
// a future recycled renderer without changing deckIndex semantics today.
const deckItems = computed<readonly DeckWindowItem[]>(() => {
  const windowItems = new Map(
    deckWindow.value.map((item) => [item.deckIndex, item] as const),
  )
  const locked = new Set(selectedDeckIndexes.value)
  return props.session.deckOrder.map((cardId, deckIndex) => ({
    deckIndex,
    cardId,
    locked: windowItems.get(deckIndex)?.locked ?? locked.has(deckIndex),
  }))
})

const slots = computed(() => {
  const cardsByPosition = new Map(
    props.session.drawnCards.map((card) => [card.positionId, card] as const),
  )
  if (props.pendingDrawnCard) {
    cardsByPosition.set(props.pendingDrawnCard.positionId, props.pendingDrawnCard)
  }

  return props.spread.positions.map((position) => ({
    position,
    card: cardsByPosition.get(position.id) ?? null,
    pending: props.pendingDrawnCard?.positionId === position.id,
    revealed: props.session.revealedPositionIds.includes(position.id),
  }))
})

const nextRevealPositionId = computed<SpreadPositionId | null>(() => {
  if (phase.value !== 'revealing') return null
  return props.spread.revealOrder[props.session.revealedPositionIds.length] ?? null
})

function addTimer(callback: () => void, delay: number): void {
  const timer = setTimeout(() => {
    timers.delete(timer)
    callback()
  }, delay)
  timers.add(timer)
}

function clearTimers(): void {
  for (const timer of timers) clearTimeout(timer)
  timers.clear()
  placementAnimationKey.value = null
  revealAnimationKey.value = null
  revealingPositionId.value = null
}

function scheduleSemanticEvent(
  kind: AnimationKind,
  callback: () => void,
): void {
  addTimer(callback, animationDuration(props.animationMode, kind))
}

function schedulePhaseEvent(nextPhase: string): void {
  if (scheduledPhaseEvent.value === nextPhase) return

  if (nextPhase === 'shuffling') {
    scheduledPhaseEvent.value = nextPhase
    scheduleSemanticEvent('shuffle', () => {
      if (phase.value !== 'shuffling') return
      emit('event', { type: 'SHUFFLE_ANIMATION_FINISHED' })
    })
    return
  }

  if (nextPhase === 'spreading') {
    scheduledPhaseEvent.value = nextPhase
    scheduleSemanticEvent('spread', () => {
      if (phase.value !== 'spreading') return
      emit('event', { type: 'SPREAD_ANIMATION_FINISHED' })
    })
    return
  }

  if (nextPhase !== 'shuffling' && nextPhase !== 'spreading') {
    scheduledPhaseEvent.value = null
  }
}

function updateCutPreview(event: Event | SliderInputEvent): void {
  const sliderEvent = event as SliderInputEvent
  const rawValue =
    sliderEvent.detail?.value ??
    (event.target as HTMLInputElement | null)?.value ??
    sliderEvent.target?.value
  const value = typeof rawValue === 'string' ? Number(rawValue) : rawValue
  if (typeof value !== 'number' || !Number.isFinite(value)) return
  cutPreview.value = Math.min(77, Math.max(1, Math.round(value)))
}

function confirmCut(): void {
  if (phase.value !== 'cutting' || cutConfirmed.value) return
  cutConfirmed.value = true
  emit('event', { type: 'CUT_CONFIRMED', cutIndex: cutPreview.value })
}

function updateDeckCenter(event: Event | ScrollInputEvent): void {
  const scrollEvent = event as ScrollInputEvent
  const rawScrollLeft =
    scrollEvent.detail?.scrollLeft ?? scrollEvent.currentTarget?.scrollLeft
  const scrollLeft =
    typeof rawScrollLeft === 'string' ? Number(rawScrollLeft) : rawScrollLeft
  if (typeof scrollLeft !== 'number' || !Number.isFinite(scrollLeft)) return

  const domEvent = event as Event
  const target = (domEvent.currentTarget ?? domEvent.target) as HTMLElement | null
  const track = target?.querySelector<HTMLElement>('.deck-track') ?? null
  const first = track?.children.item(0) as HTMLElement | null
  const second = track?.children.item(1) as HTMLElement | null
  const measuredPitch =
    first && second
      ? second.getBoundingClientRect().left - first.getBoundingClientRect().left
      : 0
  const pitch =
    measuredPitch > 0
      ? measuredPitch
      : track && track.children.length > 0
        ? track.scrollWidth / track.children.length
        : 104
  const viewportWidth = target?.clientWidth ?? 0
  // 卡片步进随 rpx 缩放，不能再用固定 92 或 104px；用“视口中心 / 步进”反推索引，
  // 事件里发送的始终是卡片真实的 deckIndex。
  deckCenterIndex.value = Math.min(
    77,
    Math.max(0, Math.round((scrollLeft + viewportWidth / 2) / pitch - 0.5)),
  )
  measureVisibleDeckRange()
}

function selectCard(item: DeckWindowItem): void {
  if (phase.value !== 'selecting' || item.locked || props.selectionLocked) return
  emit('event', { type: 'CARD_SELECTED', deckIndex: item.deckIndex })
}

const deckPagerStatus = computed(() =>
  COPY.deck.range(visibleDeckStart.value + 1, visibleDeckEnd.value, deckItems.value.length),
)

function deckItemsInDom(): HTMLElement[] {
  return Array.from(
    deckScrollRef.value?.querySelectorAll<HTMLElement>('.deck-item') ?? [],
  )
}

function measureVisibleDeckRange(): void {
  const scroller = deckScrollRef.value
  const items = deckItemsInDom()
  const total = items.length
  if (!scroller || total === 0) {
    visibleDeckStart.value = 0
    visibleDeckEnd.value = Math.max(1, total)
    return
  }

  const viewport = scroller.getBoundingClientRect()
  // 无布局环境（组件单测）或视口尚未获得宽度时，保留整副牌的完整范围。
  if (viewport.width <= 0) {
    visibleDeckStart.value = 0
    visibleDeckEnd.value = total
    return
  }

  let first = -1
  let last = -1
  for (let index = 0; index < total; index += 1) {
    const rect = items[index]!.getBoundingClientRect()
    if (rect.left >= viewport.left - 1 && rect.right <= viewport.right + 1) {
      if (first < 0) first = index
      last = index
    }
  }

  if (first < 0) {
    // 视口窄到容不下一张完整牌时，报告最靠近中心的牌。
    const center = viewport.left + viewport.width / 2
    first = items.reduce((nearest, item, index) => {
      const rect = item.getBoundingClientRect()
      const nearestRect = items[nearest]!.getBoundingClientRect()
      return Math.abs(rect.left + rect.width / 2 - center) <
        Math.abs(nearestRect.left + nearestRect.width / 2 - center)
        ? index
        : nearest
    }, 0)
    last = first
  }

  visibleDeckStart.value = first
  visibleDeckEnd.value = last + 1
}

function canSelectDeckItem(item: DeckWindowItem): boolean {
  return phase.value === 'selecting' && !item.locked && !props.selectionLocked
}

function deckItemTabIndex(item: DeckWindowItem): number {
  return canSelectDeckItem(item) && item.deckIndex === focusedDeckIndex.value ? 0 : -1
}

function scrollDeckToIndex(index: number, align: 'start' | 'nearest'): void {
  const scroller = deckScrollRef.value
  const target = deckItemsInDom()[index]
  if (!scroller || !target) return

  if (align === 'start') {
    scroller.scrollLeft = target.offsetLeft
    return
  }

  const viewport = scroller.getBoundingClientRect()
  const rect = target.getBoundingClientRect()
  if (rect.left < viewport.left) {
    scroller.scrollLeft -= viewport.left - rect.left + 8
  } else if (rect.right > viewport.right) {
    scroller.scrollLeft += rect.right - viewport.right + 8
  }
}

function changeDeckPage(direction: -1 | 1): void {
  const total = deckItems.value.length
  if (total === 0) return
  const items = deckItemsInDom()
  const scroller = deckScrollRef.value
  const visibleCount = Math.max(1, visibleDeckEnd.value - visibleDeckStart.value)
  let targetIndex: number

  if (scroller && items.length > 1 && scroller.getBoundingClientRect().width > 0) {
    const pitch = Math.max(
      1,
      items[1]!.getBoundingClientRect().left - items[0]!.getBoundingClientRect().left,
    )
    const comfortableCount = Math.max(1, Math.floor(scroller.clientWidth / pitch))
    const overlap = comfortableCount > 2 ? 1 : 0
    const step = Math.max(1, Math.min(comfortableCount, visibleCount) - overlap)
    const currentStart = Math.min(visibleDeckStart.value, total - 1)
    targetIndex =
      direction > 0
        ? Math.min(total - 1, currentStart + step)
        : Math.max(0, currentStart - step)
  } else {
    targetIndex = direction > 0 ? total - 1 : 0
  }

  scrollDeckToIndex(targetIndex, 'start')
  measureVisibleDeckRange()
}

const canPageDeckBackward = computed(() => visibleDeckStart.value > 0)
const canPageDeckForward = computed(
  () => visibleDeckEnd.value < deckItems.value.length,
)

function focusDeckCard(index: number): void {
  if (props.selectionLocked || phase.value !== 'selecting') return
  focusedDeckIndex.value = index
  scrollDeckToIndex(index, 'nearest')
  void nextTick(() => {
    deckItemsInDom()[index]?.focus({ preventScroll: true })
  })
}

function handleDeckItemKeydown(event: KeyboardEvent, item: DeckWindowItem): void {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
  const candidates = deckItems.value.filter(
    (candidate) => !candidate.locked && phase.value === 'selecting' && !props.selectionLocked,
  )
  if (candidates.length === 0) return

  event.preventDefault()
  const currentPosition = candidates.findIndex(
    (candidate) => candidate.deckIndex === item.deckIndex,
  )
  let nextPosition: number
  if (event.key === 'Home') nextPosition = 0
  else if (event.key === 'End') nextPosition = candidates.length - 1
  else if (event.key === 'ArrowLeft') nextPosition = Math.max(0, currentPosition - 1)
  else nextPosition = Math.min(candidates.length - 1, currentPosition + 1)
  focusDeckCard(candidates[nextPosition]!.deckIndex)
}

function syncFocusedDeckCard(): void {
  if (phase.value !== 'selecting') return
  const items = deckItems.value
  const current = items[focusedDeckIndex.value]
  if (current && !current.locked) return
  focusedDeckIndex.value = items.find((item) => !item.locked)?.deckIndex ?? 0
}

function emptyAsset(cardId: CardId): CardAssetState {
  return {
    cardId,
    status: 'idle',
    source: 'bundled-placeholder',
    src: BUNDLED_TAROT_ASSET_PATHS.cardSkeleton,
    failureReason: null,
    retryable: true,
  }
}

function assetFor(cardId: CardId): CardAssetState {
  return props.assets[cardId] ?? emptyAsset(cardId)
}

function cardNameFor(cardId: CardId): string {
  return getTarotCardDefinition(cardId)?.name ?? cardId
}

function requestAssetRetry(cardId: CardId): void {
  emit('event', { type: 'ASSET_RETRY_REQUESTED', cardId })
}

function startPlacement(card: DrawnCard): void {
  const key = `${card.cardId}:${card.positionId}:${card.drawOrder}`
  if (placementAnimationKey.value === key) return
  placementAnimationKey.value = key
  scheduleSemanticEvent('placement', () => {
    if (props.pendingDrawnCard?.positionId !== card.positionId) {
      placementAnimationKey.value = null
      return
    }
    placementAnimationKey.value = null
    emit('event', {
      type: 'CARD_PLACEMENT_FINISHED',
      positionId: card.positionId,
    })
  })
}

function handleSlotTap(positionId: SpreadPositionId): void {
  const slot = slots.value.find((item) => item.position.id === positionId)
  if (!slot?.card) return

  if (slot.pending) {
    startPlacement(slot.card)
    return
  }

  if (
    phase.value !== 'revealing' ||
    nextRevealPositionId.value !== positionId ||
    slot.revealed
  ) {
    return
  }

  const key = `${positionId}:${slot.card.cardId}`
  if (revealAnimationKey.value === key) return
  revealAnimationKey.value = key
  revealingPositionId.value = positionId
  scheduleSemanticEvent('reveal', () => {
    if (nextRevealPositionId.value !== positionId) {
      revealAnimationKey.value = null
      revealingPositionId.value = null
      return
    }
    revealAnimationKey.value = null
    revealingPositionId.value = null
    emit('event', { type: 'CARD_REVEAL_FINISHED', positionId })
  })
}

function retryAnimationEvent(): void {
  scheduledPhaseEvent.value = null
  if (phase.value === 'shuffling' || phase.value === 'spreading') {
    schedulePhaseEvent(phase.value)
  }
}

defineExpose({ retryAnimationEvent })

watch(
  () => props.session.phase,
  (nextPhase) => {
    if (nextPhase !== 'cutting') cutConfirmed.value = false
    schedulePhaseEvent(nextPhase)
  },
  { immediate: true },
)

watch(
  () => props.pendingDrawnCard,
  (card) => {
    if (card) startPlacement(card)
    else placementAnimationKey.value = null
  },
  { immediate: true },
)

watch(
  () => props.session.cutIndex,
  (value) => {
    if (typeof value === 'number') cutPreview.value = value
  },
)

function handleDeckViewportChange(): void {
  measureVisibleDeckRange()
}

watch(
  [() => props.session.phase, selectedDeckIndexes, () => props.selectionLocked],
  () => {
    syncFocusedDeckCard()
    void nextTick(measureVisibleDeckRange)
  },
  { flush: 'post' },
)

onMounted(() => {
  window.addEventListener('resize', handleDeckViewportChange)
  void nextTick(measureVisibleDeckRange)
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', handleDeckViewportChange)
  clearTimers()
})
</script>

<template>
  <div
    class="tarot-deck"
    data-testid="tarot-deck"
    :class="[
      `mode-${animationMode}`,
      `phase-${phase}`,
      { 'is-selecting': selectionLocked && phase === 'selecting' },
    ]"
  >
    <div
      v-if="phase === 'ready' || phase === 'shuffling'"
      class="shuffle-stage"
    >
      <div
        class="shuffle-stack"
        data-testid="shuffle-stack"
      >
        <div class="card-back mini-card">
          <img
            class="card-back-image"
            :src="BUNDLED_TAROT_ASSET_PATHS.cardBack"
            alt=""
            draggable="false"
          >
        </div>
        <div class="card-back mini-card mini-card-middle">
          <img
            class="card-back-image"
            :src="BUNDLED_TAROT_ASSET_PATHS.cardBack"
            alt=""
            draggable="false"
          >
        </div>
        <div class="card-back mini-card mini-card-front">
          <img
            class="card-back-image"
            :src="BUNDLED_TAROT_ASSET_PATHS.cardBack"
            alt=""
            draggable="false"
          >
        </div>
      </div>
    </div>

    <div
      v-else-if="phase === 'cutting'"
      class="cut-stage"
    >
      <div class="cut-piles">
        <div class="cut-pile">
          <div class="card-back pile-card">
            <img
              class="card-back-image"
              :src="BUNDLED_TAROT_ASSET_PATHS.cardBack"
              alt=""
              draggable="false"
            >
          </div>
          <span>{{ COPY.deck.cutBefore(cutPreview) }}</span>
        </div>
        <div class="cut-divider" />
        <div class="cut-pile">
          <div class="card-back pile-card">
            <img
              class="card-back-image"
              :src="BUNDLED_TAROT_ASSET_PATHS.cardBack"
              alt=""
              draggable="false"
            >
          </div>
          <span>{{ COPY.deck.cutAfter(78 - cutPreview) }}</span>
        </div>
      </div>
      <input
        class="cut-slider"
        data-testid="cut-slider"
        type="range"
        min="1"
        max="77"
        step="1"
        :value="cutPreview"
        :disabled="cutConfirmed"
        @input="updateCutPreview"
        @change="updateCutPreview"
      >
      <span class="visual-hint">{{ COPY.deck.cutHint }}</span>
      <button
        class="deck-action"
        data-testid="cut-confirm"
        type="button"
        :disabled="cutConfirmed"
        @click="confirmCut"
      >
        {{ cutConfirmed ? COPY.deck.cutConfirmed : COPY.deck.confirmCut }}
      </button>
    </div>

    <div
      v-else
      class="spread-stage"
      :class="{ 'has-celestial-background': showsSpreadBackground }"
    >
      <DeckCelestialBackground
        v-if="showsSpreadBackground"
        :animation-mode="animationMode"
      />
      <template v-if="phase === 'spreading' || phase === 'selecting'">
        <div class="deck-browser">
          <button
            type="button"
            class="deck-page deck-page--previous"
            data-testid="deck-page-previous"
            :aria-label="COPY.deck.pagePrevious"
            :disabled="!canPageDeckBackward || selectionLocked"
            @click="changeDeckPage(-1)"
          >
            <span aria-hidden="true">←</span>
          </button>
          <div class="deck-viewport">
            <div
              ref="deckScrollRef"
              class="deck-scroll"
              data-testid="deck-scroll"
              :aria-busy="selectionLocked && phase === 'selecting'"
              @scroll="updateDeckCenter"
            >
              <div class="deck-track">
                <button
                  v-for="item in deckItems"
                  :key="`${item.deckIndex}-${item.cardId}`"
                  type="button"
                  class="deck-item"
                  :data-testid="`deck-card-${item.deckIndex}`"
                  :class="{ locked: item.locked }"
                  :disabled="!canSelectDeckItem(item)"
                  :tabindex="deckItemTabIndex(item)"
                  :aria-label="COPY.deck.cardLabel(item.deckIndex + 1, item.locked)"
                  @focus="focusedDeckIndex = item.deckIndex"
                  @keydown="handleDeckItemKeydown($event, item)"
                  @click="selectCard(item)"
                >
                  <span class="card-back deck-card">
                    <img
                      class="card-back-image"
                      :src="BUNDLED_TAROT_ASSET_PATHS.cardBack"
                      alt=""
                      draggable="false"
                    >
                    <span class="deck-index">{{ item.deckIndex + 1 }}</span>
                  </span>
                  <span class="deck-lock">{{ item.locked ? COPY.deck.selected : COPY.deck.back }}</span>
                </button>
              </div>
            </div>
          </div>
          <button
            type="button"
            class="deck-page deck-page--next"
            data-testid="deck-page-next"
            :aria-label="COPY.deck.pageNext"
            :disabled="!canPageDeckForward || selectionLocked"
            @click="changeDeckPage(1)"
          >
            <span aria-hidden="true">→</span>
          </button>
        </div>
        <p
          class="deck-pager-status"
          data-testid="deck-pager-status"
          aria-live="polite"
        >
          {{ deckPagerStatus }} · {{ COPY.deck.keyboardHint }}
        </p>
        <span
          class="visual-hint"
          role="status"
          aria-live="polite"
        >
          {{
            phase === 'spreading'
              ? COPY.deck.spreading
              : selectionLocked
                ? COPY.deck.placing
                : COPY.deck.selecting
          }}
        </span>
      </template>

      <div
        v-if="['spreading', 'selecting', 'placed', 'revealing', 'interpreting'].includes(phase)"
        class="spread-slots"
      >
        <div
          v-for="slot in slots"
          :key="slot.position.id"
          class="spread-slot"
          :data-testid="`slot-${slot.position.id}`"
          :class="{
            'is-next': nextRevealPositionId === slot.position.id,
            'is-revealed': slot.revealed,
            'is-empty': !slot.card,
          }"
          @click="handleSlotTap(slot.position.id)"
        >
          <span class="position-name">{{ slot.position.name }}</span>
          <div
            class="flip-card"
            :class="{
              flipping: revealingPositionId === slot.position.id,
              revealed: slot.revealed,
              pending: slot.pending,
            }"
          >
            <template v-if="slot.card">
              <div class="card-face card-back slot-card">
                <img
                  class="card-back-image"
                  :src="BUNDLED_TAROT_ASSET_PATHS.cardBack"
                  alt=""
                  draggable="false"
                >
              </div>
              <div class="card-face card-front slot-card">
                <CardAssetView
                  :card-id="slot.card.cardId"
                  :card-name="cardNameFor(slot.card.cardId)"
                  :orientation="slot.card.orientation"
                  :asset="assetFor(slot.card.cardId)"
                  @retry="requestAssetRetry"
                />
              </div>
            </template>
          </div>
          <span class="slot-status">
            {{ slot.pending ? COPY.deck.slotPending : slot.revealed ? COPY.deck.slotRevealed : slot.card ? COPY.deck.slotBack : COPY.deck.slotEmpty }}
          </span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
@use '../../styles/mixins' as *;

.tarot-deck,
.shuffle-stage,
.cut-stage,
.spread-stage {
  display: block;
}

.tarot-deck {
  color: var(--color-text);
}

.shuffle-stage,
.cut-stage {
  border: rpx(1) solid var(--color-border);
  border-radius: var(--radius-md);
  background: rgba(33, 22, 44, 0.86);
  text-align: center;
}

.shuffle-stage {
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  height: rpx(560);
  padding: var(--space-md);
}

.cut-stage {
  min-height: rpx(440);
  padding: var(--space-lg) var(--space-md);
}

.shuffle-stack {
  position: relative;
  width: rpx(336);
  height: rpx(448);
  margin: 0;
  perspective: rpx(900);
}

.mini-card {
  width: rpx(280);
  height: rpx(448);
}

.mini-card-middle {
  transform: translateX(rpx(28)) rotate(3deg);
}

.mini-card-front {
  transform: translateX(rpx(56)) rotate(6deg);
}

.phase-shuffling .mini-card {
  animation: shuffle-float 1100ms ease-in-out infinite alternate;
}

.phase-shuffling .mini-card-middle {
  animation-delay: 100ms;
}

.phase-shuffling .mini-card-front {
  animation-delay: 180ms;
}

.mode-reduced.phase-shuffling .mini-card {
  animation-duration: 180ms;
}

.mode-off.phase-shuffling .mini-card {
  animation: none;
}

.visual-hint {
  display: block;
  margin-top: 1rem;
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
  line-height: 1.65;
}

.cut-piles {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-sm);
  margin-top: var(--space-md);
}

.cut-pile {
  flex: 1;
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
}

.pile-card {
  width: rpx(130);
  height: rpx(208);
  margin: 0 auto var(--space-sm);
}

.cut-divider {
  width: rpx(2);
  height: rpx(160);
  background: var(--color-border);
}

.cut-slider {
  display: block;
  width: 100%;
  margin: var(--space-lg) 0 0;
  accent-color: var(--color-accent);
}

.deck-action {
  min-height: var(--touch-target);
  margin: 1rem 0 0;
  padding: 0.625rem 1.25rem;
  border: 0;
  border-radius: var(--radius-md);
  background: var(--color-accent);
  color: var(--color-background);
  font: inherit;
  font-size: var(--font-size-base);
  font-weight: 600;
  line-height: 1.5;
  cursor: pointer;
}

.deck-action:disabled {
  cursor: not-allowed;
  opacity: 0.72;
}

.deck-browser {
  width: 100%;
}

.deck-viewport {
  position: relative;
  box-sizing: border-box;
  width: 100%;
  height: rpx(270);
  overflow: hidden;
}

// 手机仍直接横向拖动牌带；明确的翻页键只增加在横屏桌面，避免挤占小屏列宽。
.deck-page,
.deck-pager-status {
  display: none;
}

.spread-stage.has-celestial-background {
  position: relative;
  overflow: hidden;
  border-top: rpx(1) solid var(--color-border);
  border-bottom: rpx(1) solid var(--color-border);
  background:
    radial-gradient(ellipse at 50% 45%, rgba(96, 74, 117, 0.38), transparent 72%),
    linear-gradient(135deg, #21162c, #17101f 56%, #24192f);
}

.spread-stage.has-celestial-background > .deck-viewport,
.spread-stage.has-celestial-background > .visual-hint,
.spread-stage.has-celestial-background > .spread-slots {
  position: relative;
  z-index: 1;
}

.phase-spreading .spread-stage.has-celestial-background {
  padding-bottom: var(--space-md);
}

.deck-scroll {
  position: relative;
  z-index: 1;
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  overflow-x: auto;
  overflow-y: hidden;
  overscroll-behavior: contain;
  touch-action: pan-x;
  scrollbar-width: none;
}

.deck-scroll::-webkit-scrollbar {
  display: none;
}

.deck-track {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  width: max-content;
  min-width: 100%;
  height: 100%;
  padding: var(--space-sm);
}

.deck-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  flex: 0 0 rpx(92);
  min-width: 0;
  min-height: 0;
  margin: 0 rpx(6);
  padding: 0;
  border: 0;
  appearance: none;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: center;
  cursor: pointer;
  touch-action: manipulation;
}

.deck-item:focus-visible {
  border-radius: rpx(16);
  outline: 2px solid var(--color-accent);
  outline-offset: 3px;
}

.deck-item:disabled {
  cursor: default;
}

.deck-card {
  flex: 0 0 rpx(134.4);
  width: rpx(84);
  height: rpx(134.4);
  transition:
    transform 140ms ease,
    opacity 140ms ease;
}

.mode-full .deck-card {
  transition-duration: 260ms;
}

.mode-reduced .deck-card {
  transition-duration: 90ms;
}

.mode-off .deck-card {
  transition: none;
}

.phase-spreading .deck-track {
  animation: spread-in 800ms ease-out both;
}

.mode-reduced.phase-spreading .deck-track {
  animation-duration: 140ms;
}

.mode-off.phase-spreading .deck-track {
  animation: none;
}

.deck-item:active .deck-card {
  transform: translateY(rpx(-12));
}

.deck-item.locked {
  opacity: 0.45;
}

.tarot-deck.is-selecting .deck-item:not(.locked) {
  opacity: 0.55;
  pointer-events: none;
}

.deck-index,
.deck-lock {
  display: block;
}

.deck-index {
  position: relative;
  z-index: 1;
  padding-top: rpx(20);
  color: rgba(246, 240, 251, 0.72);
  font-size: var(--font-size-xs);
}

.deck-lock {
  flex: 0 0 auto;
  margin-top: 0.375rem;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  line-height: 1.4;
}

.spread-slots {
  display: flex;
  justify-content: center;
  gap: 0.625rem;
  box-sizing: border-box;
  width: 100%;
  margin-top: 1rem;
  padding-bottom: 0.75rem;
}

.spread-slot {
  flex: 1;
  min-width: 0;
  max-width: rpx(300);
  text-align: center;
  cursor: pointer;
}

.position-name,
.slot-status {
  display: block;
}

.position-name {
  margin-bottom: 0.375rem;
  color: var(--color-accent);
  font-size: var(--font-size-xs);
  line-height: 1.5;
}

.slot-status {
  margin-top: 0.375rem;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  line-height: 1.5;
}

.flip-card {
  position: relative;
  box-sizing: border-box;
  width: 100%;
  aspect-ratio: 5 / 8;
  border-radius: rpx(18);
  perspective: rpx(1000);
  transform-style: preserve-3d;
}

.spread-slot.is-empty .flip-card {
  border: rpx(2) solid rgba(216, 179, 106, 0.58);
}

.flip-card.flipping .card-face,
.flip-card.revealed .card-face {
  transform: rotateY(180deg);
}

.flip-card.flipping .card-front,
.flip-card.revealed .card-front {
  transform: rotateY(0deg);
}

.card-face {
  position: absolute;
  inset: 0;
  backface-visibility: hidden;
  transition: transform 620ms ease;
}

.mode-reduced .card-face {
  transition-duration: 160ms;
}

.mode-off .card-face {
  transition: none;
}

.card-front {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  transform: rotateY(180deg);
  border: rpx(1) solid var(--color-accent);
  border-radius: rpx(18);
  background: linear-gradient(145deg, #f4e6bd, #be9855);
  color: var(--color-background);
}

.card-front :deep(.card-asset-view) {
  height: 100%;
}

.card-front :deep(.card-asset-image) {
  min-height: 0;
}

.card-front :deep(.card-asset-caption) {
  display: none;
}

.card-back {
  position: relative;
  overflow: hidden;
  box-sizing: border-box;
  border: rpx(2) solid var(--color-accent);
  border-radius: rpx(18);
  background: #2d1d3b;
  box-shadow: var(--shadow-card);
}

.card-back.mini-card {
  position: absolute;
  top: 0;
  left: 0;
}

.card-face.card-back {
  position: absolute;
}

.card-back-image {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
  border-radius: inherit;
  pointer-events: none;
  object-fit: contain;
}

.card-back.deck-card {
  background: #2d1d3b;
  box-shadow: 0 rpx(6) rpx(18) rgba(0, 0, 0, 0.12);
}

.slot-card {
  width: 100%;
  height: 100%;
}

.spread-slot.is-next .flip-card {
  box-shadow: 0 0 0 rpx(3) rgba(216, 179, 106, 0.5);
}

.flip-card.pending {
  animation: placement-rise 520ms ease-out both;
}

.mode-reduced .flip-card.pending {
  animation-duration: 120ms;
}

.mode-off .flip-card.pending {
  animation: none;
}

@keyframes spread-in {
  from {
    opacity: 0.42;
    transform: translateX(rpx(80));
  }
  to {
    opacity: 1;
    transform: translateX(0);
  }
}

@keyframes placement-rise {
  from {
    opacity: 0.6;
    transform: translateY(rpx(-26)) scale(0.96);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

@keyframes shuffle-float {
  from {
    transform: translateX(rpx(-24)) rotate(-5deg);
  }
  to {
    transform: translateX(rpx(24)) rotate(5deg);
  }
}

@media (min-width: 1024px) and (orientation: landscape) {
  .deck-browser {
    display: flex;
    align-items: center;
    gap: 0.625rem;
  }

  .deck-browser .deck-viewport {
    flex: 1 1 auto;
    min-width: 0;
  }

  .deck-page {
    display: inline-flex;
    flex: 0 0 var(--touch-target);
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    width: var(--touch-target);
    height: var(--touch-target);
    padding: 0;
    border: 1px solid rgba(216, 179, 106, 0.64);
    border-radius: 50%;
    background: rgba(33, 22, 44, 0.9);
    color: var(--color-accent);
    font: inherit;
    font-size: 1.25rem;
    line-height: 1;
    cursor: pointer;
  }

  .deck-page:disabled {
    border-color: var(--color-border);
    color: var(--color-text-muted);
    cursor: not-allowed;
    opacity: 0.42;
  }

  .deck-pager-status {
    display: block;
    margin: 0.5rem 0 0;
    color: var(--color-text-muted);
    font-size: var(--font-size-xs);
    line-height: 1.5;
    text-align: center;
  }

  .position-name,
  .slot-status {
    font-size: var(--font-size-sm);
  }

  .deck-index,
  .deck-lock {
    font-size: 0.8125rem;
  }
}
</style>
