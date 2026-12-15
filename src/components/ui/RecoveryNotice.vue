<script setup lang="ts">
import { computed } from 'vue'
import type { ReadingRecoveryStatus } from '@/stores/reading'

/**
 * 恢复提示块：把 Store 的 `recoveryMessage` 渲染到页面上。
 *
 * 四个视图共用这一个组件，避免四份重复文案。规则很窄：
 *
 *   - `message` 为空 → 什么都不渲染（`idle` / `empty` / `restored` 三种常态）；
 *   - `invalid-cleared` / `version-outdated` → 中性说明（分别提示从新问题开始或内容规则已更新）；
 *   - `interpretation-pending` / `storage-failed` → 警示语气。
 *
 * 这里只读展示，不触发任何 Store 动作，也不做跳转 —— 决策留在视图与守卫里。
 */
const props = defineProps<{
  readonly message: string | null
  readonly status: ReadingRecoveryStatus
}>()

const visible = computed(() => Boolean(props.message && props.message.trim()))

const toneClass = computed(() =>
  props.status === 'invalid-cleared' || props.status === 'version-outdated'
    ? 'recovery-notice--info'
    : 'recovery-notice--warn',
)
</script>

<template>
  <p
    v-if="visible"
    class="recovery-notice"
    :class="toneClass"
    role="status"
    data-testid="recovery-notice"
  >
    {{ message }}
  </p>
</template>

<style scoped lang="scss">
.recovery-notice {
  margin: 0;
  padding: var(--space-sm) var(--space-md);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background-color: var(--color-surface);
  color: var(--color-text-muted);
  font-size: 0.875rem;
  line-height: 1.6;

  &--warn {
    border-color: var(--color-accent);
    color: var(--color-text);
  }
}
</style>
