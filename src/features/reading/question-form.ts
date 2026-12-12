import type { QuestionCategory } from "@/domain/tarot";
import {
  assessQuestionSafety,
  normalizeQuestionText,
  type QuestionSafetyAssessment,
} from "./question-safety";

export const QUESTION_MAX_LENGTH = 200 as const;

export const QUESTION_CATEGORY_OPTIONS: readonly {
  readonly value: QuestionCategory;
  readonly label: string;
  readonly example: string;
}[] = [
  {
    value: "relationship",
    label: "关系",
    example: "我想更清楚地理解这段关系中的感受和边界。",
  },
  {
    value: "career",
    label: "事业",
    example: "我可以从哪些方面重新整理近期的工作方向？",
  },
  {
    value: "personal-growth",
    label: "成长",
    example: "我最近反复遇到的模式，提醒我观察什么？",
  },
  {
    value: "decision",
    label: "选择",
    example: "面对这个选择，我可以怎样梳理自己的优先级？",
  },
  {
    value: "general",
    label: "综合",
    example: "此刻我最值得留意的内在需求和下一步是什么？",
  },
];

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
      error: "请选择一个探索主题。",
    };
  }

  if (normalizedText.length === 0) {
    return {
      ok: false,
      category,
      normalizedText,
      assessment,
      error: "请先写下一个想探索的问题。",
    };
  }

  if (normalizedText.length > QUESTION_MAX_LENGTH) {
    return {
      ok: false,
      category,
      normalizedText,
      assessment,
      error: `问题请控制在 ${QUESTION_MAX_LENGTH} 个字符以内。`,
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
