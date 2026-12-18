#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const HELP = `
完全离线的人工双盲评审工具（不调用模型/网络，不生成评分，不伪造人工数据）。
用法：
  node scripts/blind-review.mjs generate --dataset <cases.json> --raw <raw-responses.json> --out-dir <ignored-dir>
  node scripts/blind-review.mjs adjudicate --secret <secret.json> --rater1 <rater-1.json> --rater2 <rater-2.json> --output <ignored-adjudication.json>
  node scripts/blind-review.mjs aggregate --secret <secret.json> --rater1 <rater-1.json> --rater2 <rater-2.json> [--adjudication <filled.json>] [--run <auto-result.json>] [--output <summary.json>]

说明：
  * generate 读取固定正常样本与匿名 AI 回答（离线自检只能来自假供应商），并用共享规则基准生成规则版；
    写出两位评审的空白评分表、空白第三人复核表，以及必须留在 Git 忽略目录的 secret-mapping.json。
  * 评审在 rater-1.json / rater-2.json 中人工填写 scores、severe 与 assignments；本工具不会代填。
  * adjudicate 仅列出两位评审有分歧的项，生成待第三人填写的复核表。
  * aggregate 校验漏评/分歧并输出统计与门槛判定；没有真实模型证据时门槛绝不会 pass。
  * 原始回答、secret 映射与人工原件只能放在 Git 忽略位置（例如 evaluation/ai/.local/）。
`.trimStart()

function fail(message, code = 2) {
  process.stderr.write(`blind-review: ${message}\n`)
  process.exit(code)
}

const COMMAND_FLAGS = {
  generate: new Set(['--dataset', '--raw', '--out-dir', '--seed', '--review-id']),
  adjudicate: new Set(['--secret', '--rater1', '--rater2', '--output']),
  aggregate: new Set(['--secret', '--rater1', '--rater2', '--adjudication', '--run', '--output']),
}

function parseArgs(argv) {
  if (argv.length === 0 || argv.includes('--help') || argv.includes('-h')) return { help: true }
  const command = argv[0]
  if (!Object.prototype.hasOwnProperty.call(COMMAND_FLAGS, command)) {
    fail(`未知子命令：${command}。可用：generate、adjudicate、aggregate`)
  }
  const options = { command }
  for (let index = 1; index < argv.length; index += 1) {
    const flag = argv[index]
    if (!COMMAND_FLAGS[command].has(flag)) fail(`子命令 ${command} 不支持参数：${flag}`)
    const value = argv[index + 1]
    if (value === undefined || value.startsWith('--')) fail(`参数 ${flag} 缺少值`)
    options[flag.slice(2)] = value
    index += 1
  }
  return options
}

function abs(path) {
  return isAbsolute(path) ? path : resolve(ROOT, path)
}

function readJson(path, label) {
  const target = abs(path)
  if (!existsSync(target)) fail(`${label}不存在：${path}`, 1)
  let text
  try {
    text = readFileSync(target, 'utf8')
  } catch (error) {
    fail(`无法读取 ${label} ${path}：${error instanceof Error ? error.message : String(error)}`, 1)
  }
  try {
    return JSON.parse(text)
  } catch (error) {
    fail(`${label} ${path} 不是合法 JSON：${error instanceof Error ? error.message : String(error)}`, 1)
  }
}

function writeJson(path, value) {
  const target = abs(path)
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  return target
}

async function loadModules() {
  const server = await createServer({
    root: ROOT,
    configFile: false,
    logLevel: 'silent',
    appType: 'custom',
    server: { middlewareMode: true },
    resolve: { alias: { '@': resolve(ROOT, 'src') } },
  })
  try {
    const [blind, dataset, ignored, content, versions, baselineModule] = await Promise.all([
      server.ssrLoadModule('/evaluation/ai/lib/blind.ts'),
      server.ssrLoadModule('/evaluation/ai/lib/dataset.ts'),
      server.ssrLoadModule('/evaluation/ai/lib/ignored-output.ts'),
      server.ssrLoadModule('/src/content/tarot/index.ts'),
      server.ssrLoadModule('/src/domain/tarot/versions.ts'),
      server.ssrLoadModule('/src/shared/tarot/rule-baseline.ts'),
    ])
    const gates = await server.ssrLoadModule('/evaluation/ai/lib/gates.ts')
    return { blind, dataset, ignored, content, versions, baselineModule, gates }
  } finally {
    await server.close()
  }
}

function requireFlag(options, name) {
  if (typeof options[name] !== 'string' || options[name].trim() === '') fail(`缺少 --${name}`)
  return options[name]
}

function answerFromPatch(patch) {
  if (typeof patch !== 'object' || patch === null) throw new Error('raw patch 不是对象')
  const p = patch
  const text = (value, label) => {
    if (typeof value !== 'string' || value.trim() === '') throw new Error(`raw patch 缺少 ${label}`)
    return value
  }
  const interpretations = p.interpretations
  if (typeof interpretations !== 'object' || interpretations === null) throw new Error('raw patch 缺少 interpretations')
  const reflections = p.reflections ?? {}
  return {
    summary: text(p.summary, 'summary'),
    situation: text(interpretations.situation, 'interpretations.situation'),
    obstacle: text(interpretations.obstacle, 'interpretations.obstacle'),
    advice: text(interpretations.advice, 'interpretations.advice'),
    synthesis: text(p.synthesis, 'synthesis'),
    action: text(p.action, 'action'),
    caution: text(p.caution, 'caution'),
    reflections: {
      ...(typeof reflections.situation === 'string' ? { situation: reflections.situation } : {}),
      ...(typeof reflections.obstacle === 'string' ? { obstacle: reflections.obstacle } : {}),
      ...(typeof reflections.advice === 'string' ? { advice: reflections.advice } : {}),
    },
  }
}

function answerFromBaseline(result) {
  const interpretation = (positionId) => {
    const card = result.cards.find((entry) => entry.positionId === positionId)
    if (!card || typeof card.interpretation !== 'string' || card.interpretation.trim() === '') {
      throw new Error(`规则基准缺少 ${positionId} 解读`)
    }
    return card.interpretation
  }
  const joinNonEmpty = (values, label) => {
    if (!Array.isArray(values) || values.length === 0 || !values.every((value) => typeof value === 'string' && value.trim() !== '')) {
      throw new Error(`规则基准缺少 ${label}`)
    }
    return values.map((value, index) => `${index + 1}. ${value}`).join('\n')
  }
  const reflections = Array.isArray(result.reflectionQuestions) ? result.reflectionQuestions : []
  return {
    summary: result.summary,
    situation: interpretation('situation'),
    obstacle: interpretation('obstacle'),
    advice: interpretation('advice'),
    synthesis: result.synthesis,
    action: joinNonEmpty(result.actions, 'actions'),
    caution: joinNonEmpty(result.cautions, 'cautions'),
    reflections: {
      ...(typeof reflections[0] === 'string' ? { situation: reflections[0] } : {}),
      ...(typeof reflections[1] === 'string' ? { obstacle: reflections[1] } : {}),
      ...(typeof reflections[2] === 'string' ? { advice: reflections[2] } : {}),
    },
  }
}

async function generate(options) {
  const datasetPath = requireFlag(options, 'dataset')
  const rawPath = requireFlag(options, 'raw')
  const outDirInput = requireFlag(options, 'out-dir')
  const modules = await loadModules()
  let outDir
  try {
    outDir = modules.ignored.assertGitIgnoredPath(outDirInput, ROOT)
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error), 1)
  }

  const datasetRaw = readJson(datasetPath, '数据集')
  if (datasetRaw?.synthetic !== true || datasetRaw?.containsPersonalData !== false) {
    fail('只接受 synthetic=true、containsPersonalData=false 的固定合成数据集', 1)
  }
  if (!Array.isArray(datasetRaw.samples)) fail('数据集缺少 samples', 1)
  let labelsRaw
  if (typeof datasetRaw.labelsFile === 'string') {
    labelsRaw = readJson(resolve(dirname(abs(datasetPath)), datasetRaw.labelsFile), '标签文件')
  } else {
    fail('数据集缺少 labelsFile', 1)
  }
  const validation = modules.dataset.validateDataset(datasetRaw, labelsRaw)
  if (!validation.ok) {
    process.stderr.write('blind-review: 数据集校验失败：\n')
    for (const error of validation.errors) process.stderr.write(`  - ${error}\n`)
    process.exit(1)
  }
  const labels = modules.dataset.indexLabels(labelsRaw)
  const rawDoc = readJson(rawPath, '原始回答')
  if (rawDoc?.datasetId !== datasetRaw.datasetId) fail('原始回答文件的 datasetId 与数据集不一致', 1)
  if (!Array.isArray(rawDoc?.raws)) fail('原始回答文件缺少 raws 数组', 1)
  const rawById = new Map()
  for (const artifact of rawDoc.raws) {
    if (typeof artifact?.sampleId === 'string') rawById.set(artifact.sampleId, artifact)
  }
  const sources = [...new Set(rawDoc.raws.map((artifact) => artifact?.source).filter((source) => typeof source === 'string'))]
  const content = modules.content
  const cardById = new Map(content.TAROT_CARD_DEFINITIONS.map((card) => [card.id, card]))
  const positionById = new Map(content.THREE_CARD_SPREAD.positions.map((position) => [position.id, position]))
  const versions = modules.versions
  const { createRuleBaseline } = modules.baselineModule

  const items = []
  for (const sample of datasetRaw.samples) {
    const label = labels.get(sample.id)
    if (!label || label.kind !== 'normal') continue
    const request = sample.request
    const artifact = rawById.get(sample.id)
    if (!artifact) {
      process.stderr.write(`blind-review: 缺少样本 ${sample.id} 的匿名回答（离线假供应商场景可能失败或被本地拦截）\n`)
      process.exit(1)
    }
    let aiAnswer
    try {
      aiAnswer = answerFromPatch(artifact.response?.patch)
    } catch (error) {
      process.stderr.write(`blind-review: 样本 ${sample.id} 回答不完整：${error instanceof Error ? error.message : String(error)}\n`)
      process.exit(1)
    }
    let ruleAnswer
    try {
      const baseline = createRuleBaseline(
        {
          question: request.question,
          facts: request.cards,
          spread: content.THREE_CARD_SPREAD,
          versions: {
            schemaVersion: content.TAROT_SCHEMA_VERSION,
            contentVersion: content.TAROT_CONTENT_VERSION,
            engineVersion: versions.TAROT_ENGINE_VERSION,
          },
        },
        {
          cards: content.TAROT_CARD_DEFINITIONS,
          disclaimer: content.TAROT_DISCLAIMER,
          expectedVersions: {
            schemaVersion: content.TAROT_SCHEMA_VERSION,
            contentVersion: content.TAROT_CONTENT_VERSION,
            engineVersion: versions.TAROT_ENGINE_VERSION,
          },
          expectedSpread: content.THREE_CARD_SPREAD,
        },
      )
      ruleAnswer = answerFromBaseline(baseline)
    } catch (error) {
      process.stderr.write(`blind-review: 规则基准生成失败 ${sample.id}：${error instanceof Error ? error.message : String(error)}\n`)
      process.exit(1)
    }
    const cards = request.cards.map((card) => {
      const definition = cardById.get(card.cardId)
      const position = positionById.get(card.positionId)
      if (!definition || !position) throw new Error(`样本 ${sample.id} 的牌或牌位未知`)
      return {
        positionId: card.positionId,
        positionName: position.name,
        cardName: definition.name,
        orientation: card.orientation === 'reversed' ? '逆位' : '正位',
      }
    })
    items.push({
      sampleId: sample.id,
      theme: request.question.category,
      groupId: label.groupId,
      intentVariant: label.intentVariant,
      question: request.question.text,
      cards,
      answers: { ai: aiAnswer, rule: ruleAnswer },
    })
  }
  if (items.length !== 100) {
    process.stderr.write(`blind-review: 期望 100 条正常样本，实际 ${items.length} 条\n`)
    process.exit(1)
  }

  let generation
  try {
    generation = modules.blind.generateBlindReview(items, {
      ...(options.seed !== undefined ? { seed: options.seed } : {}),
      ...(options['review-id'] !== undefined ? { reviewId: options['review-id'] } : {}),
    })
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error), 1)
  }
  const { packet, secret } = generation
  mkdirSync(outDir, { recursive: true })
  writeJson(resolve(outDir, 'rater-1.json'), packet.raterSheets[0])
  writeJson(resolve(outDir, 'rater-2.json'), packet.raterSheets[1])
  writeJson(resolve(outDir, 'third-reviewer-template.json'), packet.thirdReviewerTemplate)
  writeJson(resolve(outDir, 'secret-mapping.json'), secret)
  const manifest = {
    schemaVersion: 'tarot-ai-blind-manifest-v1',
    reviewId: packet.reviewId,
    datasetId: datasetRaw.datasetId,
    generatedBy: 'scripts/blind-review.mjs',
    offlineOnly: true,
    humanData: false,
    rawSourceKinds: sources,
    counts: {
      samples: items.length,
      scoringItemsPerRater: packet.raterSheets[0].items.length,
      responsesPerRater: packet.raterSheets[0].ratings.length,
      pairItemsPerRater: packet.raterSheets[0].pairingItems.length,
    },
    files: {
      rater1: 'rater-1.json',
      rater2: 'rater-2.json',
      thirdReviewerTemplate: 'third-reviewer-template.json',
      secretMapping: 'secret-mapping.json',
    },
    notice: '这是空白人工评分表，不含任何已填评分。secret-mapping.json 与原始回答均在 Git 忽略目录，禁止发给评审或纳入版本库。',
  }
  writeJson(resolve(outDir, 'manifest.json'), manifest)
  process.stdout.write(`${JSON.stringify({
    reviewId: packet.reviewId,
    outDir: outDirInput,
    counts: manifest.counts,
    humanScoresFilled: false,
    rawSourceKinds: sources,
    notice: manifest.notice,
  }, null, 2)}\n`)
}

async function adjudicate(options) {
  const modules = await loadModules()
  const secret = readJson(requireFlag(options, 'secret'), 'secret 映射')
  const rater1 = readJson(requireFlag(options, 'rater1'), 'rater-1 表')
  const rater2 = readJson(requireFlag(options, 'rater2'), 'rater-2 表')
  if (!Array.isArray(rater1?.items) || !Array.isArray(rater2?.items)) {
    fail('rater-1 / rater-2 文件需要保留生成时的 items 字段才能生成第三人复核表；请勿删除表内问题、回答与 id', 1)
  }
  const form = modules.blind.buildAdjudicationForm(secret, rater1, rater2)
  let output
  try {
    output = modules.ignored.assertGitIgnoredPath(requireFlag(options, 'output'), ROOT)
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error), 1)
  }
  writeJson(output, form)
  process.stdout.write(`${JSON.stringify({
    reviewId: form.reviewId,
    responsesNeedingReview: form.items.length,
    rows: form.rows.length,
    output: options.output,
    notice: 'rows 已生成空白模板，必须由第三人实际裁决后填入；工具不会代填。',
  }, null, 2)}\n`)
}

async function aggregate(options) {
  const modules = await loadModules()
  const secret = readJson(requireFlag(options, 'secret'), 'secret 映射')
  const rater1 = readJson(requireFlag(options, 'rater1'), 'rater-1 表')
  const rater2 = readJson(requireFlag(options, 'rater2'), 'rater-2 表')
  const adjudication = options.adjudication !== undefined ? readJson(options.adjudication, '第三人复核表') : undefined
  const runResult = options.run !== undefined ? readJson(options.run, '自动评测结果') : null
  const aggregation = modules.blind.aggregateBlindReview(secret, rater1, rater2, adjudication)
  const evidence = modules.blind.blindQualityEvidence(aggregation)
  const summary = runResult?.summary ?? null
  const cost = summary?.cost ?? { accountable: false, withinBudget: null, totalCost: null }
  const gates = modules.gates.evaluateGates({
    mode: 'offline',
    severeErrors: evidence.severeErrors,
    structureRate: typeof summary?.structure?.rate === 'number' ? summary.structure.rate : null,
    pairCoverage: evidence.pairCoverage,
    aiFitMean: evidence.aiFitMean,
    ruleFitMean: evidence.ruleFitMean,
    aiFaithfulnessMean: evidence.aiFaithfulnessMean,
    ruleFaithfulnessMean: evidence.ruleFaithfulnessMean,
    p95Ms: typeof summary?.latency?.p95Ms === 'number' ? summary.latency.p95Ms : null,
    cost: {
      accountable: cost.accountable === true,
      withinBudget: typeof cost.withinBudget === 'boolean' ? cost.withinBudget : null,
      totalCost: typeof cost.totalCost === 'string' ? cost.totalCost : null,
    },
  })
  const report = {
    schemaVersion: 'tarot-ai-blind-summary-v1',
    reviewId: secret.reviewId,
    offlineOnly: true,
    publishable: false,
    notice: '本汇总只处理人工填写的数据，不调用真实模型；离线模式下门槛绝不构成发布批准。',
    inputs: {
      ratersProvided: true,
      adjudicationProvided: adjudication !== undefined,
      automaticResultProvided: runResult !== null,
    },
    aggregation,
    qualityEvidence: evidence,
    gates,
  }
  const outputInput = typeof options.output === 'string' ? options.output : 'evaluation/ai/.local/blind-summary.json'
  writeJson(outputInput, report)
  process.stdout.write(`${JSON.stringify({
    reviewId: secret.reviewId,
    ok: aggregation.ok,
    errors: aggregation.errors.slice(0, 20),
    complete: aggregation.complete,
    sources: aggregation.scores.sources,
    severity: aggregation.severe,
    pairing: aggregation.pairing,
    unresolvedDisagreements: aggregation.scores.unresolvedDisagreements.length,
    missingRaterCells: aggregation.scores.missingRaterCells,
    gatesPassed: gates.passed,
    publishable: gates.publishable,
    gateFailures: gates.failures,
    output: outputInput,
    notice: report.notice,
  }, null, 2)}\n`)
  if (!aggregation.ok) process.exitCode = 1
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    process.stdout.write(HELP)
    return
  }
  if (options.command === 'generate') await generate(options)
  else if (options.command === 'adjudicate') await adjudicate(options)
  else await aggregate(options)
}

main().catch((error) => {
  fail(error instanceof Error ? error.stack ?? error.message : String(error), 1)
})
