<script setup lang="ts">
import { computed } from 'vue'
import { COPY } from '@/content/copy'
import type { EnhancementState } from '@/features/reading/enhancement-state'

defineEmits<{ start: []; retry: [] }>()

const props = withDefaults(defineProps<{
  readonly state: EnhancementState
  readonly configured: boolean
  readonly verifying?: boolean
  readonly failureMessage?: string | null
}>(), { failureMessage: null })

const mode = computed(() => {
  if (props.state === 'idle') return props.configured ? 'skipped' : 'disabled'
  return props.state
})
</script>

<template>
  <div
    v-if="mode === 'loading'"
    class="ai-status ai-status--loading"
    data-testid="ai-loading"
    role="status"
    aria-live="polite"
  >
    <span
      class="ai-status__spinner"
      aria-hidden="true"
    />
    <p class="ai-status__title">{{ verifying ? COPY.ai.verifying : COPY.ai.loading }}</p>
    <p class="ai-status__copy">{{ verifying ? COPY.ai.verificationHint : COPY.ai.loadingHint }}</p>
  </div>

  <aside
    v-else-if="mode === 'offered'"
    class="ai-status ai-status--notice"
  >
    <p class="ai-status__copy">{{ COPY.ai.entryDescription }}</p>
    <button
      type="button"
      class="ai-status__retry"
      data-testid="ai-start"
      @click="$emit('start')"
    >
      {{ COPY.ai.entryAction }}
    </button>
  </aside>

  <aside
    v-else-if="mode === 'ready'"
    class="ai-status ai-status--ready"
    data-testid="ai-ready"
  >
    <span
      class="ai-status__badge"
      data-testid="ai-ready-badge"
    >{{ COPY.ai.badge }}</span>
    <p class="ai-status__copy">{{ COPY.ai.aiReadyNote }}</p>
  </aside>

  <aside
    v-else-if="mode === 'unavailable'"
    class="ai-status ai-status--notice"
    data-testid="ai-error"
    role="status"
  >
    <p class="ai-status__title">{{ COPY.ai.errorTitle }}</p>
    <p
      class="ai-status__copy"
      data-testid="ai-error-message"
    >
      {{ failureMessage }}
    </p>
    <button
      v-if="configured"
      type="button"
      class="ai-status__retry"
      data-testid="ai-retry"
      @click="$emit('retry')"
    >
      {{ COPY.ai.retry }}
    </button>
  </aside>

  <aside
    v-else-if="mode === 'skipped'"
    class="ai-status ai-status--notice"
    data-testid="ai-skipped"
  >
    <p class="ai-status__copy">{{ COPY.ai.skippedNote }}</p>
  </aside>

  <aside
    v-else-if="mode === 'disabled'"
    class="ai-status ai-status--notice"
    data-testid="ai-disabled"
  >
    <p class="ai-status__copy">{{ COPY.ai.disabledNote }}</p>
  </aside>
</template>

<style scoped lang="scss">
.ai-status {
  display: grid;
  gap: 0.375rem;
  box-sizing: border-box;
  width: 100%;
  padding: 0.875rem 1rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: rgba(33, 22, 44, 0.62);
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
  line-height: 1.65;
}

.ai-status--loading {
  justify-items: center;
  margin: 2rem auto;
  padding: 2rem 1rem;
  text-align: center;
  background: transparent;
}

.ai-status__title,
.ai-status__copy {
  margin: 0;
}

.ai-status__title {
  color: var(--color-text);
  font-size: var(--font-size-base);
  font-weight: 600;
}

.ai-status__badge {
  justify-self: start;
  padding: 0.125rem 0.625rem;
  border: 1px solid var(--color-accent);
  border-radius: var(--radius-pill);
  color: var(--color-accent);
  font-size: var(--font-size-xs);
  font-weight: 600;
}

.ai-status__retry {
  justify-self: start;
  min-height: var(--touch-target);
  padding: 0.5rem 1rem;
  border: 1px solid var(--color-accent);
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--color-accent);
  font: inherit;
  cursor: pointer;
}

.ai-status__spinner {
  width: 1.5rem;
  height: 1.5rem;
  border: 2px solid var(--color-border);
  border-top-color: var(--color-accent);
  border-radius: 50%;
  animation: ai-spin 0.9s linear infinite;
}

@keyframes ai-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .ai-status__spinner {
    animation: none;
  }
}
</style>
