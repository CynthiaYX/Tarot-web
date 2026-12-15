<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useReadingStore } from '@/stores/reading'
import { validateQuestionDraft } from '@/features/reading/question-form'
import { createSessionFromQuestion } from '@/features/reading/session-factory'
import { READING_ROUTES } from '@/features/reading/routes'
import QuestionForm from '@/components/reading/QuestionForm.vue'
import RecoveryNotice from '@/components/ui/RecoveryNotice.vue'
import { COPY, TAROT_DISCLAIMER } from '@/content/copy'
import { TAROT_CARD_DEFINITIONS } from '@/content/tarot'
import {
  getAvailableQuestionCategories,
  type QuestionCategory,
  type QuestionSafetyAssessment,
} from '@/domain/tarot'

/**
 * 提问页：把用户的问题交给阅读流程。
 *
 * 提交路径与参考实现一致：
 *
 *   - 没有活动牌局 → `commitSession`；
 *   - 已有活动牌局 → `replaceSession(next, { confirmed: true })`，不弹二次确认；
 *   - 保存成功后 `router.replace('/reading')`，失败则留在本页并保留输入。
 *
 * 安全边界只在这里做提交校验；输入时不再跑一遍安全判定，避免「提示已消失
 * 但真正提交时仍被拦」的两套口径。字符计数与 maxlength 由 QuestionForm
 * 承担，属于输入层提示，不是安全判定。
 */
const router = useRouter()
const readingStore = useReadingStore()

const availableCategories = getAvailableQuestionCategories(
  TAROT_CARD_DEFINITIONS,
)
const category = ref<QuestionCategory>('general')
const text = ref('')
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

function updateCategory(value: QuestionCategory): void {
  category.value = value
  errorMessage.value = null
  safetyAssessment.value = null
}

function updateText(value: string): void {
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
  const validation = validateQuestionDraft(
    category.value,
    text.value,
    availableCategories,
  )
  safetyAssessment.value = validation.assessment

  if (!validation.ok || !validation.category) {
    errorMessage.value = validation.error
    return
  }

  isSubmitting.value = true
  try {
    const nextSession = createSessionFromQuestion({
      category: validation.category,
      text: validation.normalizedText,
    })
    if (readingStore.hasActiveSession) {
      readingStore.replaceSession(nextSession, { confirmed: true })
    } else {
      readingStore.commitSession(nextSession)
    }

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
      :category="category"
      :text="text"
      :disabled="isSubmitting"
      :error-message="errorMessage"
      :safety-assessment="safetyAssessment"
      :available-categories="availableCategories"
      @update:category="updateCategory"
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
          <p class="question-page__disclaimer">{{ TAROT_DISCLAIMER }}</p>
        </aside>
      </template>

      <template
        v-if="recoveryErrorMessage"
        #notices
      >
        <RecoveryNotice
          :message="recoveryErrorMessage"
          :status="readingStore.recoveryStatus"
        />
      </template>
    </QuestionForm>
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
  padding: var(--space-xl) 0 var(--space-lg);
}

.question-page__heading {
  display: flex;
  flex-direction: column;
  gap: var(--space-sm);
}

.question-page__eyebrow {
  margin: 0;
  color: var(--color-accent);
  font-size: rpx(21);
  letter-spacing: rpx(4);
  text-transform: uppercase;
}

.question-page__title {
  margin: 0;
  color: var(--color-text);
  font-family: Georgia, 'Times New Roman', serif;
  font-size: rpx(44);
  line-height: 1.3;
}

.question-page__boundary {
  padding: rpx(20) rpx(24);
  border-left: rpx(6) solid var(--color-accent);
  border-radius: var(--radius-md);
  background: rgba(96, 74, 117, 0.2);
}

.question-page__boundary-title {
  margin: 0;
  color: var(--color-accent);
  font-size: rpx(25);
  font-weight: 600;
}

.question-page__boundary-copy {
  margin: rpx(8) 0 0;
  color: var(--color-text-muted);
  font-size: rpx(23);
  line-height: 1.7;
}

.question-page__disclaimer {
  margin: rpx(12) 0 0;
  color: var(--color-text-muted);
  font-size: rpx(20);
  line-height: 1.65;
}

@media (min-width: 768px) and (max-width: 1023px) {
  .question-page {
    max-width: 560px;
  }
}

@media (min-width: 1024px) {
  .question-page {
    max-width: 1200px;
    padding-inline: var(--page-gutter);
  }
}
</style>
