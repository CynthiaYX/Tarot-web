import { describe, expect, it } from 'vitest'
import {
  TAROT_CARD_DEFINITIONS,
  THREE_CARD_SPREAD,
} from '@/content/tarot'
import { resolveMeaningBlock, type QuestionCategory, type ReadingSession } from '@/domain/tarot'
import { createCompletedSession } from '@/test/component/fixtures'
import { buildLocalReadingFacts } from './local-facts'

function cardOf(cardId: string) {
  const definition = TAROT_CARD_DEFINITIONS.find((entry) => entry.id === cardId)
  if (!definition) throw new Error(`missing definition: ${cardId}`)
  return definition
}

describe('buildLocalReadingFacts', () => {
  it('空牌局或未完成的牌局不生成任何牌义', () => {
    expect(buildLocalReadingFacts(null)).toEqual([])
    const base = createCompletedSession()
    for (const phase of ['question', 'ready', 'shuffling', 'revealing', 'interpreting'] as const) {
      expect(buildLocalReadingFacts({ ...base, phase } as ReadingSession)).toEqual([])
    }
  })

  it('只投影固定牌名、方向、关键词与静态牌义，不生成综合、行动或反思文案', () => {
    const session = createCompletedSession()
    const facts = buildLocalReadingFacts(session)

    expect(facts).toHaveLength(3)
    expect(facts.map((fact) => fact.positionId)).toEqual(
      THREE_CARD_SPREAD.positions.map((position) => position.id),
    )
    for (const position of THREE_CARD_SPREAD.positions) {
      const drawn = session.drawnCards.find((card) => card.positionId === position.id)!
      const definition = cardOf(drawn.cardId)
      const meaning = resolveMeaningBlock(definition, session.question.category, drawn.orientation) ??
        definition[drawn.orientation]
      const fact = facts.find((entry) => entry.positionId === position.id)!
      expect(Object.keys(fact).sort()).toEqual([
        'cardId',
        'cardName',
        'core',
        'imbalance',
        'keywords',
        'orientation',
        'positionId',
        'positionName',
        'practice',
        'reflectionQuestion',
      ])
      expect(fact).toEqual({
        positionId: position.id,
        positionName: position.name,
        cardId: definition.id,
        cardName: definition.name,
        orientation: drawn.orientation,
        keywords: [...definition.keywords],
        core: meaning.core,
        imbalance: meaning.imbalance,
        practice: meaning.practice,
        reflectionQuestion: meaning.reflectionQuestion,
      })
      expect((fact as unknown as Record<string, unknown>).summary).toBeUndefined()
      expect((fact as unknown as Record<string, unknown>).synthesis).toBeUndefined()
      expect((fact as unknown as Record<string, unknown>).actions).toBeUndefined()
    }
  })

  it('牌面事实乱序时仍按牌阵牌位顺序输出，并保留每张牌自己的方向与牌义', () => {
    const session = createCompletedSession()
    const reversedCards = [...session.drawnCards].reverse().map((card, index) => ({
      ...card,
      orientation: index % 2 === 0 ? 'reversed' : 'upright',
    }))
    const facts = buildLocalReadingFacts({ ...session, drawnCards: reversedCards } as ReadingSession)

    expect(facts.map((fact) => fact.positionId)).toEqual(
      THREE_CARD_SPREAD.positions.map((position) => position.id),
    )
    for (const fact of facts) {
      const drawn = reversedCards.find((card) => card.positionId === fact.positionId)!
      const definition = cardOf(drawn.cardId)
      expect(fact.cardId).toBe(drawn.cardId)
      expect(fact.cardName).toBe(definition.name)
      expect(fact.orientation).toBe(drawn.orientation)
    }
  })

  it('主题牌义优先于通用牌义；通用主题使用卡面默认正逆位牌义', () => {
    const session = createCompletedSession()
    const drawn = session.drawnCards[0]!
    const definition = cardOf(drawn.cardId)
    const category: QuestionCategory = 'career'
    const themed = resolveMeaningBlock(definition, category, drawn.orientation)
    expect(themed).toBeDefined()
    expect(themed).not.toEqual(definition[drawn.orientation])

    const themedSession = {
      ...session,
      question: { ...session.question, category },
    } as ReadingSession
    const [themedFact] = buildLocalReadingFacts(themedSession)
    expect(themedFact).toMatchObject({
      core: themed!.core,
      imbalance: themed!.imbalance,
      practice: themed!.practice,
      reflectionQuestion: themed!.reflectionQuestion,
    })

    const [generalFact] = buildLocalReadingFacts({
      ...session,
      question: { ...session.question, category: 'general' },
    } as ReadingSession)
    expect(generalFact).toMatchObject({
      core: definition[drawn.orientation].core,
      imbalance: definition[drawn.orientation].imbalance,
      practice: definition[drawn.orientation].practice,
      reflectionQuestion: definition[drawn.orientation].reflectionQuestion,
    })
  })

  it('正位与逆位读取各自的固定牌义，输出关键词是副本不共享牌库引用', () => {
    const session = createCompletedSession()
    const drawn = session.drawnCards[0]!
    const definition = cardOf(drawn.cardId)
    const upright = buildLocalReadingFacts({
      ...session,
      drawnCards: [{ ...drawn, orientation: 'upright' }, ...session.drawnCards.slice(1)],
    } as ReadingSession)[0]!
    const reversed = buildLocalReadingFacts({
      ...session,
      drawnCards: [{ ...drawn, orientation: 'reversed' }, ...session.drawnCards.slice(1)],
    } as ReadingSession)[0]!

    expect(upright.core).toBe(definition.upright.core)
    expect(reversed.core).toBe(definition.reversed.core)
    expect(upright.core).not.toBe(reversed.core)
    expect(upright.keywords).toEqual(definition.keywords)
    expect(upright.keywords).not.toBe(definition.keywords)
    ;(upright.keywords as string[]).push('被测试改写')
    expect(definition.keywords).not.toContain('被测试改写')
  })
})
