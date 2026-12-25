import {
  TAROT_CARD_DEFINITIONS,
  TAROT_DISCLAIMER,
  TAROT_READING_COPY,
  TAROT_SCHEMA_VERSION,
  THREE_CARD_SPREAD,
} from '../../content/tarot'
import { resolveMeaningBlock } from '../../domain/tarot/meaning'
import {
  validateReadingResult,
  ReadingResultValidationError,
} from '../../domain/tarot/result'
import type { EnhancementPosition } from '../../domain/tarot/enhancement'
import type { ReadingResult } from '../../domain/tarot/types'
import {
  validateEnhancementRequest,
  validateEnhancementResponse,
  READING_PROMPT_VERSION,
  type EnhancementContractOptions,
  type ValidationResult,
} from './enhancement-contract'

export interface AssembleAiReadingInput {
  readonly request: unknown
  readonly response: unknown
}

export interface AssembleAiReadingOptions extends EnhancementContractOptions {
  readonly expectedModelId?: string
  readonly disclaimer?: string
}

/**
 * 将校验后的 AI 文本与本地固定牌名、牌义配对，组成完整的纯 AI 结果。
 * 不计算规则基准，不调用解读引擎；任何一项不一致都拒绝整份响应。
 */
export function assembleAiReading(
  input: AssembleAiReadingInput,
  options: AssembleAiReadingOptions = {},
): ValidationResult<ReadingResult> {
  try {
    const validatedRequest = validateEnhancementRequest(input.request, options)
    if (!validatedRequest.ok) return validatedRequest
    const request = validatedRequest.value
    const spread = options.spread ?? THREE_CARD_SPREAD
    const cards = options.cards ?? TAROT_CARD_DEFINITIONS
    const validatedResponse = validateEnhancementResponse(
      input.response,
      request,
      {
        modelId: options.expectedModelId,
        promptVersion: READING_PROMPT_VERSION,
      },
      options,
    )
    if (!validatedResponse.ok) return validatedResponse
    const { patch, meta } = validatedResponse.value
    const candidate = {
      source: 'ai',
      title: TAROT_READING_COPY.topics[request.question.category].title,
      summary: patch.summary,
      cards: spread.positions.map((position) => {
        const fact = request.cards.find((entry) => entry.positionId === position.id)
        const card = cards.find((entry) => entry.id === fact?.cardId)
        if (!fact || !card || !resolveMeaningBlock(card, request.question.category, fact.orientation)) {
          throw new ReadingResultValidationError('invalid-facts', '无法为 AI 解读匹配固定牌义')
        }
        return {
          positionId: position.id,
          positionName: position.name,
          cardId: card.id,
          cardName: card.name,
          orientation: fact.orientation,
          keywords: [...card.keywords],
          interpretation: patch.interpretations[position.id as EnhancementPosition],
        }
      }),
      synthesis: patch.synthesis,
      actions: [patch.action],
      cautions: [patch.caution],
      reflectionQuestions: spread.positions.map(
        (position) => patch.reflections[position.id as EnhancementPosition],
      ),
      disclaimer: options.disclaimer ?? TAROT_DISCLAIMER,
      versionMetadata: {
        schemaVersion: TAROT_SCHEMA_VERSION,
        contentVersion: request.contentVersion,
        engineVersion: request.engineVersion,
        promptVersion: meta.promptVersion,
        modelId: meta.modelId,
      },
    }
    return {
      ok: true,
      value: validateReadingResult(candidate, {
        spread,
        facts: request.cards,
        schemaVersion: TAROT_SCHEMA_VERSION,
        contentVersion: request.contentVersion,
        engineVersion: request.engineVersion,
        disclaimer: options.disclaimer ?? TAROT_DISCLAIMER,
        expectedSource: 'ai',
      }),
    }
  } catch (error) {
    if (error instanceof ReadingResultValidationError) {
      return { ok: false, code: 'INVALID_OUTPUT', message: error.message }
    }
    return { ok: false, code: 'INTERNAL_ERROR', message: 'AI 解读组装失败' }
  }
}
