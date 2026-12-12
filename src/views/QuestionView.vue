<script setup lang="ts">
import { useReadingStore } from '@/stores/reading'
import RecoveryNotice from '@/components/ui/RecoveryNotice.vue'

/**
 * 提问页占位视图。
 *
 * 步骤 5 会补上真实表单（问题输入、牌阵选择、输入校验）。本步只保证：
 * 直链能进、恢复提示能显示、Store 的恢复异常在这里不会被吞掉。
 */
const readingStore = useReadingStore()
</script>

<template>
  <section class="question-view">
    <h1 class="question-view__title">提问</h1>
    <p class="question-view__lead">把此刻最想问的事写下来，问题越具体，牌面越诚实。</p>
    <RecoveryNotice
      :message="readingStore.recoveryMessage"
      :status="readingStore.recoveryStatus"
    />
  </section>
</template>

<style scoped lang="scss">
.question-view {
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
}
</style>
