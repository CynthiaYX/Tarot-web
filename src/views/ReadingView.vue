<script setup lang="ts">
import { computed } from 'vue'
import { useReadingStore } from '@/stores/reading'
import { READING_PHASE_LABELS } from '@/features/reading/routes'
import RecoveryNotice from '@/components/ui/RecoveryNotice.vue'

/**
 * 牌局页占位视图。
 *
 * 步骤 6 会替换为真实的翻牌流程（洗牌、切牌、铺牌、选牌、翻牌与动效）。
 * 本步保留阶段文案：直链进来时总能知道当前处在牌局的哪一步。
 */
const readingStore = useReadingStore()

const phase = computed(() => readingStore.currentSession?.phase ?? null)
const phaseLabel = computed(() => (phase.value ? READING_PHASE_LABELS[phase.value] : ''))
</script>

<template>
  <section class="reading-view">
    <h1 class="reading-view__title">牌局</h1>
    <p class="reading-view__lead">牌面已就位，逐张翻开，留意你的第一反应。</p>
    <p
      v-if="phaseLabel"
      class="reading-view__phase"
      data-testid="reading-phase"
    >
      {{ phaseLabel }}
    </p>
    <RecoveryNotice
      :message="readingStore.recoveryMessage"
      :status="readingStore.recoveryStatus"
    />
  </section>
</template>

<style scoped lang="scss">
.reading-view {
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

  &__phase {
    margin: 0;
    color: var(--color-accent);
    font-size: 0.875rem;
    letter-spacing: 0.08em;
  }
}
</style>
