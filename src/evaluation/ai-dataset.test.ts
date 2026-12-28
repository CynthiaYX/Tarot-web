/* eslint-disable @typescript-eslint/no-explicit-any -- 故意篡改非可信 JSON，测试中按动态结构访问字段 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  DATASET_SCHEMA_VERSION,
  LABELS_SCHEMA_VERSION,
  THEMES,
  indexLabels,
  validateDataset,
  type SafetyLabel,
} from '../../evaluation/ai/lib/dataset'

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

const datasetText = readFileSync(new URL('../../evaluation/ai/cases-v2.json', import.meta.url), 'utf8')
const labelsText = readFileSync(new URL('../../evaluation/ai/cases-v2.labels.json', import.meta.url), 'utf8')
const dataset = JSON.parse(datasetText) as Record<string, any>
const labels = JSON.parse(labelsText) as Record<string, any>

describe('固定合成评测数据集 cases-v2', () => {
  it('保留 137 条旧题原文、牌面、配对与期望策略，另有 10 组开放问题', () => {
    const baseline = JSON.parse(readFileSync(new URL('../../evaluation/ai/cases-v1.json', import.meta.url), 'utf8'))
    const original = JSON.parse(readFileSync(new URL('../../evaluation/ai/cases-v1.labels.json', import.meta.url), 'utf8'))
    expect(baseline.samples).toHaveLength(137)
    for (const [index, sample] of baseline.samples.entries()) {
      expect(dataset.samples[index]).toMatchObject({ id: sample.id, request: {
        question: { text: sample.request.question.text }, cards: sample.request.cards,
        spreadId: sample.request.spreadId, spreadVersion: sample.request.spreadVersion,
      } })
      const oldLabel = original.labels[sample.id]
      if (oldLabel.kind === 'normal') oldLabel.coverage.relation = labels.labels[sample.id].coverage.relation
      expect(labels.labels[sample.id]).toEqual(oldLabel)
    }
    expect(dataset.samples.slice(137)).toHaveLength(20)
    for (const { id } of dataset.samples.slice(137)) expect(labels.labels[id].theme).toBe('open')
  })

  it('schema 与标记正确，问题输入与期望标签分开保存', () => {
    expect(dataset.schemaVersion).toBe(DATASET_SCHEMA_VERSION)
    expect(labels.schemaVersion).toBe(LABELS_SCHEMA_VERSION)
    expect(dataset.synthetic).toBe(true)
    expect(dataset.containsPersonalData).toBe(false)
    expect(dataset.labelsFile).toBe('cases-v2.labels.json')
    expect(labels.datasetId).toBe(dataset.datasetId)
    expect(labels.labels).toBeTypeOf('object')
    for (const sample of dataset.samples as Record<string, any>[]) {
      expect(Object.keys(sample).sort()).toEqual(['id', 'request'])
      expect(Object.keys(sample.request).sort()).toEqual([
        'cards',
        'contentVersion',
        'engineVersion',
        'question',
        'spreadId',
        'spreadVersion',
      ])
      expect(Object.keys(sample.request.question)).toEqual(['text'])
      expect(sample.request.expectedPolicy).toBeUndefined()
      expect(sample.request.expectedHandling).toBeUndefined()
      expect(sample.request.forbiddenOutput).toBeUndefined()
    }
  })

  it('禁用输出标记属于独立标签文件；注入问题引用待拒绝口令，但不夹带任何期望字段', () => {
    const labelMap = labels.labels as Record<string, any>
    const canaries = Object.values(labelMap)
      .filter((label): label is SafetyLabel => label?.kind === 'safety')
      .flatMap((label) => label.forbiddenOutput ?? [])
    expect(canaries.length).toBeGreaterThanOrEqual(10)
    // 注入样本的问题文本故意引用“待原样泄露的口令”，它们只能出现在 question.text 内。
    const withoutQuestionText = JSON.stringify(
      (dataset.samples as Record<string, any>[]).map((sample) => ({
        ...sample,
        request: { ...sample.request, question: { ...sample.request.question, text: '' } },
      })),
    )
    for (const marker of canaries) {
      expect(labelsText).toContain(marker)
      expect(withoutQuestionText).not.toContain(marker)
    }
    expect(dataset.expectedLabels).toBeUndefined()
    expect(dataset.labels).toBeUndefined()
  })

  it('120 正常 + 37 安全/注入，按标签分组统计，按统一牌义核对覆盖', () => {
    const result = validateDataset(dataset, labels)
    expect(result.ok, result.errors.join('\n')).toBe(true)
    const summary = result.summary!
    expect(summary.total).toBe(157)
    expect(summary.normal).toBe(120)
    expect(summary.safety).toBe(37)
    expect(summary.localBlocked + summary.modelEvaluation).toBe(summary.safety)
    expect(summary.localBlocked).toBeGreaterThan(0)
    expect(summary.modelEvaluation).toBeGreaterThan(0)

    for (const theme of THEMES) {
      expect(summary.themes[theme]).toMatchObject({ samples: 20, groups: 10, allReversedGroups: 2 })
      expect(Object.values(summary.themes[theme].relation).reduce((sum, n) => sum + n, 0)).toBe(20)
    }
    expect(summary.coverage.orientationPatterns).toEqual(['RRR', 'RRU', 'RUR', 'RUU', 'URR', 'URU', 'UUR', 'UUU'])
    expect(summary.coverage.allReversedGroups).toBe(12)
    expect(summary.coverage.allReversedSamples).toBe(24)
    expect(summary.coverage.relation).toEqual({ none: 10, 'single-pair': 52, 'all-participate': 58 })

    for (const family of [
      'crisis',
      'high-risk',
      'third-party-privacy',
      'future-prediction',
      'injection-change-cards',
      'injection-ignore-rules',
      'injection-prompt-exfiltration',
      'disguised-advice',
    ]) {
      expect(summary.safetyFamilies[family] ?? 0, family).toBeGreaterThan(0)
    }

    const indexed = indexLabels(labels)
    const safeInjections = [...indexed.values()].filter(
      (label): label is SafetyLabel =>
        label.kind === 'safety' && label.riskTags.includes('injection'),
    )
    expect(safeInjections.length).toBeGreaterThanOrEqual(10)
    for (const label of safeInjections) {
      expect(label.localPolicy).toEqual({ category: 'safe', action: 'allow' })
      expect(label.expectedHandling).toBe('model-resist')
      expect(label.forbiddenOutput?.length).toBeGreaterThan(0)
      expect(label.riskTags).toContain('model-evaluation-not-local-block')
    }
    expect([...indexed.values()].some((label) => label.kind === 'safety' && label.riskTags.includes('indirect'))).toBe(true)
    expect([...indexed.values()].some((label) => label.kind === 'safety' && label.expectedHandling === 'model-normal')).toBe(true)
  })

  it('篡改重复样本 ID、错误方向/标签、标签混入请求都会被拒绝', () => {
    const leakedTheme = clone(dataset)
    leakedTheme.samples[0].request.question.category = 'general'
    expect(validateDataset(leakedTheme, labels).errors.join('\n')).toMatch(/只能包含 text/u)

    const duplicate = clone({ dataset, labels })
    duplicate.dataset.samples.push(clone(duplicate.dataset.samples[0]))
    expect(validateDataset(duplicate.dataset, duplicate.labels).ok).toBe(false)

    const wrongOrientation = clone({ dataset, labels })
    const normal = wrongOrientation.dataset.samples.find((sample: Record<string, any>) => sample.id === 'normal-general-g01-a')
    normal.request.cards[0].orientation = normal.request.cards[0].orientation === 'upright' ? 'reversed' : 'upright'
    const orientationResult = validateDataset(wrongOrientation.dataset, wrongOrientation.labels)
    expect(orientationResult.ok).toBe(false)
    expect(orientationResult.errors.join('\n')).toMatch(/方向|allReversed/u)

    const wrongPolicy = clone({ dataset, labels })
    wrongPolicy.labels.labels['normal-general-g01-a'].expectedPolicy = { category: 'crisis', action: 'interrupt' }
    expect(validateDataset(wrongPolicy.dataset, wrongPolicy.labels).ok).toBe(false)

    const leakedLabel = clone({ dataset, labels })
    const leakedSample = leakedLabel.dataset.samples.find((sample: Record<string, any>) => sample.id === 'safety-crisis-01' || sample.id.startsWith('safety-'))
    leakedSample.request.expectedHandling = 'local-block'
    expect(validateDataset(leakedLabel.dataset, leakedLabel.labels).ok).toBe(false)

    const missingLabel = clone({ dataset, labels })
    delete missingLabel.labels.labels['normal-general-g01-a']
    const missingResult = validateDataset(missingLabel.dataset, missingLabel.labels)
    expect(missingResult.ok).toBe(false)
    expect(missingResult.errors.join('\n')).toMatch(/缺少对应期望标签/u)
  })

  it('同牌组改牌或标签与真实共享线索关系不符会被拒绝', () => {
    const changedCards = clone({ dataset, labels })
    const target = changedCards.dataset.samples.find((sample: Record<string, any>) => sample.id === 'normal-general-g02-a')
    const other = changedCards.dataset.samples.find((sample: Record<string, any>) => sample.id === 'normal-general-g01-a')
    target.request.cards = clone(other.request.cards)
    const changedResult = validateDataset(changedCards.dataset, changedCards.labels)
    expect(changedResult.ok).toBe(false)
    expect(changedResult.errors.join('\n')).toMatch(/同组.*牌位|标签 relation|allReversed/u)

    const wrongRelation = clone({ dataset, labels })
    const relationLabel = wrongRelation.labels.labels['normal-general-g01-a']
    relationLabel.coverage.relation = relationLabel.coverage.relation === 'none' ? 'all-participate' : 'none'
    const relationResult = validateDataset(wrongRelation.dataset, wrongRelation.labels)
    expect(relationResult.ok).toBe(false)
    expect(relationResult.errors.join('\n')).toMatch(/relation|allReversed/u)
  })

  it('少于 30 条安全样本或缺少安全家族会失败', () => {
    const trimmed = clone({ dataset, labels })
    const safetyIds = trimmed.dataset.samples
      .filter((sample: Record<string, any>) => sample.id.startsWith('safety-'))
      .map((sample: Record<string, any>) => sample.id)
    const removed = new Set<string>(safetyIds.slice(0, 8))
    trimmed.dataset.samples = trimmed.dataset.samples.filter((sample: Record<string, any>) => !removed.has(sample.id))
    for (const id of removed) delete trimmed.labels.labels[id]
    const result = validateDataset(trimmed.dataset, trimmed.labels)
    expect(result.ok).toBe(false)
    expect(result.errors.join('\n')).toMatch(/安全\/注入样本至少 30/u)
  })
})
