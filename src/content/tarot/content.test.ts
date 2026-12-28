import { describe, expect, it } from 'vitest'
import { resolveMeaningBlock, type TarotCardDefinition } from '@/domain/tarot'
import {
  AVAILABLE_SPREADS,
  TAROT_CARD_DEFINITIONS,
  TAROT_CONTENT_METADATA,
  TAROT_CONTENT_VERSION,
  TAROT_DISCLAIMER,
  TAROT_READING_COPY,
  TAROT_THREAD_DEFINITIONS,
  THREE_CARD_SPREAD,
  getTarotCardDefinition,
  meaningThreadLabel,
  validateSpreadDefinition,
  validateTarotCardDefinitions,
} from './index'

describe('统一基础牌义库', () => {
  it('保留 22 张大牌和四组各 14 张小牌，并通过完整内容质量检查', () => {
    expect(TAROT_CARD_DEFINITIONS).toHaveLength(78)
    expect(validateTarotCardDefinitions(TAROT_CARD_DEFINITIONS)).toEqual([])
    expect(TAROT_CARD_DEFINITIONS.filter((card) => card.arcana === 'major')).toHaveLength(22)
    for (const suit of ['wands', 'cups', 'swords', 'pentacles']) {
      expect(TAROT_CARD_DEFINITIONS.filter(
        (card) => card.arcana === 'minor' && card.suit === suit,
      )).toHaveLength(14)
    }
    expect(TAROT_THREAD_DEFINITIONS).toHaveLength(9)
    expect(new Set(TAROT_THREAD_DEFINITIONS.map(({ id }) => id)).size).toBe(9)
  })

  it('只有 156 组按实际方向读取的独立牌义，无场景扩展或指令模板', () => {
    const cores = new Set<string>()
    for (const card of TAROT_CARD_DEFINITIONS) {
      expect(card.contentVersion).toBe(TAROT_CONTENT_VERSION)
      expect(getTarotCardDefinition(card.id)).toBe(card)
      expect(card).not.toHaveProperty('career')
      expect(card).not.toHaveProperty('domainMeanings')
      for (const orientation of ['upright', 'reversed'] as const) {
        const meaning = card[orientation]
        expect(resolveMeaningBlock(card, orientation)).toBe(meaning)
        expect(Object.keys(meaning).sort()).toEqual([
          'core', 'expressions', 'imbalance', 'tension', 'threads',
        ])
        expect(meaning.core.trim().length).toBeGreaterThan(10)
        expect(meaning.imbalance.trim().length).toBeGreaterThan(10)
        for (const thread of meaning.threads) expect(meaningThreadLabel(thread)).toMatch(/\S/u)
        cores.add(meaning.core.trim())
      }
    }
    expect(cores.size).toBe(156)
  })

  const first = TAROT_CARD_DEFINITIONS[0]!
  const second = TAROT_CARD_DEFINITIONS[1]!
  function issuePaths(card: unknown): string[] {
    const cards = [card as TarotCardDefinition, ...TAROT_CARD_DEFINITIONS.slice(1)]
    return validateTarotCardDefinitions(cards).map((issue) => issue.path)
  }

  it('拒绝缺方向、旧版、旧主题字段及重复 ID', () => {
    expect(issuePaths({
      ...first, reversed: undefined, id: second.id, contentVersion: 'tarot-content-v0.3',
      career: {}, domainMeanings: [],
    })).toEqual(expect.arrayContaining([
      'cards[0].reversed', 'cards[0].contentVersion', 'cards[1].id',
      'cards[0].career', 'cards[0].domainMeanings',
    ]))
  })

  it.each([
    [{ core: '  ' }, 'core'],
    [{ imbalance: 'TODO 待补充' }, 'imbalance'],
    [{ tension: '可以考虑：记录一个与建议牌位相关的具体观察。' }, 'tension'],
    [{ tension: ' ' }, 'tension'],
    [{ practice: '事先写好的练习' }, 'practice'],
    [{ reflectionQuestion: '事先写好的反思问题？' }, 'reflectionQuestion'],
    [{ expressions: ['表现一'] }, 'expressions'],
    [{ expressions: ['甲', '乙', '丙', '丁'] }, 'expressions'],
    [{ expressions: ['表现一', '  '] }, 'expressions[1]'],
    [{ expressions: ['表现一', 'TBD'] }, 'expressions[1]'],
    [{ expressions: ['表现一', ' 表现一 '] }, 'expressions[1]'],
    [{ threads: [] }, 'threads'],
    [{ threads: ['clarity', 'rest', 'courage', 'boundary'] }, 'threads'],
    [{ threads: ['事业'] }, 'threads[0]'],
    [{ threads: ['clarity', 'clarity'] }, 'threads[1]'],
  ] as const)('拒绝无效的牌义内容 %o', (patch, field) => {
    expect(issuePaths({ ...first, upright: { ...first.upright, ...patch } }))
      .toContain(`cards[0].upright.${field}`)
  })

  it('检测正逆位或跨牌复制的文案，忽略首尾空白', () => {
    expect(issuePaths({ ...first, reversed: first.upright })).toContain('cards[0].reversed.core')
    expect(issuePaths({ ...first, reversed: { ...first.reversed, core: `  ${second.upright.core}\n` } }))
      .toContain('cards[1].upright.core')
  })
})

describe('牌库元数据与牌阵', () => {
  it('更新内容与结构版本，保留编辑稿声明和统一结果标题', () => {
    expect(TAROT_CONTENT_METADATA.schemaVersion).toBe('tarot-schema-v2')
    expect(TAROT_CONTENT_METADATA.contentVersion).toBe('tarot-content-v0.4')
    expect(TAROT_CONTENT_METADATA.status).toBe('editorial-draft')
    expect(TAROT_READING_COPY.title).toBe('命运的低语')
    expect(TAROT_DISCLAIMER).toContain('自我探索')
    expect(TAROT_DISCLAIMER).toContain('不能替代')
  })

  it('仍只注册原有的横向三牌阵', () => {
    expect(AVAILABLE_SPREADS).toEqual([THREE_CARD_SPREAD])
    expect(validateSpreadDefinition(THREE_CARD_SPREAD)).toEqual([])
    const order = ['situation', 'obstacle', 'advice']
    expect(THREE_CARD_SPREAD.positions.map((position) => position.id)).toEqual(order)
    expect(THREE_CARD_SPREAD.revealOrder).toEqual(order)
    expect(THREE_CARD_SPREAD.cardCount).toBe(3)
    expect(THREE_CARD_SPREAD.layout).toBe('horizontal')
  })
})
