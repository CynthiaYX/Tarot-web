<script setup lang="ts">
import { COPY } from '@/content/copy'
import type { QuestionSafetyAssessment } from '@/domain/tarot'

/**
 * 安全的固定边界说明与可选改写提示。只展示内容策略的结论，
 * 不调用解读、模型或任何存储/网络能力。
 */
defineProps<{
  readonly assessment: QuestionSafetyAssessment
}>()
</script>

<template>
  <section
    class="question-safety"
    role="alert"
    :data-category="assessment.category"
  >
    <p
      class="question-safety__message"
      data-testid="safety-message"
    >
      {{ assessment.message }}
    </p>
    <div
      v-if="assessment.suggestedQuestion"
      class="question-safety__suggestion"
    >
      <span class="question-safety__prefix">{{ COPY.question.suggestionPrefix }}</span>
      <p
        class="question-safety__alternative"
        data-testid="safety-suggestion"
      >
        {{ assessment.suggestedQuestion }}
      </p>
    </div>
  </section>
</template>

<style scoped lang="scss">
.question-safety {
  display: flex;
  flex-direction: column;
  gap: var(--space-sm);
  margin: 0;
  padding: var(--space-md);
  border: 1px solid var(--color-accent);
  border-radius: var(--radius-md);
  background-color: var(--color-surface);
  color: var(--color-text);
  font-size: var(--font-size-sm);
  line-height: 1.7;
  overflow-wrap: anywhere;

  &__message,
  &__alternative {
    margin: 0;
  }

  &__suggestion {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    padding-top: var(--space-sm);
    border-top: 1px solid var(--color-border);
  }

  &__prefix {
    color: var(--color-text-muted);
    font-size: var(--font-size-label);
  }

  &__alternative {
    color: var(--color-text);
  }
}
</style>
