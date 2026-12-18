#!/usr/bin/env node
/**
 * 本地真实 DeepSeek 调试入口（显式执行，仅绑定 127.0.0.1，不部署）。
 *
 * 流程：读取被 Git 忽略的 .dev.vars.live.local → 预检密钥与模型
 * → 用公开 VITE_* 构建独立 dist-ai-live → 扫描产物不含密钥 → 启动本地 Wrangler。
 * 本脚本自身不发送模型请求；只有用户在本机页面确认并点击发送才会真实调用。
 */
import { spawn } from 'node:child_process'
import { Buffer } from 'node:buffer'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { auditWebArtifacts, formatAuditIssues } from './audit-web-artifacts.mjs'
import {
  LIVE_CONFIG_FILENAME,
  buildWranglerArgs,
  formatWorkerSecretEnv,
  prepareLiveConfig,
  redactSecrets,
} from './lib/live-local-config.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')

class LaunchError extends Error {}

function parsePort(raw) {
  if (typeof raw !== 'string' || !/^\d{4,5}$/u.test(raw)) {
    throw new LaunchError('TAROT_LIVE_PORT 必须是 1024–65535 的端口号')
  }
  const port = Number(raw)
  if (!Number.isSafeInteger(port) || port < 1024 || port > 65535) {
    throw new LaunchError('TAROT_LIVE_PORT 必须是 1024–65535 的端口号')
  }
  return port
}

/** 只继承运行 Node/子工具所需的系统变量，不继承任何模型密钥或 Cloudflare 凭据。 */
function safeSystemEnv() {
  const output = {}
  for (const key of [
    'PATH',
    'Path',
    'SYSTEMROOT',
    'SystemRoot',
    'COMSPEC',
    'ComSpec',
    'PATHEXT',
    'WINDIR',
    'windir',
    'HOME',
    'USERPROFILE',
    'APPDATA',
    'LOCALAPPDATA',
    'TEMP',
    'TMP',
    'TMPDIR',
    'LANG',
    'LC_ALL',
    'NUMBER_OF_PROCESSORS',
    'PROCESSOR_ARCHITECTURE',
    'OS',
  ]) {
    if (typeof process.env[key] === 'string') output[key] = process.env[key]
  }
  return output
}

/** 按完整行脱敏；即使 Wrangler 意外打印密钥，也不会进入终端。 */
function createRedactedForwarder(destination, secrets) {
  let pending = ''
  return {
    push(chunk) {
      pending += chunk.toString()
      let newline = pending.indexOf('\n')
      while (newline >= 0) {
        const line = pending.slice(0, newline + 1)
        pending = pending.slice(newline + 1)
        destination.write(redactSecrets(line, secrets))
        newline = pending.indexOf('\n')
      }
    },
    flush() {
      if (pending.length > 0) destination.write(redactSecrets(pending, secrets))
      pending = ''
    },
  }
}

function runBuild(publicEnv, secrets) {
  const viteBin = join(repoRoot, 'node_modules', 'vite', 'bin', 'vite.js')
  const assetsDir = join(repoRoot, 'dist-ai-live')
  return new Promise((resolveBuild, reject) => {
    const child = spawn(
      process.execPath,
      [viteBin, 'build', '--mode', 'ai-live', '--outDir', assetsDir, '--emptyOutDir'],
      {
        cwd: repoRoot,
        // 只把页面公开披露交给 Vite；API Key 从不进入构建进程。
        env: { ...safeSystemEnv(), ...publicEnv },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: false,
      },
    )
    const stdout = createRedactedForwarder(process.stdout, secrets)
    const stderr = createRedactedForwarder(process.stderr, secrets)
    child.stdout.on('data', (chunk) => stdout.push(chunk))
    child.stderr.on('data', (chunk) => stderr.push(chunk))
    child.on('error', (error) => reject(new LaunchError(`无法启动 Vite：${error.message}`)))
    child.on('exit', (code, signal) => {
      stdout.flush()
      stderr.flush()
      if (signal === null && code === 0) resolveBuild(assetsDir)
      else reject(new LaunchError('前端构建失败，未启动本地服务'))
    })
  })
}

async function findSecretInDirectory(root, secret) {
  const needle = Buffer.from(secret, 'utf8')
  const entries = await readdir(root, { withFileTypes: true })
  for (const entry of entries) {
    const path = join(root, entry.name)
    if (entry.isDirectory()) {
      const found = await findSecretInDirectory(path, secret)
      if (found !== null) return found
    } else if (entry.isFile()) {
      const bytes = await readFile(path)
      if (bytes.includes(needle)) return relative(repoRoot, path)
    }
  }
  return null
}

async function main() {
  const configPath = join(repoRoot, LIVE_CONFIG_FILENAME)
  let configText
  try {
    configText = await readFile(configPath, 'utf8')
  } catch {
    throw new LaunchError(
      `请先把 .dev.vars.live.example 复制为 ${LIVE_CONFIG_FILENAME} 并完成本机配置；该文件已被 Git 忽略。`,
    )
  }
  const prepared = prepareLiveConfig(configText)
  if (!prepared.ok) {
    throw new LaunchError(`本地真实调试配置未通过检查：\n- ${prepared.errors.join('\n- ')}`)
  }
  const config = prepared.config
  const secrets = [config.apiKey]
  const port = parsePort(process.env.TAROT_LIVE_PORT ?? '8787')
  const host = '127.0.0.1'
  const url = `http://${host}:${port}`

  process.stdout.write(
    [
      '正在构建仅本机使用的 AI 实时调试前端（公开披露不含密钥）…',
      `供应商：${config.providerName}`,
      `模型：${config.modelId}（官方固定端点；非思考、非流式）`,
      '配置检查通过。真实请求可能产生费用；只有你在页面确认并点击发送后才会调用。',
      '',
    ].join('\n'),
  )

  const assetsDir = await runBuild(config.publicEnv, secrets)
  const leakedAt = await findSecretInDirectory(assetsDir, config.apiKey)
  if (leakedAt !== null) {
    throw new LaunchError(`安全扫描发现构建产物含密钥（${leakedAt}），已停止且未启动服务`)
  }
  const audit = await auditWebArtifacts({ distRoot: assetsDir })
  if (!audit.ok) {
    process.stderr.write(`${redactSecrets(formatAuditIssues(audit), secrets)}\n`)
    throw new LaunchError('构建产物审计未通过，已停止且未启动服务')
  }
  process.stdout.write('构建产物密钥扫描与公开产物审计通过。\n')

  const tempDir = await mkdtemp(join(tmpdir(), 'tarot-live-'))
  const envFile = join(tempDir, 'worker.env')
  let child
  let cleaned = false
  const cleanup = async () => {
    if (cleaned) return
    cleaned = true
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined)
  }
  try {
    await writeFile(envFile, formatWorkerSecretEnv(config.apiKey), {
      encoding: 'utf8',
      mode: 0o600,
      flag: 'wx',
    })
    const wranglerBin = join(repoRoot, 'node_modules', 'wrangler', 'bin', 'wrangler.js')
    const args = buildWranglerArgs({
      wranglerBin,
      repoRoot,
      assetsDir,
      envFile,
      stateDir: join(tempDir, 'state'),
      port,
      workerVars: config.workerVars,
    })
    process.stdout.write(
      [
        `本地真实调试地址：${url}（仅 ${host}，不部署）`,
        '请完成抽牌、进入结果页阅读披露，再自行点击同意并发送；本脚本不会代你发起模型请求。',
        '密钥只交给本机 Wrangler 子进程；日志已脱敏，失败分类只记录状态码与安全枚举。',
        '按 Ctrl+C 停止；临时状态和密钥副本会清理。',
        '',
      ].join('\n'),
    )
    child = spawn(process.execPath, args, {
      cwd: repoRoot,
      // 密钥只在本地临时 env 文件中，不进入命令行参数；子进程环境不含密钥。
      env: { ...safeSystemEnv(), WRANGLER_SEND_METRICS: 'false' },
      stdio: ['inherit', 'pipe', 'pipe'],
      windowsHide: false,
    })
  } catch (error) {
    await cleanup()
    throw new LaunchError(`无法准备本地 Wrangler：${error.message}`)
  }

  const stdout = createRedactedForwarder(process.stdout, secrets)
  const stderr = createRedactedForwarder(process.stderr, secrets)
  child.stdout.on('data', (chunk) => stdout.push(chunk))
  child.stderr.on('data', (chunk) => stderr.push(chunk))

  let forwarded = false
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
      if (forwarded) return
      forwarded = true
      if (child.exitCode === null) child.kill(signal)
    })
  }
  child.on('error', (error) => {
    stdout.flush()
    stderr.flush()
    process.stderr.write(`无法启动本地 Wrangler：${error.message}\n`)
    void cleanup().finally(() => process.exit(1))
  })
  child.on('exit', (code, signal) => {
    stdout.flush()
    stderr.flush()
    void cleanup().finally(() => {
      process.exit(signal === null ? (code ?? 1) : 0)
    })
  })
}

main().catch((error) => {
  process.stderr.write(`${error instanceof LaunchError ? error.message : '本地调试启动失败'}\n`)
  process.exitCode = 2
})
