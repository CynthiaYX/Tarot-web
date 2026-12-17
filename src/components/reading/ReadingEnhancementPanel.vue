<script setup lang="ts">
import { ref } from 'vue'
import { COPY } from '@/content/copy'
import type { Orientation } from '@/domain/tarot'
import type {
  EnhancementState,
  InterpretationVersion,
} from '@/features/reading/enhancement-state'

/**
 * 结果页的 AI 辅助解读面板：纯展示 + 事件。
 *
 * - 不读 Store、不发请求、不写存储；请求与状态机由 ResultView 注入的控制器负责。
 * - 入口只在 enabled（公开开关开启且服务商/留存披露完整）时渲染。
 * - 确认前先展开披露；用户点「同意并发送」才 emit('confirm')，取消只关闭披露。
 * - 所有文本走 Vue 插值，绝不使用 v-html。
 */
export interface EnhancementPanelCard {
  readonly positionId: string
  readonly positionName: string
  readonly cardName: string
  readonly orientation: Orientation
}

interface ReadingEnhancementPanelProps {
  readonly enabled: boolean
  readonly providerName: string
  readonly providerRetention: string
  readonly question: string
  readonly categoryLabel: string
  readonly cards: readonly EnhancementPanelCard[]
  readonly state: EnhancementState
  readonly activeVersion: InterpretationVersion
  readonly failureMessage: string | null
}

const props = defineProps<ReadingEnhancementPanelProps>()

const emit = defineEmits<{
  confirm: []
  cancel: []
  retry: []
  versionChange: [version: InterpretationVersion]
}>()

const disclosureOpen = ref(false)

function openDisclosure(): void {
  disclosureOpen.value = true
}

function dismissDisclosure(): void {
  disclosureOpen.value = false
}

function confirmSend(): void {
  disclosureOpen.value = false
  emit('confirm')
}

function cancelRequest(): void {
  disclosureOpen.value = false
  emit('cancel')
}

function orientationLabel(orientation: Orientation): string {
  return orientation === 'reversed'
    ? COPY.cardAsset.reversed
    : COPY.cardAsset.upright
}
</script>

<template>
  <section
    v-if="props.enabled"
    class="ai-panel"
    data-testid="ai-panel"
    :data-state="props.state"
  >
    <template v-if="props.state === 'idle'">
      <div
        v-if="!disclosureOpen"
        class="ai-panel__entry"
        data-testid="ai-entry"
      >
        <h2 class="ai-panel__title">
          {{ COPY.ai.entryTitle }}
        </h2>
        <p class="ai-panel__copy">
          {{ COPY.ai.entryDescription }}
        </p>
        <div class="ai-panel__actions">
          <button
            class="ai-panel__button"
            type="button"
            data-testid="ai-entry-button"
            @click="openDisclosure"
          >
            {{ COPY.ai.entryAction }}
          </button>
        </div>
      </div>

      <div
        v-else
        class="ai-panel__disclosure"
        data-testid="ai-disclosure"
        role="region"
        :aria-label="COPY.ai.disclosureTitle"
      >
        <h2 class="ai-panel__title">
          {{ COPY.ai.disclosureTitle }}
        </h2>
        <p class="ai-panel__copy">
          {{ COPY.ai.disclosureIntro }}
        </p>

        <dl class="ai-panel__facts">
          <div class="ai-panel__fact">
            <dt class="ai-panel__fact-label">
              {{ COPY.ai.providerLabel }}
            </dt>
            <dd
              class="ai-panel__fact-value"
              data-testid="ai-provider-name"
            >
              {{ props.providerName }}
            </dd>
          </div>
          <div class="ai-panel__fact">
            <dt class="ai-panel__fact-label">
              {{ COPY.ai.questionLabel }}
            </dt>
            <dd
              class="ai-panel__fact-value"
              data-testid="ai-disclosure-question"
            >
              {{ props.question }}
            </dd>
          </div>
          <div class="ai-panel__fact">
            <dt class="ai-panel__fact-label">
              {{ COPY.ai.categoryLabel }}
            </dt>
            <dd
              class="ai-panel__fact-value"
              data-testid="ai-disclosure-category"
            >
              {{ props.categoryLabel }}
            </dd>
          </div>
          <div class="ai-panel__fact">
            <dt class="ai-panel__fact-label">
              {{ COPY.ai.cardsLabel }}
            </dt>
            <dd class="ai-panel__fact-value">
              <ul
                class="ai-panel__cards"
                data-testid="ai-disclosure-cards"
              >
                <li
                  v-for="card in props.cards"
                  :key="card.positionId"
                  class="ai-panel__card"
                  :data-testid="`ai-disclosure-card-${card.positionId}`"
                >
                  {{ card.positionName }} · {{ card.cardName }} ·
                  {{ orientationLabel(card.orientation) }}
                </li>
              </ul>
            </dd>
          </div>
          <div class="ai-panel__fact">
            <dt class="ai-panel__fact-label">
              {{ COPY.ai.retentionLabel }}
            </dt>
            <dd
              class="ai-panel__fact-value"
              data-testid="ai-provider-retention"
            >
              {{ props.providerRetention }}
            </dd>
          </div>
        </dl>

        <p class="ai-panel__note">
          {{ COPY.ai.dataNote }}
        </p>
        <p class="ai-panel__note">
          {{ COPY.ai.privacyNote }}
        </p>
        <p
          class="ai-panel__note"
          data-testid="ai-storage-note"
        >
          {{ COPY.ai.storageNote }}
        </p>
        <p
          class="ai-panel__note"
          data-testid="ai-cancel-boundary"
        >
          {{ COPY.ai.cancelBoundary }}
        </p>

        <div class="ai-panel__actions">
          <button
            class="ai-panel__button"
            type="button"
            data-testid="ai-confirm"
            @click="confirmSend"
          >
            {{ COPY.ai.confirm }}
          </button>
          <button
            class="ai-panel__button ai-panel__button--secondary"
            type="button"
            data-testid="ai-dismiss"
            @click="dismissDisclosure"
          >
            {{ COPY.ai.dismiss }}
          </button>
        </div>
      </div>
    </template>

    <div
      v-else-if="props.state === 'loading'"
      class="ai-panel__status"
      data-testid="ai-loading"
      role="status"
      aria-live="polite"
    >
      <p class="ai-panel__status-title">
        {{ COPY.ai.loading }}
      </p>
      <p class="ai-panel__note">
        {{ COPY.ai.loadingHint }}
      </p>
      <div class="ai-panel__actions">
        <button
          class="ai-panel__button ai-panel__button--secondary"
          type="button"
          data-testid="ai-cancel"
          @click="cancelRequest"
        >
          {{ COPY.ai.cancelRequest }}
        </button>
      </div>
    </div>

    <div
      v-else-if="props.state === 'unavailable'"
      class="ai-panel__status ai-panel__status--error"
      data-testid="ai-error"
      role="alert"
    >
      <p class="ai-panel__status-title">
        {{ COPY.ai.errorTitle }}
      </p>
      <p
        class="ai-panel__error"
        data-testid="ai-error-message"
      >
        {{ props.failureMessage ?? COPY.ai.errors.generic }}
      </p>
      <p class="ai-panel__note">
        {{ COPY.ai.retryHint }}
      </p>
      <div class="ai-panel__actions">
        <button
          class="ai-panel__button"
          type="button"
          data-testid="ai-retry"
          @click="emit('retry')"
        >
          {{ COPY.ai.retry }}
        </button>
      </div>
    </div>

    <div
      v-else-if="props.state === 'ready'"
      class="ai-panel__status ai-panel__status--ready"
      data-testid="ai-ready"
      role="status"
      aria-live="polite"
    >
      <div class="ai-panel__ready-head">
        <span
          class="ai-panel__badge"
          data-testid="ai-badge"
        >
          {{ COPY.ai.badge }}
        </span>
        <span class="ai-panel__note">{{ COPY.ai.readyNote }}</span>
      </div>
      <div
        class="ai-panel__switch"
        role="group"
        :aria-label="COPY.ai.toggleLabel"
        :data-active-version="props.activeVersion"
      >
        <button
          class="ai-panel__segment"
          :class="{ 'ai-panel__segment--active': props.activeVersion === 'base' }"
          type="button"
          data-testid="ai-version-base"
          :aria-pressed="props.activeVersion === 'base'"
          @click="emit('versionChange', 'base')"
        >
          {{ COPY.ai.baseLabel }}
        </button>
        <button
          class="ai-panel__segment"
          :class="{ 'ai-panel__segment--active': props.activeVersion === 'enhanced' }"
          type="button"
          data-testid="ai-version-enhanced"
          :aria-pressed="props.activeVersion === 'enhanced'"
          @click="emit('versionChange', 'enhanced')"
        >
          {{ COPY.ai.enhancedLabel }}
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped lang="scss">
.ai-panel {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  min-width: 0;
  padding: 0.875rem 1rem;
  border: 1px solid var(--color-accent);
  border-radius: var(--radius-md);
  background: rgba(33, 22, 44, 0.92);
  color: var(--color-text);
  overflow-wrap: anywhere;
}

.ai-panel__entry,
.ai-panel__disclosure,
.ai-panel__status {
  display: flex;
  flex-direction: column;
  gap: 0.625rem;
  min-width: 0;
}

.ai-panel__title,
.ai-panel__status-title,
.ai-panel__copy,
.ai-panel__note,
.ai-panel__error,
.ai-panel__fact-label,
.ai-panel__fact-value {
  margin: 0;
}

.ai-panel__title {
  color: var(--color-accent);
  font-family: Georgia, 'Times New Roman', serif;
  font-size: 1.125rem;
  line-height: 1.4;
}

.ai-panel__status-title {
  color: var(--color-accent);
  font-size: var(--font-size-base);
  font-weight: 600;
  line-height: 1.5;
}

.ai-panel__copy {
  font-size: var(--font-size-sm);
  line-height: 1.7;
}

.ai-panel__note {
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  line-height: 1.65;
}

.ai-panel__error {
  padding: 0.5rem 0.625rem;
  border-left: 3px solid var(--color-accent);
  font-size: var(--font-size-sm);
  line-height: 1.65;
}

.ai-panel__facts {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  margin: 0;
  padding: 0.625rem 0.75rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
}

.ai-panel__fact {
  display: flex;
  flex-direction: column;
  gap: 0.125rem;
  min-width: 0;
}

.ai-panel__fact-label {
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  line-height: 1.5;
}

.ai-panel__fact-value {
  font-size: var(--font-size-sm);
  line-height: 1.65;
  overflow-wrap: anywhere;
}

.ai-panel__cards {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.ai-panel__card {
  font-size: var(--font-size-sm);
  line-height: 1.6;
}

.ai-panel__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.625rem;
}

.ai-panel__button {
  min-height: var(--touch-target);
  padding: 0.5rem 1.125rem;
  border: 1px solid var(--color-accent);
  border-radius: var(--radius-md);
  background-color: var(--color-accent);
  color: var(--color-background);
  font: inherit;
  font-size: var(--font-size-label);
  font-weight: 600;
  line-height: 1.5;
  cursor: pointer;

  &--secondary {
    background-color: transparent;
    color: var(--color-accent);
  }
}

.ai-panel__ready-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem 0.75rem;
}

.ai-panel__badge {
  display: inline-flex;
  align-items: center;
  padding: 0.125rem 0.5rem;
  border: 1px solid var(--color-accent);
  border-radius: var(--radius-md);
  color: var(--color-accent);
  font-size: var(--font-size-xs);
  font-weight: 600;
  line-height: 1.6;
  white-space: nowrap;
}

.ai-panel__switch {
  display: inline-flex;
  align-self: flex-start;
  max-width: 100%;
  padding: 0.1875rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  gap: 0.1875rem;
}

.ai-panel__segment {
  min-height: 2.25rem;
  padding: 0.375rem 0.75rem;
  border: 1px solid transparent;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--color-text-muted);
  font: inherit;
  font-size: var(--font-size-label);
  line-height: 1.5;
  cursor: pointer;

  &--active {
    border-color: var(--color-accent);
    background-color: var(--color-accent);
    color: var(--color-background);
    font-weight: 600;
  }
}

@media (min-width: 1024px) and (orientation: landscape) {
  .ai-panel {
    padding: 1rem 1.25rem;
  }

  .ai-panel__button {
    min-width: 9rem;
  }
}
</style>
