import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { resolve } from 'node:path'
import process from 'node:process'

export type AiServerMode = 'fake' | 'disabled'

export interface AiServerOptions {
  readonly name: string
  readonly mode: AiServerMode
  readonly port?: number
  readonly scenario?: string
  readonly delayMs?: number
  readonly responseJson?: string
}

export interface AiMetric {
  readonly event: 'ai_interpretation'
  readonly status: number
  readonly code?: string
  readonly durationMs?: number
  readonly modelId?: string
  readonly promptVersion?: string
  readonly inputTokens?: number
  readonly outputTokens?: number
  readonly totalTokens?: number
}

export interface AiTestServer {
  readonly origin: string
  readonly port: number
  readonly logPath: string
  readonly process: ChildProcess
  stop(): Promise<void>
}

function sleep(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms))
}

function freePort(): Promise<number> {
  return new Promise((done, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (address === null || typeof address === 'string') {
        server.close()
        reject(new Error('无法分配本地测试端口'))
        return
      }
      const { port } = address
      server.close((error) => (error ? reject(error) : done(port)))
    })
  })
}

export function resolveLogPath(path: string): string {
  return resolve(process.cwd(), path)
}

/**
 * 只读取 Worker 输出的聚合指标。日志可能含 ANSI 控制序列或前缀，不解析其他文字。
 */
export function readMetrics(logPath: string): AiMetric[] {
  const absolute = resolveLogPath(logPath)
  if (!existsSync(absolute)) return []
  const text = readFileSync(absolute, 'utf8')
  const metrics: AiMetric[] = []
  for (const line of text.split(/\r?\n/u)) {
    const start = line.indexOf('{"event":"ai_interpretation"')
    if (start < 0) continue
    const end = line.lastIndexOf('}')
    if (end < start) continue
    try {
      const parsed = JSON.parse(line.slice(start, end + 1)) as AiMetric
      if (parsed.event === 'ai_interpretation') metrics.push(parsed)
    } catch {
      // 被截断的构建/启动日志不属于指标；不把其他输出猜成 JSON。
    }
  }
  return metrics
}

/** Worker 只有越过限流和预算守卫才会调用供应商并返回这些状态。 */
export function upstreamInvocations(metrics: readonly AiMetric[]): AiMetric[] {
  return metrics.filter(
    (metric) => metric.status === 200 || metric.status === 422 || metric.status === 502 || metric.status === 504,
  )
}

export async function startAiServer(options: AiServerOptions): Promise<AiTestServer> {
  if (options.mode === 'disabled' && (options.scenario || options.delayMs || options.responseJson)) {
    throw new Error('disabled 模式不接受假供应商场景')
  }
  if (options.scenario !== undefined && options.scenario !== 'ok' && options.responseJson !== undefined) {
    throw new Error('responseJson 只用于 raw 场景')
  }
  const port = options.port ?? (await freePort())
  const origin = `http://127.0.0.1:${port}`
  const logPath = resolve(process.cwd(), 'test-results', 'ai-e2e', `${options.name}-${port}.log`)
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PREVIEW_PORT: String(port),
    PREVIEW_ASSETS_DIR: 'dist-ai-e2e',
    PREVIEW_LOG_FILE: logPath,
    PREVIEW_AI_FAKE_SCENARIO: options.scenario ?? 'ok',
  }
  if (options.delayMs !== undefined) env.PREVIEW_AI_FAKE_DELAY_MS = String(options.delayMs)
  else delete env.PREVIEW_AI_FAKE_DELAY_MS
  if (options.responseJson !== undefined) env.PREVIEW_AI_FAKE_RESPONSE_JSON = options.responseJson
  else delete env.PREVIEW_AI_FAKE_RESPONSE_JSON
  for (const key of ['MODEL_API_KEY', 'CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID']) {
    delete env[key]
  }

  const child = spawn(process.execPath, ['scripts/preview-local.mjs', options.mode], {
    cwd: process.cwd(),
    env,
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    windowsHide: true,
  })
  let output = ''
  child.stdout?.on('data', (chunk: Buffer) => {
    output += chunk.toString('utf8')
    if (output.length > 30_000) output = output.slice(-15_000)
  })
  child.stderr?.on('data', (chunk: Buffer) => {
    output += chunk.toString('utf8')
    if (output.length > 30_000) output = output.slice(-15_000)
  })
  const exited = new Promise<void>((done) => child.once('exit', () => done()))

  const stop = async (): Promise<void> => {
    if (child.exitCode !== null || child.signalCode !== null) return
    if (child.connected) {
      try {
        child.send('shutdown')
      } catch {
        // IPC 已断开时直接走进程树清理。
      }
    }
    await Promise.race([exited, sleep(2500)])
    if (child.exitCode === null && child.signalCode === null) {
      if (process.platform === 'win32') {
        spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true })
      } else {
        child.kill('SIGKILL')
      }
      await Promise.race([exited, sleep(2000)])
    }
  }

  try {
    for (let attempt = 0; attempt < 180; attempt += 1) {
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new Error(`AI 测试服务提前退出：${output}`)
      }
      try {
        const response = await fetch(`${origin}/`, { signal: AbortSignal.timeout(500) })
        if (response.ok) return { origin, port, logPath, process: child, stop }
      } catch {
        // Wrangler 尚未就绪，继续等待真实回环端口。
      }
      await sleep(200)
    }
    throw new Error(`等待 AI 测试服务超时：${output}`)
  } catch (error) {
    await stop()
    throw error
  }
}
