import {
  computed,
  onBeforeUnmount,
  shallowRef,
  toValue,
  watch,
  type MaybeRefOrGetter,
} from 'vue'
import type { CardId } from '@/domain/tarot'
import type {
  CardAssetAdapter,
  CardAssetFailureReason,
  CardAssetState,
} from '@/adapters/assets/card-assets'
import { createRuntimeCardAssetAdapter } from '@/adapters/assets/runtime'
import type { ResourceAvailabilitySummary } from '@/stores/reading'

export interface UseCardAssetsOptions {
  readonly cardIds?: MaybeRefOrGetter<readonly CardId[]>
  readonly adapter?: CardAssetAdapter
  readonly onAvailabilityChange?: (summary: ResourceAvailabilitySummary) => void
}

function uniqueCardIds(cardIds: readonly CardId[]): readonly CardId[] {
  return [...new Set(cardIds)]
}

/**
 * 把 `CardAssetAdapter` 的订阅状态投影成 Vue 可用的响应式对象。
 *
 * 只投影当前请求过的牌，避免把 78 张牌的初始状态都塞进渲染层；`resourceAvailability`
 * 交给 `ReadingStore` 记录降级情况，供结果页与恢复提示使用。
 */
export function useCardAssets(options: UseCardAssetsOptions = {}) {
  const adapter = options.adapter ?? createRuntimeCardAssetAdapter()
  const requestedCardIds = shallowRef<readonly CardId[]>([])
  const stateMap = shallowRef<Readonly<Record<string, CardAssetState>>>({})

  function refresh(): void {
    const next: Record<string, CardAssetState> = {}
    for (const cardId of requestedCardIds.value) {
      next[cardId] = adapter.getState(cardId)
    }
    stateMap.value = next
  }

  const unsubscribe = adapter.subscribe(refresh)

  const assetsByCardId = computed<Readonly<Record<string, CardAssetState>>>(
    () => stateMap.value,
  )

  const resourceAvailability = computed<ResourceAvailabilitySummary>(() => {
    const states = requestedCardIds.value.map(
      (cardId) => stateMap.value[cardId] ?? adapter.getState(cardId),
    )
    const failedCardIds = states
      .filter((state) => state.status !== 'ready')
      .map((state) => state.cardId)
    return {
      status:
        states.length > 0 && failedCardIds.length === 0
          ? 'ready'
          : states.length === 0
            ? 'unknown'
            : 'degraded',
      failedCardIds,
    }
  })

  function setCardIds(cardIds: readonly CardId[]): readonly CardId[] {
    const nextCardIds = uniqueCardIds(cardIds)
    requestedCardIds.value = nextCardIds
    refresh()
    return nextCardIds
  }

  async function preload(cardIds: readonly CardId[]): Promise<void> {
    const nextCardIds = setCardIds(cardIds)
    await adapter.preload(nextCardIds)
    refresh()
  }

  async function retry(cardId: CardId): Promise<void> {
    await adapter.retry(cardId)
    refresh()
  }

  function markFailed(cardId: CardId, reason: CardAssetFailureReason): void {
    adapter.markFailed(cardId, reason)
    refresh()
  }

  if (options.cardIds !== undefined) {
    watch(
      () => toValue(options.cardIds),
      (cardIds) => {
        void preload(cardIds ?? [])
      },
      { immediate: true },
    )
  }

  watch(
    resourceAvailability,
    (summary) => options.onAvailabilityChange?.(summary),
    { immediate: true },
  )

  onBeforeUnmount(() => {
    // adapter 不持有组件资源；这里退订是为了避免页面重建后旧投影继续刷新。
    unsubscribe()
  })

  return {
    adapter,
    requestedCardIds: computed(() => requestedCardIds.value),
    assetsByCardId,
    resourceAvailability,
    setCardIds,
    preload,
    retry,
    markFailed,
  }
}
