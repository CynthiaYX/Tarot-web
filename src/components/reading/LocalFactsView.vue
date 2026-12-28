<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import CardAssetView from './CardAssetView.vue'
import { COPY } from '@/content/copy'
import type { LocalReadingFact } from '@/features/reading/local-facts'
import {
  BUNDLED_TAROT_ASSET_PATHS,
  type CardAssetState,
} from '@/features/reading/view-runtime'
import type { CardId } from '@/domain/tarot'

const props = defineProps<{
  readonly facts: readonly LocalReadingFact[]
  readonly assets: Readonly<Record<string, CardAssetState>>
  readonly question?: string
}>()

const emit = defineEmits<{
  restart: []
  clear: []
  homeKeep: []
  assetRetry: [cardId: CardId]
}>()

const previewFact = ref<LocalReadingFact | null>(null)
const closeButton = ref<HTMLButtonElement | null>(null)
let previewTrigger: HTMLElement | null = null
let previousBodyOverflow: string | null = null

watch(previewFact, (fact) => {
  if (typeof document === 'undefined') return
  if (fact) {
    previousBodyOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
  } else {
    document.body.style.overflow = previousBodyOverflow ?? ''
    previousBodyOverflow = null
  }
})

onBeforeUnmount(() => {
  if (typeof document !== 'undefined' && previewFact.value) {
    document.body.style.overflow = previousBodyOverflow ?? ''
  }
})

function orientationLabel(orientation: LocalReadingFact['orientation']): string {
  return orientation === 'upright' ? COPY.cardAsset.upright : COPY.cardAsset.reversed
}

async function openPreview(fact: LocalReadingFact, event: MouseEvent): Promise<void> {
  previewTrigger = event.currentTarget as HTMLElement | null
  previewFact.value = fact
  await nextTick()
  closeButton.value?.focus()
}

async function closePreview(): Promise<void> {
  previewFact.value = null
  await nextTick()
  previewTrigger?.focus()
  previewTrigger = null
}

function assetFor(cardId: string): CardAssetState {
  return props.assets[cardId] ?? {
    cardId,
    status: 'idle',
    source: 'bundled-placeholder',
    src: BUNDLED_TAROT_ASSET_PATHS.cardSkeleton,
    failureReason: null,
    retryable: true,
  }
}
</script>

<template>
  <article
    class="local-facts"
    data-testid="reading-facts"
  >
    <div
      v-if="question"
      class="facts-question"
    >
      <p class="facts-eyebrow">{{ COPY.result.eyebrow }}</p>
      <p class="facts-label">{{ COPY.result.questionLabel }}</p>
      <p
        class="facts-question-copy"
        data-testid="result-question"
      >
        {{ question }}
      </p>
    </div>
    <slot name="enhancement" />
    <header class="facts-heading">
      <h1 class="facts-title">{{ COPY.result.factsTitle }}</h1>
      <p class="facts-note">{{ COPY.result.fixedMeaningLabel }}</p>
    </header>
    <p
      v-if="!facts.length"
      role="alert"
    >
      {{ COPY.result.missingMeaning }}
    </p>
    <ul
      v-else
      class="facts-list"
    >
      <li
        v-for="fact in facts"
        :key="fact.positionId"
        class="fact-card"
        :data-testid="`result-card-${fact.positionId}`"
      >
        <header class="fact-header">
          <span class="fact-position">{{ fact.positionName }}</span>
          <h2 class="fact-name">{{ fact.cardName }}</h2>
          <span class="fact-orientation">{{ orientationLabel(fact.orientation) }}</span>
        </header>
        <p class="fact-meaning"><strong>{{ COPY.result.meaningCoreLabel }}：</strong>{{ fact.core }}</p>
        <ul class="fact-keywords">
          <li
            v-for="keyword in fact.keywords"
            :key="keyword"
          >
            {{ keyword }}
          </li>
        </ul>
        <div class="fact-visual">
          <CardAssetView
            :card-id="fact.cardId"
            :card-name="fact.cardName"
            :orientation="fact.orientation"
            :asset="assetFor(fact.cardId)"
            :show-caption="false"
            @retry="emit('assetRetry', $event)"
          />
          <button
            type="button"
            class="fact-zoom-hit"
            :aria-label="COPY.result.expandCardLabel(fact.cardName)"
            @click="openPreview(fact, $event)"
          />
        </div>
        <details class="fact-details">
          <summary>{{ COPY.result.moreMeaningLabel }}</summary>
          <p><strong>{{ COPY.result.meaningExpressionsLabel }}：</strong>{{ fact.expressions.join('；') }}</p>
          <p><strong>{{ COPY.result.meaningImbalanceLabel }}：</strong>{{ fact.imbalance }}</p>
        </details>
      </li>
    </ul>
    <footer class="facts-controls">
      <button
        type="button"
        class="facts-button facts-button--text"
        data-testid="result-keep-home"
        @click="emit('homeKeep')"
      >
        {{ COPY.result.homeKeep }}
      </button>
      <button
        type="button"
        class="facts-button facts-button--primary"
        data-testid="result-restart"
        @click="emit('restart')"
      >
        {{ COPY.result.restart }}
      </button>
      <button
        type="button"
        class="facts-button"
        data-testid="result-clear"
        @click="emit('clear')"
      >
        {{ COPY.result.clear }}
      </button>
    </footer>

    <div
      v-if="previewFact"
      class="card-preview"
      role="dialog"
      aria-modal="true"
      aria-labelledby="card-preview-title"
      @click.self="closePreview"
      @keydown.esc.stop="closePreview"
    >
      <div class="card-preview__panel">
        <header class="card-preview__header">
          <div>
            <p class="card-preview__position">{{ previewFact.positionName }}</p>
            <h2
              id="card-preview-title"
              class="card-preview__title"
            >
              {{ previewFact.cardName }} · {{ orientationLabel(previewFact.orientation) }}
            </h2>
          </div>
          <button
            ref="closeButton"
            type="button"
            class="card-preview__close"
            :aria-label="COPY.result.closeCardLabel"
            @click="closePreview"
          >
            {{ COPY.result.closeCardLabel }}
          </button>
        </header>
        <div class="card-preview__visual">
          <CardAssetView
            :card-id="previewFact.cardId"
            :card-name="previewFact.cardName"
            :orientation="previewFact.orientation"
            :asset="assetFor(previewFact.cardId)"
            :show-caption="false"
            @retry="emit('assetRetry', $event)"
          />
        </div>
      </div>
    </div>
  </article>
</template>

<style scoped lang="scss">
.local-facts { display: grid; gap: .875rem; width: 100%; min-width: 0; padding-bottom: 1rem; }
.facts-question { padding: .75rem 1rem; border-left: 3px solid var(--color-accent); border-radius: var(--radius-md); background: rgba(33, 22, 44, .72); }
.facts-eyebrow, .facts-label, .facts-question-copy, .facts-note, .fact-position, .fact-name, .fact-orientation, .fact-meaning { margin: 0; }
.facts-eyebrow, .facts-label { color: var(--color-text-muted); font-size: var(--font-size-xs); }
.facts-question-copy { margin-top: .375rem; color: var(--color-text); font-size: var(--font-size-lg); line-height: 1.65; overflow-wrap: anywhere; }
.facts-heading { padding: .25rem 0; }
.facts-title { margin: 0; color: var(--color-accent); font-family: Georgia, 'Times New Roman', serif; font-size: 1.6rem; }
.facts-note { margin-top: .375rem; color: var(--color-text-muted); font-size: var(--font-size-sm); }
.facts-list { display: grid; gap: .75rem; margin: 0; padding: 0; list-style: none; }
.fact-card { min-width: 0; padding: .875rem 1rem; border: 1px solid var(--color-border); border-radius: var(--radius-md); background: rgba(33, 22, 44, .86); }
.fact-header { display: flex; align-items: baseline; flex-wrap: wrap; gap: .375rem .625rem; }
.fact-position { color: var(--color-accent); font-size: var(--font-size-sm); font-weight: 600; }
.fact-name { color: var(--color-text); font-family: Georgia, 'Times New Roman', serif; font-size: 1.3rem; line-height: 1.4; }
.fact-orientation { padding: .125rem .5rem; border: 1px solid var(--color-border); border-radius: var(--radius-pill); color: var(--color-accent); font-size: var(--font-size-xs); }
.fact-visual { position: relative; width: min(9.9rem, 64.8%); margin: 1rem auto 0; }
.fact-zoom-hit { position: absolute; z-index: 2; top: 0; left: 0; width: 100%; aspect-ratio: var(--tarot-card-aspect-ratio); padding: 0; border: 0; border-radius: var(--radius-md); background: transparent; cursor: zoom-in; }
.fact-zoom-hit:hover { box-shadow: 0 0 0 2px var(--color-accent); }
.fact-zoom-hit:focus-visible { outline: 2px solid var(--color-accent); outline-offset: 3px; }
.fact-keywords { display: flex; flex-wrap: wrap; gap: .375rem; margin: .75rem 0 0; padding: 0; list-style: none; }
.fact-keywords li { padding: .125rem .5rem; border: 1px solid var(--color-border); border-radius: var(--radius-pill); color: var(--color-text-muted); font-size: var(--font-size-xs); }
.fact-meaning { margin-top: .875rem; color: var(--color-text); font-size: var(--font-size-base); line-height: 1.85; overflow-wrap: anywhere; }
.fact-details { margin-top: .75rem; color: var(--color-text-muted); font-size: var(--font-size-sm); line-height: 1.75; }
.fact-details summary { min-height: var(--touch-target); color: var(--color-accent); cursor: pointer; }
.fact-details p { margin: .5rem 0 0; overflow-wrap: anywhere; }
.facts-controls { display: flex; flex-wrap: wrap; gap: .625rem; padding-top: .5rem; }
.facts-button { min-height: var(--touch-target); padding: .5rem 1rem; border: 1px solid var(--color-accent); border-radius: var(--radius-md); background: transparent; color: var(--color-accent); font: inherit; cursor: pointer; }
.facts-button--primary { background: var(--color-accent); color: #1c1024; font-weight: 600; }
.facts-button--text { border-color: transparent; color: var(--color-text-muted); }
.card-preview { position: fixed; z-index: 1200; inset: 0; display: grid; place-items: center; padding: 1rem; background: rgba(10, 7, 15, .86); }
.card-preview__panel { width: min(100%, 25rem); max-height: calc(100dvh - 2rem); overflow: auto; padding: 1rem; border: 1px solid var(--color-border); border-radius: var(--radius-lg, 1rem); background: #21162c; box-shadow: 0 1.5rem 4rem rgba(0, 0, 0, .5); }
.card-preview__header { display: flex; align-items: flex-start; justify-content: space-between; gap: 1rem; margin-bottom: .75rem; }
.card-preview__position, .card-preview__title { margin: 0; }
.card-preview__position { color: var(--color-text-muted); font-size: var(--font-size-xs); }
.card-preview__title { margin-top: .25rem; color: var(--color-accent); font-family: Georgia, 'Times New Roman', serif; font-size: 1.3rem; }
.card-preview__close { flex: none; min-height: var(--touch-target); padding: .375rem .625rem; border: 1px solid var(--color-border); border-radius: var(--radius-md); background: transparent; color: var(--color-text); font: inherit; font-size: var(--font-size-sm); cursor: pointer; }
.card-preview__visual { width: min(100%, 17rem); margin: 0 auto; }
@media (min-width: 900px) {
  .facts-list { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
</style>
