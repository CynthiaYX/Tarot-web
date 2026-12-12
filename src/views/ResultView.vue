<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useReadingStore } from '@/stores/reading'
import { READING_ROUTES } from '@/features/reading/routes'
import RecoveryNotice from '@/components/ui/RecoveryNotice.vue'

/**
 * 结果页占位视图。
 *
 * 步骤 7 会用 `ReadingResultView` 渲染真实牌面与解读；本步只提供：
 *
 *   - 能显示结果标题与提示的稳定骨架；
 *   - 「重新开始」/「清除本次」两个出口（步骤 7 的契约里，它们分别
 *     `replace('/question')` 与 `replace('/')`，本步先按同一语义接好）；
 *   - 清局失败的兜底文案，保证不会静默丢记录。
 */
const router = useRouter()
const readingStore = useReadingStore()

const message = ref<string | null>(null)
const busy = ref(false)

const hasResult = computed(
  () => readingStore.currentSession?.phase === 'completed' && readingStore.currentSession.result !== null,
)
const questionText = computed(() => readingStore.currentSession?.question.text ?? '')

function clearSession(): boolean {
  try {
    readingStore.clearActiveSession()
    return true
  } catch {
    message.value =
      readingStore.recoveryMessage ?? '本地记录暂时无法清除，当前牌局仍然保留，请稍后重试。'
    return false
  }
}

async function onRestart(): Promise<void> {
  if (busy.value) return
  busy.value = true
  message.value = null
  if (!clearSession()) {
    busy.value = false
    return
  }
  try {
    await router.replace(READING_ROUTES.question)
  } catch {
    message.value = '旧牌局已清除，但页面暂时无法打开，请再次点击重新开始。'
  } finally {
    busy.value = false
  }
}

async function onDismiss(): Promise<void> {
  if (busy.value) return
  busy.value = true
  message.value = null
  if (!clearSession()) {
    busy.value = false
    return
  }
  try {
    await router.replace(READING_ROUTES.home)
  } catch {
    message.value = '旧牌局已清除，但页面暂时无法打开，请稍后重试。'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <section class="result-view">
    <h1 class="result-view__title">结果</h1>
    <p class="result-view__lead">牌面给出的不是答案，而是一面镜子。</p>

    <p
      v-if="hasResult"
      class="result-view__question"
      data-testid="result-question"
    >
      {{ questionText }}
    </p>

    <RecoveryNotice
      :message="readingStore.recoveryMessage"
      :status="readingStore.recoveryStatus"
    />

    <p
      v-if="message"
      class="result-view__warning"
      role="alert"
      data-testid="result-message"
    >
      {{ message }}
    </p>

    <div
      v-if="hasResult"
      class="result-view__actions"
    >
      <button
        class="result-view__button result-view__button--primary"
        type="button"
        data-testid="result-restart"
        :disabled="busy"
        @click="onRestart"
      >
        重新开始
      </button>
      <button
        class="result-view__button result-view__button--ghost"
        type="button"
        data-testid="result-dismiss"
        :disabled="busy"
        @click="onDismiss"
      >
        清除本次
      </button>
    </div>
  </section>
</template>

<style scoped lang="scss">
.result-view {
  display: flex;
  flex-direction: column;
  gap: var(--space-md);
  padding: var(--space-xl) 0;

  &__title {
    margin: 0;
    font-size: 2rem;
    letter-spacing: 0.04em;
  }

  &__lead {
    margin: 0;
    color: var(--color-text-muted);
  }

  &__question {
    margin: 0;
    color: var(--color-text);
    line-height: 1.6;
  }

  &__warning {
    margin: 0;
    padding: var(--space-sm) var(--space-md);
    border: 1px solid var(--color-accent);
    border-radius: var(--radius-md);
    font-size: 0.875rem;
  }

  &__actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-sm);
  }

  &__button {
    padding: var(--space-sm) var(--space-lg);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
    font-size: 0.9375rem;
    cursor: pointer;

    &--primary {
      border-color: var(--color-accent);
      background-color: var(--color-accent);
      color: var(--color-background);
      font-weight: 600;
    }

    &--ghost {
      background: none;
      color: var(--color-text);
    }

    &:disabled {
      opacity: 0.6;
      cursor: progress;
    }
  }
}
</style>
