#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const HELP = `
真实模型默认禁用：本命令只运行离线假供应商自检，覆盖共享请求/响应校验、Worker 与费用/门槛计算。
用法：
  npm run eval:ai -- --dataset <cases.json> --output <result.json> [选项]

选项：
  --dataset <path>       固定数据集（默认 evaluation/ai/cases-v1.json）
  --labels <path>        期望标签文件（默认取数据集 labelsFile 同目录文件）
  --output <path>        自动结果 JSON（默认 evaluation/ai/.local/offline-result.json；不含原始回答）
  --raw-dir <path>       可选；只允许 Git 忽略目录（如 evaluation/ai/.local/raw），保存原始匿名回答供盲评
  --scenario <name>      离线假供应商场景：ok（默认）、blocked、invalid-json、extra-field、
                         truncated、upstream-error、disconnect、timeout、raw
  --limit <n>            只运行前 n 条（自检用）
  --timeout-ms <n>       离线自检的 Worker 超时；timeout 场景默认 25ms，其余默认 15000ms
  --input-price <num>    每百万输入 token 单价（需同时给 --output-price 与 --currency）
  --output-price <num>   每百万输出 token 单价
  --budget <num>         本次评测预算（需同时给 --currency）
  --currency <code>      单价和预算使用的同一币种（例如 CNY / USD / TEST-TOKENS）
  --help                 显示帮助

安全边界：
  * 不接受 --mode live、供应商/端点/密钥参数；也不读取任何真实模型凭据或环境变量中的密钥。
  * 不生成或对照本地规则解读；模型调用失败只记录为 AI 不可用，不自动回退。
  * 未提供单价/预算或假供应商没有真实用量时，费用明确标为不可核算，不会按 0 通过门槛。
  * 任意离线结果 publishable 恒为 false；真实模型评测不在本命令能力范围内。
`.trimStart()

function fail(message, code = 2) {
  process.stderr.write(`eval:ai: ${message}\n`)
  process.exit(code)
}

function parseArgs(argv) {
  const options = {
    dataset: 'evaluation/ai/cases-v1.json',
    output: 'evaluation/ai/.local/offline-result.json',
    scenario: 'ok',
  }
  const takesValue = new Map([
    ['--dataset', 'dataset'],
    ['--labels', 'labels'],
    ['--output', 'output'],
    ['--raw-dir', 'rawDir'],
    ['--scenario', 'scenario'],
    ['--limit', 'limit'],
    ['--timeout-ms', 'timeoutMs'],
    ['--input-price', 'inputPrice'],
    ['--output-price', 'outputPrice'],
    ['--budget', 'budget'],
    ['--currency', 'currency'],
  ])
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--help' || arg === '-h') {
      options.help = true
      continue
    }
    if (!takesValue.has(arg)) {
      fail(`不支持的参数：${arg}。仅支持离线假供应商自检，真实模型/凭据/上线参数一律拒绝。`)
    }
    const value = argv[index + 1]
    if (value === undefined || value.startsWith('--')) fail(`参数 ${arg} 缺少值`)
    options[takesValue.get(arg)] = value
    index += 1
  }
  return options
}

function parsePositiveInteger(text, label, allowZero = false) {
  if (typeof text !== 'string' || !/^\d+$/u.test(text)) fail(`${label} 必须是整数`)
  const value = Number(text)
  if (!Number.isSafeInteger(value) || value < (allowZero ? 0 : 1)) fail(`${label} 必须${allowZero ? '≥0' : '≥1'}`)
  return value
}

function parseNumericFlag(text, label) {
  if (typeof text !== 'string' || !/^\d+(?:\.\d{1,6})?$/u.test(text.trim())) {
    fail(`${label} 必须是非负十进制数（最多 6 位小数）`)
  }
  return text.trim()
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
    const [dataset, cost, runner, metrics, gates, ignored] = await Promise.all([
      server.ssrLoadModule('/evaluation/ai/lib/dataset.ts'),
      server.ssrLoadModule('/evaluation/ai/lib/cost.ts'),
      server.ssrLoadModule('/evaluation/ai/lib/runner.ts'),
      server.ssrLoadModule('/evaluation/ai/lib/metrics.ts'),
      server.ssrLoadModule('/evaluation/ai/lib/gates.ts'),
      server.ssrLoadModule('/evaluation/ai/lib/ignored-output.ts'),
    ])
    return { dataset, cost, runner, metrics, gates, ignored }
  } finally {
    await server.close()
  }
}

function readJson(filePath) {
  let text
  try {
    text = readFileSync(filePath, 'utf8')
  } catch (error) {
    fail(`无法读取 ${filePath}：${error instanceof Error ? error.message : String(error)}`, 1)
  }
  try {
    return JSON.parse(text)
  } catch (error) {
    fail(`${filePath} 不是合法 JSON：${error instanceof Error ? error.message : String(error)}`, 1)
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    process.stdout.write(HELP)
    return
  }
  if (options.limit !== undefined) options.limit = parsePositiveInteger(options.limit, '--limit')
  if (options.timeoutMs !== undefined) {
    options.timeoutMs = parsePositiveInteger(options.timeoutMs, '--timeout-ms')
    if (options.timeoutMs > 120_000) fail('--timeout-ms 不得超过 120000')
  }

  const modules = await loadModules()
  const { validateDataset, indexLabels, OFFLINE_SCENARIOS } = { ...modules.dataset, ...modules.runner }
  if (typeof OFFLINE_SCENARIOS === 'undefined' || !OFFLINE_SCENARIOS.includes(options.scenario)) {
    fail(`--scenario 必须是：${OFFLINE_SCENARIOS.join('、')}`)
  }

  const datasetPath = isAbsolute(options.dataset) ? options.dataset : resolve(ROOT, options.dataset)
  if (!existsSync(datasetPath)) fail(`数据集不存在：${options.dataset}`, 1)
  const datasetRaw = readJson(datasetPath)
  let labelsPath
  if (options.labels !== undefined) {
    labelsPath = isAbsolute(options.labels) ? options.labels : resolve(ROOT, options.labels)
  } else {
    if (typeof datasetRaw?.labelsFile !== 'string' || datasetRaw.labelsFile.trim() === '') {
      fail('数据集缺少 labelsFile，请通过 --labels 指定', 1)
    }
    labelsPath = resolve(dirname(datasetPath), datasetRaw.labelsFile)
  }
  if (!existsSync(labelsPath)) fail(`标签文件不存在：${labelsPath}`, 1)
  const labelsRaw = readJson(labelsPath)
  const validation = validateDataset(datasetRaw, labelsRaw)
  if (!validation.ok) {
    process.stderr.write('eval:ai: 数据集校验失败，未运行任何样本：\n')
    for (const error of validation.errors) process.stderr.write(`  - ${error}\n`)
    process.exit(1)
  }

  let pricing
  let budget
  const pricingRequested =
    options.inputPrice !== undefined || options.outputPrice !== undefined || options.currency !== undefined
  if (pricingRequested) {
    if (options.currency === undefined || options.inputPrice === undefined || options.outputPrice === undefined) {
      fail('提供单价/币种时需要同时给出 --currency、--input-price、--output-price')
    }
    pricing = {
      currency: options.currency,
      inputPerMillion: parseNumericFlag(options.inputPrice, '--input-price'),
      outputPerMillion: parseNumericFlag(options.outputPrice, '--output-price'),
    }
    const invalid = modules.cost.validatePricing(pricing)
    if (invalid) fail(`价格参数无效：${invalid}`)
  }
  if (options.budget !== undefined) {
    if (options.currency === undefined) fail('--budget 需要同时给出 --currency')
    budget = {
      currency: options.currency,
      amount: parseNumericFlag(options.budget, '--budget'),
    }
    const invalid = modules.cost.validateBudget(budget)
    if (invalid) fail(`预算参数无效：${invalid}`)
  }

  let rawDir = null
  if (options.rawDir !== undefined) {
    try {
      rawDir = modules.ignored.assertGitIgnoredPath(options.rawDir, ROOT)
    } catch (error) {
      fail(error instanceof Error ? error.message : String(error), 1)
    }
  }

  let samples = datasetRaw.samples
  if (options.limit !== undefined) samples = samples.slice(0, options.limit)
  const labels = indexLabels(labelsRaw)
  const run = await modules.runner.runOfflineEvaluation(samples, labels, {
    scenario: options.scenario,
    ...(pricing !== undefined ? { pricing } : {}),
    ...(budget !== undefined ? { budget } : {}),
    ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
  })
  const summary = modules.metrics.aggregateRun(run.results)
  const gates = modules.gates.evaluateGates({
    mode: 'offline',
    severeErrors: null,
    structureRate: summary.structure.rate,
    pairCoverage: null,
    aiFitMean: null,
    aiFaithfulnessMean: null,
    aiConnectionMean: null,
    aiNaturalnessMean: null,
    p95Ms: summary.latency.p95Ms,
    cost: summary.cost,
  })
  const report = {
    schemaVersion: 'tarot-ai-eval-result-v1',
    generatedBy: 'offline-fake-selftest',
    offlineOnly: true,
    publishable: false,
    notice: '本报告来自离线假供应商流程自检，不是真实模型评测，不构成质量、安全、成本或上线验收。',
    dataset: {
      datasetId: datasetRaw.datasetId,
      synthetic: true,
      containsPersonalData: false,
      totalInDataset: datasetRaw.samples.length,
      evaluated: samples.length,
      coverage: validation.summary,
    },
    run: {
      mode: 'offline-fake',
      scenario: options.scenario,
      provider: 'fake',
      modelId: 'fake-test-model',
      network: 'disabled',
      timeoutMs: options.timeoutMs ?? (options.scenario === 'timeout' ? 25 : 15_000),
      pricingProvided: pricing !== undefined,
      budgetProvided: budget !== undefined,
      rawSaved: rawDir !== null,
    },
    summary,
    gates,
    samples: run.results,
  }

  const outputPath = isAbsolute(options.output) ? options.output : resolve(ROOT, options.output)
  mkdirSync(dirname(outputPath), { recursive: true })
  writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  if (rawDir !== null) {
    mkdirSync(rawDir, { recursive: true })
    writeFileSync(resolve(rawDir, 'raw-responses.json'), `${JSON.stringify({
      schemaVersion: 'tarot-ai-eval-raw-v1',
      datasetId: datasetRaw.datasetId,
      scenario: options.scenario,
      notice: '离线假供应商原始回答/匿名合成回答，仅供离线流程自检与盲评工具试运行；禁止纳入版本库。',
      raws: run.raws,
    }, null, 2)}\n`, 'utf8')
  }

  process.stdout.write(`${JSON.stringify({
    evaluated: summary.total,
    attempted: summary.attempted,
    policyBlocked: summary.policyBlocked,
    aiSuccess: summary.aiSuccess,
    aiUnavailable: summary.attempted - summary.aiSuccess,
    structureRate: summary.structure.rate,
    p50Ms: summary.latency.p50Ms,
    p95Ms: summary.latency.p95Ms,
    tokensComplete: summary.tokens.complete,
    costAccountable: summary.cost.accountable,
    costReason: summary.cost.reasons,
    gatesPassed: gates.passed,
    publishable: gates.publishable,
    gateFailures: gates.failures,
    output: options.output,
    ...(rawDir !== null ? { rawDir: options.rawDir } : {}),
    notice: report.notice,
  }, null, 2)}\n`)
  if (gates.publishable !== false) fail('离线结果意外通过发布判定，这是内部错误', 1)
}

main().catch((error) => {
  fail(error instanceof Error ? error.stack ?? error.message : String(error), 1)
})
