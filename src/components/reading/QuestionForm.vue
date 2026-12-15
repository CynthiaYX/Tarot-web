<script setup lang="ts">
import { computed } from 'vue'
import type { QuestionCategory } from '@/domain/tarot'
import {
  QUESTION_CATEGORY_OPTIONS,
  QUESTION_MAX_LENGTH,
} from '@/features/reading/question-form'
import {
  normalizeQuestionText,
  type QuestionSafetyAssessment,
} from '@/features/reading/question-safety'
import { COPY } from '@/content/copy'

/**
 * 问题表单：把参考实现的 uni-app 标签改写为原生 HTML。
 *
 * 业务行为保持参考实现不变：示例按当前主题排序、字符计数按规范化文本计算、
 * 错误提示与建议问句都放在提交按钮之前。仅做两处平台改写：
 *
 *   1. `view` / `text` / `@tap` → `div` / `span` / 原生按钮；
 *   2. 表单提交走原生 `submit` 事件，不再依赖 `@tap`。
 *
 * 建议问句在参考实现里只是文本；业务契约 §6.4 要求它可点击填入，
 * 因此这里改成按钮，点击只 emit `update:text`，由页面决定是否清空提示。
 */
interface QuestionFormProps {
  readonly category: QuestionCategory
  readonly text: string
  readonly disabled?: boolean
  readonly errorMessage?: string | null
  readonly safetyAssessment?: QuestionSafetyAssessment | null
  readonly availableCategories?: readonly QuestionCategory[]
}

const props = withDefaults(defineProps<QuestionFormProps>(), {
  disabled: false,
  errorMessage: null,
  safetyAssessment: null,
  availableCategories: () => QUESTION_CATEGORY_OPTIONS.map((option) => option.value),
})

const emit = defineEmits<{
  (event: 'update:category', value: QuestionCategory): void
  (event: 'update:text', value: string): void
  (event: 'submit'): void
}>()

const normalizedTextLength = computed(
  () => normalizeQuestionText(props.text).length,
)

const availableOptions = computed(() =>
  QUESTION_CATEGORY_OPTIONS.filter((option) =>
    props.availableCategories.includes(option.value),
  ),
)

const exampleOptions = computed(() => {
  const selected = availableOptions.value.filter(
    (option) => option.value === props.category,
  )
  const remaining = availableOptions.value.filter(
    (option) => option.value !== props.category,
  )
  return [...selected, ...remaining].slice(0, 3)
})

const suggestedQuestion = computed(
  () => props.safetyAssessment?.suggestedQuestion?.trim() || null,
)

function updateText(event: Event): void {
  if (props.disabled) return
  const target = event.target as HTMLTextAreaElement | null
  emit('update:text', target?.value ?? '')
}

function chooseCategory(category: QuestionCategory): void {
  if (!props.disabled) emit('update:category', category)
}

function chooseExample(example: string): void {
  if (!props.disabled) emit('update:text', example)
}

function chooseSuggestion(): void {
  const suggestion = suggestedQuestion.value
  if (!props.disabled && suggestion) emit('update:text', suggestion)
}

function submit(): void {
  if (!props.disabled) emit('submit')
}
</script>

<template>
  <form
    class="question-form"
    novalidate
    @submit.prevent="submit"
  >
    <section
      v-if="$slots.heading"
      class="form-block question-form__heading"
    >
      <slot name="heading" />
    </section>
    <section
      v-if="$slots.guidance"
      class="form-block question-form__guidance"
    >
      <slot name="guidance" />
    </section>

    <div class="question-form__fields">
      <section
        class="form-block"
        aria-labelledby="question-category-label"
      >
        <p
          id="question-category-label"
          class="section-label"
        >
          {{ COPY.question.categoryPrompt }}
        </p>
        <div
          class="category-grid"
          role="group"
          aria-labelledby="question-category-label"
        >
          <button
            v-for="option in availableOptions"
            :key="option.value"
            type="button"
            class="category-option"
            :class="{ selected: category === option.value }"
            :data-testid="`question-category-${option.value}`"
            :aria-pressed="category === option.value"
            :disabled="disabled"
            @click="chooseCategory(option.value)"
          >
            {{ option.label }}
          </button>
        </div>
      </section>

      <section class="form-block">
        <div class="question-label-row">
          <label
            class="section-label"
            for="question-input"
          >{{ COPY.question.questionLabel }}</label>
          <span class="character-count">{{ normalizedTextLength }}/{{ QUESTION_MAX_LENGTH }}</span>
        </div>
        <textarea
          id="question-input"
          class="question-input"
          data-testid="question-input"
          :value="text"
          :maxlength="QUESTION_MAX_LENGTH"
          :disabled="disabled"
          :aria-invalid="Boolean(errorMessage)"
          :aria-describedby="errorMessage ? 'question-form-error' : undefined"
          rows="4"
          :placeholder="COPY.question.questionPlaceholder"
          @input="updateText"
        />
      </section>

      <section
        class="form-block example-list"
        aria-labelledby="question-example-label"
      >
        <p
          id="question-example-label"
          class="hint-label"
        >
          {{ COPY.question.examplePrompt }}
        </p>
        <button
          v-for="option in exampleOptions"
          :key="`${option.value}-example`"
          type="button"
          class="example-button"
          :data-testid="`question-example-${option.value}`"
          :disabled="disabled"
          @click="chooseExample(option.example)"
        >
          {{ option.example }}
        </button>
      </section>

      <section class="form-block form-actions">
        <slot name="notices" />
        <div
          v-if="errorMessage"
          id="question-form-error"
          class="form-message error-message"
          role="alert"
          aria-live="polite"
        >
          <p class="error-text">{{ errorMessage }}</p>
          <button
            v-if="suggestedQuestion"
            type="button"
            class="suggestion-button"
            data-testid="question-suggestion"
            :disabled="disabled"
            @click="chooseSuggestion"
          >
            {{ COPY.question.suggestionPrefix }}{{ suggestedQuestion }}
          </button>
        </div>

        <button
          class="primary-button submit-button"
          type="submit"
          data-testid="question-submit"
          :disabled="disabled"
        >
          {{ disabled ? COPY.question.submitting : COPY.question.submit }}
        </button>
      </section>
    </div>
  </form>
</template>

<style scoped lang="scss">
@use '../../styles/mixins' as *;

.question-form {
  display: flex;
  flex-direction: column;
  gap: rpx(24);
  width: 100%;
  max-width: 560px;
  box-sizing: border-box;
  margin: 0 auto;
  padding: 0 0 calc(rpx(24) + env(safe-area-inset-bottom, 0px));
}

.form-block {
  flex-shrink: 0;
}

.question-form__fields {
  display: flex;
  flex-direction: column;
  gap: rpx(24);
  min-width: 0;
}

.form-actions {
  display: flex;
  flex-direction: column;
  gap: var(--space-sm);
  margin-top: rpx(8);
}

.section-label,
.hint-label,
.error-text,
.suggestion-button {
  display: block;
}

.section-label {
  margin: 0;
  color: var(--color-text);
  font-size: rpx(30);
  font-weight: 600;
}

.category-grid {
  display: flex;
  gap: rpx(8);
  margin-top: rpx(12);
}

.category-option {
  flex: 1;
  min-width: 0;
  margin: 0;
  padding: rpx(14) 0;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-pill);
  background: rgba(33, 22, 44, 0.8);
  color: var(--color-text-muted);
  font: inherit;
  font-size: rpx(25);
  line-height: 1.4;
  white-space: nowrap;
  cursor: pointer;

  &.selected {
    border-color: var(--color-accent);
    background: rgba(216, 179, 106, 0.16);
    color: var(--color-accent);
  }

  &:disabled {
    opacity: 0.72;
    cursor: progress;
  }

  &:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: 2px;
  }
}

.question-label-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-sm);
}

.character-count {
  color: var(--color-text-muted);
  font-size: rpx(22);
  white-space: nowrap;
}

.question-input {
  box-sizing: border-box;
  width: 100%;
  min-height: rpx(144);
  margin-top: rpx(12);
  padding: rpx(20);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: rgba(18, 13, 24, 0.72);
  color: var(--color-text);
  font: inherit;
  font-size: rpx(28);
  line-height: 1.7;
  resize: vertical;

  &::placeholder {
    color: var(--color-text-muted);
    opacity: 0.72;
  }

  &:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: 2px;
  }

  &:disabled {
    opacity: 0.72;
    cursor: progress;
  }
}

.hint-label {
  margin: 0;
  color: var(--color-text-muted);
  font-size: rpx(23);
}

.example-button {
  display: block;
  width: 100%;
  margin-top: rpx(8);
  padding: rpx(10) rpx(20);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-pill);
  background: rgba(33, 22, 44, 0.8);
  color: var(--color-text-muted);
  font: inherit;
  font-size: rpx(25);
  line-height: 1.4;
  text-align: left;
  cursor: pointer;

  &:hover:not(:disabled) {
    border-color: var(--color-accent);
    color: var(--color-text);
  }

  &:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: 2px;
  }

  &:disabled {
    opacity: 0.72;
    cursor: progress;
  }
}

.form-message {
  padding: var(--space-sm) var(--space-md);
  border-radius: var(--radius-md);
  font-size: rpx(24);
  line-height: 1.6;
}

.error-message {
  background: rgba(168, 77, 96, 0.18);
  color: #f2b6c1;
}

.error-text {
  margin: 0;
}

.suggestion-button {
  margin-top: rpx(8);
  padding: 0;
  border: 0;
  background: none;
  color: var(--color-accent);
  font: inherit;
  text-align: left;
  text-decoration: underline;
  cursor: pointer;

  &:disabled {
    opacity: 0.72;
    cursor: progress;
  }
}

.primary-button {
  width: 100%;
  margin: 0;
  padding: rpx(16) var(--space-md);
  border: 0;
  border-radius: var(--radius-md);
  background: var(--color-accent);
  color: var(--color-background);
  font: inherit;
  font-size: rpx(30);
  font-weight: 600;
  line-height: 1.6;
  cursor: pointer;

  &:disabled {
    opacity: 0.72;
    cursor: progress;
  }

  &:focus-visible {
    outline: 2px solid var(--color-text);
    outline-offset: 2px;
  }
}

@media (min-width: 1024px) {
  .question-form {
    display: grid;
    grid-template-columns: minmax(0, 560px) minmax(280px, 1fr);
    column-gap: var(--space-xl);
    align-items: start;
    max-width: none;
    padding-bottom: 0;
  }

  .question-form__heading {
    grid-row: 1;
    grid-column: 1 / -1;
  }

  .question-form__fields {
    grid-row: 2;
    grid-column: 1;
  }

  .question-form__guidance {
    grid-row: 2;
    grid-column: 2;
    min-width: 0;
  }
}
</style>
