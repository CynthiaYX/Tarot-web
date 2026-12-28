<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { COPY } from '@/content/copy'
import {
  FEEDBACK_PROMPT_VERSIONS,
  FEEDBACK_REASONS_MAX,
  FEEDBACK_RATINGS,
  reasonsForRating,
  type FeedbackRating,
  type FeedbackReason,
} from '@/shared/product/contract'
import {
  canSubmitReasons,
  type FeedbackService,
  type FeedbackSnapshot,
} from '@/features/product/feedback'

/**
 * 结果页的站内解读评价：
 * - 只有完整 AI 正文已经显示时由结果页挂载；不依赖统计同意或开关之外的 AI 授权。
 * - 点击三档评价即提交；成功后才展开可选原因（最多 3 个，一次提交，可跳过）。
 * - 失败时保留原选择与同一随机凭据，仅允许重试该选择，避免重复计数。
 */
const props = withDefaults(defineProps<{
  sessionId: string
  service: FeedbackService
  promptVersion?: string
  now?: () => number
}>(), {
  promptVersion: FEEDBACK_PROMPT_VERSIONS[0],
  now: () => Date.now(),
})

const copy = COPY.product.feedback
const uid = Math.random().toString(36).slice(2, 8)
const titleId = `feedback-title-${uid}`
const reasonsTitleId = `feedback-reasons-${uid}`

const snapshot = ref<FeedbackSnapshot | null>(null)
const loading = ref(true)
const ratingBusy = ref(false)
const reasonsBusy = ref(false)
const reasonsError = ref<string | null>(null)
const reasonsExpired = ref(false)
const selected = ref<FeedbackReason[]>([])
const thanksEl = ref<HTMLElement | null>(null)
let activeSessionId = props.sessionId
let loadGeneration = 0

const rated = computed(() => snapshot.value?.rated === true)
const pending = computed(() => snapshot.value !== null && !snapshot.value.rated)
const canAddReasons = computed(() =>
  snapshot.value !== null &&
  canSubmitReasons(snapshot.value, props.now()) &&
  !reasonsExpired.value,
)
const availableReasons = computed<readonly FeedbackReason[]>(() =>
  snapshot.value ? reasonsForRating(snapshot.value.rating) : [],
)
const reasonsAlreadySubmitted = computed(() => snapshot.value?.reasonsSubmitted === true)

function ratingLabel(rating: FeedbackRating): string {
  return copy.ratings[rating]
}

function resetView(): void {
  snapshot.value = null
  loading.value = true
  ratingBusy.value = false
  reasonsBusy.value = false
  reasonsError.value = null
  reasonsExpired.value = false
  selected.value = []
}

async function load(): Promise<void> {
  const generation = ++loadGeneration
  const sessionId = props.sessionId
  activeSessionId = sessionId
  resetView()
  let loaded: FeedbackSnapshot | null
  try {
    loaded = await props.service.load(sessionId)
  } catch {
    loaded = null
  }
  if (generation !== loadGeneration || activeSessionId !== sessionId) return
  snapshot.value = loaded
  loading.value = false
}

async function rate(rating: FeedbackRating): Promise<void> {
  if (ratingBusy.value || rated.value) return
  // 已有未确认选择时只能重试原选择，服务端也按同一凭据幂等处理。
  if (snapshot.value !== null && snapshot.value.rating !== rating) return
  const sessionId = props.sessionId
  const generation = loadGeneration
  ratingBusy.value = true
  let result: Awaited<ReturnType<FeedbackService['submitRating']>>
  try {
    result = await props.service.submitRating(sessionId, rating, props.promptVersion)
  } catch {
    result = { outcome: 'retry', snapshot: snapshot.value }
  }
  if (generation !== loadGeneration || activeSessionId !== sessionId) return
  ratingBusy.value = false
  if (result.snapshot !== null) snapshot.value = result.snapshot
  if (result.outcome === 'rated') {
    reasonsError.value = null
    reasonsExpired.value = false
    await nextTick()
    thanksEl.value?.focus()
  }
}

async function submitReasons(): Promise<void> {
  if (reasonsBusy.value || selected.value.length === 0) return
  const sessionId = props.sessionId
  const generation = loadGeneration
  reasonsBusy.value = true
  reasonsError.value = null
  let result: Awaited<ReturnType<FeedbackService['submitReasons']>>
  try {
    result = await props.service.submitReasons(sessionId, selected.value)
  } catch {
    result = { outcome: 'retry', snapshot: snapshot.value }
  }
  if (generation !== loadGeneration || activeSessionId !== sessionId) return
  reasonsBusy.value = false
  if (result.snapshot !== null) snapshot.value = result.snapshot
  if (result.outcome === 'submitted') {
    selected.value = []
    await nextTick()
    thanksEl.value?.focus()
    return
  }
  if (result.outcome === 'expired') {
    selected.value = []
    reasonsExpired.value = true
    return
  }
  reasonsError.value = copy.reasonsError
}

function toggleReason(reason: FeedbackReason): void {
  if (reasonsBusy.value) return
  if (selected.value.includes(reason)) {
    selected.value = selected.value.filter((item) => item !== reason)
    return
  }
  if (selected.value.length >= FEEDBACK_REASONS_MAX) return
  selected.value = [...selected.value, reason]
}

function skipReasons(): void {
  if (reasonsBusy.value) return
  selected.value = []
  reasonsError.value = null
  reasonsExpired.value = true
}

onMounted(() => {
  void load()
})

watch(() => props.sessionId, () => {
  void load()
})
</script>

<template>
  <section
    v-if="!loading"
    class="reading-feedback"
    data-testid="reading-feedback"
    :aria-labelledby="titleId"
  >
    <template v-if="!rated">
      <div class="reading-feedback__prompt-row">
        <p
          :id="titleId"
          class="reading-feedback__title"
        >
          {{ copy.prompt }}
        </p>
        <div
          class="reading-feedback__ratings"
          role="group"
          :aria-labelledby="titleId"
        >
          <template v-if="pending && snapshot">
            <button
              type="button"
              class="reading-feedback__button reading-feedback__button--primary"
              data-testid="feedback-retry"
              :disabled="ratingBusy"
              @click="rate(snapshot.rating)"
            >
              {{ copy.retry }} · {{ ratingLabel(snapshot.rating) }}
            </button>
          </template>
          <template v-else>
            <button
              v-for="rating in FEEDBACK_RATINGS"
              :key="rating"
              type="button"
              class="reading-feedback__button"
              :data-testid="`feedback-rating-${rating}`"
              :disabled="ratingBusy"
              @click="rate(rating)"
            >
              {{ ratingLabel(rating) }}
            </button>
          </template>
        </div>
      </div>
      <p
        v-if="pending && snapshot"
        class="reading-feedback__error"
        role="alert"
        data-testid="feedback-pending"
      >
        {{ copy.pending(ratingLabel(snapshot.rating)) }}
      </p>
      <p
        v-if="ratingBusy"
        class="reading-feedback__hint"
        role="status"
      >
        {{ copy.submitting }}
      </p>
    </template>

    <template v-else>
      <p
        ref="thanksEl"
        class="reading-feedback__thanks"
        tabindex="-1"
        role="status"
        data-testid="feedback-thanks"
      >
        {{ copy.thanks }}
      </p>
      <p
        v-if="reasonsAlreadySubmitted"
        class="reading-feedback__hint"
        data-testid="feedback-reasons-thanks"
      >
        {{ copy.reasonsThanks }}
      </p>
      <p
        v-if="snapshot?.memoryOnly"
        class="reading-feedback__hint"
        data-testid="feedback-memory-only"
      >
        {{ copy.memoryOnly }}
      </p>

      <div
        v-if="canAddReasons"
        class="reading-feedback__reasons"
        data-testid="feedback-reasons"
      >
        <p
          :id="reasonsTitleId"
          class="reading-feedback__reasons-title"
        >
          {{ copy.reasonTitle }}
        </p>
        <p class="reading-feedback__hint">{{ copy.reasonHint }}</p>
        <div
          class="reading-feedback__options"
          role="group"
          :aria-labelledby="reasonsTitleId"
        >
          <label
            v-for="reason in availableReasons"
            :key="reason"
            class="reading-feedback__reason"
            :class="{ 'is-checked': selected.includes(reason) }"
          >
            <input
              type="checkbox"
              :checked="selected.includes(reason)"
              :disabled="reasonsBusy || (!selected.includes(reason) && selected.length >= FEEDBACK_REASONS_MAX)"
              :data-testid="`feedback-reason-${reason}`"
              @change="toggleReason(reason)"
            >
            <span>{{ copy.reasons[reason] }}</span>
          </label>
        </div>
        <p
          v-if="reasonsError"
          class="reading-feedback__error"
          role="alert"
          data-testid="feedback-reasons-error"
        >
          {{ reasonsError }}
        </p>
        <div class="reading-feedback__actions">
          <button
            type="button"
            class="reading-feedback__button reading-feedback__button--primary"
            data-testid="feedback-reasons-submit"
            :disabled="selected.length === 0 || reasonsBusy"
            @click="submitReasons"
          >
            {{ reasonsBusy ? copy.submitting : copy.submitReasons }}
          </button>
          <button
            type="button"
            class="reading-feedback__link"
            data-testid="feedback-reasons-skip"
            :disabled="reasonsBusy"
            @click="skipReasons"
          >
            {{ copy.skip }}
          </button>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped lang="scss">
.reading-feedback {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  margin: 0;
  padding: 1rem 1.125rem;
  border: 1px solid rgba(203, 178, 230, 0.2);
  border-radius: var(--radius-md, 0.75rem);
  background: rgba(20, 16, 34, 0.5);
  color: var(--color-text);
  font-size: var(--font-size-sm);
  line-height: 1.6;
}

.reading-feedback__title,
.reading-feedback__reasons-title {
  margin: 0;
  font-weight: 600;
}

.reading-feedback__prompt-row {
  display: flex;
  flex-direction: column;
  gap: 0.625rem;
}

.reading-feedback__ratings,
.reading-feedback__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
}

.reading-feedback__button {
  flex: 0 0 auto;
  max-width: 100%;
  min-height: 2.5rem;
  padding: 0.4rem 1rem;
  border: 1px solid rgba(203, 178, 230, 0.32);
  border-radius: 999px;
  background: transparent;
  color: var(--color-text);
  font: inherit;
  line-height: 1.4;
  cursor: pointer;
  white-space: nowrap;
}

.reading-feedback__button--primary {
  border-color: var(--color-accent);
  background: var(--color-accent);
  color: #171222;
  font-weight: 600;
}

.reading-feedback__button:disabled,
.reading-feedback__link:disabled {
  opacity: 0.5;
  cursor: default;
}

.reading-feedback__button:focus-visible,
.reading-feedback__link:focus-visible,
.reading-feedback__thanks:focus-visible,
.reading-feedback__reason input:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}

.reading-feedback__link {
  min-height: 2.5rem;
  padding: 0.25rem 0.3rem;
  border: 0;
  background: transparent;
  color: var(--color-text-muted);
  font: inherit;
  text-decoration: underline;
  text-underline-offset: 0.2em;
  cursor: pointer;
}

.reading-feedback__thanks {
  margin: 0;
  color: var(--color-accent);
  font-weight: 600;
}

.reading-feedback__reasons {
  margin-top: 0.75rem;
  padding-top: 0.75rem;
  border-top: 1px solid rgba(203, 178, 230, 0.14);
}

.reading-feedback__reasons-title {
  margin-bottom: 0.25rem;
}

.reading-feedback__options {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  margin: 0.5rem 0;
}

.reading-feedback__reason {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
  min-height: 2.25rem;
  padding: 0.3rem 0.65rem;
  border: 1px solid rgba(203, 178, 230, 0.28);
  border-radius: 999px;
  cursor: pointer;
}

.reading-feedback__reason.is-checked {
  border-color: var(--color-accent);
  background: rgba(203, 178, 230, 0.14);
}

.reading-feedback__reason input {
  width: 1rem;
  height: 1rem;
  margin: 0;
  accent-color: var(--color-accent);
}

.reading-feedback__hint {
  margin: 0.5rem 0 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs, 0.8125rem);
}

.reading-feedback__error {
  margin: 0.5rem 0 0;
  color: #f2b5b5;
}

.reading-feedback__thanks + .reading-feedback__hint {
  margin-top: 0.25rem;
}

@media (min-width: 1024px) and (orientation: landscape) {
  .reading-feedback {
    padding: 1rem 1.25rem;
  }

  .reading-feedback__prompt-row {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
    gap: 1.25rem;
  }

  .reading-feedback__ratings {
    flex-shrink: 0;
    justify-content: flex-end;
  }
}
</style>
