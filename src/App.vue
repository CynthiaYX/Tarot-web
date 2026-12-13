<script setup lang="ts">
import { RouterView } from 'vue-router'
import Toast from '@/components/ui/Toast.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'

/**
 * 应用外壳。
 *
 * 刻意**没有导航栏**：与小程序端保持一致，页面之间只通过业务按钮流转
 * （00 §7 的入口约束）。全局的提示条与确认框在这里挂一次，让四个视图共用同一个实例。
 */
</script>

<template>
  <div class="app-shell">
    <main class="app-shell__main">
      <RouterView />
    </main>
    <Toast />
    <ConfirmDialog />
  </div>
</template>

<style scoped>
.app-shell {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
}

.app-shell__main {
  flex: 1;
  padding: var(--space-lg);
}

/* 桌面由页面自己用 --page-gutter 控制左右留白，避免 24px 与 40px 叠加。 */
@media (min-width: 1024px) {
  .app-shell__main {
    padding: 0;
  }
}
</style>
