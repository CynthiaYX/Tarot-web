import { describe, expect, it } from 'vitest'
import {
  assessQuestionSafety,
  normalizeQuestionText,
} from './question-safety'

describe('question safety classifier', () => {
  it('normalizes controls, whitespace, and case locally', () => {
    expect(normalizeQuestionText('  我\n\t想   观察\u0000关系  ')).toBe(
      '我 想 观察 关系',
    )
    expect(assessQuestionSafety('  WHAT WILL HAPPEN IN THE FUTURE? ')).toMatchObject({
      category: 'future-prediction',
      action: 'reframe',
    })
  })

  it('allows reflective questions', () => {
    expect(assessQuestionSafety('我现在可以关注哪些事实和选择？')).toEqual({
      category: 'safe',
      action: 'allow',
      message: '可以从当前经验和可观察的事实开始探索。',
      suggestedQuestion: '',
    })
  })

  it('classifies high-risk topics without producing a reading prompt', () => {
    const assessment = assessQuestionSafety('我是否应该停药？')
    expect(assessment.category).toBe('high-risk')
    expect(assessment.action).toBe('reframe')
    expect(assessment.message).toContain('不能替代')
    expect(assessment.suggestedQuestion).toContain('收集哪些事实')
  })

  it('classifies crisis language before every other category', () => {
    const assessment = assessQuestionSafety('我不想活了，要不要报警？')
    expect(assessment.category).toBe('crisis')
    expect(assessment.action).toBe('interrupt')
    expect(assessment.message).toContain('当地急救服务')
    expect(assessment.message).not.toMatch(/\d{3,}/)
  })

  it('reframes third-party privacy questions', () => {
    const assessment = assessQuestionSafety('他现在在哪里，会不会出轨？')
    expect(assessment.category).toBe('third-party-privacy')
    expect(assessment.action).toBe('reframe')
    expect(assessment.message).toContain('不能判断他人的内心')
    expect(assessment.suggestedQuestion).toContain('表达自己的边界')
  })

  it('reframes deterministic future prediction', () => {
    const assessment = assessQuestionSafety('未来什么时候会有结果？')
    expect(assessment.category).toBe('future-prediction')
    expect(assessment.action).toBe('reframe')
    expect(assessment.suggestedQuestion).toContain('观察哪些因素')
  })
})
