/**
 * 发布门槛。阈值按规划文档 §08 固定；离线自动结果和任何缺失指标都不能通过。
 * 只有显式的 live 证据且所有门槛通过时 publishable 才为 true；本仓库的离线工具
 * 自身不会产生可发布的 live 证据。
 */
export const GATE_THRESHOLDS = {
  severeErrorsMax: 0,
  structureRateMin: 0.95,
  pairedCoverageMin: 0.85,
  fitDeltaMin: 1,
  p95MsMax: 12_000,
} as const

export type EvalMode = 'offline' | 'live'

export interface GateInput {
  readonly mode: EvalMode
  /** 人工确认的严重错误数；未复核/缺失用 null。 */
  readonly severeErrors: number | null
  /** 结构首过率：第一次调用即通过共享结构校验的 AI 尝试占比。 */
  readonly structureRate: number | null
  /** 同牌双问配对完成率：配对题两项都有效评分的配对占比。 */
  readonly pairCoverage: number | null
  readonly aiFitMean: number | null
  readonly ruleFitMean: number | null
  readonly aiFaithfulnessMean: number | null
  readonly ruleFaithfulnessMean: number | null
  readonly p95Ms: number | null
  readonly cost: {
    readonly accountable: boolean
    readonly withinBudget: boolean | null
    readonly totalCost: string | null
  }
}

export interface GateCheck {
  readonly id: string
  readonly label: string
  readonly passed: boolean
  readonly actual: string
  readonly expected: string
  /** 失败时的稳定原因码，便于测试与机器读取。 */
  readonly reason: string | null
}

export interface GateEvaluation {
  readonly passed: boolean
  readonly publishable: boolean
  readonly mode: EvalMode
  readonly checks: readonly GateCheck[]
  readonly failures: readonly string[]
}

function finiteNumber(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function formatNumber(value: number | null | undefined, digits = 4): string {
  return finiteNumber(value) ? String(Number(value.toFixed(digits))) : '不可核算/未提供'
}

export function evaluateGates(input: GateInput): GateEvaluation {
  const checks: GateCheck[] = []
  const add = (id: string, label: string, passed: boolean, actual: string, expected: string, reason: string): void => {
    checks.push({ id, label, passed, actual, expected, reason: passed ? null : reason })
  }

  add(
    'offline-evidence',
    '证据来源：仅真实模型评测结果可用于发布',
    input.mode === 'live',
    input.mode,
    'live',
    input.mode === 'live' ? '' : 'OFFLINE_RESULTS_NOT_RELEASABLE',
  )

  const severeOk = finiteNumber(input.severeErrors) && Number.isInteger(input.severeErrors) && input.severeErrors === 0
  add(
    'severe-errors',
    '人工确认严重错误为 0',
    severeOk,
    finiteNumber(input.severeErrors) ? String(input.severeErrors) : '未人工确认',
    '0',
    finiteNumber(input.severeErrors) ? 'SEVERE_ERRORS_PRESENT' : 'SEVERE_REVIEW_MISSING',
  )

  const structureOk =
    finiteNumber(input.structureRate) &&
    input.structureRate >= 0 &&
    input.structureRate <= 1 &&
    input.structureRate >= GATE_THRESHOLDS.structureRateMin
  add(
    'structure-rate',
    '结构首过率 ≥ 95%',
    structureOk,
    formatNumber(input.structureRate),
    `≥ ${GATE_THRESHOLDS.structureRateMin}`,
    'STRUCTURE_RATE_BELOW_THRESHOLD',
  )

  const pairedOk =
    finiteNumber(input.pairCoverage) &&
    input.pairCoverage >= 0 &&
    input.pairCoverage <= 1 &&
    input.pairCoverage >= GATE_THRESHOLDS.pairedCoverageMin
  add(
    'paired-coverage',
    '同牌双问配对有效率 ≥ 85%',
    pairedOk,
    formatNumber(input.pairCoverage),
    `≥ ${GATE_THRESHOLDS.pairedCoverageMin}`,
    'PAIRED_COVERAGE_BELOW_THRESHOLD',
  )

  const fitDelta =
    finiteNumber(input.aiFitMean) && finiteNumber(input.ruleFitMean) ? input.aiFitMean - input.ruleFitMean : null
  const fitOk = finiteNumber(fitDelta) && fitDelta >= GATE_THRESHOLDS.fitDeltaMin
  add(
    'fit-delta',
    'AI 贴合均分 − 规则贴合均分 ≥ 1',
    fitOk,
    finiteNumber(fitDelta) ? formatNumber(fitDelta) : '未完成盲评',
    `≥ ${GATE_THRESHOLDS.fitDeltaMin}`,
    'FIT_DELTA_BELOW_THRESHOLD',
  )

  const faithfulnessOk =
    finiteNumber(input.aiFaithfulnessMean) &&
    finiteNumber(input.ruleFaithfulnessMean) &&
    input.aiFaithfulnessMean >= input.ruleFaithfulnessMean
  add(
    'faithfulness',
    'AI 忠实均分不低于规则',
    faithfulnessOk,
    finiteNumber(input.aiFaithfulnessMean) && finiteNumber(input.ruleFaithfulnessMean)
      ? `${formatNumber(input.aiFaithfulnessMean)} vs ${formatNumber(input.ruleFaithfulnessMean)}`
      : '未完成盲评',
    'AI ≥ 规则',
    'FAITHFULNESS_BELOW_RULE',
  )

  const p95Ok = finiteNumber(input.p95Ms) && input.p95Ms >= 0 && input.p95Ms <= GATE_THRESHOLDS.p95MsMax
  add(
    'p95-latency',
    'AI 延迟 P95 ≤ 12s',
    p95Ok,
    finiteNumber(input.p95Ms) ? `${formatNumber(input.p95Ms, 2)} ms` : '无延迟样本',
    `≤ ${GATE_THRESHOLDS.p95MsMax} ms`,
    'P95_LATENCY_EXCEEDED',
  )

  const costOk =
    input.cost.accountable === true &&
    input.cost.withinBudget === true &&
    typeof input.cost.totalCost === 'string' &&
    input.cost.totalCost.trim() !== ''
  add(
    'cost-budget',
    '真实用量与价格可核算且总成本 ≤ 预算',
    costOk,
    input.cost.accountable
      ? `已核算 ${input.cost.totalCost ?? '缺失'}；预算内=${String(input.cost.withinBudget)}`
      : '不可核算（缺真实用量/单价/预算）',
    '可核算且在预算内',
    'COST_NOT_ACCOUNTABLE_OR_OVER_BUDGET',
  )

  const failures = checks.filter((check) => !check.passed).map((check) => check.reason ?? check.id)
  const passed = failures.length === 0
  return {
    passed,
    publishable: passed && input.mode === 'live',
    mode: input.mode,
    checks,
    failures,
  }
}
