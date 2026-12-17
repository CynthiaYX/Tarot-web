/**
 * 兼容入口：问题策略已收口到无框架依赖的共享模块。
 * 表单、展示与未来 Worker 共用同一份判定，不在功能层保留第二套正则。
 */
export {
  QUESTION_MAX_LENGTH,
  assessQuestionSafety,
  evaluateQuestionText,
  isQuestionBlocked,
  normalizeQuestionText,
} from '@/shared/tarot/question-policy'
export type {
  QuestionPolicyIssue,
  QuestionTextEvaluation,
} from '@/shared/tarot/question-policy'

export type {
  QuestionSafetyAction,
  QuestionSafetyAssessment,
  QuestionSafetyCategory,
} from '@/domain/tarot'
