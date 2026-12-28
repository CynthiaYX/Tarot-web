import type { TarotCardDefinition } from '@/domain/tarot'

/** 编辑稿只写牌面和两个方向的基础语义；版本由牌库统一赋值。 */
export type CardDraft = Omit<TarotCardDefinition, 'contentVersion'>
