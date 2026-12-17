<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import CardAssetView from '@/components/reading/CardAssetView.vue'
import DeckCelestialBackground from './DeckCelestialBackground.vue'
import type {
  CardId,
  DrawnCard,
  ReadingPhase,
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
  computeDeckFanLayout,
  findVerticalNeighbor,
  moveBySelectableOrder,
  type DeckFanLayout,
} from '@/features/reading/deck-layout'
import {
  computeCutGeometry,
  cutRatioFromValue,
  cutRatioFromX,
  cutValueFromRatio,
} from '@/features/reading/cut-layout'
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
  /** 每次动作失败递增；用于释放切牌确认锁，即使连续两次是同一种错误。 */
  readonly actionFailureSerial?: number
}

const props = defineProps<TarotDeckProps>()

const emit = defineEmits<{
  (event: 'event', value: TarotDeckRendererEvent): void
}>()

const CUT_MIN = 1
const SHUFFLE_CARD_COUNT = 11
const CUT_BLADE_COUNT = 9
const DEFAULT_CUT = 39

const tarotDeckRef = ref<HTMLElement | null>(null)
const cutArenaRef = ref<HTMLElement | null>(null)
const deckScrollRef = ref<HTMLElement | null>(null)
const cutPreview = ref(DEFAULT_CUT)
const cutDragging = ref(false)
const cutConfirmed = ref(false)
const cutDragRatio = ref<number | null>(null)
const cutArenaWidth = ref(0)
const cutSettling = ref(false)
const cutViewport = ref({ width: 0, height: 0 })
const focusedDeckIndex = ref(0)
const scheduledPhaseEvent = ref<string | null>(null)
const placementAnimationKey = ref<string | null>(null)
const revealingPositionId = ref<SpreadPositionId | null>(null)
const revealAnimationKey = ref<string | null>(null)
const deckLayout = ref<DeckFanLayout>(computeDeckFanLayout({ width: 0, touch: false }))
// 仅当牌带确实还有下方内容时显示渐隐提示，全部已显示时不淡化末行。
const deckScrollState = ref({ overflowing: false, atEnd: false })
const flightVector = ref({ dx: 0, dy: 0, scale: 0.72, rotate: 0 })
const timers = new Set<ReturnType<typeof setTimeout>>()
let deckResizeObserver: ResizeObserver | null = null
let keyboardSelection = false
let cutConfirmTimer: ReturnType<typeof setTimeout> | null = null
let cutDragState: {
  readonly pointerId: number
  readonly startX: number
  readonly startY: number
  readonly startCut: number
  readonly grabOffset: number
  mode: 'handle' | 'pending' | 'drag' | 'scroll'
} | null = null

const phase = computed(() => props.session.phase)
const showsCelestialBackdrop = computed(() =>
  ['ready', 'shuffling', 'cutting', 'spreading', 'selecting', 'placed', 'revealing', 'interpreting'].includes(
    phase.value,
  ),
)
const selectedDeckIndexes = computed(() => [
  ...props.session.drawnCards.map((card) => card.deckIndex),
  ...(props.pendingDrawnCard ? [props.pendingDrawnCard.deckIndex] : []),
])
const deckItems = computed(() => {
  const locked = new Set(selectedDeckIndexes.value)
  return props.session.deckOrder.map((cardId, deckIndex) => ({
    deckIndex,
    cardId,
    locked: locked.has(deckIndex),
  }))
})
const deckTotal = computed(() => Math.max(1, deckItems.value.length))
const cutMax = computed(() => Math.max(CUT_MIN, deckTotal.value - 1))
const cutAfterCount = computed(() => Math.max(0, deckTotal.value - cutPreview.value))
const cutRatio = computed(() => cutRatioFromValue(cutPreview.value, deckTotal.value))
const cutVisualRatio = computed(() => cutDragRatio.value ?? cutRatio.value)
const cutStageStyle = computed(() => ({
  '--cut-ratio': cutVisualRatio.value.toFixed(4),
}))
const cutGeometry = computed(() =>
  computeCutGeometry({
    width: cutArenaWidth.value,
    total: deckTotal.value,
    ratio: cutVisualRatio.value,
    viewportWidth: cutViewport.value.width,
    viewportHeight: cutViewport.value.height,
  }),
)
const cutArenaStyle = computed<Record<string, string>>(() => {
  const geometry = cutGeometry.value
  return {
    '--cut-card-width': `${geometry.cardWidth.toFixed(2)}px`,
    '--cut-card-height': `${geometry.cardHeight.toFixed(2)}px`,
    '--cut-gap': `${geometry.gap.toFixed(2)}px`,
    '--cut-edge': `${geometry.edge.toFixed(2)}px`,
    '--cut-before-x': `${geometry.beforeX.toFixed(2)}px`,
    '--cut-before-width': `${geometry.beforeWidth.toFixed(2)}px`,
    '--cut-after-x': `${geometry.afterX.toFixed(2)}px`,
    '--cut-after-width': `${geometry.afterWidth.toFixed(2)}px`,
    '--cut-seam-x': `${geometry.seamX.toFixed(2)}px`,
  }
})
const deckStyle = computed<Record<string, string>>(() => {
  const layout = deckLayout.value
  return {
    '--fan-cell-width': `${layout.cellWidth}px`,
    '--fan-card-width': `${layout.cardWidth}px`,
    '--fan-card-height': `${layout.cardHeight}px`,
    '--fan-row-gap': `${layout.rowGap}px`,
    '--fan-arc-depth': `${layout.arcDepth}px`,
    '--fan-max-tilt': `${layout.maxTilt}deg`,
  }
})

/**
 * 11 张装饰牌片只表现洗牌过程；每张牌的延迟与时长之和都等于 3000ms。
 * 真正决定牌序的仍是进入 shuffling 时已经写入的随机结果。
 */
const shuffleCards = Array.from({ length: SHUFFLE_CARD_COUNT }, (_, index) => {
  const side = index % 2 === 0 ? -1 : 1
  const lane = Math.floor(index / 2)
  const delay = lane * 28
  const laneCenter = side < 0 ? 2.5 : 2
  return {
    index,
    side,
    style: {
      '--side': String(side),
      '--lane': String(lane),
      '--lane-offset': String(lane - laneCenter),
      '--stack-x': `${((index - (SHUFFLE_CARD_COUNT - 1) / 2) * 1.65).toFixed(2)}px`,
      '--stack-y': `${(((SHUFFLE_CARD_COUNT - 1) / 2 - index) * 0.8).toFixed(2)}px`,
      '--stack-r': `${((index - (SHUFFLE_CARD_COUNT - 1) / 2) * 0.27).toFixed(2)}deg`,
      '--split-r': `${(side * (6 + lane * 1.8)).toFixed(2)}deg`,
      '--weave-r': `${(-side * (7 + lane * 1.3)).toFixed(2)}deg`,
      '--shuffle-delay': `${delay}ms`,
      '--shuffle-duration': `${animationDuration('full', 'shuffle') - delay}ms`,
      'z-index': String(index + 1),
    } as Record<string, string>,
  }
})

/**
 * 每叠最多显示九张牌片，且只显示实际张数。
 * 切缝两侧的牌片是锚点，其余向牌堆外侧铺开；牌叠再窄也不会产生负间距。
 */
function buildCutBlades(side: 'before' | 'after', count: number) {
  return Array.from({ length: count }, (_, index) => {
    const ratio = count <= 1 ? (side === 'before' ? 1 : 0) : index / (count - 1)
    const innerDistance = side === 'before' ? ratio : 1 - ratio
    return {
      index,
      style: {
        '--blade-ratio': ratio.toFixed(4),
        '--blade-tilt': `${((ratio - 0.5) * (side === 'before' ? -1 : 1) * 2.1).toFixed(2)}deg`,
        '--blade-lift': `${(-1.3 + innerDistance * 2.6).toFixed(2)}px`,
        'z-index': String(side === 'before' ? index + 1 : count - index),
      } as Record<string, string>,
    }
  })
}

const cutPiles = computed(() => [
  {
    side: 'before' as const,
    count: Math.min(CUT_BLADE_COUNT, cutPreview.value),
    blades: buildCutBlades('before', Math.min(CUT_BLADE_COUNT, cutPreview.value)),
  },
  {
    side: 'after' as const,
    count: Math.min(CUT_BLADE_COUNT, cutAfterCount.value),
    blades: buildCutBlades('after', Math.min(CUT_BLADE_COUNT, cutAfterCount.value)),
  },
])

const deckRows = computed(() => {
  const columns = Math.max(1, deckLayout.value.columns)
  const rows: Array<{ index: number; items: typeof deckItems.value }> = []
  for (let start = 0; start < deckItems.value.length; start += columns) {
    rows.push({ index: rows.length, items: deckItems.value.slice(start, start + columns) })
  }
  return rows
})
const deckStatusHint = computed(() =>
  deckLayout.value.touch ? COPY.deck.touchHint : COPY.deck.keyboardHint,
)
const flightStyle = computed<Record<string, string>>(() => ({
  '--flight-x': `${flightVector.value.dx.toFixed(2)}px`,
  '--flight-y': `${flightVector.value.dy.toFixed(2)}px`,
  '--flight-scale': flightVector.value.scale.toFixed(4),
  '--flight-rotate': `${flightVector.value.rotate.toFixed(2)}deg`,
}))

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

function scheduleSemanticEvent(kind: AnimationKind, callback: () => void): void {
  addTimer(callback, animationDuration(props.animationMode, kind))
}

function schedulePhaseEvent(nextPhase: ReadingPhase): void {
  if (nextPhase === 'shuffling') {
    if (scheduledPhaseEvent.value === nextPhase) return
    scheduledPhaseEvent.value = nextPhase
    scheduleSemanticEvent('shuffle', () => {
      if (phase.value !== 'shuffling') return
      emit('event', { type: 'SHUFFLE_ANIMATION_FINISHED' })
    })
    return
  }

  if (nextPhase === 'spreading') {
    if (scheduledPhaseEvent.value !== nextPhase) {
      scheduledPhaseEvent.value = nextPhase
      scheduleSemanticEvent('spread', () => {
        if (phase.value !== 'spreading') return
        emit('event', { type: 'SPREAD_ANIMATION_FINISHED' })
      })
    }
    return
  }

  scheduledPhaseEvent.value = null
}

function clampCut(value: number): number {
  return Math.min(cutMax.value, Math.max(CUT_MIN, Math.round(value)))
}

function currentViewport(): { width: number; height: number } {
  if (typeof window === 'undefined') return { width: 0, height: 0 }
  return { width: window.innerWidth, height: window.innerHeight }
}

function syncCutArenaWidth(width: number): void {
  if (!Number.isFinite(width) || width <= 0) return
  if (width !== cutArenaWidth.value) {
    // 尺寸变化直接套用整组几何，不把上一种布局的过渡带入新布局。
    cutSettling.value = false
    cutArenaWidth.value = width
  }
}

function syncCutViewport(viewport: { width: number; height: number }): void {
  if (
    cutViewport.value.width !== viewport.width ||
    cutViewport.value.height !== viewport.height
  ) {
    cutSettling.value = false
    cutViewport.value = viewport
  }
}

function measureCutArena(): void {
  const arena = cutArenaRef.value
  if (!arena) return
  const rect = arena.getBoundingClientRect()
  const width = arena.clientWidth || rect.width
  syncCutArenaWidth(width)
  syncCutViewport(currentViewport())
}

function mapCutPointer(
  clientX: number,
  grabOffset = 0,
): { readonly ratio: number; readonly value: number } | null {
  const arena = cutArenaRef.value
  if (!arena || !Number.isFinite(clientX)) return null
  const rect = arena.getBoundingClientRect()
  if (rect.width <= 0) return null

  const viewport = currentViewport()
  syncCutArenaWidth(rect.width)
  syncCutViewport(viewport)
  const geometry = computeCutGeometry({
    width: rect.width,
    total: deckTotal.value,
    ratio: cutVisualRatio.value,
    viewportWidth: viewport.width,
    viewportHeight: viewport.height,
  })
  const ratio = cutRatioFromX(clientX - rect.left - grabOffset, geometry)
  return { ratio, value: cutValueFromRatio(ratio, deckTotal.value) }
}

function applyCutPointer(clientX: number, grabOffset = 0): void {
  const mapped = mapCutPointer(clientX, grabOffset)
  if (!mapped) return
  cutDragRatio.value = mapped.ratio
  cutPreview.value = mapped.value
}

function captureCutPointer(pointerId: number): void {
  const arena = cutArenaRef.value
  if (typeof arena?.setPointerCapture === 'function') {
    try {
      arena.setPointerCapture(pointerId)
    } catch {
      // 键盘、辅助技术或合成事件不一定提供可捕获的指针。
    }
  }
}

function releaseCutPointer(pointerId: number): void {
  const arena = cutArenaRef.value
  if (typeof arena?.releasePointerCapture === 'function') {
    try {
      if (arena.hasPointerCapture?.(pointerId) !== false) {
        arena.releasePointerCapture(pointerId)
      }
    } catch {
      // 某些浏览器在 pointercancel 后已自动释放捕获。
    }
  }
}

function startCutDrag(event: PointerEvent): void {
  if (phase.value !== 'cutting' || cutConfirmed.value) return
  if (event.button !== undefined && event.button !== 0) return
  if (event.isPrimary === false) return
  cancelCutDrag()
  const arena = cutArenaRef.value
  if (!arena) return
  const rect = arena.getBoundingClientRect()
  if (rect.width <= 0) return

  const viewport = currentViewport()
  syncCutArenaWidth(rect.width)
  syncCutViewport(viewport)
  const onHandle =
    event.target instanceof Element &&
    event.target.closest('.cut-seam__handle') !== null
  const geometry = computeCutGeometry({
    width: rect.width,
    total: deckTotal.value,
    ratio: cutVisualRatio.value,
    viewportWidth: viewport.width,
    viewportHeight: viewport.height,
  })
  // 按住把手时保留抓取偏移；点到牌面的瞬间不改值，等抬起再落点或开始横拖。
  const grabOffset = onHandle
    ? Math.min(44, Math.max(-44, event.clientX - (rect.left + geometry.seamX)))
    : 0
  cutDragState = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    startCut: cutPreview.value,
    grabOffset,
    mode: onHandle ? 'handle' : 'pending',
  }
  cutDragging.value = onHandle
  captureCutPointer(event.pointerId)
}

function moveCutDrag(event: PointerEvent): void {
  const drag = cutDragState
  if (!drag || drag.pointerId !== event.pointerId || cutConfirmed.value) return
  if (drag.mode === 'scroll') return

  if (drag.mode === 'pending') {
    const dx = event.clientX - drag.startX
    const dy = event.clientY - drag.startY
    if (Math.abs(dx) > 6 && Math.abs(dx) >= Math.abs(dy)) {
      drag.mode = 'drag'
      cutDragging.value = true
    } else {
      // 纵向手势留给页面滚动，不抢先改切点，也不在抬起时误判成点选。
      if (Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(dx)) drag.mode = 'scroll'
      return
    }
  }

  if (drag.mode === 'handle' || drag.mode === 'drag') {
    applyCutPointer(event.clientX, drag.grabOffset)
  }
}

function finishCutDrag(event: PointerEvent): void {
  const drag = cutDragState
  if (!drag || drag.pointerId !== event.pointerId) return

  let settle = false
  if (Number.isFinite(event.clientX)) {
    if (drag.mode === 'pending') {
      const mapped = mapCutPointer(event.clientX)
      if (mapped) {
        cutPreview.value = mapped.value
        settle = true
      }
    } else if (drag.mode === 'handle' || drag.mode === 'drag') {
      applyCutPointer(event.clientX, drag.grabOffset)
      settle = true
    }
  }
  // 清空会话后再释放捕获；随后的 lostpointercapture 不应被当成取消。
  cutDragState = null
  cutDragging.value = false
  cutDragRatio.value = null
  cutSettling.value = settle
  releaseCutPointer(drag.pointerId)
}

function releaseActiveCutDrag(): void {
  const drag = cutDragState
  cutDragState = null
  cutDragging.value = false
  cutDragRatio.value = null
  if (drag) releaseCutPointer(drag.pointerId)
}

function cancelCutDrag(event?: PointerEvent): void {
  const drag = cutDragState
  if (event && drag && drag.pointerId !== event.pointerId) return
  if (drag) {
    cutPreview.value = drag.startCut
    cutSettling.value = true
  }
  releaseActiveCutDrag()
}

function handleCutPointerCancel(event: PointerEvent): void {
  cancelCutDrag(event)
}

function handleCutLostPointerCapture(event: PointerEvent): void {
  // 只有组件仍持有拖动会话时才视为被系统取消；主动释放时状态已经清空。
  if (cutDragState?.pointerId === event.pointerId) cancelCutDrag(event)
}

function handleWindowBlur(): void {
  cancelCutDrag()
}

function handleCutKeydown(event: KeyboardEvent): void {
  if (phase.value !== 'cutting' || cutConfirmed.value) return
  if (event.key === 'Escape' && cutDragState) {
    event.preventDefault()
    cancelCutDrag()
    return
  }
  const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']
  if (!keys.includes(event.key)) return
  event.preventDefault()
  cutDragRatio.value = null
  cutSettling.value = true
  if (event.key === 'Home') cutPreview.value = CUT_MIN
  else if (event.key === 'End') cutPreview.value = cutMax.value
  else {
    const direction =
      event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? -1 : 1
    cutPreview.value = clampCut(cutPreview.value + direction)
  }
}

function cancelPendingCutConfirmation(): void {
  if (cutConfirmTimer === null) return
  clearTimeout(cutConfirmTimer)
  cutConfirmTimer = null
}

function confirmCut(): void {
  if (phase.value !== 'cutting' || cutConfirmed.value) return
  // 直接点按确认时保留当前预览（包括尚未抬起的拖动），只释放指针捕获。
  releaseActiveCutDrag()
  const confirmedCut = clampCut(cutPreview.value)
  cutPreview.value = confirmedCut
  cutConfirmed.value = true
  cutSettling.value = true
  const delay = animationDuration(props.animationMode, 'cut')
  if (delay <= 0) {
    emit('event', { type: 'CUT_CONFIRMED', cutIndex: confirmedCut })
    return
  }

  // 先让两叠牌在 240ms 内收拢；离开阶段、失败重试或卸载都会撤销这次待提交。
  cutConfirmTimer = setTimeout(() => {
    cutConfirmTimer = null
    if (phase.value !== 'cutting' || !cutConfirmed.value) return
    emit('event', { type: 'CUT_CONFIRMED', cutIndex: confirmedCut })
  }, delay)
}

function usesTouchLayout(): boolean {
  if (typeof window === 'undefined') return false
  return window.innerWidth < 768 || window.matchMedia?.('(pointer: coarse)').matches === true
}

function measureDeckViewport(): void {
  const width =
    deckScrollRef.value?.clientWidth ?? tarotDeckRef.value?.clientWidth ?? 0
  deckLayout.value = computeDeckFanLayout({
    width,
    touch: usesTouchLayout(),
    total: Math.max(1, deckItems.value.length),
  })
  void nextTick(updateDeckScrollState)
}

function updateDeckScrollState(): void {
  const scroller = deckScrollRef.value
  if (!scroller) {
    deckScrollState.value = { overflowing: false, atEnd: false }
    return
  }
  const overflowing = scroller.scrollHeight - scroller.clientHeight > 4
  const atEnd = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4
  if (
    deckScrollState.value.overflowing !== overflowing ||
    deckScrollState.value.atEnd !== atEnd
  ) {
    deckScrollState.value = { overflowing, atEnd }
  }
}

function deckItemStyle(deckIndex: number, position: number, rowLength: number): Record<string, string> {
  const normalized =
    rowLength <= 1 ? 0 : (position - (rowLength - 1) / 2) / ((rowLength - 1) / 2)
  const layout = deckLayout.value
  return {
    '--fan-y': `${(layout.arcDepth * normalized * normalized).toFixed(2)}px`,
    '--fan-rotate': `${(layout.maxTilt * normalized).toFixed(2)}deg`,
    '--fan-order': String(deckIndex),
  }
}

function deckItemAt(index: number): HTMLElement | null {
  return (
    deckScrollRef.value?.querySelector<HTMLElement>(
      `.deck-item[data-deck-index="${index}"]`,
    ) ?? null
  )
}

function scrollDeckToIndex(index: number): void {
  const scroller = deckScrollRef.value
  const target = deckItemAt(index)
  if (!scroller || !target) return
  const viewport = scroller.getBoundingClientRect()
  const rect = target.getBoundingClientRect()
  if (viewport.height <= 0 || rect.height <= 0) return
  const margin = 18
  if (rect.top < viewport.top + margin) {
    scroller.scrollTop -= viewport.top - rect.top + margin
  } else if (rect.bottom > viewport.bottom - margin) {
    scroller.scrollTop += rect.bottom - viewport.bottom + margin
  }
}

function selectCard(item: { deckIndex: number; locked: boolean }, event?: MouseEvent): void {
  if (phase.value !== 'selecting' || item.locked || props.selectionLocked) return
  focusedDeckIndex.value = item.deckIndex
  keyboardSelection = (event?.detail ?? 1) === 0
  emit('event', { type: 'CARD_SELECTED', deckIndex: item.deckIndex })
}

function canSelectDeckItem(item: { locked: boolean }): boolean {
  return phase.value === 'selecting' && !item.locked && !props.selectionLocked
}

function deckItemTabIndex(item: { deckIndex: number; locked: boolean }): number {
  return canSelectDeckItem(item) && item.deckIndex === focusedDeckIndex.value ? 0 : -1
}

function focusDeckCard(index: number): void {
  if (props.selectionLocked || phase.value !== 'selecting') return
  focusedDeckIndex.value = index
  scrollDeckToIndex(index)
  void nextTick(() => {
    if (props.selectionLocked || phase.value !== 'selecting') return
    deckItemAt(index)?.focus({ preventScroll: true })
  })
}

function handleDeckItemFocus(item: { deckIndex: number }): void {
  focusedDeckIndex.value = item.deckIndex
}

function handleDeckItemKeydown(
  event: KeyboardEvent,
  item: { deckIndex: number; locked: boolean },
): void {
  const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']
  if (!keys.includes(event.key)) return
  if (phase.value !== 'selecting' || props.selectionLocked || item.locked) return
  const candidates = deckItems.value
    .filter((candidate) => !candidate.locked)
    .map((candidate) => candidate.deckIndex)
  if (candidates.length === 0) return
  event.preventDefault()

  let target: number | null
  if (event.key === 'Home') target = candidates[0] ?? null
  else if (event.key === 'End') target = candidates[candidates.length - 1] ?? null
  else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    target = moveBySelectableOrder(
      candidates,
      item.deckIndex,
      event.key === 'ArrowLeft' ? -1 : 1,
    )
  } else {
    const locked = new Set(selectedDeckIndexes.value)
    target = findVerticalNeighbor(
      item.deckIndex,
      deckLayout.value.columns,
      deckItems.value.length,
      (index) => !locked.has(index),
      event.key === 'ArrowUp' ? -1 : 1,
    )
  }
  if (target !== null) focusDeckCard(target)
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

function measurePendingFlight(card: DrawnCard): void {
  let dx = 0
  let dy = 0
  let scale = 0.72
  let rotate = 0
  const root = tarotDeckRef.value
  const source = root?.querySelector<HTMLElement>(
    `.deck-item[data-deck-index="${card.deckIndex}"] .deck-card`,
  )
  const target = root?.querySelector<HTMLElement>(
    `[data-testid="slot-${card.positionId}"] .flip-card`,
  )
  if (source && target) {
    const sourceRect = source.getBoundingClientRect()
    const targetRect = target.getBoundingClientRect()
    if (sourceRect.width > 0 && targetRect.width > 0) {
      dx = sourceRect.left + sourceRect.width / 2 - (targetRect.left + targetRect.width / 2)
      dy = sourceRect.top + sourceRect.height / 2 - (targetRect.top + targetRect.height / 2)
      scale = Math.max(0.12, Math.min(1.2, sourceRect.width / targetRect.width))
      rotate = Math.max(-8, Math.min(8, dx / 24))
    }
  }
  flightVector.value = { dx, dy, scale, rotate }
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
  if (phase.value === 'shuffling' || phase.value === 'spreading') {
    scheduledPhaseEvent.value = null
    schedulePhaseEvent(phase.value)
  }
}

defineExpose({ retryAnimationEvent })

watch(
  () => props.session.phase,
  (nextPhase, previousPhase) => {
    if (nextPhase !== 'cutting') {
      cancelPendingCutConfirmation()
      cutConfirmed.value = false
      cutSettling.value = false
      cancelCutDrag()
    }
    if (nextPhase === 'cutting') {
      cancelPendingCutConfirmation()
      cutConfirmed.value = false
      cutPreview.value =
        typeof props.session.cutIndex === 'number'
          ? clampCut(props.session.cutIndex)
          : Math.min(DEFAULT_CUT, cutMax.value)
      cutDragRatio.value = null
      cutSettling.value = false
      keyboardSelection = false
      void nextTick(measureCutArena)
    }
    if (nextPhase === 'selecting' && previousPhase !== 'selecting') {
      keyboardSelection = false
    }
    schedulePhaseEvent(nextPhase)
    if (nextPhase === 'spreading' || nextPhase === 'selecting') {
      void nextTick(measureDeckViewport)
    }
  },
  { immediate: true },
)

watch(
  () => props.actionFailureSerial,
  () => {
    if (phase.value === 'cutting') {
      cancelPendingCutConfirmation()
      cutConfirmed.value = false
    }
  },
)

watch(
  () => props.pendingDrawnCard,
  (card) => {
    if (card) {
      measurePendingFlight(card)
      startPlacement(card)
    } else {
      placementAnimationKey.value = null
    }
  },
  { immediate: true },
)

watch(
  () => props.session.cutIndex,
  (value) => {
    if (typeof value === 'number' && !cutDragState) {
      cutPreview.value = clampCut(value)
      cutDragRatio.value = null
    }
  },
)

watch(
  [() => props.session.phase, selectedDeckIndexes, () => props.selectionLocked, () => props.pendingDrawnCard],
  () => {
    syncFocusedDeckCard()
    void nextTick(() => {
      if (
        keyboardSelection &&
        phase.value === 'selecting' &&
        !props.selectionLocked &&
        !props.pendingDrawnCard
      ) {
        focusDeckCard(focusedDeckIndex.value)
      }
    })
  },
  { flush: 'post' },
)

function handleViewportResize(): void {
  measureDeckViewport()
  measureCutArena()
}

onMounted(() => {
  window.addEventListener('resize', handleViewportResize)
  window.addEventListener('blur', handleWindowBlur)
  if (typeof ResizeObserver !== 'undefined' && tarotDeckRef.value) {
    deckResizeObserver = new ResizeObserver(() => {
      measureDeckViewport()
      measureCutArena()
    })
    deckResizeObserver.observe(tarotDeckRef.value)
  }
  void nextTick(() => {
    measureDeckViewport()
    measureCutArena()
  })
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', handleViewportResize)
  window.removeEventListener('blur', handleWindowBlur)
  deckResizeObserver?.disconnect()
  deckResizeObserver = null
  cancelPendingCutConfirmation()
  cancelCutDrag()
  clearTimers()
})
</script>

<template>
  <div
    ref="tarotDeckRef"
    class="tarot-deck"
    data-testid="tarot-deck"
    :class="[
      `mode-${animationMode}`,
      `phase-${phase}`,
      {
        'has-celestial-background': showsCelestialBackdrop,
        'is-selecting': selectionLocked && phase === 'selecting',
        'deck-can-scroll': deckScrollState.overflowing && !deckScrollState.atEnd,
      },
    ]"
    :style="deckStyle"
  >
    <DeckCelestialBackground
      v-if="showsCelestialBackdrop"
      :animation-mode="animationMode"
      :phase="phase"
      :cut-ratio="cutRatio"
    />

    <div
      v-if="phase === 'ready' || phase === 'shuffling'"
      class="shuffle-stage"
      data-testid="shuffle-stage"
      :aria-label="phase === 'shuffling' ? COPY.phases.shuffling : COPY.phases.ready"
      role="img"
    >
      <div
        class="shuffle-stack"
        data-testid="shuffle-stack"
        aria-hidden="true"
      >
        <div
          v-for="card in shuffleCards"
          :key="card.index"
          class="card-back shuffle-card"
          :class="`shuffle-card--${card.side < 0 ? 'left' : 'right'}`"
          :data-testid="`shuffle-card-${card.index}`"
          :style="card.style"
        >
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
      data-testid="cut-stage"
      :class="{ 'is-dragging': cutDragging, 'is-confirmed': cutConfirmed, 'is-settling': cutSettling }"
      :style="cutStageStyle"
    >
      <div
        ref="cutArenaRef"
        class="cut-arena"
        data-testid="cut-arena"
        role="slider"
        tabindex="0"
        :style="cutArenaStyle"
        :aria-label="COPY.deck.cutAriaLabel"
        :aria-valuemin="CUT_MIN"
        :aria-valuemax="cutMax"
        :aria-valuenow="cutPreview"
        :aria-valuetext="COPY.deck.cutValue(cutPreview, cutAfterCount)"
        :aria-disabled="cutConfirmed"
        @pointerdown="startCutDrag"
        @pointermove="moveCutDrag"
        @pointerup="finishCutDrag"
        @pointercancel="handleCutPointerCancel"
        @lostpointercapture="handleCutLostPointerCapture"
        @keydown="handleCutKeydown"
      >
        <div
          v-for="pile in cutPiles"
          :key="pile.side"
          class="cut-pile"
          :class="`cut-pile--${pile.side}`"
          :data-testid="`cut-pile-${pile.side}`"
          :data-count="pile.count"
          aria-hidden="true"
        >
          <div
            v-for="blade in pile.blades"
            :key="`${pile.side}-${blade.index}`"
            class="card-back pile-blade"
            :style="blade.style"
          >
            <img
              class="card-back-image"
              :src="BUNDLED_TAROT_ASSET_PATHS.cardBack"
              alt=""
              draggable="false"
            >
          </div>
        </div>
        <div
          class="cut-seam"
          data-testid="cut-seam"
          aria-hidden="true"
        >
          <span class="cut-seam__spark" />
          <span
            class="cut-seam__handle"
            data-testid="cut-handle"
          >
            <span class="cut-seam__arrow cut-seam__arrow--left" />
            <span class="cut-seam__diamond" />
            <span class="cut-seam__arrow cut-seam__arrow--right" />
          </span>
        </div>
      </div>
      <div class="cut-readout">
        <span
          class="cut-count cut-count--before"
          data-testid="cut-before-count"
        >{{ COPY.deck.cutBefore(cutPreview) }}</span>
        <span
          class="cut-readout__star"
          aria-hidden="true"
        >✦</span>
        <span
          class="cut-count cut-count--after"
          data-testid="cut-after-count"
        >{{ COPY.deck.cutAfter(cutAfterCount) }}</span>
      </div>
      <p class="visual-hint">{{ COPY.deck.cutHint }}</p>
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
      data-testid="spread-stage"
    >
      <template v-if="phase === 'spreading' || phase === 'selecting'">
        <div class="deck-browser">
          <div class="deck-viewport">
            <div
              ref="deckScrollRef"
              class="deck-scroll"
              data-testid="deck-scroll"
              :data-columns="deckLayout.columns"
              :data-rows="deckRows.length"
              :aria-busy="selectionLocked && phase === 'selecting'"
              :aria-label="COPY.deck.deckLabel(deckItems.length)"
              @scroll.passive="updateDeckScrollState"
            >
              <div class="deck-track">
                <div
                  v-for="row in deckRows"
                  :key="row.index"
                  class="deck-row"
                  :data-row="row.index"
                >
                  <button
                    v-for="(item, position) in row.items"
                    :key="`${item.deckIndex}-${item.cardId}`"
                    type="button"
                    class="deck-item"
                    :data-testid="`deck-card-${item.deckIndex}`"
                    :data-deck-index="item.deckIndex"
                    :style="deckItemStyle(item.deckIndex, position, row.items.length)"
                    :class="{ locked: item.locked }"
                    :disabled="!canSelectDeckItem(item)"
                    :tabindex="deckItemTabIndex(item)"
                    :aria-label="COPY.deck.cardLabel(item.deckIndex + 1, item.locked)"
                    @focus="handleDeckItemFocus(item)"
                    @keydown="handleDeckItemKeydown($event, item)"
                    @click="selectCard(item, $event)"
                  >
                    <span class="card-back deck-card">
                      <img
                        class="card-back-image"
                        :src="BUNDLED_TAROT_ASSET_PATHS.cardBack"
                        alt=""
                        draggable="false"
                      >
                      <span
                        class="deck-index"
                        aria-hidden="true"
                      >{{ item.deckIndex + 1 }}</span>
                    </span>
                    <span class="deck-lock">{{ item.locked ? COPY.deck.selected : COPY.deck.back }}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
          <p
            class="deck-browser-hint"
            data-testid="deck-browser-hint"
          >
            {{ deckStatusHint }}
          </p>
        </div>
        <span
          class="visual-hint deck-visual-status"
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
            :style="slot.pending ? flightStyle : undefined"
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
@use './tarot-deck';
</style>
