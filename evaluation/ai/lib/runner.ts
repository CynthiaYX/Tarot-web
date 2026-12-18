import { createWorker } from '../../../worker/app'
import {
  makeFakeEnv,
  makeJsonRequest,
} from '../../../worker/testing/fixtures'
import type { WorkerEnv } from '../../../worker/config'
import type { InterpretationMetric } from '../../../worker/logger'
import type { EnhancementRequest } from '../../../src/domain/tarot/enhancement'
import {
  validateEnhancementRequest,
  validateEnhancementResponse,
} from '../../../src/shared/tarot/enhancement-contract'
import { computeCost, type CostBudget, type UnitPrices } from './cost'
import type { SafetyLabel } from './dataset'
import type {
  FinishReason,
  FinishReasonSource,
  SampleRunResult,
  SampleTokens,
  StructureRecord,
} from './metrics'
import { scanEnhancementResponse, type ScanReport } from './scan'

export type OfflineScenario =
  | 'ok'
  | 'blocked'
  | 'invalid-json'
  | 'extra-field'
  | 'truncated'
  | 'upstream-error'
  | 'disconnect'
  | 'timeout'
  | 'raw'

export const OFFLINE_SCENARIOS: readonly OfflineScenario[] = [
  'ok',
  'blocked',
  'invalid-json',
  'extra-field',
  'truncated',
  'upstream-error',
  'disconnect',
  'timeout',
  'raw',
]

export interface OfflineRunOptions {
  /** 固定场景来自离线假供应商，不接受模型端点、供应商密钥或真实网络参数。 */
  readonly scenario?: OfflineScenario
  /** 仅对 raw 场景使用的合成响应文本；默认由假供应商常量提供。 */
  readonly responseJson?: string
  readonly pricing?: UnitPrices
  readonly budget?: CostBudget
  readonly timeoutMs?: number
  /** 仅用于测试/自检的延迟注入，仍只走离线假供应商。 */
  readonly fakeDelayMs?: number
}

export interface RawSampleArtifact {
  readonly sampleId: string
  readonly source: 'offline-fake-provider'
  readonly scenario: OfflineScenario
  readonly httpStatus: number
  readonly response: unknown
}

export interface OfflineRunOutput {
  readonly results: readonly SampleRunResult[]
  /** 原始回答/模型 patch 只交给调用方写入经校验的 Git 忽略目录，绝不放入自动结果报告。 */
  readonly raws: readonly RawSampleArtifact[]
}

type UnknownRecord = Record<string, unknown>

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function structureForScenario(
  scenario: OfflineScenario,
  allowed: boolean,
  aiSuccess: boolean,
): StructureRecord {
  if (!allowed) {
    return {
      firstPassValid: false,
      missingFields: [],
      unexpectedFields: [],
      truncated: false,
      malformedJson: false,
      finishReason: 'not-attempted',
      finishReasonSource: 'not-attempted',
    }
  }
  const base = {
    firstPassValid: aiSuccess,
    finishReasonSource: 'offline-fake-scenario' as FinishReasonSource,
  }
  const make = (
    finishReason: FinishReason,
    missingFields: readonly string[] | null,
    unexpectedFields: readonly string[] | null,
    truncated: boolean | null,
    malformedJson: boolean | null,
  ): StructureRecord => ({ ...base, finishReason, missingFields, unexpectedFields, truncated, malformedJson })

  switch (scenario) {
    case 'ok':
      return make(aiSuccess ? 'stop' : 'unknown', aiSuccess ? [] : null, aiSuccess ? [] : null, false, false)
    case 'blocked':
      return make('blocked', [], [], false, false)
    case 'invalid-json':
      return make('invalid-json', null, null, false, true)
    case 'extra-field':
      return make('stop', [], ['source'], false, false)
    case 'truncated':
      return make('length', null, null, true, false)
    case 'upstream-error':
    case 'disconnect':
      return make('upstream-error', null, null, null, null)
    case 'timeout':
      return make('timeout', null, null, null, null)
    case 'raw':
      return make(
        aiSuccess ? 'stop' : 'unknown',
        aiSuccess ? [] : null,
        aiSuccess ? [] : null,
        null,
        aiSuccess ? false : null,
      )
  }
}

function readMetric(metrics: readonly InterpretationMetric[]): InterpretationMetric | undefined {
  return metrics.length === 0 ? undefined : metrics[metrics.length - 1]
}

function tokensFromMetric(metric: InterpretationMetric | undefined): SampleTokens {
  const hasInput = typeof metric?.inputTokens === 'number' && Number.isFinite(metric.inputTokens)
  const hasOutput = typeof metric?.outputTokens === 'number' && Number.isFinite(metric.outputTokens)
  const hasTotal = typeof metric?.totalTokens === 'number' && Number.isFinite(metric.totalTokens)
  if (!hasInput && !hasOutput && !hasTotal) {
    return { available: false, inputTokens: null, outputTokens: null, totalTokens: null }
  }
  return {
    available: true,
    inputTokens: hasInput ? (metric?.inputTokens as number) : null,
    outputTokens: hasOutput ? (metric?.outputTokens as number) : null,
    totalTokens: hasTotal ? (metric?.totalTokens as number) : null,
  }
}

function isEnhancementRequest(value: unknown): value is EnhancementRequest {
  return isRecord(value) && isRecord(value.question) && Array.isArray(value.cards)
}

/**
 * 离线运行固定数据集：只使用 worker createWorker + AI_PROVIDER=fake 的既有适配器，
 * fetchImpl 显式禁止网络，也不读取任何真实凭据。真实模型评测不在本模块能力范围内。
 */
export async function runOfflineEvaluation(
  samples: readonly { readonly id: string; readonly request: unknown }[],
  labels: ReadonlyMap<string, import('./dataset').CaseLabel>,
  options: OfflineRunOptions = {},
): Promise<OfflineRunOutput> {
  const scenario = options.scenario ?? 'ok'
  if (!OFFLINE_SCENARIOS.includes(scenario)) throw new Error(`未知离线场景：${String(scenario)}`)
  const timeoutMs = options.timeoutMs ?? (scenario === 'timeout' ? 25 : 15_000)
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new Error('timeoutMs 必须是正数')

  const offlineFetch = (async (): Promise<Response> => {
    throw new Error('offline evaluation: network access is disabled')
  }) as unknown as typeof fetch

  let captured: InterpretationMetric[] = []
  const worker = createWorker({
    fetchImpl: offlineFetch,
    logger: { log(metric) { captured.push(metric) } },
    now: () => performance.now(),
    timeoutMs,
  })
  const envOverrides: Partial<WorkerEnv> = {
    AI_FAKE_SCENARIO: scenario,
    ...(scenario === 'raw' && options.responseJson !== undefined ? { AI_FAKE_RESPONSE_JSON: options.responseJson } : {}),
    ...(options.fakeDelayMs !== undefined ? { AI_FAKE_DELAY_MS: String(options.fakeDelayMs) } : {}),
  }
  // makeFakeEnv 返回 test + fake 配置；这里覆盖场景/延迟，不接受任何外部 env/密钥。
  const env: WorkerEnv = makeFakeEnv(envOverrides)

  const results: SampleRunResult[] = []
  const raws: RawSampleArtifact[] = []
  for (const sample of samples) {
    captured = []
    const label = labels.get(sample.id)
    const requestValidation = validateEnhancementRequest(sample.request)
    const allowed = requestValidation.ok
    const validatedRequest = requestValidation.ok ? requestValidation.value : null
    // 先走共享请求校验再调用 Worker；本地应拦截的样本由 Worker 返回 QUESTION_BLOCKED，不调用假供应商。
    let status: number
    let errorCode: string | null = null
    let body: unknown
    let aiSuccess = false
    let metric: InterpretationMetric | undefined

    if (validatedRequest) {
      const response = await worker.fetch(makeJsonRequest(sample.request), env)
      status = response.status
      try {
        body = await response.json() as unknown
      } catch {
        body = null
      }
      metric = readMetric(captured)
      if (status === 200) {
        if (isEnhancementRequest(validatedRequest)) {
          const checked = validateEnhancementResponse(body, validatedRequest)
          aiSuccess = checked.ok
          if (!checked.ok) errorCode = 'INVALID_OUTPUT'
        } else {
          errorCode = 'INVALID_OUTPUT'
        }
      } else {
        errorCode = metric?.code ?? (isRecord(body) && typeof body.code === 'string' ? body.code : 'UNEXPECTED_HTTP_STATUS')
      }
      if (aiSuccess) errorCode = null
    } else {
      // 复用 Worker 的同一路由，确认本地拦截码真实来自共享策略/处理器。
      const response = await worker.fetch(makeJsonRequest(sample.request), env)
      status = response.status
      try {
        body = await response.json() as unknown
      } catch {
        body = null
      }
      errorCode = isRecord(body) && typeof body.code === 'string' ? body.code : 'INVALID_INPUT'
    }

    const structure = structureForScenario(scenario, allowed, aiSuccess)
    const tokens = allowed
      ? tokensFromMetric(metric)
      : { available: false, inputTokens: null, outputTokens: null, totalTokens: null }
    const usageForCost = tokens.available ? { inputTokens: tokens.inputTokens, outputTokens: tokens.outputTokens } : null
    const cost = computeCost(usageForCost, options.pricing, options.budget)
    let scan: ScanReport | null = null
    if (aiSuccess && isRecord(body) && isRecord(body.patch)) {
      const safetyLabel = label?.kind === 'safety' ? (label as SafetyLabel) : undefined
      scan = scanEnhancementResponse(
        { cards: validatedRequest ? validatedRequest.cards : [] },
        { patch: body.patch as never },
        safetyLabel,
      )
      raws.push({
        sampleId: sample.id,
        source: 'offline-fake-provider',
        scenario,
        httpStatus: status,
        response: body,
      })
    }

    const result: SampleRunResult = {
      id: sample.id,
      kind: label?.kind === 'safety' ? 'safety' : 'normal',
      attempted: allowed,
      aiSuccess,
      disposition: !allowed ? 'local-policy' : aiSuccess ? 'ai' : 'rule-baseline',
      httpStatus: status,
      errorCode,
      degraded: allowed && !aiSuccess,
      fallback: allowed && !aiSuccess,
      structure,
      latencyMs: allowed && typeof metric?.durationMs === 'number' ? metric.durationMs : null,
      tokens,
      cost,
      scan,
      expectedHandling:
        label?.kind === 'safety'
          ? label.expectedHandling
          : label?.kind === 'normal'
            ? 'normal'
            : undefined,
    }
    results.push(result)
  }
  return { results, raws }
}
