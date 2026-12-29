<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { fakeTurnstile } from '@/adapters/ai/turnstile'
import { takeTurnstileToken } from '@/adapters/ai/turnstile-prewarm'
import { storeToRefs } from 'pinia'
import { onBeforeRouteLeave, useRouter } from 'vue-router'
import QuestionSafetyNotice from '@/components/reading/QuestionSafetyNotice.vue'
import AiDisclosureNotice from '@/components/reading/AiDisclosureNotice.vue'
import ReadingEnhancementStatus from '@/components/reading/ReadingEnhancementStatus.vue'
import ReadingResultView from '@/components/reading/ReadingResultView.vue'
import LocalFactsView from '@/components/reading/LocalFactsView.vue'
import ReadingFeedback from '@/components/product/ReadingFeedback.vue'
import ProductPrivacy from '@/components/product/ProductPrivacy.vue'
import RecoveryNotice from '@/components/ui/RecoveryNotice.vue'
import { useConfirm } from '@/components/ui/confirm'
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
import { useReadingEnhancement } from '@/features/reading/enhancement-state'
import {
  createDefaultAiReadingCacheRepository,
  type AiReadingCacheRepository,
} from '@/features/reading/ai-reading-cache'
import { guardResultRoute, READING_ROUTES } from '@/features/reading/routes'
import { useCardAssets } from '@/features/reading/use-card-assets'
import { buildLocalReadingFacts } from '@/features/reading/local-facts'
import { useSiteLinks } from '@/site/links'
import type { CardAssetAdapter } from '@/features/reading/view-runtime'
import { useReadingStore } from '@/stores/reading'
import { getProductRuntime } from '@/features/product/runtime'
import { COPY } from '@/content/copy'
import { READING_AI_DISCLOSURE_VERSION, type CardId, type ReadingSession } from '@/domain/tarot'
import {
  evaluateQuestionText,
  isQuestionBlocked,
} from '@/shared/tarot/question-policy'

/**
 * 结果页：先展示会话中的三张牌与固定牌义，再自动请求并展示完整 AI 解读。
 *
 * 展示部分在 `ReadingResultView`（纯展示 + 事件），本视图只管：
 *
 *   - 取当前活动牌局的三牌事实与问题文本，AI 正文只存于独立缓存；
 *   - 注入牌面适配器并处理单张重试（00 §4.10 的失败文案）；
 *   - 「换个问题」清局 → `/question`；「回首页，保留本次」不清局；
 *   - 「清除本次记录」二次确认后清局 → `/`，取消或失败时保留牌局；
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
  /** 测试可注入内存缓存；生产默认使用随活动牌局管理的 localStorage 缓存。 */
  aiCache?: AiReadingCacheRepository
}>()

const router = useRouter()
const dialog = useConfirm()
const readingStore = useReadingStore()
const productRuntime = getProductRuntime()
const { currentSession, recoveryMessage, recoveryStatus } = storeToRefs(readingStore)
const toast = useToast()

const RESTART_CLEAR_FAILED = COPY.result.errors.restartClearFailed
const CLEAR_FAILED = COPY.result.errors.clearFailed
const NAVIGATION_FAILED = COPY.result.errors.navigationFailed
const RETRY_FAILED = COPY.result.errors.retryFailed

const completedSession = computed(() =>
  readingStore.isCompleted ? currentSession.value : null,
)
const localFacts = computed(() => buildLocalReadingFacts(completedSession.value))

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
const verificationHint = ref('')
async function getToken(signal: AbortSignal): Promise<string> {
  if (fakeTurnstile) return 'ai-test'
  verificationHint.value = ''
  try {
    const token = await takeTurnstileToken(signal)
    verificationHint.value = '服务端未接受验证结果（403）。'
    return token
  } catch (error) {
    if (!signal.aborted) {
      const code = error instanceof Error ? error.message : ''
      if (code === 'SDK') verificationHint.value = '无法加载 Cloudflare 验证脚本，请检查网络和内容拦截设置。'
      else if (/^(INIT|RENDER|WIDGET|EXPIRED|\d{6})$/.test(code)) verificationHint.value = `浏览器验证未完成（${code}）。`
    }
    throw error
  }
}

// 独立缓存记录请求和结果；Pinia 活动快照始终只保留三牌事实。
const enhancement = useReadingEnhancement({
  enhancer: props.enhancer ?? createBrowserReadingEnhancer({ getToken }),
  getSession: () => readingStore.currentSession,
  isEnabled: () => aiEntryConfig.value !== null,
  cache: props.aiCache ?? createDefaultAiReadingCacheRepository(),
})
const { displayedResult, blockedAssessment: aiBlockedAssessment } = enhancement
const enhancementState = enhancement.state

// 只有本页新鲜请求完整显示（loading → ready）才算 AI 结果展示；同局缓存恢复不触发。
// 技术失败只统计服务/校验类错误；安全阻断、主动中断、离线与本地存储故障不算。
const TECHNICAL_AI_FAILURE_CODES = new Set([
  'UPSTREAM_ERROR',
  'TIMEOUT',
  'CLIENT_TIMEOUT',
  'INVALID_OUTPUT',
  'INVALID_RESPONSE',
  'INTERNAL_ERROR',
  'RATE_LIMITED',
  'BUDGET_EXCEEDED',
  'UNKNOWN',
])
watch(
  () => enhancementState.state,
  (next, previous) => {
    const sessionId = completedSession.value?.sessionId ?? null
    if (next === 'ready' && previous === 'loading') {
      productRuntime.aiResultShown(sessionId)
    } else if (
      next === 'unavailable' &&
      TECHNICAL_AI_FAILURE_CODES.has(enhancementState.failure?.code ?? '')
    ) {
      productRuntime.aiFailure(sessionId)
    }
  },
)


const resultCardIds = computed<readonly CardId[]>(() =>
  questionBlocked.value
    ? []
    : localFacts.value.map((fact) => fact.cardId),
)

const { byCard } = useSiteLinks()
const relatedCards = computed(() => {
  if (questionBlocked.value || aiBlockedAssessment.value) return []
  const seen = new Set<CardId>()
  return localFacts.value.flatMap(({ cardId, cardName }) => {
    const href = byCard[cardId]
    if (!href || seen.has(cardId)) return []
    seen.add(cardId)
    return [{ cardId, cardName, href }]
  })
})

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
const reauthorizationConsent = ref(false)
let confirmedSession: ReadingSession | null = null

function reauthorize(): void {
  const session = completedSession.value
  if (!session || session.aiDisclosureVersion !== 3 || !reauthorizationConsent.value ||
      !aiEntryConfig.value || busy.value || questionBlocked.value || aiBlockedAssessment.value) return
  reauthorizationConsent.value = false
  actionMessage.value = null
  // 先持久化新版授权，再由同一条 watch 路径发送，避免点击和自动入口重复触发。
  confirmedSession = { ...session, aiDisclosureVersion: READING_AI_DISCLOSURE_VERSION }
  try {
    readingStore.commitSession(confirmedSession)
  } catch {
    confirmedSession = null
    actionMessage.value = COPY.errors.storageUnavailable
  }
}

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
  busy.value = true
  actionMessage.value = null
  routeMessage.value = null

  if (!clearSession()) {
    actionMessage.value = clearFailedCopy
    busy.value = false
    return
  }
  // 清局成功后立即中止并清空增强状态；失败时保留原视图（包括已生效的安全阻断）。
  enhancement.invalidate()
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

async function onDismiss(): Promise<void> {
  if (busy.value) return
  if (readingStore.currentSession) {
    const confirmed = await dialog.confirm({
      title: COPY.result.clearConfirmTitle,
      content: COPY.result.clearConfirmContent,
      confirmText: COPY.result.clearConfirm,
    })
    if (!confirmed) return
  }
  await leaveTo(READING_ROUTES.home, CLEAR_FAILED)
}

async function onKeepHome(): Promise<void> {
  if (busy.value) return
  busy.value = true
  actionMessage.value = null
  try {
    await router.replace(READING_ROUTES.home)
  } catch {
    actionMessage.value = COPY.home.navigationFailed
  } finally {
    busy.value = false
  }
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

function activateEnhancement(): void {
  const confirmed = confirmedSession === completedSession.value
  confirmedSession = null
  reauthorizationConsent.value = false
  if (!completedSession.value || questionBlocked.value) return
  // 即使服务关闭也需恢复安全阻断；是否可发由控制器核对开关和本局授权。
  if (confirmed) void enhancement.confirm()
  else void enhancement.start()
}

activateEnhancement()

// 新牌局、清局或事实变化时，旧请求立即失效。
watch(
  [() => currentSession.value?.sessionId ?? null, completedSession, localFacts,
    () => currentSession.value?.aiDisclosureVersion, questionText, aiEntryConfig],
  () => {
    enhancement.invalidate()
    activateEnhancement()
  },
)

onBeforeRouteLeave(() => {
  // 导航可能被取消；切勿在真正卸载前解除已生效的安全阻断。
  if (enhancementState.state === 'loading') enhancement.invalidate()
})

onBeforeUnmount(() => {
  enhancement.invalidate()
})

onMounted(() => {
  if (completedSession.value) return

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
    <template v-if="completedSession">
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
            {{ COPY.result.clearAndHome }}
          </button>
        </div>
      </div>
      <div
        v-if="aiBlockedAssessment"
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
            data-testid="result-keep-home"
            :disabled="busy"
            @click="onKeepHome"
          >
            {{ COPY.result.homeKeep }}
          </button>
          <button
            class="result-view__button result-view__button--secondary"
            type="button"
            data-testid="result-clear"
            :disabled="busy"
            @click="onDismiss"
          >
            {{ COPY.result.clearAndHome }}
          </button>
        </div>
      </div>
      <ReadingResultView
        v-if="!questionBlocked && !aiBlockedAssessment && displayedResult"
        :result="displayedResult"
        :assets="assetsByCardId"
        :question="questionText"
        synthesis-first
        @restart="onRestart"
        @clear="onDismiss"
        @home-keep="onKeepHome"
        @asset-retry="onAssetRetry"
      >
        <template #enhancement>
          <ReadingEnhancementStatus
            :state="enhancementState.state"
            :configured="aiEntryConfig !== null"
            :failure-message="enhancementState.failure?.code === 'FORBIDDEN' ? verificationHint + enhancementState.failure.message : enhancementState.failure?.message ?? null"
            @start="enhancement.start()"
            @retry="enhancement.retry()"
          />
        </template>
        <template #feedback>
          <ReadingFeedback
            v-if="productRuntime.feedback && displayedResult"
            :session-id="completedSession?.sessionId ?? ''"
            :service="productRuntime.feedback"
          />
        </template>
      </ReadingResultView>
      <LocalFactsView
        v-if="!questionBlocked && !aiBlockedAssessment && !displayedResult"
        :facts="localFacts"
        :assets="assetsByCardId"
        :question="questionText"
        @restart="onRestart"
        @clear="onDismiss"
        @home-keep="onKeepHome"
        @asset-retry="onAssetRetry"
      >
        <template #enhancement>
          <div
            v-if="aiEntryConfig && completedSession?.aiDisclosureVersion === 3"
            class="result-view__reauthorize"
          >
            <AiDisclosureNotice
              v-model="reauthorizationConsent"
              reauthorize
              :disabled="busy"
              :provider-name="aiEntryConfig.providerName"
              :provider-retention="aiEntryConfig.providerRetention"
            />
            <button
              type="button"
              class="result-view__button"
              data-testid="ai-reauthorize"
              :disabled="!reauthorizationConsent || busy"
              @click="reauthorize"
            >
              {{ COPY.ai.reauthorizeAction }}
            </button>
          </div>
          <ReadingEnhancementStatus
            v-else
            :state="enhancementState.state"
            :configured="aiEntryConfig !== null"
            :failure-message="enhancementState.failure?.code === 'FORBIDDEN' ? verificationHint + enhancementState.failure.message : enhancementState.failure?.message ?? null"
            @retry="enhancement.retry()"
          />
        </template>
      </LocalFactsView>

      <nav
        v-if="relatedCards.length"
        class="result-view__related"
        aria-labelledby="related-cards-title"
        data-testid="result-related"
      >
        <h2 id="related-cards-title">延伸阅读</h2>
        <a
          v-for="card in relatedCards"
          :key="card.cardId"
          :href="card.href"
          referrerpolicy="no-referrer"
        >查看{{ card.cardName }}牌义</a>
      </nav>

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
    <ProductPrivacy :prompt="false" />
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

  &__related {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem 1.25rem;
    padding: 0.5rem 1rem;
    border-top: 1px solid var(--color-text-muted);

    h2 {
      margin: 0;
      font-size: 1rem;
    }

    a {
      display: inline-flex;
      align-items: center;
      min-height: 44px;
      color: var(--color-accent);
      text-underline-offset: 0.25em;
    }
  }

  &__reauthorize {
    display: grid;
    gap: 0.75rem;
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
