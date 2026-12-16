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
  gap: 0.875rem;
  box-sizing: border-box;
  width: 100%;
  max-width: 720px;
  margin: 0 auto;
  padding: 0.5rem 0 1rem;
}

.home-view__copy {
  display: contents;
}

.home-view__eyebrow {
  margin: 0;
  color: var(--color-accent);
  font-size: var(--font-size-xs);
  letter-spacing: 0.16em;
  text-transform: uppercase;
}

.home-view__title {
  margin: 0;
  font-size: var(--font-size-title);
  line-height: 1.25;
  letter-spacing: 0.03em;
}

.home-view__subtitle {
  margin: 0;
  color: var(--color-text);
  font-size: 1.0625rem;
  line-height: 1.6;
}

.home-view__intro {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
  line-height: 1.7;
}

.home-view__oracle {
  // 星轨是局部装饰：两个布局各用固定设计尺寸，不随窗口宽度缩放。
  --rpx-unit: 0.68px;
  margin: 0.25rem 0;
}

.home-view__session {
  display: flex;
  flex-direction: column;
  gap: 0.625rem;
  padding: 0.875rem 1rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background-color: var(--color-surface);
}

.home-view__session-title {
  margin: 0;
  font-size: var(--font-size-label);
  font-weight: 600;
}

.home-view__session-phase {
  margin: 0;
  color: var(--color-accent);
  font-size: var(--font-size-xs);
  letter-spacing: 0.06em;
}

.home-view__session-question {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
  line-height: 1.65;
  overflow-wrap: anywhere;
}

.home-view__button {
  align-self: stretch;
  min-height: var(--touch-target);
  padding: 0.625rem 1.25rem;
  border-radius: var(--radius-md);
  border: 1px solid var(--color-border);
  font: inherit;
  font-size: var(--font-size-base);
  line-height: 1.5;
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

.home-view__warning {
  margin: 0;
  padding: 0.625rem 0.875rem;
  border: 1px solid var(--color-accent);
  border-radius: var(--radius-md);
  color: var(--color-text);
  font-size: var(--font-size-sm);
  line-height: 1.6;
}

.home-view__note {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  line-height: 1.6;
}

@media (min-width: 1024px) and (orientation: landscape) {
  .home-view {
    display: grid;
    grid-template-columns: minmax(0, 1.05fr) minmax(0, 0.95fr);
    align-content: center;
    align-items: center;
    column-gap: 2.5rem;
    row-gap: 1.25rem;
    min-height: 100dvh;
    max-width: 1200px;
    padding: 2rem var(--page-gutter);
  }

  .home-view__copy {
    display: flex;
    flex-direction: column;
    gap: 1rem;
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
    --rpx-unit: 1px;
    margin: 0;
  }

  // 有活动牌局时星轨切到 compact 子集；桌面右栏给它独立的设计尺寸，
  // 不沿用手机的小尺寸，否则右半屏会显得空旷。
  .home-view__oracle.variant-compact {
    --rpx-unit: 1.45px;
  }

  .home-view__eyebrow {
    font-size: var(--font-size-sm);
  }

  .home-view__subtitle {
    font-size: var(--font-size-lg);
  }

  .home-view__intro {
    font-size: var(--font-size-base);
  }

  .home-view__button {
    align-self: flex-start;
    width: auto;
    min-width: 10.5rem;
  }

  .home-view__button--ghost {
    align-self: stretch;
    width: 100%;
  }
}

// 全高清横屏：左栏文字更集中，右栏星轨放大到约 450px 的视觉重心；
// 有历史牌局时，继续入口收成状态卡里的一枚次要按钮，不与「开始新探索」争主次。
@media (min-width: 1600px) and (orientation: landscape) {
  .home-view {
    grid-template-columns: minmax(0, 1fr) minmax(0, 0.9fr);
    column-gap: 4.5rem;
    row-gap: 0.875rem;
    max-width: 1440px;
    padding: 2.25rem var(--page-gutter);
  }

  .home-view__copy--lead {
    gap: 0.75rem;
  }

  .home-view__copy--body {
    gap: 1.125rem;
  }

  .home-view__eyebrow {
    font-size: var(--font-size-label);
    letter-spacing: 0.22em;
  }

  .home-view__title {
    font-size: 3rem;
    letter-spacing: 0.045em;
  }

  .home-view__subtitle {
    font-size: 1.25rem;
    line-height: 1.65;
  }

  .home-view__intro {
    max-width: 36rem;
    font-size: 1.0625rem;
    line-height: 1.8;
  }

  .home-view__oracle {
    --rpx-unit: 1.38px;
  }

  .home-view__oracle.variant-compact {
    --rpx-unit: 2.4px;
  }

  .home-view__session {
    align-self: flex-start;
    gap: 0.5rem;
    box-sizing: border-box;
    width: 100%;
    max-width: 34rem;
    padding: 1rem 1.125rem;
    background:
      linear-gradient(135deg, rgba(96, 74, 117, 0.24), transparent 64%),
      var(--color-surface);
  }

  .home-view__session-title {
    font-size: var(--font-size-base);
  }

  .home-view__session-phase {
    font-size: var(--font-size-sm);
  }

  .home-view__session-question {
    font-size: var(--font-size-base);
    line-height: 1.6;
  }

  .home-view__session .home-view__button--ghost {
    align-self: flex-start;
    width: auto;
    min-width: 8.75rem;
    min-height: var(--touch-target);
    padding: 0.5rem 1rem;
    border-color: var(--color-border);
    font-size: var(--font-size-sm);
  }

  .home-view__button--primary {
    min-width: 11.5rem;
    padding: 0.75rem 1.5rem;
  }

  .home-view__warning,
  .home-view__note {
    max-width: 36rem;
  }
}

// 矮桌面优先保证入口可见：只收缩垂直留白与装饰舞台，不再触碰正文与按钮尺寸。
@media (min-width: 1024px) and (orientation: landscape) and (max-height: 700px) {
  .home-view {
    row-gap: 0.75rem;
    min-height: auto;
    padding-block: 1.25rem;
  }

  .home-view__oracle {
    --rpx-unit: 0.82px;
  }
}
</style>
