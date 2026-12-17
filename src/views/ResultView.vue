<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { onBeforeRouteLeave, useRouter } from 'vue-router'
import QuestionSafetyNotice from '@/components/reading/QuestionSafetyNotice.vue'
import ReadingEnhancementPanel from '@/components/reading/ReadingEnhancementPanel.vue'
import ReadingResultView from '@/components/reading/ReadingResultView.vue'
import RecoveryNotice from '@/components/ui/RecoveryNotice.vue'
import { warnToast, useToast } from '@/components/ui/toast'
import {
  createBrowserReadingEnhancer,
  type ReadingEnhancer,
} from '@/adapters/ai/interpretation-api'
import {
  normalizeEnhancementConfig,
  readEnhancementConfigFromEnv,
  type EnhancementEntryConfig,
} from '@/features/reading/enhancement-config'
import {
  useReadingEnhancement,
  type InterpretationVersion,
} from '@/features/reading/enhancement-state'
import { guardResultRoute, READING_ROUTES } from '@/features/reading/routes'
import { useCardAssets } from '@/features/reading/use-card-assets'
import type { CardAssetAdapter } from '@/features/reading/view-runtime'
import { useReadingStore } from '@/stores/reading'
import { COPY } from '@/content/copy'
import type { CardId } from '@/domain/tarot'
import {
  evaluateQuestionText,
  isQuestionBlocked,
} from '@/shared/tarot/question-policy'

/**
 * 结果页：渲染规则解牌的七个区块，并负责两条出口。
 *
 * 展示部分在 `ReadingResultView`（纯展示 + 事件），本视图只管：
 *
 *   - 取当前活动牌局的完成结果与问题文本；
 *   - 注入牌面适配器并处理单张重试（00 §4.10 的失败文案）；
 *   - 「重新开始」清局 → `/question`；「清除本次」清局 → `/`；
 *   - 清局失败保留牌局，导航失败给出「旧牌局已清除……」并留在兜底块。
 *
 * 计划里明确了适配器注入的边界：生产走 composable 内部的运行时适配器，
 * 测试通过 `assetAdapter` prop 注入假适配器。适配器的默认实例在模块加载时
 * 读取 `import.meta.env`，不能靠 `vi.stubEnv` 在用例里改写。
 */
const props = defineProps<{
  assetAdapter?: CardAssetAdapter
  /** 运行时/测试注入的增强适配器；默认使用固定同源端点，不读取 URL/存储配置。 */
  enhancer?: ReadingEnhancer
  /** 运行时/测试注入的公开入口配置；默认读取 VITE_AI_* 构建变量。 */
  aiConfig?: EnhancementEntryConfig | null
}>()

const router = useRouter()
const readingStore = useReadingStore()
const { currentSession, recoveryMessage, recoveryStatus } = storeToRefs(readingStore)
const toast = useToast()

const RESTART_CLEAR_FAILED = COPY.result.errors.restartClearFailed
const CLEAR_FAILED = COPY.result.errors.clearFailed
const NAVIGATION_FAILED = COPY.result.errors.navigationFailed
const RETRY_FAILED = COPY.result.errors.retryFailed

const completedResult = computed(() =>
  readingStore.isCompleted ? readingStore.currentResult : null,
)

const questionText = computed(() => currentSession.value?.question.text ?? '')
const questionEvaluation = computed(() => evaluateQuestionText(questionText.value))
const questionBlocked = computed(() =>
  isQuestionBlocked(questionEvaluation.value.assessment),
)

const aiEntryConfig = computed<EnhancementEntryConfig | null>(() =>
  props.aiConfig === undefined
    ? readEnhancementConfigFromEnv()
    : normalizeEnhancementConfig(props.aiConfig),
)
const aiEntryEnabled = computed(
  () => aiEntryConfig.value !== null && completedResult.value?.source === 'rules',
)

/**
 * 步骤05：增强状态只存在于本组件内存（通过控制器），不写 Pinia 会话或快照。
 * 刷新只恢复规则版，且初始为 idle，不会自动发送任何请求。
 */
const enhancement = useReadingEnhancement({
  enhancer: props.enhancer ?? createBrowserReadingEnhancer(),
  getSession: () => readingStore.currentSession,
})
const { displayedResult, blockedAssessment: aiBlockedAssessment } = enhancement
const enhancementState = enhancement.state

const aiSentQuestion = computed(() => questionEvaluation.value.normalizedText)
const aiCategoryLabel = computed(() => {
  const category = currentSession.value?.question.category
  const entry = COPY.question.categories.find((item) => item.value === category)
  return entry?.label ?? category ?? ''
})
const aiDisclosureCards = computed(() =>
  (completedResult.value?.cards ?? []).map((card) => ({
    positionId: card.positionId,
    positionName: card.positionName,
    cardName: card.cardName,
    orientation: card.orientation,
  })),
)

const resultCardIds = computed<readonly CardId[]>(() =>
  questionBlocked.value
    ? []
    : (completedResult.value?.cards.map((card) => card.cardId) ?? []),
)

const cardAssets = useCardAssets({
  cardIds: resultCardIds,
  adapter: props.assetAdapter,
  onAvailabilityChange: (summary) => readingStore.setResourceAvailability(summary),
})
const { assetsByCardId } = cardAssets

const actionMessage = ref<string | null>(null)
const routeMessage = ref<string | null>(null)
const busy = ref(false)
const retryingCardIds = ref<ReadonlySet<CardId>>(new Set())

function clearSession(): boolean {
  try {
    readingStore.clearActiveSession()
    return true
  } catch {
    return false
  }
}

async function leaveTo(destination: string, clearFailedCopy: string): Promise<void> {
  if (busy.value) return
  // 安全拦截态没有在途请求：先确认清局成功，避免清局失败时把规则版当成绕过路径。
  const wasSafetyBlocked = aiBlockedAssessment.value !== null
  // 清局/离开立即中止并清空增强内存状态；迟到响应不得再影响页面。
  if (!wasSafetyBlocked) enhancement.invalidate()
  busy.value = true
  actionMessage.value = null
  routeMessage.value = null

  if (!clearSession()) {
    actionMessage.value = clearFailedCopy
    busy.value = false
    return
  }
  if (wasSafetyBlocked) enhancement.invalidate()

  try {
    await router.replace(destination)
  } catch {
    actionMessage.value = NAVIGATION_FAILED
  } finally {
    busy.value = false
  }
}

function onRestart(): void {
  void leaveTo(READING_ROUTES.question, RESTART_CLEAR_FAILED)
}

function onDismiss(): void {
  void leaveTo(READING_ROUTES.home, CLEAR_FAILED)
}

async function onFallbackHome(): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    await router.replace(READING_ROUTES.home)
  } catch {
    routeMessage.value = COPY.result.errors.pageOpen
  } finally {
    busy.value = false
  }
}

async function onAssetRetry(cardId: CardId): Promise<void> {
  if (retryingCardIds.value.has(cardId)) return

  const pending = new Set(retryingCardIds.value)
  pending.add(cardId)
  retryingCardIds.value = pending

  try {
    await cardAssets.retry(cardId)
    if (cardAssets.assetsByCardId.value[cardId]?.status !== 'ready') {
      warnToast(RETRY_FAILED)
    }
  } catch {
    warnToast(RETRY_FAILED)
  } finally {
    const remaining = new Set(retryingCardIds.value)
    remaining.delete(cardId)
    retryingCardIds.value = remaining
  }
}

function onAiConfirm(): void {
  void enhancement.start()
}

function onAiCancel(): void {
  enhancement.invalidate()
}

function onAiRetry(): void {
  void enhancement.retry()
}

function onAiVersionChange(version: InterpretationVersion): void {
  enhancement.setVersion(version)
}

// 新牌局、清局（sessionId 变化）或基准结果被替换时，旧请求立即失效。
watch(
  [() => currentSession.value?.sessionId ?? null, completedResult],
  () => {
    enhancement.invalidate()
  },
)

onBeforeRouteLeave(() => {
  enhancement.invalidate()
})

onBeforeUnmount(() => {
  enhancement.invalidate()
})

onMounted(() => {
  if (completedResult.value) return

  const decision = guardResultRoute(currentSession.value)
  if (decision.allowed) return
  if (decision.message) toast.warn(decision.message)
  if (decision.redirect) {
    void router.replace(decision.redirect).catch(() => {
      routeMessage.value = COPY.result.errors.pageOpen
    })
  }
})
</script>

<template>
  <section class="result-view">
    <template v-if="completedResult">
      <div
        v-if="questionBlocked"
        class="result-view__safety"
        data-testid="result-safety-blocked"
      >
        <QuestionSafetyNotice
          :assessment="questionEvaluation.assessment"
          data-testid="result-safety-block"
        />
        <div class="result-view__actions">
          <button
            class="result-view__button"
            type="button"
            data-testid="result-restart"
            :disabled="busy"
            @click="onRestart"
          >
            {{ COPY.result.restart }}
          </button>
          <button
            class="result-view__button result-view__button--secondary"
            type="button"
            data-testid="result-clear"
            :disabled="busy"
            @click="onDismiss"
          >
            {{ COPY.result.clear }}
          </button>
        </div>
      </div>
      <div
        v-else-if="aiBlockedAssessment"
        class="result-view__safety"
        data-testid="result-ai-blocked"
      >
        <QuestionSafetyNotice
          :assessment="aiBlockedAssessment"
          data-testid="result-safety-block"
        />
        <p
          class="result-view__message"
          data-testid="result-ai-blocked-note"
        >
          {{ COPY.ai.blockedNote }}
        </p>
        <div class="result-view__actions">
          <button
            class="result-view__button"
            type="button"
            data-testid="result-restart"
            :disabled="busy"
            @click="onRestart"
          >
            {{ COPY.result.restart }}
          </button>
          <button
            class="result-view__button result-view__button--secondary"
            type="button"
            data-testid="result-clear"
            :disabled="busy"
            @click="onDismiss"
          >
            {{ COPY.result.clear }}
          </button>
        </div>
      </div>
      <ReadingResultView
        v-else-if="displayedResult"
        :result="displayedResult"
        :assets="assetsByCardId"
        :question="questionText"
        @restart="onRestart"
        @clear="onDismiss"
        @asset-retry="onAssetRetry"
      >
        <template #enhancement>
          <ReadingEnhancementPanel
            v-if="aiEntryEnabled"
            :enabled="aiEntryEnabled"
            :provider-name="aiEntryConfig?.providerName ?? ''"
            :provider-retention="aiEntryConfig?.providerRetention ?? ''"
            :question="aiSentQuestion"
            :category-label="aiCategoryLabel"
            :cards="aiDisclosureCards"
            :state="enhancementState.state"
            :active-version="enhancementState.activeVersion"
            :failure-message="enhancementState.failure?.message ?? null"
            @confirm="onAiConfirm"
            @cancel="onAiCancel"
            @retry="onAiRetry"
            @version-change="onAiVersionChange"
          />
        </template>
      </ReadingResultView>

      <p
        v-if="actionMessage"
        class="result-view__message"
        role="alert"
        data-testid="result-message"
      >
        {{ actionMessage }}
      </p>
      <p
        v-if="routeMessage"
        class="result-view__message"
        role="alert"
        data-testid="result-route-message"
      >
        {{ routeMessage }}
      </p>
    </template>

    <div
      v-else
      class="result-view__fallback"
      role="alert"
      data-testid="result-action-fallback"
    >
      <p
        class="result-view__message"
        data-testid="result-message"
      >
        {{ actionMessage ?? COPY.result.fallback }}
      </p>
      <button
        v-if="actionMessage"
        class="result-view__button"
        type="button"
        data-testid="result-fallback-home"
        :disabled="busy"
        @click="onFallbackHome"
      >
        {{ COPY.result.backHome }}
      </button>
    </div>

    <RecoveryNotice
      v-if="!actionMessage"
      :message="recoveryMessage"
      :status="recoveryStatus"
    />
  </section>
</template>

<style scoped lang="scss">
.result-view {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  box-sizing: border-box;
  width: 100%;
  max-width: 1200px;
  margin: 0 auto;
  padding: 0.25rem 0 1rem;

  &__message {
    margin: 0;
    padding: 0.625rem 0.75rem;
    border: 1px solid var(--color-accent);
    border-radius: var(--radius-md);
    font-size: var(--font-size-sm);
    line-height: 1.6;
    overflow-wrap: anywhere;
  }

  &__fallback {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 1rem;
    padding-top: 24vh;
    text-align: center;
  }

  &__safety {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    padding-top: clamp(1.5rem, 8vh, 4rem);
  }

  &__actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
  }

  &__button {
    min-height: var(--touch-target);
    padding: 0.625rem 1.25rem;
    border: 1px solid var(--color-accent);
    border-radius: var(--radius-md);
    background-color: var(--color-accent);
    color: var(--color-background);
    font: inherit;
    font-size: var(--font-size-label);
    line-height: 1.5;
    font-weight: 600;
    cursor: pointer;

    &:disabled {
      opacity: 0.6;
      cursor: progress;
    }

    &--secondary {
      background-color: transparent;
      color: var(--color-accent);
    }
  }
}

@media (min-width: 1024px) and (orientation: landscape) {
  .result-view {
    gap: 1rem;
    padding: 1.75rem var(--page-gutter) 2.5rem;
  }

  .result-view__button {
    min-width: 10.5rem;
    font-size: var(--font-size-base);
  }
}

@media (min-width: 1024px) and (orientation: landscape) {
  .result-view {
    max-width: 1500px;
    padding-top: 2rem;
    padding-bottom: 2.25rem;
  }
}
</style>
