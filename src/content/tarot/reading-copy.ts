import type { QuestionCategory } from '@/domain/tarot'

/**
 * 本地规则解读使用的固定引导文案。
 *
 * 这里只放不承载牌义的结构性文字；逐牌释义、实践、提醒、反思问题与
 * 主题线索的解释全部来自牌义数据。新增一个主题牌义覆盖时，同时补齐
 * 这里的主题标题与开场说明，问题页才会把它视为可开放主题。
 */
export interface ReadingTopicCopy {
  readonly title: string
  readonly summary: string
  readonly synthesisOpening: string
}

export const TAROT_READING_COPY = {
  /** 逐牌引导句；{core} 位置之后接完整的人工核心释义。 */
  cardLead:
    '放在{positionName}的位置看，{cardName}{orientation}提醒的核心是：{core}',
  orientation: {
    upright: '正位',
    reversed: '逆位',
  },
  topics: {
    general: {
      title: '一次自我探索',
      summary:
        '围绕“{question}”，这次用综合主题的通用牌义，依次看现状、阻碍和建议三个牌位。',
      synthesisOpening:
        '把现状、阻碍和建议放在一起回看，这次使用的是综合主题的通用牌义。',
    },
    career: {
      title: '事业方向的自我探索',
      summary:
        '围绕“{question}”，这次从事业主题出发，依次看现状、阻碍和建议三个牌位。',
      synthesisOpening:
        '把现状、阻碍和建议放在一起回看，这次使用的是事业主题的视角。',
    },
    relationship: {
      title: '关系中的自我探索',
      summary:
        '围绕“{question}”，这次从关系主题出发，依次看现状、阻碍和建议三个牌位。',
      synthesisOpening:
        '把现状、阻碍和建议放在一起回看，这次使用的是关系主题的视角。',
    },
    'personal-growth': {
      title: '个人成长的自我探索',
      summary:
        '围绕“{question}”，这次从成长主题出发，依次看现状、阻碍和建议三个牌位。',
      synthesisOpening:
        '把现状、阻碍和建议放在一起回看，这次使用的是个人成长主题的视角。',
    },
    decision: {
      title: '选择中的自我探索',
      summary:
        '围绕“{question}”，这次从选择主题出发，依次看现状、阻碍和建议三个牌位。',
      synthesisOpening:
        '把现状、阻碍和建议放在一起回看，这次使用的是选择主题的视角。',
    },
  } satisfies Readonly<Record<QuestionCategory, ReadingTopicCopy>>,
  /** 至少两张牌当前方向共享一条线索时，用于把它们放在一起对照。 */
  sharedThread:
    '在“{label}”这条线索上，{participants}可以提供相互对照的视角：{resonance}',
  /** 没有任何两条牌面共享线索时，如实说明不建立牌际联系。 */
  noSharedThread:
    '这三张牌当前方向的提醒没有共同的线索可以对照，因此这里不把它们串成同一条线；可以分别回看每张牌自身的提示。',
} as const
