<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { COPY } from '@/content/copy'
import { getProductRuntime, type ProductRuntime } from '@/features/product/runtime'

/**
 * 统计同意条与「隐私与统计」说明入口。
 *
 * - 默认关闭：仅当构建开关开启且运行时存在统计能力时渲染。
 * - 同意条只出现在首页与提问页（`prompt` 为 false 的页面仅保留底部入口）。
 * - 不阻挡牌局：未选择时仅显示非模态说明，任何选择立即生效。
 */
const props = withDefaults(defineProps<{
  runtime?: ProductRuntime
  prompt?: boolean
}>(), {
  runtime: undefined,
  prompt: true,
})

const runtime = props.runtime ?? getProductRuntime()
const copy = COPY.product.consent
const enabled = computed(() => runtime.flags.analyticsEnabled || runtime.flags.feedbackEnabled)
const choice = computed(() => runtime.consent.choice.value)
const showPrompt = computed(() => props.prompt && runtime.flags.analyticsEnabled && choice.value === null)
const detailsOpen = ref(false)
const promptToggleEl = ref<HTMLButtonElement | null>(null)
const footerToggleEl = ref<HTMLButtonElement | null>(null)
const detailsId = `product-privacy-${Math.random().toString(36).slice(2, 8)}`
const titleId = `${detailsId}-title`

const statusText = computed(() => {
  if (choice.value === 'granted') return copy.granted
  if (choice.value === 'denied') return copy.denied
  return copy.undecided
})

async function focusVisibleToggle(): Promise<void> {
  await nextTick()
  const target = showPrompt.value ? promptToggleEl.value : footerToggleEl.value
  target?.focus()
}

async function allow(): Promise<void> {
  const fromPrompt = showPrompt.value
  runtime.consent.decide('granted')
  if (fromPrompt) await focusVisibleToggle()
}

async function decline(): Promise<void> {
  const fromPrompt = showPrompt.value
  runtime.consent.decide('denied')
  if (fromPrompt) await focusVisibleToggle()
}

async function reset(): Promise<void> {
  runtime.consent.reset()
  if (detailsOpen.value) await focusVisibleToggle()
}

function toggleDetails(): void {
  detailsOpen.value = !detailsOpen.value
}

async function closeDetails(): Promise<void> {
  detailsOpen.value = false
  await focusVisibleToggle()
}
</script>

<template>
  <aside
    v-if="enabled"
    class="product-privacy"
    data-testid="product-privacy"
  >
    <div
      v-if="showPrompt"
      class="product-privacy__prompt"
      data-testid="product-consent-prompt"
      data-nosnippet
    >
      <p class="product-privacy__text">
        {{ copy.prompt }}
      </p>
      <div class="product-privacy__actions">
        <button
          type="button"
          class="product-privacy__button product-privacy__button--primary"
          data-testid="product-consent-allow"
          @click="allow"
        >
          {{ copy.allow }}
        </button>
        <button
          type="button"
          class="product-privacy__button"
          data-testid="product-consent-decline"
          @click="decline"
        >
          {{ copy.decline }}
        </button>
        <button
          ref="promptToggleEl"
          type="button"
          class="product-privacy__link product-privacy__toggle"
          data-testid="product-privacy-toggle"
          :aria-expanded="detailsOpen"
          :aria-controls="detailsId"
          @click="toggleDetails"
        >
          {{ detailsOpen ? copy.close : copy.learnMore }}
        </button>
      </div>
    </div>

    <div
      v-if="!showPrompt"
      class="product-privacy__footer"
    >
      <button
        ref="footerToggleEl"
        type="button"
        class="product-privacy__link product-privacy__toggle"
        data-testid="product-privacy-toggle"
        :aria-expanded="detailsOpen"
        :aria-controls="detailsId"
        @click="toggleDetails"
      >
        {{ detailsOpen ? copy.close : copy.footer }}
      </button>
    </div>

    <section
      v-if="detailsOpen"
      :id="detailsId"
      class="product-privacy__details"
      role="region"
      :aria-labelledby="titleId"
      data-testid="product-privacy-details"
    >
      <h2
        :id="titleId"
        class="product-privacy__title"
      >
        {{ copy.title }}
      </h2>
      <p
        class="product-privacy__status"
        role="status"
        data-testid="product-consent-status"
      >
        {{ statusText }}
      </p>

      <h3 class="product-privacy__heading">{{ copy.whatTitle }}</h3>
      <p class="product-privacy__body">{{ copy.whatBody }}</p>
      <h3 class="product-privacy__heading">{{ copy.howTitle }}</h3>
      <p class="product-privacy__body">{{ copy.howBody }}</p>
      <h3 class="product-privacy__heading">{{ copy.limitTitle }}</h3>
      <p class="product-privacy__body">{{ copy.limitBody }}</p>

      <div
        v-if="runtime.flags.analyticsEnabled"
        class="product-privacy__actions"
      >
        <button
          type="button"
          class="product-privacy__button product-privacy__button--primary"
          data-testid="product-consent-allow-details"
          :disabled="choice === 'granted'"
          @click="allow"
        >
          {{ copy.allow }}
        </button>
        <button
          type="button"
          class="product-privacy__button"
          data-testid="product-consent-decline-details"
          :disabled="choice === 'denied'"
          @click="decline"
        >
          {{ copy.decline }}
        </button>
        <button
          type="button"
          class="product-privacy__button"
          data-testid="product-consent-reset"
          :disabled="choice === null"
          @click="reset"
        >
          {{ copy.reset }}
        </button>
      </div>
      <button
        type="button"
        class="product-privacy__link product-privacy__close"
        @click="closeDetails"
      >
        {{ copy.close }}
      </button>
    </section>
  </aside>
</template>

<style scoped lang="scss">
.product-privacy {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  padding: 0.25rem 0 0.5rem;
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
  line-height: 1.65;
}

.product-privacy__prompt {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0.625rem 1.25rem;
  box-sizing: border-box;
  width: 100%;
  max-width: var(--privacy-prompt-max-width, none);
  margin-inline: auto;
  padding: 0.875rem 1rem;
  border: 1px solid rgba(203, 178, 230, 0.2);
  border-radius: var(--radius-md, 0.75rem);
  background: rgba(20, 16, 34, 0.56);
  box-shadow: inset 0 1px 0 rgba(246, 240, 251, 0.03);
}

.product-privacy__text {
  margin: 0;
  max-width: 58rem;
  text-wrap: pretty;
}

.product-privacy__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
}

.product-privacy__button {
  flex: 0 0 auto;
  min-height: 2.5rem;
  padding: 0.4rem 0.9rem;
  border: 1px solid rgba(203, 178, 230, 0.3);
  border-radius: 999px;
  background: transparent;
  color: var(--color-text);
  font: inherit;
  line-height: 1.4;
  cursor: pointer;
  white-space: nowrap;
}

.product-privacy__button--primary {
  border-color: var(--color-accent);
  background: var(--color-accent);
  color: #171222;
  font-weight: 600;
}

.product-privacy__button:disabled {
  opacity: 0.5;
  cursor: default;
}

.product-privacy__link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 2.75rem;
  padding: 0.25rem 0.5rem;
  border: 0;
  border-radius: 0.375rem;
  background: transparent;
  color: var(--color-text-muted);
  font: inherit;
  line-height: 1.5;
  text-decoration: underline;
  text-underline-offset: 0.2em;
  cursor: pointer;
}

.product-privacy__button:not(:disabled):hover {
  border-color: rgba(216, 179, 106, 0.7);
}

.product-privacy__link:hover {
  color: var(--color-text);
}

.product-privacy__button:focus-visible,
.product-privacy__link:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}

.product-privacy__footer {
  display: flex;
  justify-content: center;
  width: 100%;
  max-width: 720px;
  margin-inline: auto;
}

.product-privacy__details {
  box-sizing: border-box;
  width: 100%;
  max-width: 720px;
  margin-inline: auto;
  padding: 1rem 1.125rem;
  border: 1px solid rgba(203, 178, 230, 0.2);
  border-radius: var(--radius-md, 0.75rem);
  background: rgba(15, 12, 27, 0.88);
  box-shadow: var(--shadow-card);
}

.product-privacy__title {
  margin: 0 0 0.5rem;
  color: var(--color-text);
  font-size: var(--font-size-md, 1rem);
  line-height: 1.4;
}

.product-privacy__status {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  margin: 0 0 0.75rem;
  padding: 0.2rem 0.6rem;
  border: 1px solid rgba(216, 179, 106, 0.28);
  border-radius: 999px;
  background: rgba(216, 179, 106, 0.08);
  color: var(--color-accent);
  font-size: var(--font-size-xs);
}

.product-privacy__heading {
  margin: 0.875rem 0 0.25rem;
  color: var(--color-text);
  font-size: var(--font-size-sm);
  line-height: 1.5;
}

.product-privacy__body {
  margin: 0;
  text-wrap: pretty;
}

.product-privacy__close {
  margin-top: 0.5rem;
}

@media (min-width: 1024px) and (orientation: landscape) {
  .product-privacy__prompt {
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    padding: 0.875rem 1.125rem;
  }

  .product-privacy__actions {
    justify-content: flex-end;
  }

  .product-privacy__details {
    padding: 1.125rem 1.25rem;
  }
}
</style>
