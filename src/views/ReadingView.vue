<script setup lang="ts">
/**
 * 牌局页占位视图（步骤 0 骨架）。
 *
 * 步骤 6 会用真实的翻牌流程替换：洗牌动画、逐张翻牌、牌阵展示。
 */
</script>

<template>
  <section class="reading-view">
    <h1 class="reading-view__title">牌局</h1>
    <p class="reading-view__lead">牌面已就位，逐张翻开，留意你的第一反应。</p>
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
}
</style>
