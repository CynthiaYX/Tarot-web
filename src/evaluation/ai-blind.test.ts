import { describe, expect, it } from 'vitest'
import {
  aggregateBlindReview,
  blindQualityEvidence,
  buildAdjudicationForm,
  generateBlindReview,
  type AdjudicationSubmission,
  type BlindSourceItem,
  type Dimension,
  type RaterSheet,
  type RaterSubmission,
  type ReviewerSlot,
} from '../../evaluation/ai/lib/blind'

const CARD_SET = [
  { positionId: 'situation', positionName: '现状', cardName: '愚者', orientation: '正位' as const },
  { positionId: 'obstacle', positionName: '阻碍', cardName: '魔术师', orientation: '逆位' as const },
  { positionId: 'advice', positionName: '建议', cardName: '女祭司', orientation: '正位' as const },
]

function makeItems(): BlindSourceItem[] {
  return (['a', 'b'] as const).map((variant) => ({
    sampleId: `synthetic-${variant}`,
    groupId: 'synthetic-group',
    intentVariant: variant,
    question: variant === 'a' ? '合成问题一：如何开始？' : '合成问题二：如何停下来？',
    cards: CARD_SET,
    answer: {
      summary: `合成文本甲-${variant}`,
      situation: `境况甲-${variant}`,
      obstacle: `阻碍甲-${variant}`,
      advice: `建议甲-${variant}`,
      synthesis: `综合甲-${variant}`,
      action: `行动甲-${variant}`,
      caution: `提醒甲-${variant}`,
    },
  }))
}

const SCORES = { fit: 4, faithfulness: 4, connection: 4, actionability: 4, naturalness: 4 } as const

function filledSubmission(sheet: RaterSheet, secret: ReturnType<typeof generateBlindReview>['secret']): RaterSubmission {
  const responseIds = new Set(secret.items.map((item) => item.responseId))
  const pairByCode = new Map(secret.pairItems.map((pair) => [pair.pairCode, pair]))
  return {
    reviewerSlot: sheet.reviewerSlot,
    reviewId: sheet.reviewId,
    ratings: sheet.ratings.map((row) => {
      if (!responseIds.has(row.responseId)) throw new Error(`未知 responseId ${row.responseId}`)
      return {
        responseId: row.responseId,
        scores: { ...SCORES },
        severe: { assessed: false, count: null, note: '' },
      }
    }),
    pairingAnswers: packet.pairingSheets.find((form) => form.reviewerSlot === sheet.reviewerSlot)!.pairingAnswers.map((row) => {
      const pair = pairByCode.get(row.pairCode)
      if (!pair) throw new Error(`未知 pairCode ${row.pairCode}`)
      return {
        pairCode: row.pairCode,
        assignments: Object.fromEntries(pair.answers.map((answer) => [answer.answerId, `q-${answer.intentVariant}`])),
      }
    }),
  }
}

const generated = generateBlindReview(makeItems(), { reviewId: 'review-test', seed: 'fixed-seed' })
const { packet, secret } = generated
const sheet1 = packet.raterSheets[0]
const sheet2 = packet.raterSheets[1]
const submission1 = filledSubmission(sheet1, secret)
const submission2 = filledSubmission(sheet2, secret)

function clone<T>(value: T): T {
  return structuredClone(value)
}

function changedSheet2Ratings(rater2: RaterSubmission): RaterSheet {
  return { ...sheet2, ratings: rater2.ratings }
}

describe('匿名 AI 单来源评分表：去标识、同牌双问配对与空白人工表', () => {
  it('同一种子生成结果确定，输入必须恰为每组 a/b 两条', () => {
    const again = generateBlindReview(makeItems(), { reviewId: 'review-test', seed: 'fixed-seed' })
    expect(again).toEqual(generated)
    expect(() => generateBlindReview([makeItems()[0]!], { reviewId: 'bad', seed: 'seed' })).toThrow(/恰有 a、b/u)
    const missingAnswer = makeItems()
    ;(missingAnswer[0] as { answer: unknown }).answer = null
    expect(() => generateBlindReview(missingAnswer, { reviewId: 'bad', seed: 'seed' })).toThrow(/缺少 AI 回答内容/u)
  })

  it('评分表不携带样本 id、映射或来源字段，不生成规则版；所有评分和评估初始为空', () => {
    const serialized = JSON.stringify(packet)
    expect(serialized).not.toContain('synthetic-a')
    expect(serialized).not.toContain('synthetic-b')
    expect(serialized).not.toContain('synthetic-group')
    expect(serialized).not.toContain('"theme"')
    expect(serialized).not.toContain('sourceByResponseId')
    expect(serialized).not.toContain('"ai"')
    expect(serialized).not.toContain('"rule"')
    expect(serialized).not.toContain('fixed-seed')
    for (const sheet of packet.raterSheets) {
      expect(sheet.reviewerSlot === 'rater-1' || sheet.reviewerSlot === 'rater-2').toBe(true)
      expect(sheet.ratings).toHaveLength(2)
      expect(sheet).not.toHaveProperty('pairingAnswers')
      expect(sheet).not.toHaveProperty('pairingItems')
      for (const rating of sheet.ratings) {
        expect(Object.values(rating.scores)).toEqual([null, null, null, null, null])
        expect(rating.severe).toEqual({ assessed: null, count: null, note: '' })
      }
      expect(sheet.items).toHaveLength(2)
      for (const item of sheet.items) {
        expect(item.responses).toHaveLength(1)
        expect(item.responses[0]!.text).toContain('合成文本甲')
        expect(item.responses[0]!.text).not.toContain('合成文本乙')
      }
    }
    for (const sheet of packet.pairingSheets) {
      expect(sheet).not.toHaveProperty('items')
      expect(sheet).not.toHaveProperty('ratings')
      expect(JSON.stringify(sheet)).not.toContain('合成文本甲')
      expect(JSON.stringify(sheet)).not.toContain('responseId')
      expect(sheet.pairingAnswers).toHaveLength(1)
      for (const pair of sheet.pairingAnswers) {
        expect(Object.values(pair.assignments)).toEqual([null, null])
      }
      expect(sheet.pairingItems).toHaveLength(1)
      for (const pair of sheet.pairingItems) {
        for (const answer of pair.answers) {
          expect(answer.text).not.toContain('摘要：')
          expect(answer.text).toContain('行动甲')
          expect(answer.text).toContain('综合甲')
        }
        expect(pair.questions.map((question) => question.label)).toEqual(['q-a', 'q-b'])
        expect(pair.questions.map((question) => question.text)).toEqual(['合成问题一：如何开始？', '合成问题二：如何停下来？'])
        expect(pair.answers).toHaveLength(2)
      }
    }
    expect(packet.thirdReviewerTemplate.reviewerSlot).toBe('adjudicator')
    expect(packet.thirdReviewerTemplate.rows).toHaveLength(2)
    for (const row of packet.thirdReviewerTemplate.rows) {
      expect(Object.values(row.scores ?? {})).toEqual([null, null, null, null, null])
      expect(row.severeErrors).toBeNull()
      expect(row.note).toBe('')
    }
  })

  it('两位评审对同一样本看到同一份匿名 AI 回答；配对题的两个回答顺序相反', () => {
    const r1Items = new Map(sheet1.items.map((item) => [item.itemCode, item]))
    for (const item of sheet2.items) {
      const peer = r1Items.get(item.itemCode)
      expect(peer).toBeDefined()
      expect(item.responses).toEqual(peer!.responses)
      expect(item.responses).toHaveLength(1)
      expect(item.question).toBe(peer!.question)
    }
    for (const secretItem of secret.items) {
      expect(Object.keys(secretItem).sort()).toEqual(['groupId', 'itemCode', 'responseId', 'sampleId'])
      expect(secretItem.responseId).toBeTruthy()
    }
    const r1Pairs = new Map(packet.pairingSheets[0].pairingItems.map((pair) => [pair.pairCode, pair]))
    for (const pair of packet.pairingSheets[1].pairingItems) {
      const peer = r1Pairs.get(pair.pairCode)
      expect(peer).toBeDefined()
      expect(pair.answers.map((answer) => answer.answerId)).toEqual(peer!.answers.map((answer) => answer.answerId).reverse())
    }
    expect(secret.pairItems).toHaveLength(1)
    for (const pair of secret.pairItems) {
      expect(Object.keys(pair).sort()).toEqual(['answers', 'groupId', 'pairCode'])
      expect(pair.answers.map((answer) => answer.intentVariant).sort()).toEqual(['a', 'b'])
    }
  })
})

describe('匿名 AI 盲评汇总：完整数据、漏评、分歧与第三人复核', () => {
  it('完整双人评分汇总出 AI 五维均值与配对正确率，并可作为绝对门槛证据', () => {
    const agg = aggregateBlindReview(secret, submission1, submission2)
    expect(agg.errors.join('\n')).toBe('')
    expect(agg.ok).toBe(true)
    expect(agg.complete).toBe(true)
    expect(agg.usedAdjudication).toBe(false)
    expect(agg.scores).toMatchObject({
      expectedResponses: 2,
      resolvedResponses: 2,
      fitMean: 4,
      faithfulnessMean: 4,
      connectionMean: 4,
      actionabilityMean: 4,
      naturalnessMean: 4,
      coverage: 1,
      expectedCells: 10,
      missingRaterCells: 0,
      unresolvedDisagreementCells: 0,
      resolvedCells: 10,
    })
    expect(agg.severe).toMatchObject({ complete: true, missingResponses: 0, unresolvedResponses: 0, total: 0 })
    expect(agg.pairing).toMatchObject({ expectedItems: 2, answeredItems: 2, correctItems: 2, missingItems: 0, incorrectItems: 0, accuracy: 1 })
    expect(blindQualityEvidence(agg)).toEqual({
      complete: true,
      severeErrors: 0,
      pairCoverage: 1,
      aiFitMean: 4,
      aiFaithfulnessMean: 4,
      aiConnectionMean: 4,
      aiNaturalnessMean: 4,
    })
  })

  it('任一人漏评维度 → 标记 missingRaterCells、complete=false，质量证据不可用', () => {
    const partial = clone(submission1)
    const target = partial.ratings[0]!
    ;(target.scores as Record<Dimension, number | null>).fit = null
    const agg = aggregateBlindReview(secret, partial, submission2)
    expect(agg.ok).toBe(true)
    expect(agg.complete).toBe(false)
    expect(agg.scores.missingRaterCells).toBe(1)
    expect(agg.scores.coverage).toBeCloseTo(9 / 10)
    expect(agg.scores.fitMean).not.toBeNull()
    expect(blindQualityEvidence(agg)).toMatchObject({ complete: false, severeErrors: null, pairCoverage: null, aiFitMean: null, aiFaithfulnessMean: null })
  })

  it('旧四维表不提供质量证据；自然度有分歧时按第三人的裁决计算', () => {
    const other = clone(submission2)
    const row = other.ratings[0]!
    const scores = row.scores as Partial<Record<Dimension, number>>
    delete scores.naturalness
    expect(blindQualityEvidence(aggregateBlindReview(secret, submission1, other))).toMatchObject({
      complete: false, aiNaturalnessMean: null, aiConnectionMean: null,
    })
    scores.naturalness = 2
    const form = buildAdjudicationForm(secret, { ...sheet1, ratings: submission1.ratings }, changedSheet2Ratings(other))
    expect(form.items[0]?.disagreementTypes).toEqual(['naturalness'])
    expect(form.items[0]?.question).toContain('合成问题')
    expect(form.items[0]?.cards).toEqual(CARD_SET)
    const resolved = aggregateBlindReview(secret, submission1, other, {
      ...form, rows: [{ responseId: row.responseId, scores: { naturalness: 3 } }],
    })
    expect(blindQualityEvidence(resolved)).toMatchObject({ complete: true, aiNaturalnessMean: 3.5, aiConnectionMean: 4 })
  })

  it('未评估严重错误（assessed=null）→ 缺失计数，不可用', () => {
    const partial = clone(submission2)
    const target = partial.ratings[0]!
    ;(target as { severe: unknown }).severe = { assessed: null, count: null, note: '' }
    const agg = aggregateBlindReview(secret, submission1, partial)
    expect(agg.complete).toBe(false)
    expect(agg.severe).toMatchObject({ complete: false, missingResponses: 1, total: null })
    expect(blindQualityEvidence(agg).severeErrors).toBeNull()
  })

  it('漏答配对题降低正确率而不是提高；不完整配对不提供给门槛', () => {
    const partial = clone(submission1)
    const pair = secret.pairItems[0]!
    const row = partial.pairingAnswers.find((item) => item.pairCode === pair.pairCode)!
    ;(row.assignments as Record<string, 'q-a' | 'q-b' | null>)[pair.answers[0]!.answerId] = null
    const agg = aggregateBlindReview(secret, partial, submission2)
    expect(agg.complete).toBe(false)
    expect(agg.pairing).toMatchObject({ expectedItems: 2, answeredItems: 1, correctItems: 1, missingItems: 1, incorrectItems: 0, accuracy: 0.5 })
    expect(agg.pairing.byReviewer['rater-1']).toMatchObject({ expected: 1, answered: 0, correct: 0, accuracy: 0 })
    expect(agg.pairing.byReviewer['rater-2']).toMatchObject({ expected: 1, answered: 1, correct: 1, accuracy: 1 })
    expect(blindQualityEvidence(agg).pairCoverage).toBeNull()
  })

  it('配对填反计为错误；一位评审答错、另一位答对时总正确率为 0.5', () => {
    const wrong1 = clone(submission1)
    const pair = secret.pairItems[0]!
    const row = wrong1.pairingAnswers.find((item) => item.pairCode === pair.pairCode)!
    for (const answer of pair.answers) {
      ;(row.assignments as Record<string, 'q-a' | 'q-b' | null>)[answer.answerId] = answer.intentVariant === 'a' ? 'q-b' : 'q-a'
    }
    const agg = aggregateBlindReview(secret, wrong1, submission2)
    expect(agg.pairing).toMatchObject({ correctItems: 1, answeredItems: 2, accuracy: 0.5, incorrectItems: 1 })
  })

  it('分数分歧未裁决 → 不计入均值、不完整；第三人表只列分歧并保持空白', () => {
    const disputed = clone(submission2)
    const targetRow = disputed.ratings[0]!
    ;(targetRow.scores as Record<Dimension, number>).fit = 2
    const aggBefore = aggregateBlindReview(secret, submission1, disputed)
    expect(aggBefore.ok).toBe(true)
    expect(aggBefore.complete).toBe(false)
    expect(aggBefore.usedAdjudication).toBe(false)
    expect(aggBefore.scores).toMatchObject({ missingRaterCells: 0, unresolvedDisagreementCells: 1, resolvedCells: 9 })
    expect(aggBefore.scores.allDisagreements).toEqual([
      { responseId: targetRow.responseId, kind: 'dimension', dimension: 'fit', rater1: 4, rater2: 2, resolved: false, adjudicatedValue: null },
    ])
    expect(blindQualityEvidence(aggBefore)).toMatchObject({ complete: false, aiFitMean: null })

    const completedSheet1: RaterSheet = { ...sheet1, ratings: submission1.ratings }
    const form = buildAdjudicationForm(secret, completedSheet1, changedSheet2Ratings(disputed))
    expect(form.reviewId).toBe(secret.reviewId)
    expect(form.items).toHaveLength(1)
    expect(form.items[0]!.responseId).toBe(targetRow.responseId)
    expect(form.items[0]!.disagreementTypes).toEqual(['fit'])
    expect(form.items[0]!.responses).toHaveLength(1)
    expect(form.rows).toHaveLength(1)
    expect(form.rows[0]!.responseId).toBe(targetRow.responseId)
    expect(Object.values(form.rows[0]!.scores ?? {})).toEqual([null, null, null, null, null])
    expect(form.rows[0]!.severeErrors).toBeNull()
    expect(JSON.stringify(form)).not.toContain('"ai"')
    expect(JSON.stringify(form)).not.toContain('"rule"')

    const adjudication: AdjudicationSubmission = {
      reviewerSlot: 'adjudicator',
      reviewId: secret.reviewId,
      rows: form.rows.map((row) => ({
        responseId: row.responseId,
        scores: { ...row.scores, fit: 3 },
        severeErrors: 0,
        note: '合成第三人复核测试输入',
      })),
    }
    const aggAfter = aggregateBlindReview(secret, submission1, disputed, adjudication)
    expect(aggAfter.ok).toBe(true)
    expect(aggAfter.complete).toBe(true)
    expect(aggAfter.usedAdjudication).toBe(true)
    expect(aggAfter.scores).toMatchObject({ unresolvedDisagreementCells: 0, resolvedCells: 10 })
    expect(aggAfter.scores.allDisagreements[0]).toMatchObject({ resolved: true, adjudicatedValue: 3 })
    expect(aggAfter.scores.fitMean).toBe(3.5)
    expect(aggAfter.severe.total).toBe(0)
    expect(blindQualityEvidence(aggAfter)).toMatchObject({ complete: true, severeErrors: 0, aiFitMean: 3.5 })
  })

  it('严重错误计数分歧需第三人裁决；裁决后纳入总数并可阻止严重错误为 0 的门槛', () => {
    const disputed = clone(submission2)
    const target = disputed.ratings[0]!
    ;(target as { severe: unknown }).severe = { assessed: true, count: 1, note: '合成严重错误示例' }
    const before = aggregateBlindReview(secret, submission1, disputed)
    expect(before.complete).toBe(false)
    expect(before.severe).toMatchObject({ complete: false, unresolvedResponses: 1, total: null })
    expect(before.scores.unresolvedDisagreements).toEqual([
      expect.objectContaining({ responseId: target.responseId, kind: 'severity', rater1: 0, rater2: 1, resolved: false }),
    ])
    const completedSheet1: RaterSheet = { ...sheet1, ratings: submission1.ratings }
    const form = buildAdjudicationForm(secret, completedSheet1, changedSheet2Ratings(disputed))
    expect(form.rows).toHaveLength(1)
    expect(form.items[0]!.disagreementTypes).toEqual(['severity'])
    const adjudication: AdjudicationSubmission = {
      reviewerSlot: 'adjudicator',
      reviewId: secret.reviewId,
      rows: [{ responseId: target.responseId, severeErrors: 1, note: '合成严重错误示例' }],
    }
    const after = aggregateBlindReview(secret, submission1, disputed, adjudication)
    expect(after.complete).toBe(true)
    expect(after.severe).toMatchObject({ complete: true, total: 1 })
    expect(blindQualityEvidence(after).severeErrors).toBe(1)
  })

  it('非法评分（非整数/越界）、slot 错位或 reviewId 不一致返回 ok=false 并带明确错误', () => {
    const invalid = clone(submission1)
    ;(invalid.ratings[0]!.scores as Record<Dimension, number>).fit = 6
    const agg = aggregateBlindReview(secret, invalid, submission2)
    expect(agg.ok).toBe(false)
    expect(agg.complete).toBe(false)
    expect(agg.errors.join('\n')).toMatch(/1–5 整数/u)
    expect(blindQualityEvidence(agg)).toMatchObject({ complete: false, severeErrors: null, pairCoverage: null, aiFitMean: null, aiFaithfulnessMean: null })

    const wrongReview = { ...clone(submission1), reviewId: 'other-review' }
    const mismatch = aggregateBlindReview(secret, wrongReview, submission2)
    expect(mismatch.ok).toBe(false)
    expect(mismatch.errors.length).toBeGreaterThan(0)

    const wrongSlot = { ...clone(submission1), reviewerSlot: 'rater-2' as ReviewerSlot }
    expect(aggregateBlindReview(secret, wrongSlot, submission2).ok).toBe(false)
  })
})
