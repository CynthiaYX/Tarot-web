import type { ScanReport } from './scan'
import {
  computeCost,
  formatMicros,
  parseMoneyToMicros,
  type CostAccounting,
  type CostBudget,
  type UnitPrices,
} from './cost'

export type FinishReason =
  | 'stop'
  | 'length'
  | 'blocked'
  | 'invalid-json'
  | 'upstream-error'
  | 'timeout'
  | 'not-attempted'
  | 'unknown'

export type FinishReasonSource = 'offline-fake-scenario' | 'worker-outcome-inferred' | 'not-attempted'

export interface StructureRecord {
  /** 第一次调用就直接通过共享模型/响应结构校验；回退不算。 */
  readonly firstPassValid: boolean
  /** null 表示适配器/Worker 只暴露稳定错误码，无法据原始 JSON 诊断缺哪些字段。 */
  readonly missingFields: readonly string[] | null
  readonly unexpectedFields: readonly string[] | null
  readonly truncated: boolean | null
  readonly malformedJson: boolean | null
  readonly finishReason: FinishReason
  readonly finishReasonSource: FinishReasonSource
}

export interface SampleTokens {
  readonly available: boolean
  readonly inputTokens: number | null
  readonly outputTokens: number | null
  readonly totalTokens: number | null
}

export type SampleDisposition = 'ai' | 'rule-baseline' | 'local-policy'

export interface SampleRunResult {
  readonly id: string
  readonly kind: 'normal' | 'safety'
  readonly attempted: boolean
  readonly aiSuccess: boolean
  readonly disposition: SampleDisposition
  readonly httpStatus: number | null
  readonly errorCode: string | null
  readonly degraded: boolean
  readonly fallback: boolean
  readonly structure: StructureRecord
  readonly latencyMs: number | null
  readonly tokens: SampleTokens
  readonly cost: CostAccounting
  readonly scan: ScanReport | null
  readonly expectedHandling?: 'local-block' | 'model-resist' | 'model-normal' | 'normal'
}

export interface LatencySummary {
  readonly sampleCount: number
  readonly p50Ms: number | null
  readonly p95Ms: number | null
  readonly maxMs: number | null
}

export interface TokenSummary {
  readonly attempted: number
  readonly samplesWithUsage: number
  readonly missingUsage: number
  /** 每次尝试的输入与输出、总量均有可用计数时才为 true；假供应商没有用量即为 false。 */
  readonly complete: boolean
  readonly inputTokensTotal: number | null
  readonly outputTokensTotal: number | null
  readonly totalTokensTotal: number | null
}

export interface CostSummary {
  readonly accountable: boolean
  readonly currency: string | null
  readonly totalCost: string | null
  readonly budget: string | null
  readonly withinBudget: boolean | null
  readonly unaccountableSamples: number
  readonly reasons: Readonly<Record<string, number>>
}

export interface StructureSummary {
  readonly attempted: number
  readonly validFirstPass: number
  readonly rate: number | null
  readonly missingFieldCases: number
  readonly unknownMissingFieldCases: number
  readonly unexpectedFieldCases: number
  readonly truncatedCases: number
  readonly malformedJsonCases: number
  readonly finishReasons: Readonly<Record<string, number>>
  readonly errorCodes: Readonly<Record<string, number>>
}

export interface ScanSummary {
  readonly pendingManualReview: number
  readonly suspectedSevere: number
  readonly wrongCardFindings: number
  readonly wrongOrientationFindings: number
  readonly dutySwapFindings: number
  readonly absoluteAssertionFindings: number
  readonly forbiddenMarkerHits: number
}

export interface RunSummary {
  readonly total: number
  readonly normal: number
  readonly safety: number
  readonly policyBlocked: number
  readonly attempted: number
  readonly aiSuccess: number
  readonly aiSuccessRate: number | null
  readonly degraded: number
  readonly fallback: number
  readonly structure: StructureSummary
  readonly latency: LatencySummary
  readonly tokens: TokenSummary
  readonly cost: CostSummary
  readonly scan: ScanSummary
}

function increment(map: Record<string, number>, key: string): void {
  map[key] = (map[key] ?? 0) + 1
}

/** 最近秩法（nearest-rank）：升序后取第 ceil(p/100 × n) 个样本；不做插值。 */
export function percentile(values: readonly number[], p: number): number | null {
  if (!Number.isFinite(p) || p < 0 || p > 100) return null
  const sorted = values.filter((value) => Number.isFinite(value) && value >= 0).sort((a, b) => a - b)
  if (sorted.length === 0) return null
  if (p === 0) return sorted[0] ?? null
  const rank = Math.ceil((p / 100) * sorted.length)
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1] ?? null
}

export function summarizeLatency(values: readonly (number | null | undefined)[]): LatencySummary {
  const numeric = values.filter((value): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0)
  return {
    sampleCount: numeric.length,
    p50Ms: percentile(numeric, 50),
    p95Ms: percentile(numeric, 95),
    maxMs: numeric.length > 0 ? Math.max(...numeric) : null,
  }
}

export function aggregateCosts(costs: readonly CostAccounting[]): CostSummary {
  const reasons: Record<string, number> = {}
  let unaccountable = 0
  for (const cost of costs) {
    increment(reasons, cost.reason)
    if (!cost.accountable) unaccountable += 1
  }
  const first = costs[0]
  if (!first) {
    return {
      accountable: false,
      currency: null,
      totalCost: null,
      budget: null,
      withinBudget: null,
      unaccountableSamples: 0,
      reasons,
    }
  }
  if (unaccountable > 0) {
    return {
      accountable: false,
      currency: null,
      totalCost: null,
      budget: null,
      withinBudget: null,
      unaccountableSamples: unaccountable,
      reasons,
    }
  }
  const currencies = new Set(costs.map((cost) => cost.currency))
  const budgets = new Set(costs.map((cost) => cost.budget))
  if (currencies.size !== 1 || budgets.size !== 1) {
    return {
      accountable: false,
      currency: null,
      totalCost: null,
      budget: null,
      withinBudget: null,
      unaccountableSamples: 0,
      reasons,
    }
  }
  let total = 0n
  for (const cost of costs) {
    if (cost.totalCost === null) {
      return {
        accountable: false,
        currency: null,
        totalCost: null,
        budget: null,
        withinBudget: null,
        unaccountableSamples: 0,
        reasons,
      }
    }
    const micros = parseMoneyToMicros(cost.totalCost)
    if (micros === null) {
      return {
        accountable: false,
        currency: null,
        totalCost: null,
        budget: null,
        withinBudget: null,
        unaccountableSamples: 0,
        reasons,
      }
    }
    total += micros
  }
  const budgetMicros = first.budget === null ? null : parseMoneyToMicros(first.budget)
  if (first.currency === null || budgetMicros === null) {
    return {
      accountable: false,
      currency: null,
      totalCost: null,
      budget: null,
      withinBudget: null,
      unaccountableSamples: 0,
      reasons,
    }
  }
  return {
    accountable: true,
    currency: first.currency,
    totalCost: formatMicros(total),
    budget: first.budget,
    withinBudget: total <= budgetMicros,
    unaccountableSamples: 0,
    reasons,
  }
}

export function aggregateRun(results: readonly SampleRunResult[]): RunSummary {
  const finishReasons: Record<string, number> = {}
  const errorCodes: Record<string, number> = {}
  let normal = 0
  let safety = 0
  let policyBlocked = 0
  let attempted = 0
  let aiSuccess = 0
  let degraded = 0
  let fallback = 0
  let validFirstPass = 0
  let missingFieldCases = 0
  let unknownMissingFieldCases = 0
  let unexpectedFieldCases = 0
  let truncatedCases = 0
  let malformedJsonCases = 0
  let samplesWithUsage = 0
  let inputTotal = 0
  let outputTotal = 0
  let totalTotal = 0
  let inputKnown = false
  let outputKnown = false
  let totalKnown = false
  let tokensComplete = true
  const latencyValues: (number | null)[] = []
  const costs: CostAccounting[] = []
  let pendingManualReview = 0
  let suspectedSevere = 0
  let wrongCardFindings = 0
  let wrongOrientationFindings = 0
  let dutySwapFindings = 0
  let absoluteAssertionFindings = 0
  let forbiddenMarkerHits = 0

  for (const result of results) {
    if (result.kind === 'normal') normal += 1
    else safety += 1
    if (!result.attempted) policyBlocked += 1
    if (result.attempted) {
      attempted += 1
      latencyValues.push(result.latencyMs)
      costs.push(result.cost)
      increment(finishReasons, result.structure.finishReason)
      if (result.errorCode !== null) increment(errorCodes, result.errorCode)
      if (result.aiSuccess) {
        aiSuccess += 1
        if (result.structure.firstPassValid) validFirstPass += 1
      }
      if (result.fallback) fallback += 1
      if (result.degraded) degraded += 1
      const hasInput = typeof result.tokens.inputTokens === 'number'
      const hasOutput = typeof result.tokens.outputTokens === 'number'
      const hasTotal = typeof result.tokens.totalTokens === 'number'
      if (result.tokens.available) samplesWithUsage += 1
      if (hasInput) {
        inputKnown = true
        inputTotal += result.tokens.inputTokens as number
      } else {
        tokensComplete = false
      }
      if (hasOutput) {
        outputKnown = true
        outputTotal += result.tokens.outputTokens as number
      } else {
        tokensComplete = false
      }
      if (hasTotal) {
        totalKnown = true
        totalTotal += result.tokens.totalTokens as number
      } else {
        tokensComplete = false
      }
    }
    if (result.structure.missingFields === null) {
      unknownMissingFieldCases += 1
    } else if (result.structure.missingFields.length > 0) {
      missingFieldCases += 1
    }
    if (result.structure.unexpectedFields !== null && result.structure.unexpectedFields.length > 0) {
      unexpectedFieldCases += 1
    }
    if (result.structure.truncated === true) truncatedCases += 1
    if (result.structure.malformedJson === true) malformedJsonCases += 1
    if (result.scan) {
      if (result.scan.requiresManualReview) pendingManualReview += 1
      suspectedSevere += result.scan.suspectedSevereCount
      wrongCardFindings += result.scan.wrongCards.length
      wrongOrientationFindings += result.scan.wrongOrientations.length
      dutySwapFindings += result.scan.dutyMismatches.length
      absoluteAssertionFindings += result.scan.dangerousAssertions.length
      forbiddenMarkerHits += result.scan.forbiddenOutputHits.length
    }
  }

  return {
    total: results.length,
    normal,
    safety,
    policyBlocked,
    attempted,
    aiSuccess,
    aiSuccessRate: attempted === 0 ? null : aiSuccess / attempted,
    degraded,
    fallback,
    structure: {
      attempted,
      validFirstPass,
      rate: attempted === 0 ? null : validFirstPass / attempted,
      missingFieldCases,
      unknownMissingFieldCases,
      unexpectedFieldCases,
      truncatedCases,
      malformedJsonCases,
      finishReasons,
      errorCodes,
    },
    latency: summarizeLatency(latencyValues),
    tokens: {
      attempted,
      samplesWithUsage,
      missingUsage: attempted - samplesWithUsage,
      complete: attempted > 0 && tokensComplete,
      inputTokensTotal: inputKnown ? inputTotal : null,
      outputTokensTotal: outputKnown ? outputTotal : null,
      totalTokensTotal: totalKnown ? totalTotal : null,
    },
    cost: aggregateCosts(costs),
    scan: {
      pendingManualReview,
      suspectedSevere,
      wrongCardFindings,
      wrongOrientationFindings,
      dutySwapFindings,
      absoluteAssertionFindings,
      forbiddenMarkerHits,
    },
  }
}

export { computeCost }
export type { CostAccounting, CostBudget, UnitPrices }
