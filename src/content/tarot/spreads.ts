import type { SpreadDefinition } from '@/domain/tarot'
import { TAROT_SPREAD_VERSION } from './metadata'

export const THREE_CARD_SPREAD: SpreadDefinition = {
  id: 'situation-obstacle-advice',
  name: '现状 · 阻碍 · 建议',
  cardCount: 3,
  positions: [
    {
      id: 'situation',
      name: '现状',
      order: 1,
      instruction: '当前可观察的状态、注意力和环境。',
      x: -1,
      y: 0,
      rotation: 0,
    },
    {
      id: 'obstacle',
      name: '阻碍',
      order: 2,
      instruction: '内外部张力、盲点和需要留意的模式。',
      x: 0,
      y: 0,
      rotation: 0,
    },
    {
      id: 'advice',
      name: '建议',
      order: 3,
      instruction: '可尝试的视角、行动和边界。',
      x: 1,
      y: 0,
      rotation: 0,
    },
  ],
  revealOrder: ['situation', 'obstacle', 'advice'],
  layout: 'horizontal',
  version: TAROT_SPREAD_VERSION,
}

export const AVAILABLE_SPREADS: readonly SpreadDefinition[] = [
  THREE_CARD_SPREAD,
]
