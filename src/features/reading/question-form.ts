import type { QuestionCategory, QuestionSafetyAssessment } from '@/domain/tarot'
import { COPY } from '@/content/copy'
import {
  QUESTION_MAX_LENGTH,
  evaluateQuestionText,
} from '@/shared/tarot/question-policy'

export { QUESTION_MAX_LENGTH }

export const QUESTION_CATEGORY_OPTIONS: readonly {
  readonly value: QuestionCategory;
  readonly label: string;
  readonly example: string;
}[] = COPY.question.categories

export interface QuestionDraftValidation {
  readonly ok: boolean;
  readonly category: QuestionCategory | null;
  readonly normalizedText: string;
  readonly assessment: QuestionSafetyAssessment;
  readonly error: string | null;
}

const QUESTION_CATEGORIES: readonly QuestionCategory[] =
  QUESTION_CATEGORY_OPTIONS.map((option) => option.value);

function isQuestionCategory(value: unknown): value is QuestionCategory {
  return (
    typeof value === "string" &&
    QUESTION_CATEGORIES.includes(value as QuestionCategory)
  );
}

export function validateQuestionDraft(
  category: unknown,
  text: unknown,
  allowedCategories: readonly QuestionCategory[] = QUESTION_CATEGORIES,
): QuestionDraftValidation {
  const { normalizedText, assessment, issue } = evaluateQuestionText(text);

  if (!isQuestionCategory(category)) {
    return {
      ok: false,
      category: null,
      normalizedText,
      assessment,
      error: COPY.question.errors.category,
    };
  }

  if (!allowedCategories.includes(category)) {
    return {
      ok: false,
      category: null,
      normalizedText,
      assessment,
      error: COPY.question.errors.categoryUnavailable,
    };
  }

  if (issue === 'empty') {
    return {
      ok: false,
      category,
      normalizedText,
      assessment,
      error: COPY.question.errors.empty,
    };
  }

  if (issue === 'too-long') {
    return {
      ok: false,
      category,
      normalizedText,
      assessment,
      error: COPY.question.errors.tooLong(QUESTION_MAX_LENGTH),
    };
  }

  if (issue === 'unsafe') {
    return {
      ok: false,
      category,
      normalizedText,
      assessment,
      error: assessment.message,
    };
  }

  return {
    ok: true,
    category,
    normalizedText,
    assessment,
    error: null,
  };
}
