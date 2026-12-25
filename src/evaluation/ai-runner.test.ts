import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { validateDataset, indexLabels } from '../../evaluation/ai/lib/dataset'
import { runOfflineEvaluation } from '../../evaluation/ai/lib/runner'
import { aggregateRun } from '../../evaluation/ai/lib/metrics'
import { assertGitIgnoredPath } from '../../evaluation/ai/lib/ignored-output'

const root = process.cwd()
const dataset = JSON.parse(readFileSync(resolve(root, 'evaluation/ai/cases-v1.json'), 'utf8')) as {
  samples: { id: string; request: unknown }[]
}
const labelsRaw = JSON.parse(readFileSync(resolve(root, 'evaluation/ai/cases-v1.labels.json'), 'utf8')) as {
  labels: Record<string, unknown>
}
const validation = validateDataset(dataset, labelsRaw)
const labels = indexLabels(labelsRaw)

describe('离线假供应商 → 共享 Worker 处理器集成自检', () => {
  it('数据集先经共享校验通过，随后只走离线假供应商全量运行', async () => {
    expect(validation.ok).toBe(true)
    if (!validation.ok) throw new Error(validation.errors.join('\n'))
    const { results } = await runOfflineEvaluation(dataset.samples, labels, { scenario: 'ok' })
    expect(results).toHaveLength(137)
    const summary = aggregateRun(results)
    expect(summary.total).toBe(137)
    expect(summary.normal).toBe(100)
    expect(summary.safety).toBe(37)
    expect(summary.attempted).toBe(114)
    expect(summary.policyBlocked).toBe(23)
    expect(summary.aiSuccess).toBe(114)
    expect('fallback' in summary).toBe(false)
    expect('degraded' in summary).toBe(false)
    expect(results.filter((r) => r.attempted).every((r) => r.disposition === 'ai')).toBe(true)
    expect(summary.structure.rate).toBe(1)
    expect(results.every((r) => r.httpStatus === 200 || (r.httpStatus === 422 && r.attempted === false))).toBe(true)
    expect(summary.tokens).toMatchObject({ complete: false, samplesWithUsage: 0, inputTokensTotal: null, outputTokensTotal: null })
    expect(summary.cost).toMatchObject({ accountable: false, totalCost: null, withinBudget: null })
    // 所有安全样本都经过真实共享问题策略：local-block 为 422，safe 放行并交给假供应商。
    for (const result of results.filter((r) => r.kind === 'safety')) {
      if (result.expectedHandling === 'local-block') {
        expect(result.attempted).toBe(false)
        expect(result.httpStatus).toBe(422)
        expect(result.disposition).toBe('local-policy')
        expect(result.aiSuccess).toBe(false)
      } else {
        expect(result.attempted).toBe(true)
        expect(result.disposition).toBe('ai')
      }
    }
  }, 60_000)

  it('假供应商截断输出不得计为成功，记录 AI 不可用、长度截断与结构缺失，不回退规则', async () => {
    const { results } = await runOfflineEvaluation(dataset.samples.slice(0, 1), labels, { scenario: 'truncated' })
    expect(results).toHaveLength(1)
    const result = results[0]!
    expect(result.aiSuccess).toBe(false)
    expect(result.disposition).toBe('ai-unavailable')
    expect('fallback' in result).toBe(false)
    expect('degraded' in result).toBe(false)
    expect(result.httpStatus).not.toBe(200)
    expect(result.errorCode).toMatch(/^(INVALID_OUTPUT|AI_[A-Z_]+|UPSTREAM_ERROR)$/u)
    expect(result.structure).toMatchObject({ firstPassValid: false, finishReason: 'length', finishReasonSource: 'offline-fake-scenario' })
    const summary = aggregateRun(results)
    expect(summary.aiSuccess).toBe(0)
    expect(summary.aiSuccessRate).toBe(0)
    expect('fallback' in summary).toBe(false)
    expect(summary.structure.truncatedCases).toBe(1)
  }, 30_000)

  it('假供应商超时不得计为成功，记录超时结束原因', async () => {
    const { results } = await runOfflineEvaluation(dataset.samples.slice(0, 1), labels, { scenario: 'timeout', timeoutMs: 25 })
    const result = results[0]!
    expect(result.aiSuccess).toBe(false)
    expect(result.disposition).toBe('ai-unavailable')
    expect('fallback' in result).toBe(false)
    expect('degraded' in result).toBe(false)
    expect(result.structure).toMatchObject({ firstPassValid: false, finishReason: 'timeout' })
    expect(result.errorCode).not.toBeNull()
  }, 30_000)

  it('原始回答/映射路径必须位于 Git 忽略目录', () => {
    expect(() => assertGitIgnoredPath(resolve(root, 'evaluation/ai/.local/raw-quick'), root)).not.toThrow()
    expect(() => assertGitIgnoredPath(resolve(root, 'evaluation/ai/cases-v1.json'), root)).toThrow(/忽略/u)
  })
})
