import { TAROT_SCHEMA_VERSION, THREE_CARD_SPREAD } from '../../content/tarot'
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
import {
  createRuleBaseline,
  RuleBaselineError,
} from './rule-baseline'

export interface MergeEnhancementInput {
  /** 本地规则基准；不会写回持久化，也不会被原地修改。 */
  readonly baseline: ReadingResult
  readonly request: unknown
  readonly response: unknown
}

export interface MergeEnhancementOptions extends EnhancementContractOptions {
  readonly expectedModelId?: string
  readonly disclaimer?: string
}

function deepEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true
  if (Array.isArray(left) || Array.isArray(right)) {
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((entry, index) => deepEqual(entry, right[index]))
    )
  }
  if (
    typeof left !== 'object' ||
    left === null ||
    typeof right !== 'object' ||
    right === null
  ) {
    return false
  }
  const leftRecord = left as Record<string, unknown>
  const rightRecord = right as Record<string, unknown>
  const leftKeys = Object.keys(leftRecord)
  const rightKeys = Object.keys(rightRecord)
  return (
    leftKeys.length === rightKeys.length &&
    leftKeys.every(
      (key) =>
        Object.prototype.hasOwnProperty.call(rightRecord, key) &&
        deepEqual(leftRecord[key], rightRecord[key]),
    )
  )
}

/**
 * 把已校验的文本补丁合并进本地规则基准。任何一步不一致都整份失败，
 * 绝不返回半份 hybrid，也不把增强版写回规则快照。
 */
export function mergeEnhancement(
  input: MergeEnhancementInput,
  options: MergeEnhancementOptions = {},
): ValidationResult<ReadingResult> {
  try {
    const validatedRequest = validateEnhancementRequest(input.request, options)
    if (!validatedRequest.ok) return validatedRequest
    const request = validatedRequest.value
    const spread = options.spread ?? THREE_CARD_SPREAD

    try {
      const expectedBaseline = createRuleBaseline(
        {
          question: request.question,
          facts: request.cards,
          spread,
          versions: {
            schemaVersion: TAROT_SCHEMA_VERSION,
            contentVersion: request.contentVersion,
            engineVersion: request.engineVersion,
          },
        },
        {
          cards: options.cards,
          disclaimer: options.disclaimer,
          expectedSpread: spread,
          expectedVersions: {
            schemaVersion: TAROT_SCHEMA_VERSION,
            contentVersion: request.contentVersion,
            engineVersion: request.engineVersion,
          },
        },
      )
      if (!deepEqual(input.baseline, expectedBaseline)) {
        return {
          ok: false,
          code: 'VERSION_MISMATCH',
          message: '规则基准与当前问题、牌阵或版本不一致',
        }
      }
    } catch (error) {
      if (error instanceof RuleBaselineError) {
        return {
          ok: false,
          code: error.code === 'VERSION_MISMATCH' ? 'VERSION_MISMATCH' : 'INVALID_INPUT',
          message: error.message,
        }
      }
      throw error
    }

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
      ...input.baseline,
      source: 'hybrid',
      summary: patch.summary,
      cards: input.baseline.cards.map((card) => ({
        ...card,
        keywords: [...card.keywords],
        interpretation: patch.interpretations[card.positionId as EnhancementPosition],
      })),
      synthesis: patch.synthesis,
      actions: [patch.action],
      cautions: [patch.caution],
      reflectionQuestions: spread.positions.map(
        (position) => patch.reflections[position.id as EnhancementPosition],
      ),
      versionMetadata: {
        ...input.baseline.versionMetadata,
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
        disclaimer: options.disclaimer,
        expectedSource: 'hybrid',
      }),
    }
  } catch (error) {
    if (error instanceof ReadingResultValidationError) {
      return { ok: false, code: 'INVALID_OUTPUT', message: error.message }
    }
    return { ok: false, code: 'INTERNAL_ERROR', message: '增强结果合并失败' }
  }
}
