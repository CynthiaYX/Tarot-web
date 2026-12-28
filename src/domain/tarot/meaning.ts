import type { MeaningBlock, Orientation, TarotCardDefinition } from './types'

/** 唯一牌义来源。缺失时由调用方报错，不借用反方向或其他牌义。 */
export function resolveMeaningBlock(
  card: TarotCardDefinition,
  orientation: Orientation,
): MeaningBlock | undefined {
  return card[orientation]
}
