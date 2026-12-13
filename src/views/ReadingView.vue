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
const tarotDeckRef = ref<{ retryAnimationEvent: () => void } | null>(null)
let flow: ReadingFlow | null = null

const displaySession = computed<ReadingSession | null>(
  () => flowSnapshot.value?.session ?? currentSession.value,
)
const currentPhase = computed<ReadingPhase | null>(
  () => displaySession.value?.phase ?? null,
)
const phaseLabel = computed(() =>
  currentPhase.value ? READING_PHASE_LABELS[currentPhase.value] : '暂无牌局',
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
  question: '先确认这次探索的问题。',
  ready: '准备好后开始洗牌。每一步确认后才会写入活动牌局。',
  shuffling: '牌序已经确定，等待洗牌表现完成。',
  cutting: '拖动切点，确认后牌组才会按真实切点旋转。',
  spreading: '牌阵正在展开，请稍候。',
  selecting: '从牌背中选择三张牌，抽牌顺序会对应三个牌位。',
  placed: '三张牌已经落位，准备按顺序翻开。',
  revealing: '只翻开当前高亮的下一张牌，不跳过牌位顺序。',
  interpreting: '正在使用本地规则生成结构化解读。',
  completed: '解读已完成。',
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
    routeMessage.value = '页面暂时无法打开，请从首页继续。'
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
          routeMessage.value = '解读已保存，可从首页继续查看结果。'
        })
      },
    })
    randomDegraded.value = runtimeRandom.getMode() === 'pseudo-random'
    runtimeMessage.value = null
    syncFlowSnapshot()
  } catch {
    flow = null
    flowSnapshot.value = null
    runtimeMessage.value = '当前浏览器环境暂时无法初始化随机功能，请刷新页面后重试。'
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
})
</script>

<template>
  <div
    class="page"
    :class="{ 'page-revealing': currentPhase === 'revealing' }"
  >
    <div class="page-scroll">
      <div
        v-if="displaySession"
        class="content"
      >
        <div class="page-heading">
          <span class="eyebrow">STEP 02 · READING FLOW</span>
          <h1
            class="title"
            data-testid="reading-phase"
          >
            {{ phaseLabel }}
          </h1>
          <p class="subtitle">{{ currentStageDescription }}</p>
        </div>

        <RecoveryNotice
          :message="recoveryMessage"
          :status="recoveryStatus"
        />

        <div class="question-card">
          <span class="card-label">本次探索</span>
          <p class="question-copy">{{ questionSummary }}</p>
        </div>

        <p
          v-if="randomDegraded"
          class="random-notice"
          data-testid="random-mode-notice"
        >
          安全随机源不可用，已使用兼容随机源。
        </p>

        <TarotDeck
          v-if="hasFlow"
          ref="tarotDeckRef"
          :session="displaySession"
          :spread="THREE_CARD_SPREAD"
          :pending-drawn-card="flowSnapshot?.pendingDrawnCard ?? null"
          :animation-mode="animationMode"
          :assets="assetsByCardId"
          @event="handleDeckEvent"
        />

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
            开始洗牌
          </button>

          <template v-else-if="currentPhase === 'cutting'">
            <p class="control-hint">切牌确认后会进入铺牌，仍可重新洗牌。</p>
            <button
              type="button"
              class="secondary-button"
              :disabled="flowSnapshot?.busy"
              @click="requestReshuffle"
            >
              重新洗牌
            </button>
          </template>

          <template v-else-if="currentPhase === 'spreading'">
            <p class="control-hint">铺牌完成后即可从横向牌堆中选择。</p>
          </template>

          <template v-else-if="currentPhase === 'selecting'">
            <p class="control-hint">已选择 {{ selectedCount }}/3 张</p>
            <p class="control-subhint">第三张牌会在落位完成后写入稳定牌局。</p>
          </template>

          <template v-else-if="currentPhase === 'interpreting'">
            <p class="control-hint">不会生成空结果，解读失败时牌局会保留。</p>
            <button
              type="button"
              class="secondary-button"
              :disabled="flowSnapshot?.busy"
              data-testid="retry-interpretation"
              @click="retryInterpretation"
            >
              重新生成解读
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
            重试进入翻牌
          </button>
          <button
            v-if="flowSnapshot?.errorMessage && (currentPhase === 'shuffling' || currentPhase === 'spreading')"
            type="button"
            class="secondary-button"
            data-testid="retry-current-animation"
            @click="retryCurrentAnimation"
          >
            重试当前步骤
          </button>
        </div>

        <button
          v-if="currentPhase === 'ready'"
          type="button"
          class="text-button"
          @click="goQuestion"
        >
          返回问题页
        </button>
      </div>

      <div
        v-else
        class="content reading-empty"
        data-testid="reading-empty"
      >
        <div class="page-heading">
          <span class="eyebrow">STEP 02 · READING FLOW</span>
          <h1 class="title">牌局</h1>
          <p class="subtitle">当前没有可以继续的活动牌局。</p>
        </div>
        <button
          type="button"
          class="primary-button"
          @click="goHome"
        >
          返回首页
        </button>
      </div>
    </div>

    <div
      v-if="currentPhase === 'revealing'"
      class="reveal-footer"
    >
      <div class="control-panel">
        <p class="control-hint">
          请点击“{{ nextRevealLabel }}”牌位完成下一次翻牌。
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
  </div>
</template>

<style scoped lang="scss">
@use '../styles/mixins' as *;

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
  height: 100vh;
  height: 100dvh;
  overflow-y: auto;
}

.page-revealing {
  display: flex;
  height: 100vh;
  height: 100dvh;
  flex-direction: column;
  overflow: hidden;
}

.page-revealing .page-scroll {
  flex: 1;
  height: 0;
  min-height: 0;
}

.content,
.reveal-footer {
  width: 100%;
  max-width: rpx(760);
  box-sizing: border-box;
  margin: 0 auto;
}

.content {
  padding: rpx(38) rpx(24) rpx(52);
}

.page-revealing .content {
  padding-bottom: rpx(24);
}

.reveal-footer {
  flex-shrink: 0;
  padding: rpx(16) rpx(24) rpx(24);
  padding-bottom: calc(rpx(24) + env(safe-area-inset-bottom, 0px));
}

.reveal-footer .control-panel {
  margin-top: 0;
}

.page-heading,
.eyebrow,
.title,
.subtitle,
.question-card,
.card-label,
.question-copy,
.control-panel,
.control-hint,
.control-subhint,
.error-message,
.random-notice {
  display: block;
}

.eyebrow {
  color: var(--color-accent);
  font-size: rpx(21);
  letter-spacing: rpx(4);
}

.title {
  margin: rpx(16) 0 0;
  color: var(--color-text);
  font-family: Georgia, 'Times New Roman', serif;
  font-size: rpx(48);
  line-height: 1.3;
}

.subtitle {
  margin: rpx(8) 0 0;
  color: var(--color-text-muted);
  font-size: rpx(24);
  line-height: 1.7;
}

.question-card {
  margin: rpx(24) 0;
  padding: rpx(16) rpx(24);
  border-left: rpx(5) solid var(--color-accent);
  border-radius: var(--radius-md);
  background: rgba(33, 22, 44, 0.72);
}

.card-label {
  color: var(--color-text-muted);
  font-size: rpx(21);
}

.question-copy {
  margin: rpx(8) 0 0;
  color: var(--color-text);
  font-size: rpx(25);
  line-height: 1.7;
  word-break: break-word;
}

.random-notice {
  margin: 0 0 rpx(20);
  padding: rpx(12) rpx(18);
  border: rpx(1) solid var(--color-accent);
  border-radius: var(--radius-md);
  color: var(--color-text-muted);
  font-size: rpx(21);
  line-height: 1.6;
}

.control-panel {
  margin-top: rpx(38);
  padding: rpx(24);
  border: rpx(1) solid var(--color-border);
  border-radius: var(--radius-md);
  background: rgba(33, 22, 44, 0.86);
  text-align: center;
}

.control-hint,
.control-subhint,
.error-message {
  margin: 0;
  color: var(--color-text-muted);
  font-size: rpx(24);
  line-height: 1.7;
}

.control-subhint {
  margin-top: rpx(8);
  font-size: rpx(21);
}

.error-message {
  margin-top: rpx(24);
  color: #f2b6c1;
  word-break: break-word;
}

.primary-button,
.secondary-button,
.text-button {
  margin: 0;
  border-radius: var(--radius-md);
  font-size: rpx(28);
  line-height: 2.8;
  cursor: pointer;
}

.primary-button {
  margin-top: rpx(24);
  border: 0;
  background: var(--color-accent);
  color: var(--color-background);
  font-weight: 600;
}

.secondary-button {
  margin-top: rpx(24);
  border: rpx(1) solid var(--color-accent);
  background: transparent;
  color: var(--color-accent);
}

.text-button {
  margin-top: rpx(24);
  border: 0;
  background: transparent;
  color: var(--color-text-muted);
  font-size: rpx(24);
}

.primary-button:disabled,
.secondary-button:disabled {
  cursor: not-allowed;
  opacity: 0.55;
}
</style>
