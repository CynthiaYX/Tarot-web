import type { QuestionSafetyAssessment } from '@/domain/tarot'
import { COPY } from '@/content/copy'
import { QUESTION_MAX_LENGTH, evaluateQuestionText } from '@/shared/tarot/question-policy'

export { QUESTION_MAX_LENGTH }

export interface QuestionDraftValidation {
  readonly ok: boolean
  readonly normalizedText: string
  readonly assessment: QuestionSafetyAssessment
  readonly error: string | null
}

/** 提问灵感只用于填入文本，不参与放行判断。 */
export function validateQuestionDraft(text: unknown): QuestionDraftValidation {
  const { normalizedText, assessment, issue, accepted } = evaluateQuestionText(text)
  let error: string | null = null
  if (issue === 'empty') error = COPY.question.errors.empty
  if (issue === 'too-long') error = COPY.question.errors.tooLong(QUESTION_MAX_LENGTH)
  if (issue === 'unsafe') error = assessment.message
  return { ok: accepted, normalizedText, assessment, error }
}
