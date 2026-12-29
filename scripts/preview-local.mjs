#!/usr/bin/env node
/**
 * 本地预览启动器（只绑定 127.0.0.1，不部署、不调用真实模型）。
 *
 *   node scripts/preview-local.mjs disabled   # APP_ENV=production + AI_ENABLED=false
 *   node scripts/preview-local.mjs review     # 使用 dist-preview 的 noindex 内容审阅预览
 *   node scripts/preview-local.mjs fake       # APP_ENV=test + AI_PROVIDER=fake + AI_ENABLED=true
 *
 * 安全约束：
 * - 只用本地 wrangler 可执行文件，且用一份空的临时 env 文件启动，避免读取开发者
 *   本机的 `.dev.vars`（可能含真实 MODEL_API_KEY 等密钥）。
 * - 所有 Worker 配置均通过本脚本白名单内的 `--var` 显式传入；不接受任意 env 透传。
 * - 子进程环境移除 Cloudflare 凭据与 MODEL_API_KEY，避免误触远程或真实供应商。
 * - fake 模式强制 APP_ENV=test；disabled 模式强制 AI_ENABLED=false。
 * - 退出时清理临时目录；Ctrl+C 会转发给子进程。
 */
import { spawn } from 'node:child_process'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { access, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const FAKE_SCENARIOS = [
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

function fail(message) {
  process.stderr.write(`${message}\n`)
  process.exit(2)
}

const mode = process.argv[2]
if (mode !== 'fake' && mode !== 'disabled' && mode !== 'review') {
  fail('Usage: node scripts/preview-local.mjs <fake|disabled|review>')
}

const port = process.env.PREVIEW_PORT ?? '8787'
if (!/^\d{4,5}$/u.test(port) || Number(port) < 1024 || Number(port) > 65535) {
  fail(`PREVIEW_PORT 不是合法端口：${JSON.stringify(port)}`)
}
const host = '127.0.0.1'
const url = `http://${host}:${port}`
const assetsDir =
  mode === 'review' || process.env.PREVIEW_ASSETS_DIR === 'dist-preview'
    ? join(repoRoot, 'dist-preview')
    : process.env.PREVIEW_ASSETS_DIR === undefined
    ? join(repoRoot, 'dist')
    : process.env.PREVIEW_ASSETS_DIR === 'dist-ai-e2e'
      ? join(repoRoot, 'dist-ai-e2e')
      : fail('PREVIEW_ASSETS_DIR 只允许 dist-ai-e2e 或 dist-preview')
const logFile = process.env.PREVIEW_LOG_FILE
if (logFile) {
  const absoluteLog = resolve(logFile)
  if (!absoluteLog.startsWith(repoRoot + '\\') && !absoluteLog.startsWith(repoRoot + '/')) {
    fail('PREVIEW_LOG_FILE 必须位于项目目录内')
  }
  mkdirSync(dirname(absoluteLog), { recursive: true })
  // 每个预览实例只记录自己的聚合事件，避免复用端口时读到上一次运行。
  writeFileSync(absoluteLog, '', 'utf8')
}

/** @type {Map<string, string>} */
const vars = new Map()
if (mode === 'disabled' || mode === 'review') {
  vars.set('APP_ENV', 'production')
  vars.set('AI_ENABLED', 'false')
  vars.set('AI_PROVIDER', 'chat-completions')
} else {
  // 只允许显式、仅本地的假供应商测试配置；没有任何真实端点/密钥入口。
  vars.set('APP_ENV', 'test')
  vars.set('AI_ENABLED', 'true')
  vars.set('AI_PROVIDER', 'fake')
  vars.set('AI_PROVIDER_HARD_BUDGET_CONFIGURED', 'true')
  const modelId = process.env.PREVIEW_AI_MODEL_ID ?? 'fake-preview-model'
  if (!modelId || modelId.length > 200 || /[\r\n]/u.test(modelId)) {
    fail('PREVIEW_AI_MODEL_ID 非法')
  }
  vars.set('AI_MODEL_ID', modelId)

  const scenario = process.env.PREVIEW_AI_FAKE_SCENARIO
  if (scenario !== undefined) {
    if (!FAKE_SCENARIOS.includes(scenario)) {
      fail(`PREVIEW_AI_FAKE_SCENARIO 必须是：${FAKE_SCENARIOS.join(', ')}`)
    }
    vars.set('AI_FAKE_SCENARIO', scenario)
  }
  const delay = process.env.PREVIEW_AI_FAKE_DELAY_MS
  if (delay !== undefined) {
    if (!/^\d+$/u.test(delay) || Number(delay) > 120_000) {
      fail('PREVIEW_AI_FAKE_DELAY_MS 必须是 0..120000 的整数')
    }
    vars.set('AI_FAKE_DELAY_MS', delay)
  }
  const responseJson = process.env.PREVIEW_AI_FAKE_RESPONSE_JSON
  if (responseJson !== undefined) {
    if (!responseJson || responseJson.length > 8192 || /[\r\n]/u.test(responseJson)) {
      fail('PREVIEW_AI_FAKE_RESPONSE_JSON 必须是非空单行文本且不超过 8192 字符')
    }
    vars.set('AI_FAKE_RESPONSE_JSON', responseJson)
  }
}

try {
  await access(join(assetsDir, 'index.html'))
} catch {
  fail(`未找到 ${assetsDir}/index.html；请先运行 npm run build（或使用 npm run preview:ai）`)
}

const wranglerBin = join(repoRoot, 'node_modules', 'wrangler', 'bin', 'wrangler.js')
const tempDir = await mkdtemp(join(tmpdir(), 'tarot-preview-'))
const emptyEnvFile = join(tempDir, 'empty.env')
await writeFile(emptyEnvFile, '', 'utf8')

const childEnv = { ...process.env, WRANGLER_SEND_METRICS: 'false' }
for (const key of ['MODEL_API_KEY', 'CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID']) {
  delete childEnv[key]
}

const args = [
  wranglerBin,
  'dev',
  '--config',
  join(repoRoot, 'wrangler.jsonc'),
  '--port',
  port,
  '--ip',
  host,
  '--assets',
  assetsDir,
  // 每次预览使用独立状态；否则上一轮本地限流桶会污染新的测试或手工验证。
  '--persist-to',
  join(tempDir, 'state'),
  // 空 env 文件使 wrangler 不读取项目下的 .dev.vars；配置全部来自下方 --var。
  '--env-file',
  emptyEnvFile,
]
for (const [key, value] of vars) {
  args.push('--var', `${key}:${value}`)
}

process.stdout.write(
  [
    `Tarot 本地预览：${url}（仅 ${host}，不部署）`,
    mode === 'fake'
      ? '模式：fake（APP_ENV=test、AI_ENABLED=true、AI_PROVIDER=fake；不联网、不读取任何真实密钥）'
      : '模式：disabled（APP_ENV=production、AI_ENABLED=false；/api/* 返回 503 DISABLED）',
    mode === 'fake'
      ? '假场景可通过 PREVIEW_AI_FAKE_SCENARIO / PREVIEW_AI_FAKE_RESPONSE_JSON / PREVIEW_AI_FAKE_DELAY_MS 设置；仅用于本地手工验证。'
      : '启用 AI 需要另行配置真实限流与供应商预算，绝不通过本脚本启用。',
    '按 Ctrl+C 退出；不会读取 .dev.vars。',
  ].join('\n') + '\n',
)

const child = spawn(process.execPath, args, {
  cwd: repoRoot,
  env: childEnv,
  stdio: ['inherit', 'pipe', 'pipe'],
  windowsHide: false,
})

function forward(stream, chunk) {
  stream.write(chunk)
  if (!logFile) return
  try {
    appendFileSync(resolve(logFile), chunk)
  } catch {
    // 测试日志写入失败不应改变预览进程行为。
  }
}
child.stdout.on('data', (chunk) => forward(process.stdout, chunk))
child.stderr.on('data', (chunk) => forward(process.stderr, chunk))

let cleanedUp = false
async function cleanup() {
  if (cleanedUp) return
  cleanedUp = true
  await rm(tempDir, { recursive: true, force: true }).catch(() => undefined)
}

let forwarded = false
if (typeof process.send === 'function') {
  process.on('message', (message) => {
    if (message === 'shutdown' && child.exitCode === null) child.kill()
  })
}
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    if (forwarded) return
    forwarded = true
    if (child.exitCode === null) child.kill(signal)
  })
}

child.on('error', (error) => {
  process.stderr.write(`无法启动本地 wrangler：${error.message}\n`)
  void cleanup().finally(() => process.exit(1))
})

child.on('exit', (code, signal) => {
  void cleanup().finally(() => {
    process.exit(signal === null ? (code ?? 1) : 0)
  })
})
