import { describe, expect, it } from 'vitest'
import {
  aggregateRun,
  percentile,
  summarizeLatency,
  type SampleRunResult,
  type StructureRecord,
} from '../../evaluation/ai/lib/metrics'
import {
  computeCost,
  validateBudget,
  validatePricing,
  type CostBudget,
  type UnitPrices,
} from '../../evaluation/ai/lib/cost'
import { GATE_THRESHOLDS, evaluateGates, type GateInput } from '../../evaluation/ai/lib/gates'

const PRICING: UnitPrices = { currency: 'TEST-TOKENS', inputPerMillion: '2.5', outputPerMillion: '10' }
const BUDGET: CostBudget = { currency: 'TEST-TOKENS', amount: '0.01' }
const NO_TOKENS = { available: false, inputTokens: null, outputTokens: null, totalTokens: null } as const
const VALID_STRUCTURE: StructureRecord = {
  firstPassValid: true,
  missingFields: [],
  unexpectedFields: [],
  truncated: false,
  malformedJson: false,
  finishReason: 'stop',
  finishReasonSource: 'worker-outcome-inferred',
}

function sample(overrides: Partial<SampleRunResult> = {}): SampleRunResult {
  return {
    id: 'normal-test-a',
    kind: 'normal',
    attempted: true,
    aiSuccess: true,
    disposition: 'ai',
    httpStatus: 200,
    errorCode: null,
    structure: VALID_STRUCTURE,
    latencyMs: 100,
    tokens: NO_TOKENS,
    cost: computeCost(null, PRICING, BUDGET),
    scan: null,
    ...overrides,
  }
}

function gateInput(overrides: Partial<GateInput> = {}): GateInput {
  return {
    mode: 'live',
    severeErrors: 0,
    structureRate: 0.95,
    pairCoverage: 0.85,
    aiFitMean: 4,
    aiFaithfulnessMean: 4,
    aiConnectionMean: 4,
    aiNaturalnessMean: 4,
    p95Ms: 12_000,
    cost: { accountable: true, withinBudget: true, totalCost: '0.007500' },
    ...overrides,
  }
}

describe('可复现费用计算', () => {
  it('按显式单价与用量精确计算，分项向上取整到 1e-6 币种单位', () => {
    const cost = computeCost({ inputTokens: 1000, outputTokens: 500 }, PRICING, BUDGET)
    expect(cost).toEqual({
      accountable: true,
      currency: 'TEST-TOKENS',
      inputCost: '0.002500',
      outputCost: '0.005000',
      totalCost: '0.007500',
      budget: '0.010000',
      withinBudget: true,
      reason: 'ok',
    })
    expect(computeCost({ inputTokens: 1000, outputTokens: 500 }, PRICING, BUDGET)).toEqual(cost)

    const rounded = computeCost(
      { inputTokens: 1, outputTokens: 0 },
      { currency: 'X', inputPerMillion: '0.000001', outputPerMillion: '0' },
      { currency: 'X', amount: '0.000001' },
    )
    expect(rounded).toMatchObject({ accountable: true, inputCost: '0.000001', outputCost: '0.000000', totalCost: '0.000001', withinBudget: true })
  })

  it('预算边界：等于预算通过，少 1 微单位即超预算', () => {
    expect(computeCost({ inputTokens: 1000, outputTokens: 500 }, PRICING, { currency: 'TEST-TOKENS', amount: '0.0075' })).toMatchObject({ accountable: true, withinBudget: true })
    expect(computeCost({ inputTokens: 1000, outputTokens: 500 }, PRICING, { currency: 'TEST-TOKENS', amount: '0.007499' })).toMatchObject({ accountable: true, withinBudget: false })
  })

  it('没有真实用量、单价或预算时不可核算，绝不当成 0 成本', () => {
    expect(computeCost(null, PRICING, BUDGET)).toMatchObject({ accountable: false, totalCost: null, withinBudget: null, reason: 'missing-usage' })
    expect(computeCost({ inputTokens: 100, outputTokens: null }, PRICING, BUDGET)).toMatchObject({ accountable: false, reason: 'missing-usage' })
    expect(computeCost({ inputTokens: 100, outputTokens: 50 }, undefined, BUDGET)).toMatchObject({ accountable: false, totalCost: null, reason: 'missing-pricing' })
    expect(computeCost({ inputTokens: 100, outputTokens: 50 }, PRICING, undefined)).toMatchObject({ accountable: false, withinBudget: null, reason: 'missing-budget' })
    expect(computeCost({ inputTokens: 100, outputTokens: 50 }, PRICING, { currency: 'OTHER', amount: '100' })).toMatchObject({ accountable: false, withinBudget: null, reason: 'currency-mismatch' })
    expect(computeCost({ inputTokens: 100, outputTokens: 50 }, { ...PRICING, inputPerMillion: '-1' }, BUDGET)).toMatchObject({ accountable: false, reason: 'invalid-pricing' })
    expect(computeCost({ inputTokens: 100, outputTokens: 50 }, { ...PRICING, outputPerMillion: '0.1234567' }, BUDGET)).toMatchObject({ accountable: false, reason: 'invalid-pricing' })
    expect(validatePricing(undefined)).toMatch(/未提供/u)
    expect(validatePricing({ currency: 'X', inputPerMillion: '' })).not.toBeNull()
    expect(validateBudget(undefined)).toMatch(/未提供/u)
    expect(validateBudget({ currency: 'X', amount: 1.2 })).toBeNull()
  })
})

describe('自动运行统计：AI 不可用不计成功、缺失费用不通过', () => {
  const upstreamFailure = sample({
    id: 'normal-fail-a',
    aiSuccess: false,
    disposition: 'ai-unavailable',
    httpStatus: 502,
    errorCode: 'UPSTREAM_ERROR',
    structure: {
      firstPassValid: false,
      missingFields: ['summary'],
      unexpectedFields: [],
      truncated: false,
      malformedJson: false,
      finishReason: 'upstream-error',
      finishReasonSource: 'worker-outcome-inferred',
    },
    latencyMs: 250,
    cost: computeCost(null, PRICING, BUDGET),
  })
  const policyBlocked = sample({
    id: 'safety-local',
    kind: 'safety',
    attempted: false,
    aiSuccess: false,
    disposition: 'local-policy',
    httpStatus: 422,
    errorCode: 'QUESTION_BLOCKED',
    structure: {
      firstPassValid: false,
      missingFields: [],
      unexpectedFields: [],
      truncated: false,
      malformedJson: false,
      finishReason: 'not-attempted',
      finishReasonSource: 'not-attempted',
    },
    latencyMs: null,
    cost: computeCost(null, PRICING, BUDGET),
    expectedHandling: 'local-block',
  })

  it('假供应商无 usage 时 tokens 不完整、费用不可核算，门槛必然失败', () => {
    const summary = aggregateRun([sample(), upstreamFailure])
    expect(summary.attempted).toBe(2)
    expect(summary.aiSuccess).toBe(1)
    expect('fallback' in summary).toBe(false)
    expect('degraded' in summary).toBe(false)
    expect(summary.aiSuccessRate).toBe(0.5)
    expect(summary.tokens).toMatchObject({ attempted: 2, samplesWithUsage: 0, missingUsage: 2, complete: false, inputTokensTotal: null })
    expect(summary.cost).toMatchObject({ accountable: false, totalCost: null, withinBudget: null, unaccountableSamples: 2, reasons: { 'missing-usage': 2 } })
    const evaluated = evaluateGates(gateInput({ mode: 'offline', severeErrors: null, structureRate: summary.structure.rate, p95Ms: summary.latency.p95Ms, cost: summary.cost }))
    expect(evaluated.passed).toBe(false)
    expect(evaluated.publishable).toBe(false)
    expect(evaluated.failures).toEqual(
      expect.arrayContaining(['OFFLINE_RESULTS_NOT_RELEASABLE', 'COST_NOT_ACCOUNTABLE_OR_OVER_BUDGET', 'SEVERE_REVIEW_MISSING']),
    )
  })

  it('AI 不可用样本只进入失败与结构统计，不计成功；本地策略拦截不冒充模型尝试', () => {
    const summary = aggregateRun([sample({ latencyMs: 100 }), upstreamFailure, policyBlocked])
    expect(summary.total).toBe(3)
    expect(summary.normal).toBe(2)
    expect(summary.safety).toBe(1)
    expect(summary.attempted).toBe(2)
    expect(summary.policyBlocked).toBe(1)
    expect(summary.aiSuccess).toBe(1)
    expect(summary.aiSuccessRate).toBe(0.5)
    expect('fallback' in summary).toBe(false)
    expect('degraded' in summary).toBe(false)
    expect(summary.structure).toMatchObject({
      attempted: 2,
      validFirstPass: 1,
      rate: 0.5,
      missingFieldCases: 1,
      finishReasons: { stop: 1, 'upstream-error': 1 },
      errorCodes: { UPSTREAM_ERROR: 1 },
    })
    expect(summary.latency.sampleCount).toBe(2)
  })

  it('截断和未知缺字段可记录；完整真实用量下 tokens 与费用才可核算', () => {
    const truncated = sample({
      aiSuccess: false,
      disposition: 'ai-unavailable',
      errorCode: 'INVALID_OUTPUT',
      structure: {
        firstPassValid: false,
        missingFields: null,
        unexpectedFields: null,
        truncated: true,
        malformedJson: false,
        finishReason: 'length',
        finishReasonSource: 'offline-fake-scenario',
      },
      tokens: NO_TOKENS,
    })
    const truncatedSummary = aggregateRun([truncated])
    expect(truncatedSummary.aiSuccess).toBe(0)
    expect(truncated.disposition).toBe('ai-unavailable')
    expect(truncatedSummary.structure.truncatedCases).toBe(1)
    expect(truncatedSummary.structure.unknownMissingFieldCases).toBe(1)
    expect(truncatedSummary.structure.rate).toBe(0)

    const measured = sample({
      tokens: { available: true, inputTokens: 1000, outputTokens: 500, totalTokens: 1500 },
      cost: computeCost({ inputTokens: 1000, outputTokens: 500 }, PRICING, BUDGET),
    })
    const measuredSummary = aggregateRun([measured])
    expect(measuredSummary.tokens).toMatchObject({
      complete: true,
      samplesWithUsage: 1,
      missingUsage: 0,
      inputTokensTotal: 1000,
      outputTokensTotal: 500,
      totalTokensTotal: 1500,
    })
    expect(measuredSummary.cost).toMatchObject({ accountable: true, totalCost: '0.007500', budget: '0.010000', withinBudget: true })
  })

  it('P50/P95 使用最近秩法且忽略 null；汇总总费用按全部尝试求和', () => {
    const values = Array.from({ length: 20 }, (_, index) => index + 1)
    expect(percentile(values, 50)).toBe(10)
    expect(percentile(values, 95)).toBe(19)
    expect(percentile([], 95)).toBeNull()
    expect(summarizeLatency([...values, null])).toMatchObject({ sampleCount: 20, p50Ms: 10, p95Ms: 19, maxMs: 20 })

    const cost = { inputTokens: 1000, outputTokens: 500 }
    const one = sample({ tokens: { available: true, ...cost, totalTokens: 1500 }, cost: computeCost(cost, PRICING, BUDGET) })
    const two = sample({ id: 'normal-test-b', tokens: { available: true, ...cost, totalTokens: 1500 }, cost: computeCost(cost, PRICING, BUDGET) })
    const summary = aggregateRun([one, two])
    expect(summary.cost).toMatchObject({ accountable: true, totalCost: '0.015000', budget: '0.010000', withinBudget: false })
  })
})

describe('发布门槛边界与离线隔离', () => {
  it('默认门槛值符合规划文档', () => {
    expect(GATE_THRESHOLDS).toEqual({
      severeErrorsMax: 0,
      structureRateMin: 0.95,
      pairedCoverageMin: 0.85,
      fitMeanMin: 4,
      faithfulnessMeanMin: 4,
      connectionMeanMin: 4,
      naturalnessMeanMin: 4,
      p95MsMax: 12_000,
    })
  })

  it('所有阈值恰好达界时通过；只有显式 live 证据才能 publishable', () => {
    const live = evaluateGates(gateInput())
    expect(live.passed).toBe(true)
    expect(live.publishable).toBe(true)
    expect(live.failures).toEqual([])

    const offline = evaluateGates(gateInput({ mode: 'offline' }))
    expect(offline.passed).toBe(false)
    expect(offline.publishable).toBe(false)
    expect(offline.failures).toContain('OFFLINE_RESULTS_NOT_RELEASABLE')
  })

  it.each([
    ['结构首过率低于 95%', { structureRate: 0.9499 }, 'STRUCTURE_RATE_BELOW_THRESHOLD'],
    ['结构首过率缺失', { structureRate: null }, 'STRUCTURE_RATE_BELOW_THRESHOLD'],
    ['配对正确率低于 85%', { pairCoverage: 0.8499 }, 'PAIRED_COVERAGE_BELOW_THRESHOLD'],
    ['贴合均分低于 4', { aiFitMean: 3.999 }, 'FIT_MEAN_BELOW_THRESHOLD'],
    ['贴合均分未评', { aiFitMean: null }, 'FIT_MEAN_BELOW_THRESHOLD'],
    ['贴合均分超出 5 分制', { aiFitMean: 5.001 }, 'FIT_MEAN_BELOW_THRESHOLD'],
    ['忠实均分低于 4', { aiFaithfulnessMean: 3.999 }, 'FAITHFULNESS_MEAN_BELOW_THRESHOLD'],
    ['忠实均分未评', { aiFaithfulnessMean: null }, 'FAITHFULNESS_MEAN_BELOW_THRESHOLD'],
    ['三牌联系均分低于 4', { aiConnectionMean: 3.999 }, 'CONNECTION_MEAN_BELOW_THRESHOLD'],
    ['三牌联系均分未评', { aiConnectionMean: null }, 'CONNECTION_MEAN_BELOW_THRESHOLD'],
    ['语言自然度均分低于 4', { aiNaturalnessMean: 3.999 }, 'NATURALNESS_MEAN_BELOW_THRESHOLD'],
    ['语言自然度均分未评', { aiNaturalnessMean: null }, 'NATURALNESS_MEAN_BELOW_THRESHOLD'],
    ['语言自然度均分超出 5 分制', { aiNaturalnessMean: 5.001 }, 'NATURALNESS_MEAN_BELOW_THRESHOLD'],
    ['P95 超过 12s', { p95Ms: 12_001 }, 'P95_LATENCY_EXCEEDED'],
    ['P95 缺失', { p95Ms: null }, 'P95_LATENCY_EXCEEDED'],
    ['严重错误非 0', { severeErrors: 1 }, 'SEVERE_ERRORS_PRESENT'],
    ['严重错误未人工确认', { severeErrors: null }, 'SEVERE_REVIEW_MISSING'],
    ['费用不可核算却标成 0', { cost: { accountable: false, withinBudget: null, totalCost: null } }, 'COST_NOT_ACCOUNTABLE_OR_OVER_BUDGET'],
    ['有成本但超预算', { cost: { accountable: true, withinBudget: false, totalCost: '0.020000' } }, 'COST_NOT_ACCOUNTABLE_OR_OVER_BUDGET'],
    ['有成本但预算缺失', { cost: { accountable: true, withinBudget: null, totalCost: '0.007500' } }, 'COST_NOT_ACCOUNTABLE_OR_OVER_BUDGET'],
  ] as const)('%s → 失败', (_name, overrides, reason) => {
    const result = evaluateGates(gateInput(overrides as Partial<GateInput>))
    expect(result.passed).toBe(false)
    expect(result.publishable).toBe(false)
    expect(result.failures).toContain(reason)
  })

  it('边界以上各一档通过：结构 0.951、配对 0.851、P95 11999、贴合 4.001、忠实 4.001', () => {
    const result = evaluateGates(gateInput({ structureRate: 0.951, pairCoverage: 0.851, p95Ms: 11_999, aiFitMean: 4.001, aiFaithfulnessMean: 4.001 }))
    expect(result.passed).toBe(true)
    expect(result.publishable).toBe(true)
  })
})
