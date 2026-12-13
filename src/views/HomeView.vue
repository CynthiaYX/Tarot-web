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

const appName = import.meta.env.VITE_APP_NAME || '塔罗自我探索'
const navigationMessage = ref<string | null>(null)
const busy = ref(false)

const hasActiveSession = computed(() => readingStore.hasActiveSession)
const questionText = computed(() => readingStore.currentSession?.question.text ?? '')
const activePhaseLabel = computed(() => {
  const phase = readingStore.currentSession?.phase
  return phase ? READING_PHASE_LABELS[phase] : ''
})
const isCompleted = computed(() => readingStore.currentSession?.phase === 'completed')
const continueLabel = computed(() => (isCompleted.value ? '查看上次结果' : '继续上次'))
const showRecoveryNote = computed(() => readingStore.recoveryStatus === 'invalid-cleared')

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
  if (!opened) navigationMessage.value = '页面暂时无法打开，请稍后重试。'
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
        readingStore.recoveryMessage ?? '本地记录暂时无法清除，原牌局仍然保留，请稍后重试。'
      busy.value = false
      return
    }
  }

  const opened = await goTo(READING_ROUTES.question)
  busy.value = false
  if (!opened) {
    navigationMessage.value = hadSession
      ? '旧牌局已清除，但页面暂时无法打开，请再次点击开始。'
      : '页面暂时无法打开，请稍后重试。'
  }
}
</script>

<template>
  <section class="home-view">
    <p class="home-view__eyebrow">自我探索</p>
    <h1 class="home-view__title">{{ appName }}</h1>
    <p class="home-view__subtitle">塔罗辅助下的自我探索与行动启发</p>
    <HomeOracleVisual
      class="home-view__oracle"
      :variant="hasActiveSession ? 'compact' : 'default'"
      :animation-mode="animationMode"
    />
    <p class="home-view__intro">
      把注意力带回自己的感受、事实、边界和下一步 —— 牌面只是提问的工具，选择始终在你手里。
    </p>

    <RecoveryNotice
      :message="readingStore.recoveryMessage"
      :status="readingStore.recoveryStatus"
    />

    <article
      v-if="hasActiveSession"
      class="home-view__session"
      data-testid="home-session"
    >
      <p class="home-view__session-title">当前有一场活动牌局</p>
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
      开始一次新探索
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
      你可以从新的问题开始，不会影响其他本地数据。
    </p>
  </section>
</template>

<style scoped lang="scss">
.home-view {
  display: flex;
  flex-direction: column;
  gap: var(--space-md);
  padding: var(--space-xl) 0;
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
</style>
