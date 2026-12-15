import type { QuestionCategory } from '@/domain/tarot'
import { COPY } from '@/content/copy'
import {
  assessQuestionSafety,
  normalizeQuestionText,
  type QuestionSafetyAssessment,
} from './question-safety'

export const QUESTION_MAX_LENGTH = 200 as const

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
  const normalizedText = normalizeQuestionText(
    typeof text === "string" ? text : "",
  );
  const assessment = assessQuestionSafety(normalizedText);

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

  if (normalizedText.length === 0) {
    return {
      ok: false,
      category,
      normalizedText,
      assessment,
      error: COPY.question.errors.empty,
    };
  }

  if (normalizedText.length > QUESTION_MAX_LENGTH) {
    return {
      ok: false,
      category,
      normalizedText,
      assessment,
      error: COPY.question.errors.tooLong(QUESTION_MAX_LENGTH),
    };
  }

  if (assessment.category !== "safe" || assessment.action !== "allow") {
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
