<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import { prewarmTurnstile } from '@/adapters/ai/turnstile-prewarm'
import { useReadingStore } from '@/stores/reading'
import { validateQuestionDraft } from '@/features/reading/question-form'
import { createSessionFromQuestion } from '@/features/reading/session-factory'
import { READING_ROUTES } from '@/features/reading/routes'
import QuestionForm from '@/components/reading/QuestionForm.vue'
import AiDisclosureNotice from '@/components/reading/AiDisclosureNotice.vue'
import ProductPrivacy from '@/components/product/ProductPrivacy.vue'
import RecoveryNotice from '@/components/ui/RecoveryNotice.vue'
import { useConfirm } from '@/components/ui/confirm'
import { COPY } from '@/content/copy'
import { getProductRuntime } from '@/features/product/runtime'
import {
  normalizeEnhancementConfig,
  readEnhancementConfigFromEnv,
  type EnhancementEntryConfig,
} from '@/features/reading/enhancement-config'
import {
  READING_AI_DISCLOSURE_VERSION,
  type QuestionSafetyAssessment,
} from '@/domain/tarot'

/**
 * 提问页：把用户的问题交给阅读流程。
 *
 * 提交路径与参考实现一致：
 *
 *   - 没有活动牌局 → `commitSession`；
 *   - 已有活动牌局 → 用户确认替换后再 `replaceSession(next, { confirmed: true })`；
 *   - 进入提问页和编辑草稿都不清局，取消或保存失败时保留旧局和草稿；
 *   - 保存成功后 `router.replace('/reading')`，失败则留在本页并保留输入。
 *
 * 安全边界只在这里做提交校验；输入时不再跑一遍安全判定，避免「提示已消失
 * 但真正提交时仍被拦」的两套口径。字符计数与 maxlength 由 QuestionForm
 * 承担，属于输入层提示，不是安全判定。
 */
const router = useRouter()
const route = useRoute()
const readingStore = useReadingStore()
const dialog = useConfirm()
const productRuntime = getProductRuntime()
const props = defineProps<{
  /** 测试可注入公开的 AI 披露配置；默认读取 VITE_AI_* 构建变量。 */
  aiConfig?: EnhancementEntryConfig | null
}>()

const aiConfig = computed<EnhancementEntryConfig | null>(() =>
  props.aiConfig === undefined
    ? readEnhancementConfigFromEnv()
    : normalizeEnhancementConfig(props.aiConfig),
)

const aiConsent = ref(Boolean(aiConfig.value))
watch(aiConfig, () => { aiConsent.value = false })

onMounted(() => {
  productRuntime.observeActivity()
  productRuntime.questionOpened()
})

onBeforeRouteLeave(() => {
  if (
    aiConfig.value &&
    readingStore.currentSession?.aiDisclosureVersion === READING_AI_DISCLOSURE_VERSION
  ) {
    prewarmTurnstile()
  }
})

const activeAtOpen = readingStore.currentSession
const text = ref(
  activeAtOpen && route.query.mode !== 'new'
    ? activeAtOpen.question.text
    : '',
)
const isSubmitting = ref(false)
const errorMessage = ref<string | null>(null)
const safetyAssessment = ref<QuestionSafetyAssessment | null>(null)

const recoveryErrorMessage = computed(() => {
  if (
    readingStore.recoveryStatus === 'storage-failed' ||
    readingStore.recoveryStatus === 'invalid-cleared' ||
    readingStore.recoveryStatus === 'version-outdated'
  ) {
    return readingStore.recoveryMessage
  }
  return null
})

function updateText(value: string): void {
  if (text.value === value) return
  text.value = value
  errorMessage.value = null
  safetyAssessment.value = null
}

function showNavigationError(): void {
  errorMessage.value = COPY.question.errors.navigation
}

async function submit(): Promise<void> {
  if (isSubmitting.value) return

  errorMessage.value = null
  const submittedText = text.value
  const validation = validateQuestionDraft(submittedText)
  safetyAssessment.value = validation.assessment

  if (!validation.ok) {
    errorMessage.value = validation.error
    // 空提交或校验失败时把焦点送回问题字段，提示紧邻输入区。
    document.getElementById('question-input')?.focus()
    return
  }

  isSubmitting.value = true
  try {
    const existing = readingStore.currentSession
    if (
      existing &&
      (existing.phase !== 'question' || existing.question.text !== validation.normalizedText)
    ) {
      const confirmed = await dialog.confirm({
        title: COPY.question.replaceSessionTitle,
        content: COPY.question.replaceSessionContent,
        confirmText: COPY.question.replaceSessionConfirm,
      })
      if (!confirmed || text.value !== submittedText) return
    }

    const nextSession = createSessionFromQuestion({
      text: validation.normalizedText,
    }, aiConfig.value && aiConsent.value
      ? { aiDisclosureVersion: READING_AI_DISCLOSURE_VERSION }
      : {})
    const previousSessionId = readingStore.currentSession?.sessionId ?? null
    if (readingStore.hasActiveSession) {
      readingStore.replaceSession(nextSession, { confirmed: true })
    } else {
      readingStore.commitSession(nextSession)
    }
    productRuntime.sessionReplaced(
      previousSessionId,
      nextSession.sessionId,
      nextSession.aiDisclosureVersion === READING_AI_DISCLOSURE_VERSION,
    )

    // 即使跳转失败，重新提交也会新建一局，不能沿用上次授权。
    aiConsent.value = false
    try {
      const failure = await router.replace(READING_ROUTES.session)
      if (failure) showNavigationError()
    } catch {
      showNavigationError()
    }
  } catch (error) {
    errorMessage.value =
      error instanceof Error && error.message
        ? COPY.question.errors.storage
        : COPY.question.errors.save
  } finally {
    isSubmitting.value = false
  }
}
</script>

<template>
  <section class="question-page">
    <QuestionForm
      class="question-page__form"
      :text="text"
      :disabled="isSubmitting"
      :error-message="errorMessage"
      :safety-assessment="safetyAssessment"
      @update:text="updateText"
      @submit="submit"
    >
      <template #heading>
        <header class="question-page__heading">
          <p class="question-page__eyebrow">{{ COPY.question.eyebrow }}</p>
          <h1 class="question-page__title">{{ COPY.question.title }}</h1>
        </header>
      </template>

      <template #guidance>
        <aside class="question-page__boundary">
          <p class="question-page__boundary-title">{{ COPY.question.boundaryTitle }}</p>
          <p class="question-page__boundary-copy">
            {{ COPY.question.boundaryCopy }}
          </p>
        </aside>
      </template>

      <template #notices>
        <p
          id="question-reading-type"
          class="question-page__type"
          data-testid="reading-type-summary"
        >
          {{ aiConfig && aiConsent
            ? COPY.question.aiSummary(aiConfig.providerName)
            : COPY.question.localSummary }}
        </p>
        <RecoveryNotice
          v-if="recoveryErrorMessage"
          :message="recoveryErrorMessage"
          :status="readingStore.recoveryStatus"
        />
      </template>
      <template
        v-if="aiConfig"
        #ai-notice
      >
        <AiDisclosureNotice
          v-model="aiConsent"
          :disabled="isSubmitting"
          :provider-name="aiConfig.providerName"
          :provider-retention="aiConfig.providerRetention"
        />
      </template>
    </QuestionForm>
    <ProductPrivacy class="question-page__privacy" />
  </section>
</template>

<style scoped lang="scss">
@use '../styles/mixins' as *;

.question-page {
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  width: 100%;
  max-width: 720px;
  margin: 0 auto;
  padding: 0.25rem 0 0.5rem;
}

.question-page__privacy {
  --privacy-prompt-max-width: 560px;
}

.question-page__heading {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.question-page__eyebrow {
  margin: 0;
  color: var(--color-accent);
  font-size: var(--font-size-xs);
  letter-spacing: 0.18em;
  text-transform: uppercase;
}

.question-page__title {
  margin: 0;
  color: var(--color-text);
  font-family: Georgia, 'Times New Roman', serif;
  font-size: 1.875rem;
  line-height: 1.25;
}

.question-page__boundary {
  padding: 0.875rem 1rem;
  border-left: 4px solid var(--color-accent);
  border-radius: var(--radius-md);
  background: rgba(96, 74, 117, 0.2);
}

.question-page__boundary-title {
  margin: 0;
  color: var(--color-accent);
  font-size: var(--font-size-label);
  font-weight: 600;
  line-height: 1.5;
}

.question-page__boundary-copy {
  margin: 0.375rem 0 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
  line-height: 1.7;
  text-wrap: pretty;
}

.question-page__type {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
  line-height: 1.65;
  text-wrap: pretty;
}

@media (min-width: 1024px) and (orientation: landscape) {
  .question-page {
    max-width: 1200px;
    min-height: 100vh;
    min-height: 100dvh;
    padding: 2rem var(--page-gutter);
  }

  .question-page__form {
    flex: 1 0 auto;
    justify-content: center;
  }

  .question-page__privacy {
    --privacy-prompt-max-width: none;
  }

  .question-page__heading {
    align-items: center;
    text-align: center;
  }

  .question-page__eyebrow {
    font-size: var(--font-size-sm);
  }

  .question-page__title {
    font-size: var(--font-size-title);
  }

  .question-page__boundary {
    padding: 1rem 1.125rem;
    border-left-width: 3px;
  }

  .question-page__boundary-title {
    font-size: var(--font-size-base);
  }

  .question-page__boundary-copy {
    font-size: var(--font-size-label);
  }
}

// 桌面横屏：左右两栏承载不同的探索入口，共用上方居中标题的轴线，
// 整张表单在视口内垂直居中。
@media (min-width: 1600px) and (orientation: landscape) {
  .question-page {
    max-width: 1440px;
    padding: 2.25rem var(--page-gutter);
  }

  .question-page__heading {
    gap: 0.625rem;
  }

  .question-page__eyebrow {
    letter-spacing: 0.24em;
  }

  .question-page__title {
    font-size: 3rem;
    line-height: 1.2;
  }

  .question-page__boundary {
    padding: 1.75rem 1.875rem;
    border-left-width: 3px;
    background:
      radial-gradient(circle at 0 0, rgba(216, 179, 106, 0.14), transparent 48%),
      rgba(96, 74, 117, 0.22);
  }

  .question-page__boundary-title {
    font-size: 1.25rem;
    line-height: 1.55;
  }

  .question-page__boundary-copy {
    margin-top: 0.75rem;
    color: var(--color-text);
    font-size: 1rem;
    line-height: 1.85;
  }

}
</style>
