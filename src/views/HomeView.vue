<script setup lang="ts">
/**
 * 首页占位视图（步骤 0 骨架）。
 *
 * 步骤 4 会用真实的首页实现替换：主视觉、牌面入口、最近一次牌局入口。
 * 现在只保证路由与挂载链路可用，并给出可被冒烟用例断言的稳定 DOM。
 */
</script>

<template>
  <section class="home-view">
    <h1 class="home-view__title">塔罗自我探索</h1>
    <p class="home-view__lead">静心提问，翻开牌面，照见此刻的心境。</p>
    <RouterLink
      class="home-view__cta"
      :to="{ name: 'question' }"
    >
      开始提问
    </RouterLink>
  </section>
</template>

<style scoped lang="scss">
.home-view {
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

  &__cta {
    align-self: flex-start;
    padding: var(--space-sm) var(--space-lg);
    border-radius: var(--radius-md);
    background: var(--color-accent);
    color: var(--color-background);
    font-weight: 600;
  }
}
</style>
