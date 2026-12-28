<script setup lang="ts">
import { computed } from 'vue'
import type { CardId, Orientation } from '@/domain/tarot'
import type { CardAssetState } from '@/features/reading/view-runtime'
import { COPY } from '@/content/copy'
import { getCardFaceFraming } from '@/content/tarot/card-face-framing'

interface CardAssetViewProps {
  readonly cardId: CardId
  readonly cardName: string
  readonly orientation: Orientation
  readonly asset: CardAssetState
  readonly showCaption?: boolean
}

const props = withDefaults(defineProps<CardAssetViewProps>(), {
  showCaption: true,
})

const faceFramingStyle = computed(() => {
  const framing = getCardFaceFraming(props.cardId)
  return {
    '--card-face-scale': String(framing.scale),
    '--card-face-x': `${framing.x}%`,
    '--card-face-y': `${framing.y}%`,
  }
})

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

const canRetry = computed(() =>
  Boolean(
    props.asset.retryable &&
      (props.asset.status === 'failed' || props.asset.status === 'fallback'),
  ),
)
</script>

<template>
  <div
    class="card-asset-view"
    :class="[`asset-${props.asset.status}`, `orientation-${props.orientation}`]"
  >
    <div
      class="card-asset-frame"
      data-testid="asset-frame"
      :data-card-id="props.cardId"
    >
      <img
        class="card-asset-image"
        data-testid="asset-image"
        :src="props.asset.src"
        :alt="props.cardName"
        :style="faceFramingStyle"
        draggable="false"
      >
    </div>
    <div
      v-if="props.showCaption || statusLabel(props.asset) || canRetry"
      class="card-asset-caption"
    >
      <template v-if="props.showCaption">
        <span class="card-asset-name">{{ props.cardName }}</span>
        <span class="card-asset-orientation">
          {{ orientationLabel(props.orientation) }}
        </span>
      </template>
      <span
        v-if="statusLabel(props.asset)"
        class="card-asset-status"
        data-testid="asset-status"
      >
        {{ statusLabel(props.asset) }}
      </span>
      <button
        v-if="canRetry"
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

.card-asset-frame {
  position: relative;
  overflow: hidden;
  width: 100%;
  aspect-ratio: var(--tarot-card-aspect-ratio);
  border-radius: var(--radius-md);
  background: rgba(33, 22, 44, 0.7);
  box-shadow: var(--shadow-card-face);
}

.card-asset-frame::after {
  content: '';
  position: absolute;
  z-index: 1;
  inset: 0;
  border: 1px solid var(--color-accent);
  border-radius: inherit;
  box-shadow: inset 0 0 4px rgba(18, 12, 24, 0.55);
  pointer-events: none;
}

.card-asset-image {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center;
  transform: translate(var(--card-face-x), var(--card-face-y))
    scale(var(--card-face-scale));
  transform-origin: center;
}

.orientation-reversed .card-asset-frame {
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
