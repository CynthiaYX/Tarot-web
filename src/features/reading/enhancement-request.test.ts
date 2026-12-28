import { describe, expect, it } from 'vitest'
import { createCompletedResult, createCompletedSession, createReadySession } from '@/test/component/fixtures'
import { THREE_CARD_SPREAD } from '@/content/tarot'
import type { ReadingSession } from '@/domain/tarot'
import { buildEnhancementRequest } from './enhancement-request'

describe('增强请求投影', () => {
  it('只把已完成牌局投影为规范化问题、三牌最小事实与版本', () => {
    const session = createCompletedSession()
    const built = buildEnhancementRequest(session)
    expect(built.ok).toBe(true)
    if (!built.ok) return
    const request = built.request

    expect(request.question).toEqual({
      text: session.question.text,
    })
    expect(request.spreadId).toBe(THREE_CARD_SPREAD.id)
    expect(request.spreadId).toBe(session.spreadId)
    expect(request.spreadVersion).toBe(THREE_CARD_SPREAD.version)
    expect(request.contentVersion).toBe(session.contentVersion)
    expect(request.engineVersion).toBe(session.engineVersion)
    expect(request.cards).toHaveLength(3)
    expect(request.cards.map((card) => card.positionId)).toEqual(
      THREE_CARD_SPREAD.positions.map((position) => position.id),
    )
    for (const card of request.cards) {
      const fact = session.drawnCards.find(
        (drawn) => drawn.positionId === card.positionId,
      )
      expect(fact).toBeDefined()
      expect(card.cardId).toBe(fact?.cardId)
      expect(card.orientation).toBe(fact?.orientation)
      expect(Object.keys(card).sort()).toEqual([
        'cardId',
        'orientation',
        'positionId',
      ])
    }
    expect(Object.keys(request).sort()).toEqual([
      'cards',
      'contentVersion',
      'engineVersion',
      'question',
      'spreadId',
      'spreadVersion',
    ])
    expect(Object.keys(request.question)).toEqual(['text'])
  })

  it('即便输入对象附带灵感来源，投影也与直接输入完全相同', () => {
    const session = createCompletedSession()
    const direct = buildEnhancementRequest(session)
    expect(direct.ok).toBe(true)
    for (const category of ['general', 'career', 'relationship', 'personal-growth', 'decision', 'study']) {
      const question = { ...session.question, category, exampleId: `${category}-1` }
      expect(buildEnhancementRequest({ ...session, question })).toEqual(direct)
    }
  })

  it('不把牌堆索引、发牌顺序、牌局快照、会话标识或模型/密钥参数带进请求', () => {
    const session = createCompletedSession()
    const built = buildEnhancementRequest(session)
    expect(built.ok).toBe(true)
    if (!built.ok) return
    const serialized = JSON.stringify(built.request)
    for (const forbidden of [
      'deckOrder',
      'deckIndex',
      'drawOrder',
      'cutIndex',
      'revealedPositionIds',
      'sessionId',
      'createdAt',
      'updatedAt',
      'result',
      'title',
      'keywords',
      'apiKey',
      'authorization',
      'model',
      'temperature',
    ]) {
      expect(serialized).not.toContain(forbidden)
    }
    expect(serialized).not.toContain(session.sessionId)
    // 牌 id 只出现在最小事实的牌面字段里，不携带其牌堆位置/顺序。
    expect(built.request.cards.every((card) => !('deckIndex' in card))).toBe(true)
  })

  it('问题按共享策略规范化后再交给请求', () => {
    const base = createCompletedSession()
    const session: ReadingSession = {
      ...base,
      question: {
        text: '  我该怎样\n  整理此刻的选择？  ',
      },
    }
    const built = buildEnhancementRequest(session)
    expect(built.ok).toBe(true)
    if (!built.ok) return
    expect(built.request.question.text).toBe('我该怎样 整理此刻的选择？')
  })

  it('未完成或空牌局返回 NOT_READY；completed 不要求 result 存在或为规则版', () => {
    expect(buildEnhancementRequest(null)).toEqual({
      ok: false,
      code: 'NOT_READY',
    })
    expect(buildEnhancementRequest(createReadySession())).toEqual({
      ok: false,
      code: 'NOT_READY',
    })
    const completed = createCompletedSession()
    expect(completed.result).toBeNull()
    const withoutResult = buildEnhancementRequest(completed)
    expect(withoutResult.ok).toBe(true)
    if (!withoutResult.ok) return
    expect(withoutResult.request.cards).toEqual(
      completed.drawnCards.map(({ positionId, cardId, orientation }) => ({
        positionId,
        cardId,
        orientation,
      })),
    )
    expect(withoutResult.request.question).toEqual(completed.question)

    for (const source of ['rules', 'hybrid', 'ai'] as const) {
      const withOldResult = buildEnhancementRequest({
        ...completed,
        result: { ...createCompletedResult(), source },
      })
      expect(withOldResult.ok, source).toBe(true)
      if (withOldResult.ok) expect(withOldResult.request).toEqual(withoutResult.request)
    }

    for (const phase of ['revealing', 'interpreting'] as const) {
      expect(buildEnhancementRequest({ ...completed, phase })).toEqual({
        ok: false,
        code: 'NOT_READY',
      })
    }
  })

  it('版本过期或不符的牌局不生成请求（VERSION_MISMATCH）', () => {
    const session = createCompletedSession()
    expect(
      buildEnhancementRequest({ ...session, contentVersion: 'content-old' }),
    ).toEqual({ ok: false, code: 'VERSION_MISMATCH' })
    expect(
      buildEnhancementRequest({ ...session, engineVersion: 'engine-old' }),
    ).toEqual({ ok: false, code: 'VERSION_MISMATCH' })
    expect(
      buildEnhancementRequest({ ...session, spreadId: 'other-spread' }),
    ).toEqual({ ok: false, code: 'INVALID_INPUT' })
  })

  it('安全策略拦截的问题返回 QUESTION_BLOCKED 与固定分类', () => {
    const session = createCompletedSession()
    expect(
      buildEnhancementRequest({
        ...session,
        question: { text: '我未来会成功吗？' },
      }),
    ).toEqual({
      ok: false,
      code: 'QUESTION_BLOCKED',
      category: 'future-prediction',
    })
    expect(
      buildEnhancementRequest({
        ...session,
        question: { text: '我该不该停药？' },
      }),
    ).toEqual({
      ok: false,
      code: 'QUESTION_BLOCKED',
      category: 'high-risk',
    })
  })
})
