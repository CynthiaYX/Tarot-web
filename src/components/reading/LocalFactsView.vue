<script setup lang="ts">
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
  assetRetry: [cardId: CardId]
}>()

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
        <h2 class="fact-position">{{ fact.positionName }}</h2>
        <div class="fact-visual">
          <CardAssetView
            :card-id="fact.cardId"
            :card-name="fact.cardName"
            :orientation="fact.orientation"
            :asset="assetFor(fact.cardId)"
            @retry="emit('assetRetry', $event)"
          />
        </div>
        <p class="fact-name">
          {{ fact.cardName }} · {{ fact.orientation === 'upright' ? COPY.cardAsset.upright : COPY.cardAsset.reversed }}
        </p>
        <ul class="fact-keywords">
          <li
            v-for="keyword in fact.keywords"
            :key="keyword"
          >
            {{ keyword }}
          </li>
        </ul>
        <p class="fact-meaning"><strong>{{ COPY.result.meaningCoreLabel }}：</strong>{{ fact.core }}</p>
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
  </article>
</template>

<style scoped lang="scss">
.local-facts { display: grid; gap: .875rem; width: 100%; min-width: 0; padding-bottom: 1rem; }
.facts-question { padding: .75rem 1rem; border-left: 3px solid var(--color-accent); border-radius: var(--radius-md); background: rgba(33, 22, 44, .72); }
.facts-eyebrow, .facts-label, .facts-question-copy, .facts-note, .fact-position, .fact-name, .fact-meaning { margin: 0; }
.facts-eyebrow, .facts-label { color: var(--color-text-muted); font-size: var(--font-size-xs); }
.facts-question-copy { margin-top: .375rem; color: var(--color-text); font-size: var(--font-size-lg); line-height: 1.65; overflow-wrap: anywhere; }
.facts-heading { padding: .25rem 0; }
.facts-title { margin: 0; color: var(--color-accent); font-family: Georgia, 'Times New Roman', serif; font-size: 1.6rem; }
.facts-note { margin-top: .375rem; color: var(--color-text-muted); font-size: var(--font-size-sm); }
.facts-list { display: grid; gap: .75rem; margin: 0; padding: 0; list-style: none; }
.fact-card { min-width: 0; padding: .875rem 1rem; border: 1px solid var(--color-border); border-radius: var(--radius-md); background: rgba(33, 22, 44, .86); }
.fact-position { color: var(--color-accent); font-size: var(--font-size-label); font-weight: 500; }
.fact-visual { width: min(9.9rem, 64.8%); margin: .75rem auto 0; }
.fact-name { margin-top: .75rem; color: var(--color-text); font-size: var(--font-size-label); font-weight: 600; text-align: center; }
.fact-keywords { display: flex; flex-wrap: wrap; gap: .375rem; margin: .625rem 0 0; padding: 0; list-style: none; }
.fact-keywords li { padding: .125rem .5rem; border: 1px solid var(--color-border); border-radius: var(--radius-pill); color: var(--color-text-muted); font-size: var(--font-size-xs); }
.fact-meaning { margin-top: .75rem; color: var(--color-text); font-size: var(--font-size-base); line-height: 1.85; overflow-wrap: anywhere; }
.fact-details { margin-top: .75rem; color: var(--color-text-muted); font-size: var(--font-size-sm); line-height: 1.75; }
.fact-details summary { min-height: var(--touch-target); color: var(--color-accent); cursor: pointer; }
.fact-details p { margin: .5rem 0 0; overflow-wrap: anywhere; }
.facts-controls { display: flex; flex-wrap: wrap; gap: .625rem; padding-top: .5rem; }
.facts-button { min-height: var(--touch-target); padding: .5rem 1rem; border: 1px solid var(--color-accent); border-radius: var(--radius-md); background: transparent; color: var(--color-accent); font: inherit; cursor: pointer; }
.facts-button--primary { background: var(--color-accent); color: #1c1024; font-weight: 600; }
@media (min-width: 900px) {
  .facts-list { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
</style>
