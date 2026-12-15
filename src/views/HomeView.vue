<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useReadingStore } from '@/stores/reading'
import {
  READING_PHASE_LABELS,
  READING_ROUTES,
  routeForContinue,
} from '@/features/reading/routes'
import { useAnimationMode } from '@/features/reading/use-animation-mode'
import RecoveryNotice from '@/components/ui/RecoveryNotice.vue'
import HomeOracleVisual from '@/components/home/HomeOracleVisual.vue'
import { COPY } from '@/content/copy'

/**
 * 首页：牌局的唯一入口。
 *
 * 三处行为对应 00 §7 的入口约束：
 *
 *   - 「继续上次」按恢复出的阶段走 `routeForContinue`（question / reading / result）；
 *   - 「开始一次新探索」在**不做二次确认**的前提下清掉旧牌局，再进 `/question`；
 *     清局失败必须停在首页并说明，绝不能带着旧牌局进提问页；
 *   - 清局成功但跳转失败时，提示「旧牌局已清除」，避免用户以为还能继续。
 */
const router = useRouter()
const readingStore = useReadingStore()
const animationMode = useAnimationMode()

const appName = import.meta.env.VITE_APP_NAME || COPY.common.appName
const navigationMessage = ref<string | null>(null)
const busy = ref(false)

const hasActiveSession = computed(() => readingStore.hasActiveSession)
const questionText = computed(() => readingStore.currentSession?.question.text ?? '')
const activePhaseLabel = computed(() => {
  const phase = readingStore.currentSession?.phase
  return phase ? READING_PHASE_LABELS[phase] : ''
})
const isCompleted = computed(() => readingStore.currentSession?.phase === 'completed')
const continueLabel = computed(() =>
  isCompleted.value ? COPY.home.viewResult : COPY.home.continue,
)
const showRecoveryNote = computed(
  () =>
    readingStore.recoveryStatus === 'invalid-cleared' ||
    readingStore.recoveryStatus === 'version-outdated',
)

async function goTo(route: string): Promise<boolean> {
  try {
    await router.push(route)
    return true
  } catch {
    return false
  }
}

async function onContinue(): Promise<void> {
  if (busy.value) return
  busy.value = true
  navigationMessage.value = null
  const opened = await goTo(routeForContinue(readingStore.currentSession))
  busy.value = false
  if (!opened) navigationMessage.value = COPY.home.navigationFailed
}

async function onStartNew(): Promise<void> {
  if (busy.value) return
  busy.value = true
  navigationMessage.value = null

  const hadSession = hasActiveSession.value
  if (hadSession) {
    try {
      readingStore.clearActiveSession()
    } catch {
      // 清局失败：留在首页，旧牌局仍在本地 —— 明确告知，不跳转。
      navigationMessage.value =
        readingStore.recoveryMessage ?? COPY.home.clearFailed
      busy.value = false
      return
    }
  }

  const opened = await goTo(READING_ROUTES.question)
  busy.value = false
  if (!opened) {
    navigationMessage.value = hadSession
      ? COPY.home.startAfterClearFailed
      : COPY.home.navigationFailed
  }
}
</script>

<template>
  <section class="home-view">
    <div class="home-view__copy home-view__copy--lead">
      <p class="home-view__eyebrow">{{ COPY.home.eyebrow }}</p>
      <h1 class="home-view__title">{{ appName }}</h1>
      <p class="home-view__subtitle">{{ COPY.home.subtitle }}</p>
    </div>
    <HomeOracleVisual
      class="home-view__oracle"
      :variant="hasActiveSession ? 'compact' : 'default'"
      :animation-mode="animationMode"
    />

    <div class="home-view__copy home-view__copy--body">
      <p class="home-view__intro">{{ COPY.home.intro }}</p>

      <RecoveryNotice
        :message="readingStore.recoveryMessage"
        :status="readingStore.recoveryStatus"
      />

      <article
        v-if="hasActiveSession"
        class="home-view__session"
        data-testid="home-session"
      >
        <p class="home-view__session-title">{{ COPY.home.sessionTitle }}</p>
        <p class="home-view__session-phase">{{ activePhaseLabel }}</p>
        <p class="home-view__session-question">{{ questionText }}</p>
        <button
          class="home-view__button home-view__button--ghost"
          type="button"
          data-testid="home-continue"
          :disabled="busy"
          @click="onContinue"
        >
          {{ continueLabel }}
        </button>
      </article>

      <button
        class="home-view__button home-view__button--primary"
        type="button"
        data-testid="home-start"
        :disabled="busy"
        @click="onStartNew"
      >
        {{ COPY.home.start }}
      </button>

      <p
        v-if="navigationMessage"
        class="home-view__warning"
        role="alert"
        data-testid="home-navigation-message"
      >
        {{ navigationMessage }}
      </p>

      <p
        v-if="showRecoveryNote"
        class="home-view__note"
      >
        {{ COPY.home.note }}
      </p>
    </div>
  </section>
</template>

<style scoped lang="scss">
.home-view {
  display: flex;
  flex-direction: column;
  gap: var(--space-md);
  box-sizing: border-box;
  width: 100%;
  max-width: 720px;
  margin: 0 auto;
  padding: var(--space-xl) 0;
}

.home-view__copy {
  display: contents;
}

.home-view__eyebrow {
  margin: 0;
  color: var(--color-accent);
  font-size: 0.75rem;
  letter-spacing: 0.2em;
  text-transform: uppercase;
}

.home-view__title {
  margin: 0;
  font-size: 2rem;
  letter-spacing: 0.04em;
}

.home-view__subtitle {
  margin: 0;
  color: var(--color-text);
  font-size: 1.0625rem;
}

.home-view__intro {
  margin: 0;
  color: var(--color-text-muted);
  line-height: 1.7;
}

.home-view__oracle {
  margin: var(--space-sm) 0;
}

.home-view__session {
  display: flex;
  flex-direction: column;
  gap: var(--space-sm);
  padding: var(--space-md);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background-color: var(--color-surface);
}

.home-view__session-title {
  margin: 0;
  font-weight: 600;
}

.home-view__session-phase {
  margin: 0;
  color: var(--color-accent);
  font-size: 0.8125rem;
  letter-spacing: 0.06em;
}

.home-view__session-question {
  margin: 0;
  color: var(--color-text-muted);
  line-height: 1.6;
}

.home-view__button {
  align-self: flex-start;
  padding: var(--space-sm) var(--space-lg);
  border-radius: var(--radius-md);
  border: 1px solid var(--color-border);
  font-size: 0.9375rem;
  cursor: pointer;

  &--primary {
    border-color: var(--color-accent);
    background-color: var(--color-accent);
    color: var(--color-background);
    font-weight: 600;
  }

  &--ghost {
    align-self: stretch;
    background: none;
    color: var(--color-text);
  }

  &:disabled {
    opacity: 0.6;
    cursor: progress;
  }
}

.home-view__warning {
  margin: 0;
  padding: var(--space-sm) var(--space-md);
  border: 1px solid var(--color-accent);
  border-radius: var(--radius-md);
  color: var(--color-text);
  font-size: 0.875rem;
}

.home-view__note {
  margin: 0;
  color: var(--color-text-muted);
  font-size: 0.8125rem;
}

@media (min-width: 768px) and (max-width: 1023px) {
  .home-view__oracle {
    --rpx-unit: min(calc(100vw / 750), 0.8px);
  }
}

@media (min-width: 1024px) {
  .home-view {
    display: grid;
    grid-template-columns: minmax(0, 1.05fr) minmax(0, 0.95fr);
    align-content: center;
    align-items: center;
    column-gap: var(--space-xl);
    min-height: 100dvh;
    max-width: 1200px;
    padding: var(--space-xl) var(--page-gutter);
  }

  .home-view__copy {
    display: flex;
    flex-direction: column;
    gap: var(--space-md);
    min-width: 0;
  }

  .home-view__copy--lead {
    grid-row: 1;
    grid-column: 1;
    align-self: end;
  }

  .home-view__copy--body {
    grid-row: 2;
    grid-column: 1;
    align-self: start;
  }

  .home-view__oracle {
    grid-row: 1 / span 2;
    grid-column: 2;
    align-self: center;
    justify-self: center;
    margin: 0;
    --rpx-unit: clamp(1px, 0.11vw, 1.5px);
  }
}

// 参考实现唯一的响应式高度规则（index.vue:431 的 .page-empty .hero）：
// 矮屏优先保证“开始探索”入口可见，视觉退让而不是把按钮推出视口。
@media (min-width: 1024px) and (max-height: 700px) {
  .home-view {
    row-gap: var(--space-md);
    min-height: auto;
    padding-block: var(--space-md);
  }

  .home-view__oracle {
    --rpx-unit: 0.85px;
  }
}
</style>
