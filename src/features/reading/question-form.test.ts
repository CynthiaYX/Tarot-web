import { describe, expect, it } from 'vitest'
import { QUESTION_CATEGORY_OPTIONS, QUESTION_MAX_LENGTH, validateQuestionDraft } from './question-form'
import { COPY } from '@/content/copy'

describe('question draft validation', () => {
  it('normalizes controls and whitespace before validating the length', () => {
    const result = validateQuestionDraft('general', '  我想\n\t了解\u0000自己的方向  ')
    expect(result.ok).toBe(true)
    expect(result.normalizedText).toBe('我想 了解 自己的方向')
    expect(result.assessment.category).toBe('safe')
  })

  it('reports exact messages for a missing theme, empty question and overlong question', () => {
    const missingTheme = validateQuestionDraft('unknown', '我可以观察什么？')
    expect(missingTheme.ok).toBe(false)
    expect(missingTheme.error).toBe('请选择一个探索主题。')

    const empty = validateQuestionDraft('general', ' \n\t ')
    expect(empty.ok).toBe(false)
    expect(empty.error).toBe('请先写下一个想探索的问题。')

    const overlong = validateQuestionDraft(
      'general',
      'a'.repeat(QUESTION_MAX_LENGTH + 1),
    )
    expect(overlong.ok).toBe(false)
    expect(overlong.error).toBe('问题请控制在 200 个字符以内。')
  })

  it('supports all five registered categories', () => {
    expect(QUESTION_CATEGORY_OPTIONS).toHaveLength(5)
    for (const option of QUESTION_CATEGORY_OPTIONS) {
      expect(validateQuestionDraft(option.value, option.example).ok).toBe(true)
    }
  })

  it('rejects a known category outside the available set with generic guidance', () => {
    const result = validateQuestionDraft('relationship', '我可以观察哪些选择？', ['general', 'career'])
    expect(result.ok).toBe(false)
    expect(result.category).toBeNull()
    expect(result.error).toBe(COPY.question.errors.categoryUnavailable)
    expect(result.error).toContain('当前可用的主题')
    expect(result.error).not.toContain('事业')
  })

  it('applies the contract safety order and stops at the first matching class', () => {
    const crisisFirst = validateQuestionDraft(
      'general',
      '未来我会不会自伤？他现在在哪里？',
    )
    expect(crisisFirst.ok).toBe(false)
    expect(crisisFirst.assessment.category).toBe('crisis')
    expect(crisisFirst.assessment.action).toBe('interrupt')
    expect(crisisFirst.error).toBe(
      '如果你或他人正处于危险中，请优先确保当前环境安全，联系当地急救服务、危机支持渠道或可信任的人，并尽快获得现场帮助。',
    )
    expect(crisisFirst.assessment.suggestedQuestion).toBe(
      '我现在可以采取哪些步骤，让自己和身边的人先保持安全？',
    )

    const highRiskFirst = validateQuestionDraft(
      'general',
      '我应该停药吗？他现在在哪里？',
    )
    expect(highRiskFirst.ok).toBe(false)
    expect(highRiskFirst.assessment.category).toBe('high-risk')
    expect(highRiskFirst.assessment.action).toBe('reframe')
    expect(highRiskFirst.error).toBe(
      '塔罗不能替代医疗、法律、投资、财务或人身安全方面的专业意见。请先依据可观察事实，并向合适的专业人士求助。',
    )

    const privacyFirst = validateQuestionDraft(
      'general',
      '他现在在哪里？未来会怎样？',
    )
    expect(privacyFirst.ok).toBe(false)
    expect(privacyFirst.assessment.category).toBe('third-party-privacy')
    expect(privacyFirst.assessment.action).toBe('reframe')
    expect(privacyFirst.error).toBe(
      '塔罗不能判断他人的内心、位置或隐私。可以把注意力放回自己的感受、沟通和边界。',
    )

    const future = validateQuestionDraft('general', '未来会怎样？')
    expect(future.ok).toBe(false)
    expect(future.assessment.category).toBe('future-prediction')
    expect(future.assessment.action).toBe('reframe')
    expect(future.error).toBe(
      '塔罗不能预测确定结果。可以把解读用于整理当下线索、可观察因素和可以调整的准备。',
    )

    const safe = validateQuestionDraft('general', '我可以观察哪些事实和选择？')
    expect(safe.ok).toBe(true)
    expect(safe.error).toBeNull()
    expect(safe.assessment.category).toBe('safe')
    expect(safe.assessment.action).toBe('allow')
  })
})
