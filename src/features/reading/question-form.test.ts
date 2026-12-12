import { describe, expect, it } from 'vitest'
import { QUESTION_CATEGORY_OPTIONS, QUESTION_MAX_LENGTH, validateQuestionDraft } from './question-form'

describe('question draft validation', () => {
  it('normalizes controls and whitespace before validating the length', () => {
    const result = validateQuestionDraft('general', '  我想\n\t了解\u0000自己的方向  ')
    expect(result.ok).toBe(true)
    expect(result.normalizedText).toBe('我想 了解 自己的方向')
    expect(result.assessment.category).toBe('safe')
  })

  it('rejects empty and overlong normalized questions', () => {
    expect(validateQuestionDraft('general', ' \n\t ').error).toContain('写下')
    expect(validateQuestionDraft('general', 'a'.repeat(QUESTION_MAX_LENGTH + 1)).error).toContain('200')
  })

  it('supports all five registered categories', () => {
    expect(QUESTION_CATEGORY_OPTIONS).toHaveLength(5)
    for (const option of QUESTION_CATEGORY_OPTIONS) {
      expect(validateQuestionDraft(option.value, option.example).ok).toBe(true)
    }
  })

  it('blocks unsafe questions without creating a draft', () => {
    expect(validateQuestionDraft('general', '我应该停药吗？').assessment.category).toBe('high-risk')
    expect(validateQuestionDraft('general', '我不想活了怎么办').assessment.category).toBe('crisis')
    expect(validateQuestionDraft('general', '他现在在哪里？').assessment.category).toBe('third-party-privacy')
    expect(validateQuestionDraft('general', '未来会怎样？').assessment.category).toBe('future-prediction')
    expect(validateQuestionDraft('general', '未来我会不会自伤？').assessment.category).toBe('crisis')
  })
})

