import type { MeaningThread } from '@/domain/tarot'

export interface MeaningThreadDefinition {
  readonly id: MeaningThread
  readonly label: string
}

/** 供对照的语义线索；共享线索不代表预设的牌际结论。 */
export const TAROT_THREAD_DEFINITIONS: readonly MeaningThreadDefinition[] = [
  { id: 'direction', label: '方向与取舍' },
  { id: 'courage', label: '面对与行动' },
  { id: 'clarity', label: '看见与判断' },
  { id: 'boundary', label: '边界与责任' },
  { id: 'rest', label: '节律与休整' },
  { id: 'collaboration', label: '连接与协作' },
  { id: 'self-trust', label: '内在力量与感受' },
  { id: 'resources', label: '资源与实践' },
  { id: 'adaptation', label: '变化与转化' },
]

const THREAD_LABELS = Object.fromEntries(
  TAROT_THREAD_DEFINITIONS.map((thread) => [thread.id, thread.label]),
) as Readonly<Record<MeaningThread, string>>

export function meaningThreadLabel(id: MeaningThread): string {
  return THREAD_LABELS[id]
}
