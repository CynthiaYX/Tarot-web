<script setup lang="ts">
import type { CardId, Orientation } from '@/domain/tarot'
import type { CardAssetState } from '@/features/reading/view-runtime'
import { COPY } from '@/content/copy'

interface CardAssetViewProps {
  readonly cardId: CardId
  readonly cardName: string
  readonly orientation: Orientation
  readonly asset: CardAssetState
}

const props = defineProps<CardAssetViewProps>()

const emit = defineEmits<{
  retry: [cardId: CardId]
}>()

function orientationLabel(orientation: Orientation): string {
  return orientation === 'upright' ? COPY.cardAsset.upright : COPY.cardAsset.reversed
}

function statusLabel(asset: CardAssetState): string {
  if (asset.status === 'loading') return COPY.cardAsset.loading
  if (asset.status === 'ready') return ''
  if (asset.failureReason === 'unconfigured') return COPY.cardAsset.unconfigured
  return COPY.cardAsset.unavailable
}
</script>

<template>
  <div
    class="card-asset-view"
    :class="[`asset-${props.asset.status}`, `orientation-${props.orientation}`]"
  >
    <img
      class="card-asset-image"
      data-testid="asset-image"
      :src="props.asset.src"
      :alt="props.cardName"
      draggable="false"
    >
    <div class="card-asset-caption">
      <span class="card-asset-name">{{ props.cardName }}</span>
      <span class="card-asset-orientation">
        {{ orientationLabel(props.orientation) }}
      </span>
      <span
        v-if="statusLabel(props.asset)"
        class="card-asset-status"
        data-testid="asset-status"
      >
        {{ statusLabel(props.asset) }}
      </span>
      <button
        v-if="
          props.asset.retryable &&
            (props.asset.status === 'failed' || props.asset.status === 'fallback')
        "
        type="button"
        class="card-asset-retry"
        data-testid="asset-retry"
        @click.stop="emit('retry', props.cardId)"
      >
        {{ COPY.cardAsset.retry }}
      </button>
    </div>
  </div>
</template>

<style scoped lang="scss">
@use '../../styles/mixins' as *;

.card-asset-view,
.card-asset-caption,
.card-asset-name,
.card-asset-orientation,
.card-asset-status {
  display: block;
}

.card-asset-view {
  width: 100%;
  min-width: 0;
}

.card-asset-image {
  display: block;
  width: 100%;
  height: 100%;
  min-height: 8rem;
  border-radius: var(--radius-md);
  background: rgba(33, 22, 44, 0.7);
  object-fit: contain;
}

.orientation-reversed .card-asset-image {
  transform: rotate(180deg);
}

.card-asset-caption {
  padding-top: 0.5rem;
  text-align: center;
}

.card-asset-name {
  color: var(--color-text);
  font-size: var(--font-size-sm);
  line-height: 1.45;
  word-break: break-word;
}

.card-asset-orientation {
  margin-top: 0.25rem;
  color: var(--color-accent);
  font-size: var(--font-size-xs);
  line-height: 1.4;
}

.card-asset-status {
  margin-top: 0.25rem;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  line-height: 1.4;
}

.asset-failed .card-asset-status {
  color: #f2b6c1;
}

.card-asset-retry {
  min-height: var(--touch-target);
  margin: 0.5rem 0 0;
  padding: 0.375rem 0.75rem;
  border: 1px solid var(--color-accent);
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--color-accent);
  font: inherit;
  font-size: var(--font-size-xs);
  line-height: 1.5;
  cursor: pointer;
}

@media (min-width: 1024px) and (orientation: landscape) {
  .card-asset-name {
    font-size: var(--font-size-label);
  }

  .card-asset-orientation {
    font-size: var(--font-size-sm);
  }

  .card-asset-retry {
    font-size: var(--font-size-sm);
  }
}
</style>
