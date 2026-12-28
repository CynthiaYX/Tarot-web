import type {
  EnhancementRequest,
  EnhancementResponse,
  EnhancementTextPatch,
} from '@/domain/tarot/enhancement'
import {
  TAROT_CONTENT_VERSION,
  THREE_CARD_SPREAD,
} from '@/content/tarot'
import { TAROT_ENGINE_VERSION } from '@/domain/tarot'
import { READING_PROMPT_VERSION } from '@/shared/tarot/enhancement-contract'

/** 仅测试使用：契约合法的增强补丁与请求/响应工厂，不进入运行时路径。 */
export const ENHANCEMENT_TEST_PATCH: EnhancementTextPatch = {
  summary: '这次询问可以从一次小范围尝试开始。',
  interpretations: {
    situation: '先观察日常里哪些安排让你更有余力，再决定是否调整。',
    obstacle: '别急着把暂时的沉默理解为否定，先核对已经发生的事实。',
    advice: '试着把请求缩小到一项具体的行动，再留意对方的回应。',
  },
  synthesis:
    '现状里的犹豫与阻碍中的回避会放大彼此的猜测，因此建议把注意力放回下一步的小行动。',
  action: '本周约一次短谈，只问一个关于现有安排的问题。',
  caution: '留意自己是否把沉默当成已经拒绝。',
  progressSignal: '如果对方愿意说出一个方便的时间，或你能把问题说得更具体，说明这次尝试正在起作用。',
  reflections: {
    situation: '哪一个小尝试成本最低？',
    obstacle: '还有哪些事实没有确认？',
    advice: '下一次谈话前可以准备什么？',
  },
}

export const ENHANCEMENT_TEST_MODEL_ID = 'model-test'

export const SAMPLE_ENHANCEMENT_REQUEST: EnhancementRequest = {
  question: { text: '我该怎样向主管争取更多反馈？' },
  spreadId: THREE_CARD_SPREAD.id,
  spreadVersion: THREE_CARD_SPREAD.version,
  contentVersion: TAROT_CONTENT_VERSION,
  engineVersion: TAROT_ENGINE_VERSION,
  cards: [
    {
      positionId: 'situation',
      cardId: 'major-00-the-fool',
      orientation: 'upright',
    },
    {
      positionId: 'obstacle',
      cardId: 'major-02-the-high-priestess',
      orientation: 'upright',
    },
    {
      positionId: 'advice',
      cardId: 'major-03-the-empress',
      orientation: 'reversed',
    },
  ],
}

export function createEnhancementResponse(
  request: EnhancementRequest,
  patch: EnhancementTextPatch = ENHANCEMENT_TEST_PATCH,
  meta: Partial<EnhancementResponse['meta']> = {},
): EnhancementResponse {
  return {
    patch: {
      summary: patch.summary,
      interpretations: { ...patch.interpretations },
      synthesis: patch.synthesis,
      action: patch.action,
      caution: patch.caution,
      progressSignal: patch.progressSignal,
      reflections: { ...patch.reflections },
    },
    meta: {
      modelId: ENHANCEMENT_TEST_MODEL_ID,
      promptVersion: READING_PROMPT_VERSION,
      contentVersion: request.contentVersion,
      engineVersion: request.engineVersion,
      spreadVersion: request.spreadVersion,
      ...meta,
    },
  }
}

export function cloneEnhancementResponse(
  response: EnhancementResponse,
): EnhancementResponse {
  return JSON.parse(JSON.stringify(response)) as EnhancementResponse
}
