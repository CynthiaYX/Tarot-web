<script setup lang="ts">
import { computed } from 'vue'
import { COPY } from '@/content/copy'
import { useToast } from './toast'

/**
 * 全局提示条（`uni.showToast` 的网页端替身）。
 *
 * 位置由 `App.vue` 决定：挂在 `#app` 根容器内、`RouterView` 的同级。
 * `role="status"` + `aria-live="polite"` 让读屏软件在提示出现时朗读一次，
 * 但不会抢走当前焦点 —— 这是 01 §8.4 对 Toast 的硬要求（与 ConfirmDialog 并存时
 * 不能把焦点从对话框里拽走）。
 */
const { message, dismiss } = useToast()

const toneClass = computed(() =>
  message.value?.tone === 'warn' ? 'app-toast--warn' : 'app-toast--info',
)
</script>

<template>
  <Transition name="app-toast">
    <div
      v-if="message"
      class="app-toast"
      :class="toneClass"
      role="status"
      aria-live="polite"
      data-testid="app-toast"
    >
      <span class="app-toast__text">{{ message.text }}</span>
      <button
        class="app-toast__close"
        type="button"
        :aria-label="COPY.common.closeToast"
        @click="dismiss"
      >
        ×
      </button>
    </div>
  </Transition>
</template>

<style scoped lang="scss">
.app-toast {
  position: fixed;
  left: 50%;
  bottom: calc(var(--space-xl) + env(safe-area-inset-bottom, 0px));
  z-index: 40;
  display: flex;
  align-items: flex-start;
  gap: var(--space-sm);
  max-width: min(32rem, calc(100vw - 2 * var(--space-md)));
  padding: var(--space-sm) var(--space-md);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background-color: var(--color-surface);
  box-shadow: var(--shadow-card);
  color: var(--color-text);
  font-size: 0.875rem;
  line-height: 1.5;
  transform: translateX(-50%);

  &--warn {
    border-color: var(--color-accent);
  }
}

.app-toast__text {
  flex: 1 1 auto;
}

.app-toast__close {
  flex: 0 0 auto;
  padding: 0 0.25rem;
  border: none;
  background: none;
  color: var(--color-text-muted);
  font-size: 1rem;
  line-height: 1.2;
  cursor: pointer;

  &:hover {
    color: var(--color-text);
  }
}

.app-toast-enter-active,
.app-toast-leave-active {
  transition:
    opacity 160ms ease,
    transform 160ms ease;
}

.app-toast-enter-from,
.app-toast-leave-to {
  opacity: 0;
  transform: translate(-50%, 0.5rem);
}

@media (prefers-reduced-motion: reduce) {
  .app-toast-enter-active,
  .app-toast-leave-active {
    transition: none;
  }
}
</style>
