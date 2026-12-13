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
  min-height: rpx(220);
  border-radius: rpx(18);
  background: rgba(33, 22, 44, 0.7);
  object-fit: contain;
}

.orientation-reversed .card-asset-image {
  transform: rotate(180deg);
}

.card-asset-caption {
  padding-top: rpx(8);
  text-align: center;
}

.card-asset-name {
  color: var(--color-text);
  font-size: rpx(22);
  line-height: 1.45;
  word-break: break-word;
}

.card-asset-orientation {
  margin-top: rpx(4);
  color: var(--color-accent);
  font-size: rpx(19);
}

.card-asset-status {
  margin-top: rpx(4);
  color: var(--color-text-muted);
  font-size: rpx(18);
  line-height: 1.4;
}

.asset-failed .card-asset-status {
  color: #f2b6c1;
}

.card-asset-retry {
  margin: rpx(8) 0 0;
  padding: 0 rpx(12);
  border: rpx(1) solid var(--color-accent);
  border-radius: rpx(12);
  background: transparent;
  color: var(--color-accent);
  font-size: rpx(19);
  line-height: 2.1;
  cursor: pointer;
}
</style>
