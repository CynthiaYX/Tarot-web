import type { MeaningThread } from '@/domain/tarot'

export interface MeaningThreadDefinition {
  readonly id: MeaningThread
  readonly label: string
  readonly resonance: string
}

/** 牌际对照的受控目录：牌义中的 threads 必须取值于此。 */
export const TAROT_THREAD_DEFINITIONS: readonly MeaningThreadDefinition[] = [
  {
    id: 'direction',
    label: '方向与取舍',
    resonance: '可以对照它们各自指向什么重点，再想想哪些取舍值得优先。共享线索只说明这里值得比较，并不推断先后或因果。',
  },
  {
    id: 'courage',
    label: '面对与行动',
    resonance: '可以看看哪一股力量在推动你迈步，哪一股在要求你先正视某个事实；不必把两者理解成必须选边。',
  },
  {
    id: 'clarity',
    label: '看见与判断',
    resonance: '可以把它们当作两束不同的照明：一束照见已知的事实，另一束提醒你还有什么尚未辨清。',
  },
  {
    id: 'boundary',
    label: '边界与责任',
    resonance: '可以分别写下属于自己的责任、能商量的范围和需要守住的界线，看看哪里正在被忽略或承担过多。',
  },
  {
    id: 'rest',
    label: '节律与休整',
    resonance: '可以对照它们的节奏：哪里需要停下来整理，哪里只需要换一种更可持续的步调。',
  },
  {
    id: 'collaboration',
    label: '连接与协作',
    resonance: '可以对照它们谈到的给予、接受或回应方式，看看哪些连接让你更能做自己，哪些期待需要说清楚。',
  },
  {
    id: 'self-trust',
    label: '内在力量与感受',
    resonance: '可以把它们当作认识自己的两个侧面：哪些感受值得认真听见，哪些内在尺度需要由自己确认。',
  },
  {
    id: 'resources',
    label: '资源与实践',
    resonance: '可以对照它们指出的时间、技能、条件或实际回报，找一个小处入手，让想法接受现实的检验。',
  },
  {
    id: 'adaptation',
    label: '变化与转化',
    resonance: '可以对照它们谈到的变化：哪些已经发生，哪些仍然抗拒；只寻找可以回应的部分，不把变化当作预言。',
  },
] as const

const THREAD_LABELS = Object.fromEntries(
  TAROT_THREAD_DEFINITIONS.map((thread) => [thread.id, thread.label]),
) as Readonly<Record<MeaningThread, string>>

export function meaningThreadLabel(id: MeaningThread): string {
  return THREAD_LABELS[id]
}
