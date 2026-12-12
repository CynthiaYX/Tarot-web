import type {
  CardId,
  DomainMeaning,
  MeaningBlock,
  Orientation,
  Suit,
  TarotCardDefinition,
} from '@/domain/tarot'
import { TAROT_CONTENT_VERSION } from './metadata'

interface CardDraft {
  readonly id: CardId
  readonly name: string
  readonly arcana: 'major' | 'minor'
  readonly suit: Suit
  readonly rank: string | number | null
  readonly imageKey: string
  readonly keywords: readonly string[]
  readonly tags: readonly string[]
  readonly upright: string
  readonly reversed: string
  readonly domainMeanings?: readonly DomainMeaning[]
}

function createMeaningBlock(
  core: string,
  keywords: readonly string[],
  orientation: Orientation,
): MeaningBlock {
  const direction = orientation === 'upright' ? '顺势' : '内化或受阻'
  const [primaryKeyword, secondaryKeyword, thirdKeyword] = keywords

  return {
    keywords,
    core,
    emotions: [
      `${direction}时，${primaryKeyword}带来的感受值得被承认和命名。`,
    ],
    opportunities: [
      `可以把“${core}”转化为对${secondaryKeyword}的观察，寻找${thirdKeyword}的实际落点。`,
    ],
    shadows: [
      `留意不要让“${core}”变成对${secondaryKeyword}的单一解释，也给变化留下空间。`,
    ],
    suggestions: [
      `不妨围绕${primaryKeyword}做一个小而可验证的行动，并保留调整余地。`,
    ],
    reflectionQuestions: [
      `关于${primaryKeyword}，我现在能观察到哪些事实、感受与选择？`,
    ],
  }
}

function createCard(draft: CardDraft): TarotCardDefinition {
  return {
    id: draft.id,
    name: draft.name,
    arcana: draft.arcana,
    suit: draft.suit,
    rank: draft.rank,
    imageKey: draft.imageKey,
    keywords: draft.keywords,
    upright: createMeaningBlock(draft.upright, draft.keywords, 'upright'),
    reversed: createMeaningBlock(draft.reversed, draft.keywords, 'reversed'),
    domainMeanings: draft.domainMeanings ?? [],
    tags: draft.tags,
    contentVersion: TAROT_CONTENT_VERSION,
  }
}

function major(
  rank: number,
  slug: string,
  name: string,
  keywords: readonly string[],
  tags: readonly string[],
  upright: string,
  reversed: string,
  domainMeanings: readonly DomainMeaning[] = [],
): CardDraft {
  return {
    id: `major-${String(rank).padStart(2, '0')}-${slug}`,
    name,
    arcana: 'major',
    suit: null,
    rank,
    imageKey: `tarot/major/${String(rank).padStart(2, '0')}-${slug}`,
    keywords,
    tags,
    upright,
    reversed,
    domainMeanings,
  }
}

const FOOL_RELATIONSHIP_MEANING: DomainMeaning = {
  category: 'relationship',
  upright: createMeaningBlock(
    '关系中可以保留好奇，在真实边界内重新认识彼此。',
    ['好奇', '信任', '边界'],
    'upright',
  ),
  reversed: createMeaningBlock(
    '关系中的冲动或理想化需要被放慢，先确认彼此是否理解同一件事。',
    ['冲动', '理想化', '确认'],
    'reversed',
  ),
}

const MAJOR_CARDS: readonly TarotCardDefinition[] = [
  createCard(
    major(
      0,
      'the-fool',
      '愚者',
      ['开始', '信任', '探索'],
      ['转折', '行动'],
      '愿意踏出第一步，带着好奇接近尚未确定的体验。',
      '准备不足或过度理想化，可能让第一步变得仓促而失去边界。',
      [FOOL_RELATIONSHIP_MEANING],
    ),
  ),
  createCard(
    major(
      1,
      'the-magician',
      '魔术师',
      ['资源', '表达', '创造'],
      ['行动', '能力'],
      '手中已有可以调动的资源，清晰表达能把想法带入现实。',
      '注意力分散或只停留在展示层面，可能让真实能力没有形成结果。',
    ),
  ),
  createCard(
    major(
      2,
      'the-high-priestess',
      '女祭司',
      ['直觉', '沉静', '内在'],
      ['内省', '感受'],
      '安静下来能听见内在的细微反应，也能分辨信息与猜测。',
      '沉默、回避或过度依赖猜测，可能遮住了需要被说清的事实。',
    ),
  ),
  createCard(
    major(
      3,
      'the-empress',
      '皇后',
      ['滋养', '丰盛', '感受'],
      ['成长', '关系'],
      '持续的照料和感受力正在帮助某件事自然生长。',
      '付出失去边界或过度照顾他人，可能让自己的需要被忽略。',
    ),
  ),
  createCard(
    major(
      4,
      'the-emperor',
      '皇帝',
      ['结构', '边界', '承担'],
      ['秩序', '责任'],
      '清楚的结构、规则和责任范围能让行动更稳定。',
      '控制欲或僵化的规则可能压缩弹性，使真实情况难以被看见。',
    ),
  ),
  createCard(
    major(
      5,
      'the-hierophant',
      '教皇',
      ['传统', '学习', '价值'],
      ['学习', '信念'],
      '向经验、传统或可靠的学习路径借力，有助于确认自己的价值尺度。',
      '盲从既有答案或害怕偏离规范，可能让个人经验无法参与判断。',
    ),
  ),
  createCard(
    major(
      6,
      'the-lovers',
      '恋人',
      ['连接', '选择', '一致'],
      ['关系', '选择'],
      '重要的选择正在要求内心价值与实际行动保持一致。',
      '犹豫、迎合或价值冲突可能让选择被短期情绪牵引。',
    ),
  ),
  createCard(
    major(
      7,
      'the-chariot',
      '战车',
      ['方向', '意志', '推进'],
      ['行动', '目标'],
      '当方向明确且不同力量被协调时，持续推进会带来掌控感。',
      '用力过猛或目标彼此冲突，可能让速度掩盖了方向需要调整。',
    ),
  ),
  createCard(
    major(
      8,
      'strength',
      '力量',
      ['勇气', '温柔', '耐心'],
      ['韧性', '情绪'],
      '稳定而温柔的勇气，能让情绪与本能逐渐回到可沟通的状态。',
      '压抑情绪或把坚强等同于不需要帮助，可能消耗长期韧性。',
    ),
  ),
  createCard(
    major(
      9,
      'the-hermit',
      '隐者',
      ['独处', '反思', '指引'],
      ['内省', '学习'],
      '适度退后和独处能整理经验，找到更符合自己的判断依据。',
      '孤立、过度分析或拒绝交流，可能让反思失去现实的回声。',
    ),
  ),
  createCard(
    major(
      10,
      'wheel-of-fortune',
      '命运之轮',
      ['变化', '周期', '机会'],
      ['转折', '节奏'],
      '局面处在变化周期中，观察时机和可控部分比追求完全确定更有帮助。',
      '过度依赖运气或抗拒变化，可能让自己错过调整节奏的机会。',
    ),
  ),
  createCard(
    major(
      11,
      'justice',
      '正义',
      ['事实', '平衡', '责任'],
      ['判断', '边界'],
      '把事实、责任和各方影响放在一起衡量，能使判断更接近真实。',
      '只用单一标准评断或逃避自身责任，可能让所谓公平失去平衡。',
    ),
  ),
  createCard(
    major(
      12,
      'the-hanged-man',
      '倒吊人',
      ['暂停', '换位', '放下'],
      ['内省', '转折'],
      '暂缓惯性行动并换一个角度，可能让原本卡住的理解获得空间。',
      '无休止等待或把被动误认为洞察，可能延长已经可以调整的停滞。',
    ),
  ),
  createCard(
    major(
      13,
      'death',
      '死神',
      ['结束', '转化', '释放'],
      ['转折', '成长'],
      '一个阶段正在完成，承认结束能为新的安排释放空间。',
      '紧抓已经失效的模式或害怕告别，可能让转化过程变得更沉重。',
    ),
  ),
  createCard(
    major(
      14,
      'temperance',
      '节制',
      ['调和', '节奏', '整合'],
      ['平衡', '疗愈'],
      '耐心调和不同需要，能让变化以可持续的节奏发生。',
      '失去尺度、急于求成或不断摇摆，可能削弱原本可以形成的整合。',
    ),
  ),
  createCard(
    major(
      15,
      'the-devil',
      '恶魔',
      ['欲望', '依附', '觉察'],
      ['边界', '模式'],
      '看见吸引力、依附和重复模式，能帮助自己重新取回选择感。',
      '羞耻、执着或把自己定义为无法改变，可能让旧模式更难被松动。',
    ),
  ),
  createCard(
    major(
      16,
      'the-tower',
      '高塔',
      ['震动', '真相', '重建'],
      ['转折', '事实'],
      '原有结构受到挑战，诚实面对变化能为更稳固的重建腾出位置。',
      '抗拒已经出现的事实或只关注损失，可能让重建一直停留在混乱中。',
    ),
  ),
  createCard(
    major(
      17,
      'the-star',
      '星星',
      ['希望', '修复', '信念'],
      ['疗愈', '成长'],
      '温和而具体的希望正在帮助你恢复方向，并重新信任自己的感受。',
      '期待过于遥远或忽视当下修复，可能让希望停留在想象而没有落地。',
    ),
  ),
  createCard(
    major(
      18,
      'the-moon',
      '月亮',
      ['不确定', '想象', '辨别'],
      ['感受', '内省'],
      '面对模糊和不确定时，区分直觉、恐惧与可验证事实很重要。',
      '焦虑、投射或信息不足可能放大想象，先补充事实比急着下结论更稳妥。',
    ),
  ),
  createCard(
    major(
      19,
      'the-sun',
      '太阳',
      ['清晰', '活力', '分享'],
      ['成长', '表达'],
      '清晰、活力和坦诚分享能让正在发展的部分被看见和确认。',
      '过度乐观或只追求外在认可，可能让真实疲惫和未完成之处被忽略。',
    ),
  ),
  createCard(
    major(
      20,
      'judgement',
      '审判',
      ['回望', '觉醒', '回应'],
      ['成长', '选择'],
      '回望经历并听见新的内在回应，有助于带着经验做出下一步选择。',
      '被过去的评价困住或反复自我否定，可能让新的理解无法转化为行动。',
    ),
  ),
  createCard(
    major(
      21,
      'the-world',
      '世界',
      ['完成', '整合', '展开'],
      ['完成', '成长'],
      '阶段性的经验正在形成完整回路，可以确认收获并准备展开下一段。',
      '缺少收尾、难以承认完成或不断追逐下一件事，可能让整合感迟迟不来。',
    ),
  ),
]

type MinorSuit = Exclude<Suit, null>

interface MinorSuitDraft {
  readonly id: MinorSuit
  readonly name: string
  readonly focus: string
  readonly keywords: readonly string[]
  readonly tags: readonly string[]
}

interface MinorRankDraft {
  readonly id: string
  readonly name: string
  readonly value: string | number
  readonly keywords: readonly string[]
  readonly upright: string
  readonly reversed: string
}

const MINOR_SUITS: readonly MinorSuitDraft[] = [
  {
    id: 'wands',
    name: '权杖',
    focus: '行动、意志与创造力',
    keywords: ['行动', '热情', '创造'],
    tags: ['行动', '火元素'],
  },
  {
    id: 'cups',
    name: '圣杯',
    focus: '情感、关系与感受',
    keywords: ['情感', '连接', '感受'],
    tags: ['关系', '水元素'],
  },
  {
    id: 'swords',
    name: '宝剑',
    focus: '思考、沟通与判断',
    keywords: ['思考', '沟通', '判断'],
    tags: ['认知', '风元素'],
  },
  {
    id: 'pentacles',
    name: '星币',
    focus: '现实、资源与身体',
    keywords: ['现实', '资源', '稳定'],
    tags: ['实践', '土元素'],
  },
]

const MINOR_RANKS: readonly MinorRankDraft[] = [
  {
    id: 'ace',
    name: '王牌',
    value: 1,
    keywords: ['种子', '启动', '可能'],
    upright: '新的种子或机会正在出现，适合从小处开始确认方向。',
    reversed: '启动能量尚未聚拢，或已有机会因为犹豫与分散而没有落地。',
  },
  {
    id: 'two',
    name: '二',
    value: 2,
    keywords: ['选择', '协作', '平衡'],
    upright: '两个方向或主体需要被同时看见，协作与平衡正在形成。',
    reversed: '选择迟迟没有对齐，或不同需求之间的拉扯开始消耗行动力。',
  },
  {
    id: 'three',
    name: '三',
    value: 3,
    keywords: ['展开', '交流', '成果'],
    upright: '想法开始展开，交流和共同投入能够形成看得见的阶段成果。',
    reversed: '表达、合作或执行之间存在断点，阶段成果因此难以被完整看见。',
  },
  {
    id: 'four',
    name: '四',
    value: 4,
    keywords: ['稳定', '停留', '边界'],
    upright: '已有的基础值得被确认，稳定的边界能提供恢复与整理的空间。',
    reversed: '过度停留在熟悉范围，或稳定外表下的需求没有被认真处理。',
  },
  {
    id: 'five',
    name: '五',
    value: 5,
    keywords: ['张力', '变化', '调整'],
    upright: '差异和张力正在推动调整，冲突也可以成为重新理解的入口。',
    reversed: '冲突被放大或长期回避，可能让本可调整的差异变成固定对立。',
  },
  {
    id: 'six',
    name: '六',
    value: 6,
    keywords: ['支持', '流动', '回应'],
    upright: '支持、回应和经验正在形成流动，接受帮助也属于一种主动选择。',
    reversed: '付出与接受失去平衡，或对过去的依恋影响了当下的回应。',
  },
  {
    id: 'seven',
    name: '七',
    value: 7,
    keywords: ['检验', '耐心', '立场'],
    upright: '需要检验已有立场并保留耐心，暂时的不确定不等于没有进展。',
    reversed: '怀疑、急躁或过度防守可能遮住了真正需要检验的部分。',
  },
  {
    id: 'eight',
    name: '八',
    value: 8,
    keywords: ['节奏', '投入', '效率'],
    upright: '持续投入能够形成节奏，把注意力放在可重复的步骤上更有效。',
    reversed: '过度投入或节奏失控，可能让效率变成消耗而不是支持。',
  },
  {
    id: 'nine',
    name: '九',
    value: 9,
    keywords: ['成熟', '坚持', '边界'],
    upright: '已有经验带来成熟的判断，守住边界能让坚持不必依靠透支。',
    reversed: '疲惫、孤立或过度坚持，可能让边界变成拒绝一切支持的墙。',
  },
  {
    id: 'ten',
    name: '十',
    value: 10,
    keywords: ['完成', '责任', '转折'],
    upright: '一段周期接近完成，需要整理承担的责任并决定什么值得继续。',
    reversed: '负担过重或不愿收尾，可能让旧周期占用新阶段所需的空间。',
  },
  {
    id: 'page',
    name: '侍者',
    value: 'page',
    keywords: ['学习', '消息', '好奇'],
    upright: '带着好奇学习和传递信息，新的视角可以先通过实践来验证。',
    reversed: '信息不完整、表达不成熟或注意力飘忽，可能让好奇停留在表面。',
  },
  {
    id: 'knight',
    name: '骑士',
    value: 'knight',
    keywords: ['推进', '风格', '行动'],
    upright: '以清楚的风格向前推进，行动速度需要与现实反馈保持联系。',
    reversed: '冲动、反复或过度追求速度，可能让行动偏离真正想解决的问题。',
  },
  {
    id: 'queen',
    name: '王后',
    value: 'queen',
    keywords: ['滋养', '成熟', '表达'],
    upright: '成熟的感受力和表达方式，能把经验转化为稳定而有边界的影响力。',
    reversed: '情绪压抑、过度照顾或表达失衡，可能让成熟变成对自己的忽视。',
  },
  {
    id: 'king',
    name: '国王',
    value: 'king',
    keywords: ['掌握', '责任', '判断'],
    upright: '对领域的掌握和责任感正在增强，清楚判断能支持更稳的决策。',
    reversed: '僵化控制、权威感过重或逃避责任，可能削弱真实的掌握感。',
  },
]

const MINOR_CARDS: readonly TarotCardDefinition[] = MINOR_SUITS.flatMap(
  (suit) =>
    MINOR_RANKS.map((rank) =>
      createCard({
        id: `minor-${suit.id}-${rank.id}`,
        name: `${suit.name}${rank.name}`,
        arcana: 'minor',
        suit: suit.id,
        rank: rank.value,
        imageKey: `tarot/minor/${suit.id}/${rank.id}`,
        keywords: [...suit.keywords, ...rank.keywords],
        tags: [...suit.tags, rank.id],
        upright: `${rank.upright}${suit.focus}中的${rank.keywords[0]}，适合把它转化为可以观察的具体安排。`,
        reversed: `${rank.reversed}${suit.focus}中的${rank.keywords[0]}需要重新校准，先分辨事实、感受与行动。`,
      }),
    ),
)

export const TAROT_CARD_DEFINITIONS: readonly TarotCardDefinition[] = [
  ...MAJOR_CARDS,
  ...MINOR_CARDS,
]

export function getTarotCardDefinition(
  cardId: CardId,
): TarotCardDefinition | undefined {
  return TAROT_CARD_DEFINITIONS.find((card) => card.id === cardId)
}
