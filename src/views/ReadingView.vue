<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { storeToRefs } from 'pinia'
import { useRouter } from 'vue-router'
import TarotDeck from '@/components/tarot-deck/TarotDeck.vue'
import QuestionSafetyNotice from '@/components/reading/QuestionSafetyNotice.vue'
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
import {
  evaluateQuestionText,
  isQuestionBlocked,
} from '@/shared/tarot/question-policy'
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
// 失败序号只用于通知牌桌释放内部确认锁；错误文案仍由 Flow 快照提供。
const actionFailureSerial = ref(0)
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
const questionExpanded = ref(false)
const questionEvaluation = computed(() =>
  evaluateQuestionText(displaySession.value?.question.text ?? ''),
)
const questionBlocked = computed(() =>
  isQuestionBlocked(questionEvaluation.value.assessment),
)
const normalizedQuestion = computed(() => questionEvaluation.value.normalizedText)
const questionIsTruncated = computed(() => normalizedQuestion.value.length > 120)
const questionSummary = computed(() => {
  const normalized = normalizedQuestion.value
  return questionIsTruncated.value && !questionExpanded.value
    ? `${normalized.slice(0, 120)}…`
    : normalized
})
function toggleQuestion(): void {
  questionExpanded.value = !questionExpanded.value
}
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
    actionFailureSerial.value += 1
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
            <p
              id="reading-question-copy"
              class="question-copy"
              :class="{ 'is-expanded': questionExpanded }"
            >
              {{ questionSummary }}
            </p>
            <button
              v-if="questionIsTruncated"
              type="button"
              class="question-toggle"
              data-testid="toggle-question"
              :aria-expanded="questionExpanded"
              aria-controls="reading-question-copy"
              @click="toggleQuestion"
            >
              {{ questionExpanded ? COPY.reading.collapseQuestion : COPY.reading.expandQuestion }}
            </button>
          </div>

          <QuestionSafetyNotice
            v-if="questionBlocked && currentPhase === 'interpreting'"
            :assessment="questionEvaluation.assessment"
            data-testid="reading-safety-block"
          />

          <p
            v-if="randomDegraded"
            class="random-notice"
            data-testid="random-mode-notice"
          >
            {{ COPY.reading.randomDegraded }}
          </p>

          <div
            v-if="currentPhase !== 'revealing' && (currentPhase !== 'shuffling' && currentPhase !== 'placed' || errorMessage) && !(currentPhase === 'interpreting' && questionBlocked)"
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
              <p class="control-hint control-count">{{ COPY.reading.controls.selectingCount(selectedCount) }}</p>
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
              :action-failure-serial="actionFailureSerial"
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
  background: transparent;
  color: var(--color-text);
}

.page-scroll {
  box-sizing: border-box;
  width: 100%;
}

// 手机保持自然流式长页：标题 → 问题 → 牌桌 → 操作 → 返回。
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
  border: 1px solid rgba(216, 179, 106, 0.14);
  border-left: 2px solid var(--color-accent);
  border-radius: var(--radius-md);
  background: linear-gradient(135deg, rgba(49, 32, 67, 0.72), rgba(27, 18, 40, 0.58));
  box-shadow: inset 0 1px 0 rgba(255, 231, 175, 0.04);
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

.question-toggle {
  display: inline-flex;
  align-items: center;
  min-height: var(--touch-target);
  margin: 0.1rem 0 -0.55rem;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--color-accent);
  font: inherit;
  font-size: var(--font-size-sm);
  line-height: 1.5;
  text-decoration: underline;
  text-decoration-color: rgba(216, 179, 106, 0.48);
  text-underline-offset: 0.22em;
  cursor: pointer;
}

.question-toggle:focus-visible {
  border-radius: 3px;
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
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

// 控制区只用一条细金线承接牌桌，不再套第二层厚卡片。
.control-panel {
  margin: 0;
  padding: 0.85rem 0 0;
  border: 0;
  border-top: 1px solid rgba(216, 179, 106, 0.17);
  border-radius: 0;
  background: transparent;
  text-align: left;
}

.control-hint,
.control-subhint,
.error-message {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-label);
  line-height: 1.65;
}

.control-count {
  color: var(--color-accent);
  font-size: var(--font-size-base);
  letter-spacing: 0.025em;
}

.control-subhint {
  margin-top: 0.375rem;
  color: var(--color-text-muted);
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
  transition:
    filter 180ms ease,
    box-shadow 180ms ease,
    border-color 180ms ease,
    background-color 180ms ease;
}

.primary-button {
  width: 100%;
  border: 1px solid rgba(255, 237, 184, 0.36);
  border-radius: var(--radius-pill);
  background: linear-gradient(135deg, #f0d999, #d8b36a 52%, #b88e4c);
  box-shadow:
    0 8px 24px rgba(216, 179, 106, 0.18),
    inset 0 1px 0 rgba(255, 255, 255, 0.3);
  color: #1b1224;
  font-weight: 700;
  letter-spacing: 0.05em;
}

.secondary-button {
  width: 100%;
  margin-top: 0.7rem;
  border: 1px solid rgba(216, 179, 106, 0.5);
  border-radius: var(--radius-pill);
  background: rgba(216, 179, 106, 0.045);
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

.primary-button:focus-visible,
.secondary-button:focus-visible,
.text-button:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 3px;
}

@media (hover: hover) {
  .primary-button:not(:disabled):hover {
    box-shadow:
      0 11px 30px rgba(216, 179, 106, 0.28),
      inset 0 1px 0 rgba(255, 255, 255, 0.3);
    filter: brightness(1.06);
  }

  .secondary-button:not(:disabled):hover {
    border-color: var(--color-accent);
    background: rgba(216, 179, 106, 0.1);
  }

  .text-button:hover,
  .question-toggle:hover {
    color: var(--color-text);
  }
}

.primary-button:disabled,
.secondary-button:disabled {
  cursor: not-allowed;
  filter: saturate(0.65);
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

@media (prefers-reduced-motion: reduce) {
  .primary-button,
  .secondary-button,
  .text-button {
    transition: none;
  }
}

// 桌面横屏：问题与当前步骤收成一条窄栏，牌桌占据其余宽度，两者作为一组垂直居中。
@media (min-width: 1024px) and (orientation: landscape) {
  .page {
    display: flex;
    flex-direction: column;
  }

  .page-scroll {
    display: flex;
    flex: 1 1 auto;
    align-items: center;
    min-height: 100vh;
    min-height: 100dvh;
  }

  .content {
    display: grid;
    grid-template-columns: clamp(17.5rem, 21vw, 21.25rem) minmax(0, 1fr);
    align-items: center;
    column-gap: clamp(1.75rem, 2.6vw, 2.75rem);
    row-gap: 0;
    width: 100%;
    max-width: 1600px;
    margin: 0 auto;
    padding: 1.5rem var(--page-gutter) 1.85rem;
  }

  .content__controls,
  .content__stage {
    display: flex;
    flex-direction: column;
    gap: 0.875rem;
    min-width: 0;
  }

  .content__controls {
    justify-content: center;
    gap: 0.9rem;
  }

  .content__stage {
    justify-content: center;
    gap: 0;
  }

  .reading-stage {
    align-self: stretch;
  }

  .page-heading {
    gap: 0.3rem;
  }

  .eyebrow {
    font-size: var(--font-size-xs);
  }

  .title {
    font-size: 2.125rem;
  }

  .subtitle {
    font-size: var(--font-size-label);
  }

  .question-card {
    padding: 0.9rem 1rem;
  }

  .card-label {
    font-size: var(--font-size-sm);
  }

  .question-copy {
    font-size: var(--font-size-base);
  }

  .control-panel {
    padding-top: 0.95rem;
  }

  .control-hint {
    font-size: var(--font-size-base);
  }

  .control-subhint {
    font-size: var(--font-size-sm);
  }

  .primary-button,
  .secondary-button {
    font-size: var(--font-size-base);
  }

  .text-button {
    align-self: center;
    font-size: var(--font-size-sm);
  }

  .reading-empty {
    max-width: 720px;
    padding: 3rem 1rem;
  }

  .reading-empty .primary-button {
    align-self: flex-start;
    width: auto;
    min-width: 12rem;
  }
}

@media (min-width: 1024px) and (orientation: landscape) and (max-height: 760px) {
  .content {
    padding-block: 1rem 1.25rem;
  }

  .content__controls {
    gap: 0.65rem;
  }

  .title {
    font-size: 1.95rem;
  }
}

@media (min-width: 1600px) and (orientation: landscape) {
  .content__controls {
    gap: 1rem;
  }

  .title {
    font-size: 2.25rem;
  }

  .subtitle {
    font-size: var(--font-size-base);
  }

  .question-card {
    padding: 1rem 1.15rem;
  }

  .control-panel {
    padding-top: 1rem;
  }
}
</style>