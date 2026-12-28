<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import { useConfirm } from '@/components/ui/confirm'
import { QUESTION_MAX_LENGTH } from '@/features/reading/question-form'
import { FEATURED_GROUPS, INSPIRATIONS, type InspirationGroup } from '@/content/question-inspirations'
import {
  normalizeQuestionText,
  type QuestionSafetyAssessment,
} from '@/features/reading/question-safety'
import { COPY } from '@/content/copy'

/** 筛选只作用于本组件。向牌局传递的唯一输入是用户最终确认的文字。 */
interface QuestionFormProps {
  readonly text: string
  readonly disabled?: boolean
  readonly errorMessage?: string | null
  readonly safetyAssessment?: QuestionSafetyAssessment | null
  readonly inspirations?: readonly InspirationGroup[]
}

const props = withDefaults(defineProps<QuestionFormProps>(), {
  disabled: false,
  errorMessage: null,
  safetyAssessment: null,
  inspirations: () => INSPIRATIONS,
})

const emit = defineEmits<{
  (event: 'update:text', value: string): void
  (event: 'submit'): void
}>()

const normalizedTextLength = computed(
  () => normalizeQuestionText(props.text).length,
)

const input = ref<HTMLTextAreaElement | null>(null)
const selectedId = ref<string | null>(null)
const groups = computed(() => props.inspirations.filter((group) => group.examples.length))
const dialog = useConfirm()
let replacementId: number | undefined

onBeforeUnmount(() => {
  if (replacementId !== undefined && dialog.request.value?.id === replacementId) {
    dialog.settle(false)
  }
})

const exampleOptions = computed(() => {
  const selected = groups.value.find((group) => group.id === selectedId.value)
  if (selected) return examplesFor(selected)
  // 精选引用失效时，用其他可用分组补齐，不依赖任何固定标签存在。
  const byId = new Map(groups.value.map((group) => [group.id, group]))
  const ids = new Set([...FEATURED_GROUPS, ...byId.keys()])
  return [...ids].flatMap((id) => {
    const group = byId.get(id)
    return group ? examplesFor(group).slice(0, 1) : []
  }).slice(0, 3)
})

function examplesFor(group: InspirationGroup) {
  return group.examples.map((text, index) => ({ id: `${group.id}-${index + 1}`, label: group.label, text }))
}

const suggestedQuestion = computed(
  () => props.safetyAssessment?.suggestedQuestion?.trim() || null,
)

function updateText(event: Event): void {
  if (props.disabled) return
  const target = event.target as HTMLTextAreaElement | null
  emit('update:text', target?.value ?? '')
}

function toggleGroup(id: string): void {
  if (!props.disabled) selectedId.value = selectedId.value === id ? null : id
}

async function chooseExample(example: string): Promise<void> {
  if (props.disabled) return
  const original = props.text
  if (normalizedTextLength.value && original !== example) {
    const choice = dialog.confirm({
      title: COPY.question.replacePrompt,
      content: example,
      confirmText: COPY.question.replaceConfirm,
    })
    replacementId = dialog.request.value?.id
    if (!(await choice) || props.disabled || props.text !== original) return
  }
  if (original !== example) emit('update:text', example)
  await nextTick()
  input.value?.focus()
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
            ref="input"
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

      <div class="question-form__guide-column">
        <details
          v-if="groups.length"
          open
          class="form-block question-form__examples example-list example-disclosure"
        >
          <summary
            id="question-example-label"
            class="example-disclosure__summary"
          >
            <span>{{ COPY.question.examplePrompt }}</span>
            <span
              class="example-disclosure__hint example-disclosure__hint--open"
              aria-hidden="true"
            >{{ COPY.question.exampleHint }}</span>
            <span
              class="example-disclosure__hint example-disclosure__hint--close"
              aria-hidden="true"
            >{{ COPY.question.exampleCloseHint }}</span>
          </summary>
          <div class="example-disclosure__body">
            <div
              class="category-grid"
              role="group"
              aria-labelledby="question-example-label"
            >
              <button
                v-for="group in groups"
                :key="group.id"
                type="button"
                class="category-option"
                :class="{ selected: selectedId === group.id }"
                :data-testid="`question-inspiration-${group.id}`"
                :aria-pressed="selectedId === group.id"
                :disabled="disabled"
                @click="toggleGroup(group.id)"
              >
                {{ group.label }}
              </button>
            </div>
            <button
              v-for="option in exampleOptions"
              :key="option.id"
              type="button"
              class="example-button"
              :data-testid="`question-example-${option.id}`"
              :disabled="disabled"
              @click="chooseExample(option.text)"
            >
              <span
                v-if="!selectedId"
                class="example-category"
              >{{ option.label }}</span>{{ option.text }}
            </button>
          </div>
        </details>
        <section
          v-if="$slots.guidance"
          class="form-block question-form__guidance"
        >
          <slot name="guidance" />
        </section>
      </div>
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

// 手机与竖屏保持自然的单列 DOM 顺序：标题 → 输入 → AI 选择 → 提交 → 参考示例 → 引导。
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
  overflow-wrap: anywhere;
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

.example-disclosure {
  border-top: 1px solid var(--color-border);
  padding-top: 0.125rem;
}

.example-disclosure__summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-sm);
  min-height: var(--touch-target);
  color: var(--color-text);
  font-size: var(--font-size-label);
  font-weight: 600;
  line-height: 1.5;
  list-style: none;
  cursor: pointer;

  &::-webkit-details-marker {
    display: none;
  }

  &:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: 2px;
  }
}

.example-disclosure__hint {
  flex: none;
  color: var(--color-accent);
  font-size: var(--font-size-xs);
  font-weight: 500;
}

.example-disclosure__hint--close,
.example-disclosure[open] .example-disclosure__hint--open {
  display: none;
}

.example-disclosure[open] .example-disclosure__hint--close {
  display: inline;
}

.example-disclosure__body {
  padding-top: 0.5rem;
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
    gap: 0.875rem;
  }

  .question-form__guide-column {
    grid-column: 2;
    grid-row: 1;
    gap: 1rem;
  }

  .question-form__examples {
    width: 100%;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
    padding: 0.25rem 0.875rem;
    background: rgba(33, 22, 44, 0.38);
  }

  .category-grid {
    margin-top: 0.25rem;
  }

  .category-option {
    flex: 1 1 auto;
    padding-inline: 0.625rem;
  }

  .question-input {
    min-height: 11rem;
  }

  // 桌面把示例从窄条改成右栏的圆角选项，长句在选项内部自然换行。
  .example-button {
    width: 100%;
    margin-top: 0.5rem;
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
    gap: 1.25rem;
  }

  .section-label {
    font-size: var(--font-size-base);
  }

  .category-grid {
    gap: 0.625rem;
  }

  .category-option {
    padding: 0.625rem 1rem;
    font-size: var(--font-size-base);
  }

  .question-input {
    min-height: 13rem;
    margin-top: 0.625rem;
    padding: 1rem 1.125rem;
    font-size: 1.0625rem;
    line-height: 1.75;
  }

  .example-disclosure__summary {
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
