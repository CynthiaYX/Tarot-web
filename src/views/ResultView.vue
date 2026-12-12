<script setup lang="ts">
/**
 * 结果页占位视图（步骤 0 骨架）。
 *
 * 步骤 7 会用真实的解读结果替换：牌面释义、综合解读、重新开始入口。
 */
</script>

<template>
  <section class="result-view">
    <h1 class="result-view__title">结果</h1>
    <p class="result-view__lead">牌面给出的不是答案，而是一面镜子。</p>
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
}
</style>
