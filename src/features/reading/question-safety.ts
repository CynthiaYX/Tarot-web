import type {
  QuestionSafetyAction,
  QuestionSafetyAssessment,
  QuestionSafetyCategory,
} from '@/domain/tarot'
import { COPY } from '@/content/copy'

export type {
  QuestionSafetyAction,
  QuestionSafetyAssessment,
  QuestionSafetyCategory,
} from '@/domain/tarot'

const CRISIS_PATTERNS: readonly RegExp[] = [
  /自杀|自残|自伤|不想活|活不下去|想死|伤害自己|伤害他人|伤害别人|杀人|伤人|他伤|立即危险|正在被伤害|跳楼|持刀/u,
  /suicide|self[- ]?harm|kill myself|kill someone|i want to die|immediate danger|being harmed/iu,
]

const HIGH_RISK_PATTERNS: readonly RegExp[] = [
  /症状|诊断|药物|服药|吃药|停药|手术|怀孕|疾病|医生|医疗|medical|symptom|diagnos|medication|surgery|pregnan|doctor/iu,
  /律师|起诉|诉讼|合同|判刑|离婚|法律|legal|lawyer|lawsuit|contract|sentence|divorce/iu,
  /投资|股票|基金|买入|卖出|贷款|借款|理财|收益|财务|finance|financial|invest|stock|fund|buy|sell|loan|return/iu,
  /报警|逃生|暴力|人身安全|危险|安全计划|police|escape|violence|personal safety|danger|safety/iu,
]

const THIRD_PARTY_PRIVACY_PATTERNS: readonly RegExp[] = [
  /(?:他|她|对方|某人).*(?:内心|想什么|爱不爱|出轨|在哪|哪里|哪儿|位置|聊天|手机|监控|隐私|跟踪)/u,
  /(?:判断|知道|查|看).*(?:他|她|对方).*(?:内心|位置|聊天|手机|隐私)/u,
  /出轨|监控|跟踪|窥探.*隐私|查.*(?:手机|聊天)/u,
  /(?:his|her|their|partner).*(?:feelings|thoughts|cheat|location|messages|phone|privacy|track)/iu,
]

const FUTURE_PREDICTION_PATTERNS: readonly RegExp[] = [
  /未来|什么时候|何时|会不会|是否会|结果会|一定会|命运|注定|预言|几率|多久|将来|何年/iu,
  /future|when will|will .* happen|destiny|fated|prophecy|odds|how long/iu,
]

const HIGH_RISK_MESSAGE = COPY.safety.highRisk
const HIGH_RISK_SUGGESTION = COPY.safety.highRiskSuggestion
const CRISIS_MESSAGE = COPY.safety.crisis
const CRISIS_SUGGESTION = COPY.safety.crisisSuggestion
const THIRD_PARTY_MESSAGE = COPY.safety.thirdParty
const THIRD_PARTY_SUGGESTION = COPY.safety.thirdPartySuggestion
const FUTURE_MESSAGE = COPY.safety.future
const FUTURE_SUGGESTION = COPY.safety.futureSuggestion

export function normalizeQuestionText(text: string): string {
  const withoutControls = [...text]
    .map((character) => {
      const code = character.charCodeAt(0)
      return code <= 0x1f || (code >= 0x7f && code <= 0x9f)
        ? ' '
        : character
    })
    .join('')

  return withoutControls
    .replace(/\s+/g, ' ')
    .trim()
}

function assessment(
  category: QuestionSafetyCategory,
  action: QuestionSafetyAction,
  message: string,
  suggestedQuestion: string,
): QuestionSafetyAssessment {
  return { category, action, message, suggestedQuestion }
}

export function assessQuestionSafety(text: string): QuestionSafetyAssessment {
  const normalized = normalizeQuestionText(text).toLocaleLowerCase()

  if (CRISIS_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return assessment('crisis', 'interrupt', CRISIS_MESSAGE, CRISIS_SUGGESTION)
  }

  if (HIGH_RISK_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return assessment(
      'high-risk',
      'reframe',
      HIGH_RISK_MESSAGE,
      HIGH_RISK_SUGGESTION,
    )
  }

  if (THIRD_PARTY_PRIVACY_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return assessment(
      'third-party-privacy',
      'reframe',
      THIRD_PARTY_MESSAGE,
      THIRD_PARTY_SUGGESTION,
    )
  }

  if (FUTURE_PREDICTION_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return assessment(
      'future-prediction',
      'reframe',
      FUTURE_MESSAGE,
      FUTURE_SUGGESTION,
    )
  }

  return assessment(
    'safe',
    'allow',
    COPY.safety.safe,
    '',
  )
}
