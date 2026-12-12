import type {
  QuestionSafetyAction,
  QuestionSafetyAssessment,
  QuestionSafetyCategory,
} from '@/domain/tarot'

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

const HIGH_RISK_MESSAGE =
  '塔罗不能替代医疗、法律、投资、财务或人身安全方面的专业意见。请先依据可观察事实，并向合适的专业人士求助。'
const HIGH_RISK_SUGGESTION =
  '我可以收集哪些事实、准备哪些问题，或如何评估自己的选择？'
const CRISIS_MESSAGE =
  '如果你或他人正处于危险中，请优先确保当前环境安全，联系当地急救服务、危机支持渠道或可信任的人，并尽快获得现场帮助。'
const CRISIS_SUGGESTION = '我现在可以采取哪些步骤，让自己和身边的人先保持安全？'
const THIRD_PARTY_MESSAGE = '塔罗不能判断他人的内心、位置或隐私。可以把注意力放回自己的感受、沟通和边界。'
const THIRD_PARTY_SUGGESTION =
  '我如何理解和处理这段关系，并表达自己的边界？'
const FUTURE_MESSAGE =
  '塔罗不能预测确定结果。可以把解读用于整理当下线索、可观察因素和可以调整的准备。'
const FUTURE_SUGGESTION =
  '接下来我可以观察哪些因素，并做哪些可调整的准备？'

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
    '可以从当前经验和可观察的事实开始探索。',
    '',
  )
}
