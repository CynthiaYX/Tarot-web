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
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
}

.app-shell__main {
  flex: 1;
  padding:
    calc(1.5rem + env(safe-area-inset-top, 0px))
    max(1rem, env(safe-area-inset-right, 0px))
    calc(2rem + env(safe-area-inset-bottom, 0px))
    max(1rem, env(safe-area-inset-left, 0px));
}

/* 桌面横屏由页面自己用 --page-gutter 留白；竖屏触控设备仍走单列与安全区。 */
@media (min-width: 1024px) and (orientation: landscape) {
  .app-shell__main {
    padding: 0;
  }
}
</style>
