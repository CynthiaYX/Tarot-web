<script setup lang="ts">
import { computed } from 'vue'
import { COPY } from '@/content/copy'

const props = withDefaults(defineProps<{
  readonly providerName: string
  readonly providerRetention: string
  readonly legacy?: boolean
  readonly reauthorize?: boolean
  readonly disabled?: boolean
}>(), { legacy: false, disabled: false })
const consent = defineModel<boolean>({ default: false })
const summaryProviderName = computed(() =>
  props.providerName.startsWith('DeepSeek') ? 'DeepSeek' : props.providerName,
)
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
      <label class="ai-notice__consent">
        <input
          v-model="consent"
          type="checkbox"
          autocomplete="off"
          data-testid="ai-consent"
          :disabled="disabled"
        >
        <span>{{ reauthorize ? COPY.ai.reauthorizeConsent : COPY.ai.consentLabel }}</span>
      </label>
      <p class="ai-notice__copy">
        {{ reauthorize ? COPY.ai.reauthorizeIntro : COPY.ai.aiNoticeIntro }}<strong>{{ summaryProviderName }}</strong>。
      </p>
      <p class="ai-notice__copy">{{ COPY.ai.aiNoticePrivacy }}</p>
      <details
        class="ai-notice__details"
        data-testid="ai-privacy-details"
      >
        <summary>{{ COPY.ai.privacyDetailsLabel }}</summary>
        <div class="ai-notice__details-body">
          <p>
            {{ COPY.ai.providerLabel }}：
            <strong data-testid="ai-provider-name">{{ providerName }}</strong>
          </p>
          <p>
            {{ COPY.ai.aiRetentionLabel }}：
            <span data-testid="ai-provider-retention">{{ providerRetention }}</span>
          </p>
          <p>{{ COPY.ai.sendingFacts }}</p>
          <p>{{ COPY.ai.aiStorageNote }}</p>
          <p>{{ COPY.ai.turnstilePrivacyNote }}</p>
          <a
            v-if="providerName.startsWith('DeepSeek')"
            class="ai-notice__policy"
            href="https://cdn.deepseek.com/policies/zh-CN/deepseek-open-platform-privacy-policy.html"
            target="_blank"
            rel="noopener noreferrer"
          >{{ COPY.ai.deepSeekPolicy }}</a>
          <a
            class="ai-notice__policy"
            href="https://www.cloudflare.com/turnstile-privacy-policy/"
            target="_blank"
            rel="noopener noreferrer"
          >{{ COPY.ai.turnstilePrivacyPolicy }}</a>
        </div>
      </details>
    </template>
  </aside>
</template>

<style scoped lang="scss">
.ai-notice {
  display: grid;
  gap: 0.25rem;
  padding: 0.5rem 0.75rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: rgba(33, 22, 44, 0.62);
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  line-height: 1.55;
}

.ai-notice__legacy,
.ai-notice__copy {
  margin: 0;
}

.ai-notice__legacy {
  color: var(--color-text);
  font-weight: 600;
}

.ai-notice__policy {
  color: var(--color-accent);
  text-decoration: underline;
}

.ai-notice__consent {
  display: flex;
  align-items: center;
  gap: 0.625rem;
  min-height: var(--touch-target);
  margin-top: -0.25rem;
  color: var(--color-text);
  font-size: var(--font-size-sm);
  font-weight: 600;
  line-height: 1.45;
  cursor: pointer;

  input {
    flex: none;
    width: 1.125rem;
    height: 1.125rem;
    margin: 0;
    accent-color: var(--color-accent);
  }
}

.ai-notice__details {
  min-width: 0;

  summary {
    display: flex;
    align-items: center;
    gap: 0.375rem;
    width: fit-content;
    min-height: var(--touch-target);
    color: var(--color-accent);
    font-weight: 500;
    line-height: 1.45;
    cursor: pointer;
    list-style: none;

    &::-webkit-details-marker {
      display: none;
    }

    &::before {
      content: '';
      flex: none;
      width: 0.4rem;
      height: 0.4rem;
      border-right: 1.5px solid currentColor;
      border-bottom: 1.5px solid currentColor;
      transform: rotate(-45deg);
    }
  }

  &[open] summary::before {
    transform: rotate(45deg);
  }
}

.ai-notice__details-body {
  display: grid;
  gap: 0.25rem;
  padding: 0.125rem 0 0.25rem;
  overflow-wrap: anywhere;

  p {
    margin: 0;
  }
}

.ai-notice strong {
  color: var(--color-text);
  font-weight: 600;
}
</style>
