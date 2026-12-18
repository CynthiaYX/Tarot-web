<script setup lang="ts">
import { COPY } from '@/content/copy'

withDefaults(defineProps<{
  readonly providerName: string
  readonly providerRetention: string
  readonly legacy?: boolean
}>(), { legacy: false })
</script>

<template>
  <aside
    class="ai-notice"
    data-testid="ai-disclosure-notice"
    aria-label="AI 辅助解读说明"
  >
    <template v-if="legacy">
      <p
        class="ai-notice__legacy"
        data-testid="ai-legacy-note"
      >
        {{ COPY.ai.legacyDisclosureNote }}
      </p>
    </template>
    <template v-else>
      <p class="ai-notice__title">{{ COPY.ai.aiNoticeTitle }}</p>
      <p class="ai-notice__copy">
        {{ COPY.ai.aiNoticeIntro }}
        <strong data-testid="ai-provider-name">{{ providerName }}</strong>
      </p>
      <p class="ai-notice__copy">
        {{ COPY.ai.aiRetentionLabel }}：
        <span data-testid="ai-provider-retention">{{ providerRetention }}</span>
      </p>
      <p class="ai-notice__copy">{{ COPY.ai.sendingFacts }}</p>
      <p class="ai-notice__copy">{{ COPY.ai.aiNoticePrivacy }}</p>
      <p class="ai-notice__copy">{{ COPY.ai.aiStorageNote }}</p>
    </template>
  </aside>
</template>

<style scoped lang="scss">
.ai-notice {
  display: grid;
  gap: 0.375rem;
  padding: 0.75rem 0.875rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: rgba(33, 22, 44, 0.62);
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  line-height: 1.65;
}

.ai-notice__legacy,
.ai-notice__title,
.ai-notice__copy {
  margin: 0;
}

.ai-notice__title,
.ai-notice__legacy {
  color: var(--color-text);
  font-weight: 600;
}

.ai-notice strong {
  color: var(--color-text);
  font-weight: 600;
}
</style>
