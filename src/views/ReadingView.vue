<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { storeToRefs } from 'pinia'
import { useRouter } from 'vue-router'
import TarotDeck from '@/components/tarot-deck/TarotDeck.vue'
import RecoveryNotice from '@/components/ui/RecoveryNotice.vue'
import { TAROT_CARD_DEFINITIONS, THREE_CARD_SPREAD } from '@/content/tarot'
import {
  ReadingFlow,
  type ReadingFlowSnapshot,
  type TarotDeckRendererEvent,
} from '@/features/reading/reading-flow'
import { interpretSession } from '@/features/reading/interpret-session'
import { useAnimationMode } from '@/features/reading/use-animation-mode'
import { useCardAssets } from '@/features/reading/use-card-assets'
import { createRuntimeRandomSource } from '@/features/reading/view-runtime'
import {
  guardSessionRoute,
  READING_PHASE_LABELS,
  READING_ROUTES,
} from '@/features/reading/routes'
import { normalizeQuestionText } from '@/features/reading/question-safety'
import { useReadingStore } from '@/stores/reading'
import { COPY } from '@/content/copy'
import type { ReadingPhase, ReadingSession } from '@/domain/tarot'

/**
 * 牌局页：把渲染器的语义事件、ReadingFlow 状态机、随机源与 Store 持久化串起来。
 *
 * 关键约定（与参考实现一致）：
 * - 视图中只读 `flowSnapshot` 与 Store；pending 牌只存在于 Flow 投影里；
 * - 每次 Flow 动作结束后同步快照，渲染层永远从稳定快照重建；
 * - 落位事件之后再尝试进入翻牌，重复/迟到的落位事件不会重试失败的翻牌转换。
 */
const readingStore = useReadingStore()
const { currentSession, recoveryMessage, recoveryStatus } = storeToRefs(readingStore)
const router = useRouter()
const animationMode = useAnimationMode()

const flowSnapshot = shallowRef<ReadingFlowSnapshot | null>(null)
const routeMessage = ref<string | null>(null)
const runtimeMessage = ref<string | null>(null)
const randomDegraded = ref(false)
// CARD_SELECTED 在进入 Flow 前就需要同步上锁，避免 prepareRandom 的等待窗口吞掉第二次点击。
const selectionBusy = ref(false)
const tarotDeckRef = ref<{ retryAnimationEvent: () => void } | null>(null)
let flow: ReadingFlow | null = null

const displaySession = computed<ReadingSession | null>(
  () => flowSnapshot.value?.session ?? currentSession.value,
)
const currentPhase = computed<ReadingPhase | null>(
  () => displaySession.value?.phase ?? null,
)
const phaseLabel = computed(() =>
  currentPhase.value ? READING_PHASE_LABELS[currentPhase.value] : COPY.reading.noSession,
)
const hasFlow = computed(() => flowSnapshot.value !== null)
const questionSummary = computed(() => {
  const normalized = normalizeQuestionText(displaySession.value?.question.text ?? '')
  return normalized.length > 120 ? `${normalized.slice(0, 120)}…` : normalized
})
const selectedCount = computed(
  () =>
    (displaySession.value?.drawnCards.length ?? 0) +
    (flowSnapshot.value?.pendingDrawnCard ? 1 : 0),
)
const nextRevealLabel = computed(() => {
  const session = displaySession.value
  if (!session || session.phase !== 'revealing') return ''
  const positionId = THREE_CARD_SPREAD.revealOrder[session.revealedPositionIds.length]
  return (
    THREE_CARD_SPREAD.positions.find((position) => position.id === positionId)?.name ?? ''
  )
})
const selectionLocked = computed(
  () => selectionBusy.value || Boolean(flowSnapshot.value?.pendingDrawnCard),
)
const errorMessage = computed(
  () =>
    flowSnapshot.value?.errorMessage ??
    runtimeMessage.value ??
    routeMessage.value ??
    recoveryMessage.value,
)

const drawnCardIds = computed(() => [
  ...(displaySession.value?.drawnCards.map((card) => card.cardId) ?? []),
  ...(flowSnapshot.value?.pendingDrawnCard
    ? [flowSnapshot.value.pendingDrawnCard.cardId]
    : []),
])

const cardAssets = useCardAssets({
  cardIds: drawnCardIds,
  onAvailabilityChange: (summary) =>
    readingStore.setResourceAvailability(summary),
})
const { assetsByCardId } = cardAssets

const stageDescription: Readonly<Record<ReadingPhase, string>> = {
  ...COPY.reading.stage,
}

const currentStageDescription = computed(() =>
  currentPhase.value ? stageDescription[currentPhase.value] : '',
)

function syncFlowSnapshot(): void {
  flowSnapshot.value = flow?.getSnapshot() ?? null
}

function goTo(path: string, message: string | null = null): void {
  routeMessage.value = message
  void router.push(path).catch(() => {
    routeMessage.value = COPY.reading.errors.pageOpen
  })
}

function createFlowForSession(): void {
  const session = currentSession.value
  if (!session) {
    flow = null
    flowSnapshot.value = null
    return
  }

  try {
    const runtimeRandom = createRuntimeRandomSource()
    flow = new ReadingFlow({
      initialSession: session,
      cardIds: TAROT_CARD_DEFINITIONS.map((card) => card.id),
      spread: THREE_CARD_SPREAD,
      random: runtimeRandom.source,
      prepareRandom: runtimeRandom.prepare,
      now: () => new Date().toISOString(),
      commitSession: (nextSession) => readingStore.commitSession(nextSession),
      interpret: interpretSession,
      onAssetRetry: (cardId) => cardAssets.retry(cardId),
      onCompleted: () => {
        syncFlowSnapshot()
        void router.replace(READING_ROUTES.result).catch(() => {
          routeMessage.value = COPY.reading.errors.interpretSaved
        })
      },
    })
    randomDegraded.value = runtimeRandom.getMode() === 'pseudo-random'
    runtimeMessage.value = null
    syncFlowSnapshot()
  } catch {
    flow = null
    flowSnapshot.value = null
    runtimeMessage.value = COPY.errors.randomUnavailable
  }
}

async function runFlowAction(
  action: (activeFlow: ReadingFlow) => Promise<void>,
): Promise<void> {
  const activeFlow = flow
  if (!activeFlow) return
  try {
    await action(activeFlow)
  } catch {
    // Flow 保留稳定快照，并通过 errorMessage 暴露用户可读错误。
  } finally {
    if (activeFlow === flow) syncFlowSnapshot()
  }
}

async function startShuffle(): Promise<void> {
  if (!flow) createFlowForSession()
  await runFlowAction((activeFlow) => activeFlow.startShuffle())
}

async function requestReshuffle(): Promise<void> {
  await runFlowAction((activeFlow) => activeFlow.requestReshuffle())
}

async function startRevealIfPlaced(activeFlow: ReadingFlow): Promise<void> {
  const snapshot = activeFlow.getSnapshot()
  if (activeFlow !== flow || snapshot.session.phase !== 'placed' || snapshot.busy) return
  await activeFlow.startReveal()
}

async function retryStartReveal(): Promise<void> {
  await runFlowAction(startRevealIfPlaced)
}

async function retryInterpretation(): Promise<void> {
  await runFlowAction((activeFlow) => activeFlow.retryInterpretation())
}

async function handleDeckEvent(event: TarotDeckRendererEvent): Promise<void> {
  if (event.type === 'CARD_SELECTED') {
    if (selectionLocked.value) return
    selectionBusy.value = true
    try {
      await runFlowAction((activeFlow) => activeFlow.handleRendererEvent(event))
    } finally {
      selectionBusy.value = false
    }
    return
  }

  await runFlowAction(async (activeFlow) => {
    const isPlacement = event.type === 'CARD_PLACEMENT_FINISHED'
    // 重复的落位回调不能再次触发失败的翻牌转换。
    if (isPlacement && !activeFlow.getSnapshot().pendingDrawnCard) return
    await activeFlow.handleRendererEvent(event)
    if (isPlacement) await startRevealIfPlaced(activeFlow)
  })
}

function retryCurrentAnimation(): void {
  if (
    flowSnapshot.value?.errorMessage &&
    (currentPhase.value === 'shuffling' || currentPhase.value === 'spreading')
  ) {
    tarotDeckRef.value?.retryAnimationEvent()
  }
}

function goQuestion(): void {
  goTo(READING_ROUTES.question)
}

function goHome(): void {
  goTo(READING_ROUTES.home)
}

onMounted(async () => {
  const decision = guardSessionRoute(currentSession.value)
  if (!decision.allowed && decision.redirect && currentSession.value) {
    await router.replace(decision.redirect)
    return
  }

  createFlowForSession()
  await runFlowAction(startRevealIfPlaced)
})

onBeforeUnmount(() => {
  // 渲染器持有瞬时动画状态；重新进入时从最后一次稳定提交重建。
  flow = null
  flowSnapshot.value = null
  selectionBusy.value = false
})
</script>

<template>
  <div class="page">
    <div class="page-scroll">
      <div
        v-if="displaySession"
        class="content"
      >
        <div class="content__controls">
          <div class="page-heading">
            <span class="eyebrow">{{ COPY.reading.eyebrow }}</span>
            <h1
              class="title"
              data-testid="reading-phase"
            >
              {{ phaseLabel }}
            </h1>
            <p class="subtitle">{{ currentStageDescription }}</p>
          </div>

          <RecoveryNotice
            class="reading-notice"
            :message="recoveryMessage"
            :status="recoveryStatus"
          />

          <div class="question-card">
            <span class="card-label">{{ COPY.reading.questionLabel }}</span>
            <p class="question-copy">{{ questionSummary }}</p>
          </div>

          <p
            v-if="randomDegraded"
            class="random-notice"
            data-testid="random-mode-notice"
          >
            {{ COPY.reading.randomDegraded }}
          </p>

          <div
            v-if="currentPhase !== 'revealing' && (currentPhase !== 'shuffling' && currentPhase !== 'placed' || errorMessage)"
            class="control-panel"
          >
            <button
              v-if="currentPhase === 'ready'"
              type="button"
              class="primary-button"
              data-testid="start-shuffle"
              :disabled="flowSnapshot?.busy"
              @click="startShuffle"
            >
              {{ COPY.reading.controls.startShuffle }}
            </button>

            <template v-else-if="currentPhase === 'cutting'">
              <p class="control-hint">{{ COPY.reading.controls.cuttingHint }}</p>
              <button
                type="button"
                class="secondary-button"
                :disabled="flowSnapshot?.busy"
                @click="requestReshuffle"
              >
                {{ COPY.reading.controls.reshuffle }}
              </button>
            </template>

            <template v-else-if="currentPhase === 'spreading'">
              <p class="control-hint">{{ COPY.reading.controls.spreadingHint }}</p>
            </template>

            <template v-else-if="currentPhase === 'selecting'">
              <p class="control-hint">{{ COPY.reading.controls.selectingCount(selectedCount) }}</p>
              <p class="control-subhint">{{ COPY.reading.controls.selectingHint }}</p>
            </template>

            <template v-else-if="currentPhase === 'interpreting'">
              <p class="control-hint">{{ COPY.reading.controls.interpretingHint }}</p>
              <button
                type="button"
                class="secondary-button"
                :disabled="flowSnapshot?.busy"
                data-testid="retry-interpretation"
                @click="retryInterpretation"
              >
                {{ COPY.reading.controls.retryInterpretation }}
              </button>
            </template>

            <p
              v-if="errorMessage"
              class="error-message"
              data-testid="session-error"
            >
              {{ errorMessage }}
            </p>
            <button
              v-if="currentPhase === 'placed' && hasFlow && errorMessage"
              type="button"
              class="secondary-button"
              data-testid="retry-start-reveal"
              :disabled="flowSnapshot?.busy"
              @click="retryStartReveal"
            >
              {{ COPY.reading.controls.retryReveal }}
            </button>
            <button
              v-if="flowSnapshot?.errorMessage && (currentPhase === 'shuffling' || currentPhase === 'spreading')"
              type="button"
              class="secondary-button"
              data-testid="retry-current-animation"
              @click="retryCurrentAnimation"
            >
              {{ COPY.reading.controls.retryAnimation }}
            </button>
          </div>

          <button
            v-if="currentPhase === 'ready'"
            type="button"
            class="text-button"
            @click="goQuestion"
          >
            {{ COPY.reading.controls.backToQuestion }}
          </button>

          <div
            v-if="currentPhase === 'revealing'"
            class="control-panel reveal-panel"
          >
            <p class="control-hint">
              {{ COPY.reading.controls.revealHint(nextRevealLabel) }}
            </p>
            <p
              v-if="errorMessage"
              class="error-message"
              data-testid="session-error"
            >
              {{ errorMessage }}
            </p>
          </div>
        </div>

        <div class="content__stage">
          <div
            v-if="hasFlow"
            class="reading-stage"
          >
            <TarotDeck
              ref="tarotDeckRef"
              :session="displaySession"
              :spread="THREE_CARD_SPREAD"
              :pending-drawn-card="flowSnapshot?.pendingDrawnCard ?? null"
              :animation-mode="animationMode"
              :assets="assetsByCardId"
              :selection-locked="selectionLocked"
              @event="handleDeckEvent"
            />
          </div>
        </div>
      </div>

      <div
        v-else
        class="reading-empty"
        data-testid="reading-empty"
      >
        <div class="page-heading">
          <span class="eyebrow">{{ COPY.reading.eyebrow }}</span>
          <h1 class="title">{{ COPY.reading.emptyTitle }}</h1>
          <p class="subtitle">{{ COPY.reading.empty }}</p>
        </div>
        <button
          type="button"
          class="primary-button"
          @click="goHome"
        >
          {{ COPY.common.backHome }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.page {
  min-height: 100vh;
  min-height: 100dvh;
  background:
    radial-gradient(circle at 50% 0, rgba(96, 74, 117, 0.34), transparent 42%),
    var(--color-background);
  color: var(--color-text);
}

.page-scroll {
  box-sizing: border-box;
  width: 100%;
}

// 手机是一张自然流式的长页：页面自身滚动，不再套一层 100dvh 的滚动容器，
// 也不把翻牌提示钉在固定底栏。牌轨、牌位与提示都在同一文档流里。
.content {
  display: flex;
  flex-direction: column;
  gap: 0.875rem;
  box-sizing: border-box;
  width: 100%;
  max-width: 720px;
  margin: 0 auto;
  padding: 0.25rem 0 1rem;
}

.content__controls,
.content__stage {
  display: contents;
}

// 以 order 明确手机端阅读顺序：标题/问题 → 牌轨与牌位 → 操作提示 → 返回。
.page-heading {
  order: 0;
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  min-width: 0;
}

.reading-notice {
  order: 1;
  min-width: 0;
}

.question-card {
  order: 2;
  min-width: 0;
}

.random-notice {
  order: 3;
}

.reading-stage {
  order: 4;
  width: 100%;
  min-width: 0;
}

.control-panel {
  order: 5;
  min-width: 0;
}

.text-button,
.reveal-panel {
  order: 6;
}

.eyebrow {
  color: var(--color-accent);
  font-size: var(--font-size-xs);
  letter-spacing: 0.16em;
  text-transform: uppercase;
}

.title {
  margin: 0;
  color: var(--color-text);
  font-family: Georgia, 'Times New Roman', serif;
  font-size: 1.75rem;
  line-height: 1.25;
}

.subtitle {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
  line-height: 1.65;
}

.question-card {
  margin: 0;
  padding: 0.75rem 1rem;
  border-left: 3px solid var(--color-accent);
  border-radius: var(--radius-md);
  background: rgba(33, 22, 44, 0.72);
}

.card-label {
  display: block;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  line-height: 1.5;
}

.question-copy {
  margin: 0.375rem 0 0;
  color: var(--color-text);
  font-size: var(--font-size-label);
  line-height: 1.65;
  word-break: break-word;
  overflow-wrap: anywhere;
}

.random-notice {
  margin: 0;
  padding: 0.625rem 0.75rem;
  border: 1px solid var(--color-accent);
  border-radius: var(--radius-md);
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  line-height: 1.6;
}

.control-panel {
  margin: 0;
  padding: 0.75rem 0.875rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: rgba(33, 22, 44, 0.86);
  text-align: center;
}

.control-hint,
.control-subhint,
.error-message {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-label);
  line-height: 1.65;
}

.control-subhint {
  margin-top: 0.375rem;
  font-size: var(--font-size-xs);
}

.error-message {
  margin-top: 0.75rem;
  color: #f2b6c1;
  font-size: var(--font-size-sm);
  word-break: break-word;
}

.primary-button,
.secondary-button,
.text-button {
  min-height: var(--touch-target);
  margin: 0;
  padding: 0.625rem 1rem;
  border-radius: var(--radius-md);
  font: inherit;
  font-size: var(--font-size-label);
  line-height: 1.5;
  cursor: pointer;
}

.primary-button {
  width: 100%;
  border: 0;
  background: var(--color-accent);
  color: var(--color-background);
  font-weight: 600;
}

.secondary-button {
  width: 100%;
  margin-top: 0.75rem;
  border: 1px solid var(--color-accent);
  background: transparent;
  color: var(--color-accent);
}

.text-button {
  align-self: flex-start;
  padding-inline: 0.25rem;
  border: 0;
  background: transparent;
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
}

.primary-button:disabled,
.secondary-button:disabled {
  cursor: not-allowed;
  opacity: 0.55;
}

.reading-empty {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  box-sizing: border-box;
  width: 100%;
  max-width: 720px;
  margin: 0 auto;
  padding: 1.5rem 0 2rem;
}

@media (min-width: 1024px) and (orientation: landscape) {
  // 桌面横屏：左栏是问题、阶段与操作，右栏是足够大的牌桌。舞台保持自然高度，
  // 页面只由外层文档滚动；不再使用 sticky 内层滚动条或溢出隐藏。
  .content {
    display: grid;
    grid-template-columns: minmax(16rem, 20rem) minmax(0, 1fr);
    align-items: start;
    column-gap: 2.5rem;
    max-width: 1200px;
    padding: 1.75rem var(--page-gutter) 2.5rem;
  }

  .content__controls,
  .content__stage {
    display: flex;
    flex-direction: column;
    gap: 0.875rem;
    min-width: 0;
  }

  .page-heading {
    gap: 0.25rem;
  }

  .eyebrow {
    font-size: var(--font-size-sm);
  }

  .title {
    font-size: 2.125rem;
  }

  .subtitle {
    font-size: var(--font-size-label);
  }

  .question-card {
    padding: 0.875rem 1rem;
  }

  .card-label {
    font-size: var(--font-size-sm);
  }

  .question-copy {
    font-size: var(--font-size-base);
  }

  .control-panel {
    padding: 0.875rem 1rem;
  }

  .control-hint {
    font-size: var(--font-size-base);
  }

  .control-subhint {
    font-size: var(--font-size-sm);
  }

  .primary-button,
  .secondary-button,
  .text-button {
    font-size: var(--font-size-base);
  }

  .text-button {
    font-size: var(--font-size-sm);
  }

  .reading-empty {
    max-width: 720px;
    padding: 3rem 1rem 3rem;
  }

  .reading-empty .primary-button {
    align-self: flex-start;
    width: auto;
    min-width: 12rem;
  }
}

@media (min-width: 1024px) and (orientation: landscape) and (max-height: 700px) {
  .content {
    padding-block: 1.25rem;
  }
}

// 全高清及以上横屏：字仍是固定桌面档，放大的是牌桌几何而非正文。
// 左栏托住问题与当前步骤，右栏把牌带与三张牌位放大到一屏可操作；
// 整组在 100dvh 内垂直居中，页面仍只有外层文档一条滚动线。
@media (min-width: 1600px) and (orientation: landscape) {
  .page {
    display: flex;
    flex-direction: column;
  }

  .page-scroll {
    display: flex;
    flex: 1 1 auto;
    min-height: 100vh;
    min-height: 100dvh;
  }

  .content {
    grid-template-columns: 21rem minmax(0, 1fr);
    column-gap: 2.5rem;
    max-width: 1500px;
    margin: auto;
    padding: 2rem var(--page-gutter) 2.25rem;
  }

  .content__controls,
  .content__stage {
    gap: 1rem;
  }

  .title {
    font-size: 2.25rem;
  }

  .subtitle {
    font-size: var(--font-size-base);
  }

  .question-card {
    padding: 1rem 1.125rem;
  }

  .control-panel {
    padding: 1rem 1.125rem;
  }

  .reading-stage {
    // 牌组从 0.75px/单位 放大到 1px/单位：三张牌位各至多 300×480，
    // 牌带高 270px，刻度仍随牌面走，不靠 transform 缩放或恢复内部滚动。
    --rpx-unit: 1px;
  }
}
</style>
