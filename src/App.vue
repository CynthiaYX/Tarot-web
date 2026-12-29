<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { RouterView, useRoute, useRouter } from 'vue-router'
import CelestialBackdrop from '@/components/layout/CelestialBackdrop.vue'
import PageTransitionOverlay from '@/components/layout/PageTransitionOverlay.vue'
import Toast from '@/components/ui/Toast.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import { useAnimationMode } from '@/features/reading/use-animation-mode'
import { usePageTransition } from '@/features/reading/use-page-transition'

/**
 * 应用外壳。
 *
 * 刻意**没有导航栏**：与小程序端保持一致，页面之间只通过业务按钮流转
 * （00 §7 的入口约束）。全局的提示条与确认框在这里挂一次，让四个视图共用同一个实例。
 */
const route = useRoute()
// 大幅装饰 SVG 不进入预渲染正文，挂载后再展示，不占布局空间。
const mounted = ref(false)
onMounted(() => { mounted.value = true })
const router = useRouter()
const animationMode = useAnimationMode()
const isHome = computed(() => route.name === 'home')
const { state: pageTransition } = usePageTransition(router, () => animationMode.value)
const isPageTransitioning = computed(() => pageTransition.value.locked)
</script>

<template>
  <div class="app-shell">
    <CelestialBackdrop
      v-if="mounted"
      :animation-mode="animationMode"
      :quiet="!isHome"
    />
    <main
      class="app-shell__main"
      :inert="isPageTransitioning"
      :aria-busy="isPageTransitioning ? 'true' : undefined"
      data-testid="app-main"
    >
      <RouterView />
    </main>
    <PageTransitionOverlay :state="pageTransition" />
    <Toast />
    <ConfirmDialog />
  </div>
</template>

<style scoped>
.app-shell {
  position: relative;
  isolation: isolate;
  min-height: 100vh;
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
  background: var(--color-background);
}

.app-shell__main {
  position: relative;
  z-index: 1;
  flex: 1;
  min-width: 0;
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
