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
 * 主题决定模型使用哪套牌义，点选示例时连同主题一起填入。
 * 手动切换主题保留草稿；安全改写建议只替换问题，不改变主题。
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

function chooseExample(option: (typeof QUESTION_CATEGORY_OPTIONS)[number]): void {
  if (props.disabled) return
  if (option.value !== props.category) emit('update:category', option.value)
  emit('update:text', option.example)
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

    <div class="question-form__fields">
      <div class="question-form__input-column">
        <section
          class="form-block question-form__category"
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

        <section class="form-block question-form__input">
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
      </div>

      <div class="question-form__guide-column">
        <section
          class="form-block question-form__examples example-list"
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
            @click="chooseExample(option)"
          >
            <span class="example-category">{{ option.label }}</span>{{ option.example }}
          </button>
        </section>
        <section
          v-if="$slots.guidance"
          class="form-block question-form__guidance"
        >
          <slot name="guidance" />
        </section>
      </div>

      <div
        v-if="$slots['ai-notice']"
        class="question-form__ai"
      >
        <slot name="ai-notice" />
      </div>

      <section class="form-block question-form__actions form-actions">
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
  gap: 0.875rem;
  width: 100%;
  max-width: 560px;
  box-sizing: border-box;
  margin: 0 auto;
  padding: 0 0 calc(0.5rem + env(safe-area-inset-bottom, 0px));
}

.form-block {
  flex-shrink: 0;
}

// 手机与竖屏保持自然的单列 DOM 顺序：标题 → 类别 → 输入 → 示例 → 引导 → AI 说明 → 提交。
// 布局容器用 display: contents 展开，不额外制造间距，也不改变键盘顺序。
.question-form__fields,
.question-form__input-column,
.question-form__guide-column {
  display: contents;
  min-width: 0;
}

.question-form__ai {
  display: none;
  min-width: 0;

  &:not(:empty) {
    display: block;
  }
}

.form-actions {
  display: flex;
  flex-direction: column;
  gap: var(--space-sm);
  margin-top: 0;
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
  font-size: var(--font-size-label);
  font-weight: 600;
  line-height: 1.5;
}

.category-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  margin-top: 0.5rem;
}

.category-option {
  flex: 1 1 auto;
  min-width: 3rem;
  min-height: var(--touch-target);
  margin: 0;
  padding: 0.5rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-pill);
  background: rgba(33, 22, 44, 0.8);
  color: var(--color-text-muted);
  font: inherit;
  font-size: var(--font-size-label);
  line-height: 1.3;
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
  font-size: var(--font-size-xs);
  white-space: nowrap;
}

.question-input {
  box-sizing: border-box;
  width: 100%;
  min-height: 7.5rem;
  margin-top: 0.5rem;
  padding: 0.75rem 0.875rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: rgba(18, 13, 24, 0.72);
  color: var(--color-text);
  font: inherit;
  // 16px 是移动浏览器不触发自动放大的下限。
  font-size: var(--font-size-base);
  line-height: 1.65;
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
  font-size: var(--font-size-xs);
  line-height: 1.5;
}

.example-category {
  margin-inline-end: 0.5em;
  color: var(--color-accent);
  font-weight: 600;
}

.example-button {
  display: block;
  width: 100%;
  min-height: var(--touch-target);
  margin-top: 0.5rem;
  padding: 0.5rem 0.875rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-pill);
  background: rgba(33, 22, 44, 0.8);
  color: var(--color-text-muted);
  font: inherit;
  font-size: var(--font-size-sm);
  line-height: 1.5;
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
  padding: 0.625rem 0.75rem;
  border-radius: var(--radius-md);
  font-size: var(--font-size-sm);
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
  display: flex;
  align-items: center;
  min-height: var(--touch-target);
  margin-top: 0.25rem;
  padding: 0;
  border: 0;
  background: none;
  color: var(--color-accent);
  font: inherit;
  line-height: 1.5;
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
  min-height: 3rem;
  margin: 0;
  padding: 0.75rem 1rem;
  border: 0;
  border-radius: var(--radius-md);
  background: var(--color-accent);
  color: var(--color-background);
  font: inherit;
  font-size: var(--font-size-base);
  font-weight: 600;
  line-height: 1.5;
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

@media (min-width: 1024px) and (orientation: landscape) {
  .question-form {
    gap: 1.5rem;
    max-width: none;
    padding-bottom: 0;
  }

  .question-form__fields {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    column-gap: clamp(2.5rem, 4vw, 4rem);
    row-gap: 1.25rem;
    align-items: start;
    width: 100%;
  }

  .question-form__input-column,
  .question-form__guide-column {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .question-form__input-column {
    grid-column: 1;
    grid-row: 1;
    gap: 1rem;
  }

  .question-form__guide-column {
    grid-column: 2;
    grid-row: 1;
    gap: 1.25rem;
  }

  .question-form__actions {
    grid-column: 1;
    grid-row: 2;
    align-self: start;
  }

  // 右下角与提交区并存：AI 说明不挤占左栏操作，也不遮挡表单内容。
  .question-form__ai {
    grid-column: 2;
    grid-row: 2;
    align-self: start;
  }

  // 收起时两栏共用弹性中行；展开后恢复两行，避免隐私长文把提交按钮推到底部。
  .question-form__fields:has(.question-form__ai details:not([open])) {
    grid-template-rows: auto 1fr auto;

    .question-form__input-column {
      grid-row: 1 / 3;
      align-self: stretch;
    }

    .question-form__input {
      display: flex;
      flex-direction: column;
      flex-grow: 1;
    }

    .question-input {
      flex-grow: 1;
    }

    .question-form__actions {
      grid-row: 3;
    }

    .question-form__ai {
      grid-row: 2 / 4;
      align-self: end;
    }
  }

  .question-form__examples {
    display: flex;
    flex-wrap: wrap;
    align-content: flex-start;
    gap: 0.5rem;
    width: 100%;
  }

  // 右栏的示例是与左侧方向选择同级的入口：标题顶端对齐，选项沿用完整文案。
  .hint-label {
    flex: 0 0 100%;
    color: var(--color-text);
    font-size: var(--font-size-label);
    font-weight: 600;
    line-height: 1.5;
  }

  .category-option {
    flex: 1 1 calc(20% - 0.5rem);
    padding-inline: 0.75rem;
  }

  // 横屏有足够的纵向空间：给自由书写一个明确的大输入区，
  // 不让表单看起来像一条窄评论框；手机上仍保持 7.5rem 的紧凑高度。
  .question-input {
    min-height: 14rem;
  }

  // 桌面把示例从窄条改成右栏的圆角选项，长句在选项内部自然换行。
  .example-button {
    flex: 0 0 100%;
    width: 100%;
    margin-top: 0;
    padding: 0.5rem 1rem;
    border-radius: 1rem;
    font-size: var(--font-size-sm);
    line-height: 1.6;
    white-space: normal;
    overflow-wrap: anywhere;
  }

  .primary-button {
    align-self: flex-start;
    width: auto;
    min-width: 12rem;
    padding: 0.75rem 1.75rem;
    min-height: var(--touch-target);
  }
}

// 全高清横屏：双栏在视口内垂直居中，右栏从示例到观察引导保持紧凑、连续的节奏。
@media (min-width: 1600px) and (orientation: landscape) {
  .question-form__input-column {
    gap: 1.25rem;
  }

  .question-form__guide-column {
    gap: 1.5rem;
  }

  .section-label {
    font-size: var(--font-size-base);
  }

  .category-grid {
    gap: 0.625rem;
    margin-top: 0.625rem;
  }

  .category-option {
    padding: 0.625rem 1rem;
    font-size: var(--font-size-base);
  }

  .question-input {
    min-height: 15rem;
    margin-top: 0.625rem;
    padding: 1rem 1.125rem;
    font-size: 1.0625rem;
    line-height: 1.75;
  }

  .hint-label {
    font-size: var(--font-size-base);
  }

  .example-button {
    padding: 0.625rem 1.125rem;
    font-size: var(--font-size-base);
    line-height: 1.6;
  }

  .form-actions {
    gap: 0.75rem;
    padding-top: 0.25rem;
  }

  .primary-button {
    min-height: 3rem;
    font-size: var(--font-size-base);
  }

  .form-message {
    padding: 0.75rem 1rem;
    font-size: var(--font-size-base);
  }
}
</style>
