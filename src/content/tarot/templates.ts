export type ReadingTemplateKey =
  | 'card-position'
  | 'summary'
  | 'synthesis'
  | 'action'
  | 'reflection'
  | 'fallback'

export interface ReadingTemplateDefinition {
  readonly id: ReadingTemplateKey
  readonly version: string
  readonly slots: readonly string[]
  readonly template: string
}

export const TAROT_READING_TEMPLATES: readonly ReadingTemplateDefinition[] = [
  {
    id: 'card-position',
    version: 'template-v1',
    slots: ['positionInstruction', 'positionName', 'cardName', 'orientation', 'core'],
    template: '位置重点：{positionInstruction}在{positionName}的位置，{cardName}呈{orientation}，可以留意：{core}。',
  },
  {
    id: 'summary',
    version: 'template-v1',
    slots: ['question', 'focus'],
    template: '围绕“{question}”，这次探索可以先把注意力放在{focus}。',
  },
  {
    id: 'synthesis',
    version: 'template-v1',
    slots: ['situation', 'obstacle', 'advice'],
    template: '从现状、阻碍到建议，可以把{situation}、{obstacle}与{advice}放在同一条观察线上。',
  },
  {
    id: 'action',
    version: 'template-v1',
    slots: ['suggestion'],
    template: '可以考虑：{suggestion}。',
  },
  {
    id: 'reflection',
    version: 'template-v1',
    slots: ['question'],
    template: '{question}？',
  },
  {
    id: 'fallback',
    version: 'template-v1',
    slots: ['core'],
    template: '可以先从这条基础牌义开始观察：{core}。',
  },
] as const

export type ReadingCombinationTemplateKey =
  | 'base'
  | 'support'
  | 'tension'
  | 'major-focus'

export interface ReadingCombinationTemplateDefinition {
  readonly id: ReadingCombinationTemplateKey
  readonly version: string
  readonly slots: readonly string[]
  readonly template: string
}

export const TAROT_COMBINATION_TEMPLATES: readonly ReadingCombinationTemplateDefinition[] = [
  {
    id: 'base',
    version: 'template-v1',
    slots: ['situation', 'obstacle', 'advice'],
    template:
      '从现状的{situation}，经过阻碍的{obstacle}，到建议的{advice}，这三张牌共同邀请你观察可以调整的部分。',
  },
  {
    id: 'support',
    version: 'template-v1',
    slots: ['sharedTag', 'situation', 'obstacle', 'advice'],
    template:
      '现状、阻碍与建议都出现了“{sharedTag}”线索：现状可以留意{situation}；阻碍可以观察{obstacle}；建议可以从{advice}开始。',
  },
  {
    id: 'tension',
    version: 'template-v1',
    slots: ['situation', 'obstacle', 'advice'],
    template:
      '现状中的{situation}与阻碍中的{obstacle}形成需要被看见的张力。建议位置可以作为调整入口，提醒你留意：{advice}。',
  },
  {
    id: 'major-focus',
    version: 'template-v1',
    slots: ['majorCount', 'situation', 'obstacle', 'advice'],
    template:
      '这组三牌中有{majorCount}张大阿卡纳，提示当前更适合关注较长期的主题；现状关注{situation}，阻碍观察{obstacle}，建议从{advice}开始。',
  },
] as const
