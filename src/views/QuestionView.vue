<script setup lang="ts">
/**
 * 提问页占位视图（步骤 0 骨架）。
 *
 * 步骤 5 会用真实的提问表单替换，承载问题输入、牌阵选择与输入校验。
 */
</script>

<template>
  <section class="question-view">
    <h1 class="question-view__title">提问</h1>
    <p class="question-view__lead">把此刻最想问的事写下来，问题越具体，牌面越诚实。</p>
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
