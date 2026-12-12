<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { useConfirm } from './confirm'

/**
 * 全局确认框（`uni.showModal` 的网页端替身）。
 *
 * 无障碍要求来自 01 §8.4，逐条对应实现：
 *
 *   - `role="dialog"` + `aria-modal="true"` + `aria-labelledby` / `aria-describedby`；
 *   - 打开即把焦点移到「取消」按钮（破坏性操作的默认落点是取消，而不是确定）；
 *   - `Esc` 关闭 → 按「取消」结算；
 *   - 焦点锁定在对话框内：`Tab` / `Shift+Tab` 在首尾按钮之间循环；
 *   - 关闭后焦点还给打开前的元素（`previousFocus`）。
 *
 * 结算只走 `settle()`；重复结算由 `confirm.ts` 的 `settled` 标记兜住。
 */
const { request, settle } = useConfirm()

const cancelButton = ref<HTMLButtonElement | null>(null)
const confirmButton = ref<HTMLButtonElement | null>(null)
const dialogElement = ref<HTMLElement | null>(null)
let previousFocus: HTMLElement | null = null

watch(
  request,
  async (next, previous) => {
    if (next && !previous) {
      previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
      await nextTick()
      cancelButton.value?.focus()
      return
    }
    if (!next && previous) {
      const target = previousFocus
      previousFocus = null
      // 关闭方向 target 可能已被路由切换移除，取不到就放弃（不强抢焦点）。
      if (target && target.isConnected) target.focus()
    }
  },
  { flush: 'post' },
)

function onConfirm(): void {
  settle(true)
}

function onCancel(): void {
  settle(false)
}

/** 焦点锁定：只在对话框内的可聚焦元素之间循环。 */
function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault()
    onCancel()
    return
  }

  if (event.key !== 'Tab') return

  const focusables = [cancelButton.value, confirmButton.value].filter(
    (element): element is HTMLButtonElement => element !== null,
  )
  if (focusables.length === 0) return

  const first = focusables[0]
  const last = focusables[focusables.length - 1]
  if (!first || !last) return

  const active = document.activeElement
  const outside = !dialogElement.value?.contains(active as Node | null)

  if (event.shiftKey) {
    if (outside || active === first) {
      event.preventDefault()
      last.focus()
    }
    return
  }

  if (outside || active === last) {
    event.preventDefault()
    first.focus()
  }
}
</script>

<template>
  <div
    v-if="request"
    class="confirm-dialog"
    data-testid="confirm-dialog"
    @keydown="onKeydown"
  >
    <div class="confirm-dialog__backdrop" />
    <div
      ref="dialogElement"
      class="confirm-dialog__panel"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      :aria-describedby="request.content ? 'confirm-dialog-content' : undefined"
    >
      <h2
        id="confirm-dialog-title"
        class="confirm-dialog__title"
      >
        {{ request.title }}
      </h2>
      <p
        v-if="request.content"
        id="confirm-dialog-content"
        class="confirm-dialog__content"
      >
        {{ request.content }}
      </p>
      <div class="confirm-dialog__actions">
        <button
          ref="cancelButton"
          class="confirm-dialog__button confirm-dialog__button--ghost"
          type="button"
          @click="onCancel"
        >
          {{ request.cancelText }}
        </button>
        <button
          ref="confirmButton"
          class="confirm-dialog__button confirm-dialog__button--primary"
          type="button"
          data-testid="confirm-dialog-confirm"
          @click="onConfirm"
        >
          {{ request.confirmText }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.confirm-dialog {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--space-md);
}

.confirm-dialog__backdrop {
  position: absolute;
  inset: 0;
  background-color: rgba(0, 0, 0, 0.6);
}

.confirm-dialog__panel {
  position: relative;
  width: min(24rem, 100%);
  padding: var(--space-lg);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background-color: var(--color-surface);
  box-shadow: var(--shadow-card);
}

.confirm-dialog__title {
  margin: 0 0 var(--space-sm);
  font-size: 1.125rem;
  font-weight: 600;
  color: var(--color-text);
}

.confirm-dialog__content {
  margin: 0 0 var(--space-lg);
  color: var(--color-text-muted);
  font-size: 0.9375rem;
  line-height: 1.6;
}

.confirm-dialog__actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-sm);
}

.confirm-dialog__button {
  padding: var(--space-sm) var(--space-md);
  border-radius: var(--radius-md);
  border: 1px solid var(--color-border);
  font-size: 0.9375rem;
  cursor: pointer;

  &--ghost {
    background: none;
    color: var(--color-text-muted);
  }

  &--primary {
    border-color: var(--color-accent);
    background-color: var(--color-accent);
    color: var(--color-background);
    font-weight: 600;
  }

  &:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: 2px;
  }
}
</style>
