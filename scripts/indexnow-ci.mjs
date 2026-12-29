#!/usr/bin/env node
/**
 * P1.5-07 · GitHub Actions 下的 IndexNow 首次提交与部署后增量通知。
 *
 * - prepare：恢复远端状态快照、校验生产清单/密钥/Sitemap、规划变更；提交模式把意图写入
 *   ci-intent/intent.json，由工作流先上传意图 artifact，再执行 execute。
 * - execute：读取已验证的意图和基础状态，调用 indexnow.mjs 真实提交，并把结果写入 ci-state/。
 * - 状态快照与意图保存在 GitHub Actions Artifact，按 runId/attempt 排序恢复；不依赖本地状态文件。
 * - 状态缺失、损坏或存在未完成意图时默认停发，绝不以空状态自动全量重发。
 */
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { inflateRawSync } from 'node:zlib'
import {
  SITE_ORIGIN,
  emptyState,
  planChanges,
  runIndexNow,
  validateManifest,
  validateState,
  IndexNowError,
} from './indexnow.mjs'

export const PRODUCTION_MANIFEST_URL = `${SITE_ORIGIN}/indexnow-manifest.json`
export const PRODUCTION_SITEMAP_URL = `${SITE_ORIGIN}/sitemap.xml`
export const WORKFLOW_PATH = '.github/workflows/deploy.yml'
export const STATE_PREFIX = 'indexnow-state-'
export const INTENT_PREFIX = 'indexnow-intent-'
export const RETENTION_DAYS = 90
export const CONFIRM_WORD = 'SUBMIT_INITIAL'
export const API_BASE = 'https://api.github.com'
export const DEFAULT_MANIFEST_PATH = 'dist/indexnow-manifest.json'
export const BASE_STATE_PATH = '.indexnow-ci/base-state.json'
export const INTENT_PATH = 'ci-intent/intent.json'
export const STATE_DIR = 'ci-state'
export const DEFAULT_PROPAGATION_ATTEMPTS = 3
export const DEFAULT_PROPAGATION_DELAY_MS = 20000

function defaultFetch(...args) {
  if (typeof globalThis.fetch !== 'function') throw new Error('fetch 不可用')
  return globalThis.fetch(...args)
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`
  const record = value
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(',')}}`
}

export function sha256(value) {
  const serialized = typeof value === 'string' ? value : canonicalJson(value)
  return `sha256:${createHash('sha256').update(serialized, 'utf8').digest('hex')}`
}

export function manifestDigest(manifest) {
  return sha256(manifest)
}

export function stateDigest(state) {
  return sha256(state)
}

function readHeader(response, name) {
  if (response?.headers?.get) return response.headers.get(name) ?? ''
  return ''
}

async function readText(response) {
  if (typeof response?.text === 'function') return response.text()
  return String(response?.body ?? '')
}

// ---------- 最小 ZIP 读取（Actions Artifact 下载；支持 stored 与 deflate） ----------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buffer) {
  let crc = 0xffffffff
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

/** 读取 ZIP 中央目录并解压全部文件。不支持 ZIP64 与加密。 */
export function readZip(input) {
  const buffer = Buffer.isBuffer(input) ? input : Buffer.from(input)
  let eocd = -1
  const min = Math.max(0, buffer.length - 22 - 65535)
  for (let i = buffer.length - 22; i >= min; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new IndexNowError('ARTIFACT_INVALID', 'Artifact 压缩包缺少中央目录')
  const count = buffer.readUInt16LE(eocd + 10)
  let pointer = buffer.readUInt32LE(eocd + 16)
  const files = new Map()
  for (let index = 0; index < count; index += 1) {
    if (buffer.readUInt32LE(pointer) !== 0x02014b50) {
      throw new IndexNowError('ARTIFACT_INVALID', 'Artifact 压缩包目录项无效')
    }
    const method = buffer.readUInt16LE(pointer + 10)
    const compressedSize = buffer.readUInt32LE(pointer + 20)
    const nameLength = buffer.readUInt16LE(pointer + 28)
    const extraLength = buffer.readUInt16LE(pointer + 30)
    const commentLength = buffer.readUInt16LE(pointer + 32)
    const localOffset = buffer.readUInt32LE(pointer + 42)
    const name = buffer.subarray(pointer + 46, pointer + 46 + nameLength).toString('utf8')
    if (buffer.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new IndexNowError('ARTIFACT_INVALID', `Artifact 压缩包本地头无效：${name}`)
    }
    const localNameLength = buffer.readUInt16LE(localOffset + 26)
    const localExtraLength = buffer.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + localNameLength + localExtraLength
    const compressed = buffer.subarray(dataStart, dataStart + compressedSize)
    let data
    if (method === 0) data = Buffer.from(compressed)
    else if (method === 8) data = inflateRawSync(compressed)
    else throw new IndexNowError('ARTIFACT_INVALID', `Artifact 使用不支持的压缩方式：${method}`)
    files.set(name, data)
    pointer += 46 + nameLength + extraLength + commentLength
  }
  return files
}

/** 生成 stored 方式的 ZIP，供本地测试构造 GitHub Artifact 模拟数据。 */
export function createStoredZip(entries) {
  const locals = []
  const centrals = []
  let offset = 0
  for (const [name, content] of Object.entries(entries)) {
    const nameBuffer = Buffer.from(name, 'utf8')
    const data = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8')
    const crc = crc32(data)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0, 6)
    local.writeUInt16LE(0, 8)
    local.writeUInt16LE(0, 10)
    local.writeUInt16LE(0, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBuffer.length, 26)
    local.writeUInt16LE(0, 28)
    locals.push(local, nameBuffer, data)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0, 8)
    central.writeUInt16LE(0, 10)
    central.writeUInt16LE(0, 12)
    central.writeUInt16LE(0, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(nameBuffer.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE(0, 38)
    central.writeUInt32LE(offset, 42)
    centrals.push(central, nameBuffer)
    offset += local.length + nameBuffer.length + data.length
  }
  const centralBuffer = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(0, 4)
  end.writeUInt16LE(0, 6)
  end.writeUInt16LE(Object.keys(entries).length, 8)
  end.writeUInt16LE(Object.keys(entries).length, 10)
  end.writeUInt32LE(centralBuffer.length, 12)
  end.writeUInt32LE(offset, 16)
  end.writeUInt16LE(0, 20)
  return Buffer.concat([...locals, centralBuffer, end])
}

function zipFile(files, name) {
  if (files.has(name)) return files.get(name)
  const suffix = `/${name}`
  for (const [key, value] of files) {
    if (key.endsWith(suffix)) return value
  }
  return undefined
}

// ---------- GitHub API ----------

export function createGitHubApi({ token, repo, fetchImpl = defaultFetch, apiBase = API_BASE } = {}) {
  const headers = {
    accept: 'application/vnd.github+json',
    authorization: `Bearer ${token}`,
    'x-github-api-version': '2022-11-28',
    'user-agent': 'pi-tarot-indexnow-ci',
  }
  async function request(url, init = {}, allowRedirect = false) {
    const response = await fetchImpl(url, { ...init, headers: { ...headers, ...(init.headers ?? {}) } })
    if (!response || typeof response.status !== 'number') {
      throw new IndexNowError('GITHUB_API', 'GitHub API 响应无效')
    }
    const ok = (response.status >= 200 && response.status < 300) ||
      (allowRedirect && response.status >= 300 && response.status < 400)
    if (!ok) {
      throw new IndexNowError('GITHUB_API', `GitHub API 请求失败：HTTP ${response.status}`)
    }
    return response
  }
  return {
    async listArtifacts(page = 1) {
      const response = await request(`${apiBase}/repos/${repo}/actions/artifacts?per_page=100&page=${page}`)
      return response.json()
    },
    async getRun(runId) {
      const response = await request(`${apiBase}/repos/${repo}/actions/runs/${runId}`)
      return response.json()
    },
    async downloadArtifact(artifactId) {
      let response = await request(`${apiBase}/repos/${repo}/actions/artifacts/${artifactId}/zip`, {
        redirect: 'manual',
      }, true)
      if (response.status >= 300 && response.status < 400) {
        const location = readHeader(response, 'location')
        if (!location) throw new IndexNowError('GITHUB_API', 'Artifact 下载缺少重定向地址')
        response = await fetchImpl(location, { redirect: 'follow' })
        if (!response || response.status < 200 || response.status >= 300) {
          throw new IndexNowError('GITHUB_API', `Artifact 下载失败：HTTP ${response?.status ?? 'unknown'}`)
        }
      }
      return Buffer.from(await response.arrayBuffer())
    },
  }
}

async function listAllArtifacts(api) {
  const all = []
  for (let page = 1; page <= 20; page += 1) {
    const result = await api.listArtifacts(page)
    const artifacts = Array.isArray(result?.artifacts) ? result.artifacts : []
    all.push(...artifacts)
    if (artifacts.length < 100) break
  }
  return all
}

export function parseArtifactName(name) {
  const match = /^indexnow-(state|intent)-(\d+)-(\d+)$/u.exec(String(name ?? ''))
  if (!match) return null
  return { kind: match[1], runId: Number(match[2]), attempt: Number(match[3]) }
}

function sortNewestFirst(artifacts) {
  return [...artifacts].sort((a, b) => {
    const pa = parseArtifactName(a.name)
    const pb = parseArtifactName(b.name)
    if (pa.runId !== pb.runId) return pb.runId - pa.runId
    return pb.attempt - pa.attempt
  })
}

function validateStateMeta(meta, repo, parsed, state) {
  if (!meta || meta.schemaVersion !== 1 || meta.kind !== 'state') return '元数据无效'
  if (meta.repo !== repo) return '仓库不匹配'
  if (meta.origin !== SITE_ORIGIN) return 'origin 不匹配'
  if (meta.workflow !== WORKFLOW_PATH) return '工作流不匹配'
  if (meta.runId !== parsed.runId || meta.attempt !== parsed.attempt) return '运行编号不匹配'
  if (meta.stateDigest !== stateDigest(state)) return '状态摘要不匹配'
  return null
}

function validateIntentMeta(intent, repo, parsed) {
  if (!intent || intent.schemaVersion !== 1 || intent.kind !== 'intent') return '意图元数据无效'
  if (intent.repo !== repo) return '仓库不匹配'
  if (intent.origin !== SITE_ORIGIN) return 'origin 不匹配'
  if (intent.workflow !== WORKFLOW_PATH) return '工作流不匹配'
  if (intent.runId !== parsed.runId || intent.attempt !== parsed.attempt) return '运行编号不匹配'
  return null
}

function parseJson(buffer, label) {
  try {
    return JSON.parse(Buffer.from(buffer).toString('utf8'))
  } catch {
    throw new IndexNowError('ARTIFACT_INVALID', `${label} 不是合法 JSON`)
  }
}

/**
 * 恢复同仓库、同一受信工作流、main 分支的最近状态与意图。
 * 最新事件若是意图而没有对应状态快照，则标记 pendingIntent（暂停自动通知）。
 */
export async function recoverState({ api, repo, workflow = WORKFLOW_PATH }) {
  const all = await listAllArtifacts(api)
  const named = all.filter((artifact) => parseArtifactName(artifact.name))
  const expiredHistory = named.some((artifact) => artifact.expired && parseArtifactName(artifact.name).kind === 'state')
  const candidates = sortNewestFirst(named.filter((artifact) => !artifact.expired))
  const runCache = new Map()
  async function isTrusted(artifact, parsed) {
    const workflowRunId = artifact.workflow_run?.id
    if (workflowRunId !== undefined && Number(workflowRunId) !== parsed.runId) return false
    if (!runCache.has(parsed.runId)) runCache.set(parsed.runId, await api.getRun(parsed.runId))
    const run = runCache.get(parsed.runId)
    if (!run) return false
    if (run.path !== workflow || run.head_branch !== 'main') return false
    if (run.event !== 'push' && run.event !== 'workflow_dispatch') return false
    if (run.repository?.full_name && run.repository.full_name !== repo) return false
    return true
  }

  let stateArtifact = null
  let state = null
  let stateMeta = null
  let intentArtifact = null
  let intent = null

  async function readState(artifact, parsed) {
    const files = readZip(await api.downloadArtifact(artifact.id))
    const stateRaw = zipFile(files, 'state.json')
    const metaRaw = zipFile(files, 'meta.json')
    if (!stateRaw || !metaRaw) throw new IndexNowError('STATE_INVALID', '状态快照缺少 state.json 或 meta.json')
    const checked = validateState(parseJson(stateRaw, 'state.json'))
    if (!checked.ok) throw new IndexNowError('STATE_INVALID', `状态快照无效：${checked.errors.join('；')}`)
    const meta = parseJson(metaRaw, 'meta.json')
    const problem = validateStateMeta(meta, repo, parsed, checked.state)
    if (problem) throw new IndexNowError('STATE_INVALID', `状态快照元数据校验失败：${problem}`)
    return { state: checked.state, meta }
  }

  for (const artifact of candidates) {
    const parsed = parseArtifactName(artifact.name)
    if (!(await isTrusted(artifact, parsed))) continue
    if (parsed.kind === 'state' && !stateArtifact) {
      const snapshot = await readState(artifact, parsed)
      stateArtifact = artifact
      state = snapshot.state
      stateMeta = snapshot.meta
    } else if (parsed.kind === 'intent' && !intentArtifact) {
      const files = readZip(await api.downloadArtifact(artifact.id))
      const intentRaw = zipFile(files, 'intent.json')
      if (!intentRaw) throw new IndexNowError('INTENT_INVALID', '意图快照缺少 intent.json')
      const parsedIntent = parseJson(intentRaw, 'intent.json')
      const problem = validateIntentMeta(parsedIntent, repo, parsed)
      if (problem) throw new IndexNowError('INTENT_INVALID', `意图元数据校验失败：${problem}`)
      intentArtifact = artifact
      intent = parsedIntent
    }
    if (stateArtifact && intentArtifact) break
  }

  let pendingIntent = null
  if (intentArtifact) {
    const intentParsed = parseArtifactName(intentArtifact.name)
    // 无变化运行只刷新基线；证明发送已结束必须回看同一次尝试，不能用更新的基线代替。
    const pairName = `${STATE_PREFIX}${intentParsed.runId}-${intentParsed.attempt}`
    const pair = candidates.find(a => a.name === pairName)
    let resolved = stateMeta?.acknowledgedIntent === intentArtifact.name
    if (!resolved && pair) {
      const parsed = parseArtifactName(pair.name)
      if (await isTrusted(pair, parsed)) {
        const meta = pair === stateArtifact ? stateMeta : (await readState(pair, parsed)).meta
        resolved = meta.intentResolved === true && meta.manifestDigest === intent.manifestDigest
      }
    }
    if (!resolved) pendingIntent = intent
  }

  return {
    state,
    stateMeta,
    stateArtifact,
    intent: pendingIntent ? null : intent,
    intentArtifact: pendingIntent ? null : intentArtifact,
    pendingIntent,
    expiredHistory,
  }
}

// ---------- 生产表面校验 ----------

export async function fetchProductionManifest({ fetchImpl = defaultFetch } = {}) {
  let response
  try {
    response = await fetchImpl(PRODUCTION_MANIFEST_URL, {
      redirect: 'manual',
      headers: { accept: 'application/json', 'cache-control': 'no-cache' },
    })
  } catch (error) {
    throw new IndexNowError('REMOTE_MANIFEST', `无法获取生产清单：${error?.message ?? '网络异常'}`)
  }
  if (!response || response.status !== 200) {
    throw new IndexNowError('REMOTE_MANIFEST', `生产清单返回 HTTP ${response?.status ?? 'unknown'}`)
  }
  const text = await readText(response)
  let raw
  try {
    raw = JSON.parse(text)
  } catch {
    throw new IndexNowError('REMOTE_MANIFEST', '生产清单不是合法 JSON')
  }
  const checked = validateManifest(raw)
  if (!checked.ok) throw new IndexNowError('REMOTE_MANIFEST', `生产清单无效：${checked.errors.join('；')}`)
  return checked.manifest
}

function decodeXml(value) {
  return value
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
}

export async function verifyProductionSurface({ manifest, fetchImpl = defaultFetch } = {}) {
  const errors = []
  let keyResponse
  try {
    keyResponse = await fetchImpl(manifest.keyLocation, {
      redirect: 'manual',
      headers: { 'cache-control': 'no-cache' },
    })
  } catch {
    errors.push('无法读取验证密钥文件')
  }
  if (keyResponse) {
    if (keyResponse.status !== 200) errors.push(`验证密钥文件返回 HTTP ${keyResponse.status}`)
    if (/^text\/html(?:\s*;|$)/i.test(readHeader(keyResponse, 'content-type'))) {
      errors.push('验证密钥文件返回了 HTML，不是文本密钥')
    } else if (!/^text\/plain(?:\s*;|$)/i.test(readHeader(keyResponse, 'content-type').trim())) {
      errors.push('验证密钥文件 Content-Type 不是 text/plain')
    }
    if ((await readText(keyResponse)).trim() !== manifest.key) errors.push('验证密钥文件内容与清单不一致')
  }

  let sitemapResponse
  try {
    sitemapResponse = await fetchImpl(PRODUCTION_SITEMAP_URL, {
      redirect: 'manual',
      headers: { 'cache-control': 'no-cache' },
    })
  } catch {
    errors.push('无法读取生产 Sitemap')
  }
  if (sitemapResponse) {
    if (sitemapResponse.status !== 200) errors.push(`Sitemap 返回 HTTP ${sitemapResponse.status}`)
    if (/^text\/html(?:\s*;|$)/i.test(readHeader(sitemapResponse, 'content-type').trim())) {
      errors.push('Sitemap 返回了 HTML，不是 XML')
    }
    const xml = await readText(sitemapResponse)
    if (!/<urlset\b/u.test(xml)) errors.push('Sitemap 不是有效的 urlset XML')
    const locs = [...xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/gu)].map((match) => decodeXml(match[1].trim()))
    if (new Set(locs).size !== locs.length) errors.push('Sitemap 存在重复 URL')
    const manifestUrls = new Set(manifest.entries.map((entry) => entry.url))
    const sitemapUrls = new Set(locs)
    const missing = [...manifestUrls].filter((url) => !sitemapUrls.has(url))
    const extra = [...sitemapUrls].filter((url) => !manifestUrls.has(url))
    if (missing.length > 0) errors.push(`Sitemap 缺少清单中的 ${missing.length} 个 URL`)
    if (extra.length > 0) errors.push(`Sitemap 含有清单之外的 ${extra.length} 个 URL`)
  }
  return { ok: errors.length === 0, errors }
}

function renderSummary({ mode, manifestDigestValue, stateInfo, report, lines, title }) {
  const output = [`## ${title}`, '', `- 模式：\`${mode}\``, `- 清单摘要：\`${manifestDigestValue}\``]
  if (stateInfo) output.push(`- 状态：${stateInfo}`)
  if (report) {
    output.push(
      `- 变更：新增 ${report.counts.new}，更新 ${report.counts.updated}，不变 ${report.counts.unchanged}，撤回 ${report.counts.withdrawn}`,
      `- 计划通知：${report.counts.plannedToNotify}；成功：${report.counts.notified}；失败：${report.counts.failed}；延后：${report.counts.deferred}`,
    )
  }
  if (lines?.length) output.push('', ...lines)
  return `${output.join('\n')}\n`
}

function formatUrlList(items) {
  return items.map((item) => `  - \`${item.url ?? item}\`${item.change ? `（${item.change}）` : ''}`)
}

async function readJsonFile(filePath, code) {
  try {
    return JSON.parse(await readFile(filePath, 'utf8'))
  } catch (error) {
    if (error instanceof SyntaxError) throw new IndexNowError(code, `${path.basename(filePath)} 不是合法 JSON`)
    throw new IndexNowError(code, `无法读取 ${path.basename(filePath)}：${error?.code ?? '未知错误'}`)
  }
}

async function writeJsonFile(filePath, value) {
  await mkdir(path.dirname(filePath), { recursive: true })
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

function emptyIo() {
  return { outputs: {}, summary: '' }
}

function makeIo(options, io) {
  const summary = (markdown) => {
    io.summary += markdown
    if (typeof options.summary === 'function') options.summary(markdown)
  }
  const writeOutputs = (outputs) => {
    Object.assign(io.outputs, outputs)
    if (typeof options.writeOutputs === 'function') options.writeOutputs(outputs)
  }
  return { summary, writeOutputs }
}

async function emitPrepareFailure(options, io, mode, code, message) {
  const { summary, writeOutputs } = makeIo(options, io)
  summary(`## IndexNow ${mode} 已停止\n\n- \`${code}\`：${message}\n`)
  writeOutputs({ intent: 'false', submit: 'false', save_state: 'false', mode })
  return { ok: false, exitCode: 1, code, message, mode }
}

/**
 * 准备阶段。auto 用于 push 部署后的自动增量；dry-run/bootstrap/retry 由手动触发。
 */
export async function prepare(options = {}) {
  const {
    mode = 'auto',
    repo,
    token,
    runId,
    attempt = 1,
    headSha = '',
    manifestPath = DEFAULT_MANIFEST_PATH,
    hasLocalManifest = false,
    confirmWord = '',
    expectedManifestDigest = '',
    acknowledgePending = false,
    paused = false,
    fetchImpl = defaultFetch,
    sleep = defaultSleep,
    now = () => new Date(),
    propagationAttempts = DEFAULT_PROPAGATION_ATTEMPTS,
    propagationDelayMs = DEFAULT_PROPAGATION_DELAY_MS,
    api: providedApi,
    summary: summaryCallback,
    writeOutputs: outputsCallback,
  } = options
  const io = emptyIo()
  const { summary, writeOutputs } = makeIo(
    { summary: summaryCallback, writeOutputs: outputsCallback },
    io,
  )
  const finish = (result) => ({ ...result, outputs: io.outputs, summary: io.summary })

  if (!['auto', 'dry-run', 'bootstrap', 'retry'].includes(mode)) {
    return finish(await emitPrepareFailure({ summary: summaryCallback, writeOutputs: outputsCallback }, io, mode, 'USAGE', '未知模式'))
  }
  if (!repo || !/^[^/]+\/[^/]+$/u.test(repo)) {
    return finish(await emitPrepareFailure({ summary: summaryCallback, writeOutputs: outputsCallback }, io, mode, 'CI_ENV', '缺少合法的 GITHUB_REPOSITORY'))
  }
  if (!Number.isInteger(runId) || runId <= 0) {
    return finish(await emitPrepareFailure({ summary: summaryCallback, writeOutputs: outputsCallback }, io, mode, 'CI_ENV', '缺少合法的 GITHUB_RUN_ID'))
  }
  let api = providedApi
  if (!api) {
    if (!token) {
      return finish(await emitPrepareFailure({ summary: summaryCallback, writeOutputs: outputsCallback }, io, mode, 'CI_ENV', '缺少 GITHUB_TOKEN，无法恢复状态 Artifact'))
    }
    api = createGitHubApi({ token, repo, fetchImpl })
  }

  let remote
  try {
    if (hasLocalManifest) {
      const localRaw = await readJsonFile(manifestPath, 'MANIFEST_INVALID')
      const localCheck = validateManifest(localRaw)
      if (!localCheck.ok) throw new IndexNowError('MANIFEST_INVALID', `本地清单无效：${localCheck.errors.join('；')}`)
      const localDigest = manifestDigest(localCheck.manifest)
      let matched = null
      let lastError = null
      for (let attemptIndex = 1; attemptIndex <= propagationAttempts; attemptIndex += 1) {
        try {
          const fetched = await fetchProductionManifest({ fetchImpl })
          if (manifestDigest(fetched) === localDigest) {
            matched = fetched
            break
          }
          lastError = new IndexNowError('MANIFEST_MISMATCH', '部署产物与线上清单不一致，传播延迟后仍未匹配，禁止通知')
        } catch (error) {
          lastError = error
        }
        if (attemptIndex < propagationAttempts) await sleep(propagationDelayMs)
      }
      if (!matched) throw lastError ?? new IndexNowError('MANIFEST_MISMATCH', '部署产物与线上清单不一致，禁止通知')
      remote = matched
    } else {
      remote = await fetchProductionManifest({ fetchImpl })
      await writeJsonFile(manifestPath, remote)
    }
  } catch (error) {
    return finish(await emitPrepareFailure({ summary: summaryCallback, writeOutputs: outputsCallback }, io, mode, error?.code ?? 'MANIFEST_INVALID', error?.message ?? '清单不可用'))
  }

  const digestValue = manifestDigest(remote)
  let surface
  try {
    surface = await verifyProductionSurface({ manifest: remote, fetchImpl })
  } catch (error) {
    surface = { ok: false, errors: [error?.message ?? '生产校验失败'] }
  }
  if (!surface.ok) {
    return finish(await emitPrepareFailure({ summary: summaryCallback, writeOutputs: outputsCallback }, io, mode, 'PRODUCTION_VERIFY_FAILED', surface.errors.join('；')))
  }

  let recovery
  try {
    recovery = await recoverState({ api, repo })
  } catch (error) {
    const code = error?.code ?? 'STATE_UNAVAILABLE'
    return finish(await emitPrepareFailure({ summary: summaryCallback, writeOutputs: outputsCallback }, io, mode, code, `状态恢复失败，已停止通知：${error?.message ?? '未知错误'}`))
  }

  if (recovery.pendingIntent) {
    const pending = recovery.pendingIntent
    const acknowledged = acknowledgePending === true && (mode === 'retry' || mode === 'bootstrap')
    if (!acknowledged) {
      const message = `存在未完成的提交通知意图（run ${pending.runId} / attempt ${pending.attempt}），缺少对应状态快照；请人工核对 IndexNow 回执与线上状态后，用 bootstrap/retry 并勾选 acknowledge_pending 解除；禁止自动重发。`
      return finish(await emitPrepareFailure({ summary: summaryCallback, writeOutputs: outputsCallback }, io, mode, 'PENDING_INTENT_REVIEW', message))
    }
  }

  const stateInfo = recovery.stateArtifact
    ? `已恢复 run ${recovery.stateArtifact.workflow_run?.id ?? parseArtifactName(recovery.stateArtifact.name).runId} 的快照`
    : recovery.expiredHistory
      ? '历史状态 Artifact 已过期或无可恢复记录'
      : '尚未初始化（没有提交状态快照）'

  if (mode === 'dry-run') {
    const baseState = recovery.state ?? emptyState()
    const { report } = await runIndexNow({ manifest: remote, state: baseState, submit: false, now })
    const lines = [
      `- 生产验证：密钥文件与 Sitemap 通过`,
      `- 已通知基线：${Object.keys(baseState.urls).length} 个 URL`,
      ...(paused ? ['- 仓库变量 `INDEXNOW_PAUSED=true`：当前处于停发状态，仅预演。'] : []),
      ...(recovery.expiredHistory && !recovery.stateArtifact ? ['- 历史状态快照已过期；如确认重建基线，请使用 bootstrap 并填写确认词。'] : []),
    ]
    if (!recovery.stateArtifact) {
      lines.push(`- 当前尚未初始化：预演把全部 ${report.counts.plannedToNotify} 个 URL 视为新增。真实首次提交需手动运行 bootstrap，确认词 \`${CONFIRM_WORD}\`，清单摘要如下。`, '', `\`${digestValue}\``)
    } else {
      lines.push('', ...formatUrlList(report.wouldSubmit))
    }
    summary(renderSummary({ mode, manifestDigestValue: digestValue, stateInfo, report, lines, title: 'IndexNow 预演结果' }))
    writeOutputs({ intent: 'false', submit: 'false', save_state: 'false', mode })
    return finish({ ok: true, exitCode: 0, mode, report, manifestDigest: digestValue })
  }

  if (paused) {
    if (mode === 'auto') {
      summary(`## IndexNow 自动通知已暂停\n\n- 仓库变量 \`INDEXNOW_PAUSED=true\`，本次未发送通知；部署本身不受影响。\n`)
      writeOutputs({ intent: 'false', submit: 'false', save_state: 'false', mode })
      return finish({ ok: true, exitCode: 0, mode, skipped: 'paused', summary: io.summary, outputs: io.outputs })
    }
    return finish(await emitPrepareFailure({ summary: summaryCallback, writeOutputs: outputsCallback }, io, mode, 'PAUSED', 'INDEXNOW_PAUSED=true，已停发；如需继续请先关闭该仓库变量'))
  }

  let baseState
  if (mode === 'bootstrap') {
    if (confirmWord !== CONFIRM_WORD) {
      return finish(await emitPrepareFailure({ summary: summaryCallback, writeOutputs: outputsCallback }, io, mode, 'CONFIRMATION_REQUIRED', `首次提交需要输入确认词 ${CONFIRM_WORD}`))
    }
    if (expectedManifestDigest !== digestValue) {
      return finish(await emitPrepareFailure({ summary: summaryCallback, writeOutputs: outputsCallback }, io, mode, 'MANIFEST_CONFIRM_MISMATCH', '输入的清单摘要与当前生产清单不一致；请重新预演并复制最新摘要'))
    }
    if (recovery.stateArtifact || recovery.intentArtifact) {
      return finish(await emitPrepareFailure({ summary: summaryCallback, writeOutputs: outputsCallback }, io, mode, 'ALREADY_INITIALIZED', '已存在有效状态或意图快照，禁止再次初始化；后续变更请使用 retry 或等待自动增量'))
    }
    baseState = emptyState()
  } else {
    if (!recovery.stateArtifact || !recovery.state) {
      if (mode === 'auto') {
        summary(`## IndexNow 自动通知未执行\n\n- ${stateInfo}。\n- 为避免状态丢失后全量重发，自动流程不会以空状态提交。请先手动运行 dry-run 与 bootstrap；若历史快照过期，请确认是否重建基线或恢复可信备份。\n`)
        writeOutputs({ intent: 'false', submit: 'false', save_state: 'false', mode })
        return finish({ ok: true, exitCode: 0, mode, skipped: 'not-initialized', summary: io.summary, outputs: io.outputs })
      }
      return finish(await emitPrepareFailure({ summary: summaryCallback, writeOutputs: outputsCallback }, io, mode, 'NOT_INITIALIZED', '没有可恢复的提交状态；首次初始化请使用 bootstrap，或恢复可信备份后再试'))
    }
    baseState = recovery.state
  }

  const plan = planChanges(remote, baseState)
  const { report } = await runIndexNow({ manifest: remote, state: baseState, submit: false, now })

  if (mode !== 'bootstrap' && plan.candidates.length === 0 && plan.withdrawn.length === 0) {
    const completedAt = new Date(now()).toISOString()
    // pendingIntent 到达这里时已通过上面的手动 retry 确认检查。
    const acknowledgedIntent = recovery.pendingIntent
      ? `${INTENT_PREFIX}${recovery.pendingIntent.runId}-${recovery.pendingIntent.attempt}`
      : recovery.stateMeta?.acknowledgedIntent
    const meta = {
      acknowledgedIntent,
      schemaVersion: 1,
      kind: 'state',
      repo,
      origin: SITE_ORIGIN,
      workflow: WORKFLOW_PATH,
      runId,
      attempt,
      headSha,
      mode,
      manifestDigest: digestValue,
      stateDigest: stateDigest(baseState),
      completedAt,
    }
    await writeJsonFile(path.join(STATE_DIR, 'state.json'), baseState)
    await writeJsonFile(path.join(STATE_DIR, 'meta.json'), meta)
    await writeJsonFile(path.join(STATE_DIR, 'result.json'), { ok: true, notified: [], changed: false })
    const lines = [`- 无新增、更新或撤回 URL，本次未发送任何通知；已刷新状态快照。`]
    if (plan.unchanged.length > 0) lines.push('', `- 未变化 URL：${plan.unchanged.length} 个`)
    summary(renderSummary({ mode, manifestDigestValue: digestValue, stateInfo, report, lines, title: 'IndexNow 无变化' }))
    writeOutputs({ intent: 'false', submit: 'false', save_state: 'true', mode })
    return finish({ ok: true, exitCode: 0, mode, report, manifestDigest: digestValue, noChange: true })
  }

  const createdAt = new Date(now()).toISOString()
  const intent = {
    schemaVersion: 1,
    kind: 'intent',
    repo,
    origin: SITE_ORIGIN,
    workflow: WORKFLOW_PATH,
    runId,
    attempt,
    headSha,
    mode,
    manifestDigest: digestValue,
    baseStateDigest: stateDigest(baseState),
    candidateUrls: plan.candidates.map((item) => item.url),
    withdrawn: plan.withdrawn,
    createdAt,
  }
  await writeJsonFile(BASE_STATE_PATH, baseState)
  await writeJsonFile(INTENT_PATH, intent)
  const lines = [
    `${recovery.expiredHistory && mode === 'bootstrap' ? '- 注意：检测到已过期的历史状态快照，本次按站长明确确认重建基线。' : ''}`,
    ...(plan.withdrawn.length > 0 ? ['- 撤回 URL 只从状态移除，不作为更新通知：', ...formatUrlList(plan.withdrawn)] : []),
    '',
    ...formatUrlList(report.wouldSubmit),
  ].filter((line) => line !== '')
  summary(renderSummary({ mode, manifestDigestValue: digestValue, stateInfo, report, lines, title: mode === 'bootstrap' ? 'IndexNow 首次提交准备完成' : 'IndexNow 增量提交准备完成' }))
  writeOutputs({ intent: 'true', submit: 'true', save_state: 'true', mode })
  return finish({
    ok: true,
    exitCode: 0,
    mode,
    report,
    manifestDigest: digestValue,
    intent,
    submit: true,
  })
}

/**
 * 执行阶段：只在 prepare 上传意图后运行。任何发送前失败都会写回未变化的状态快照并返回非零。
 */
export async function execute(options = {}) {
  const {
    repo,
    runId,
    attempt = 1,
    headSha = '',
    manifestPath = DEFAULT_MANIFEST_PATH,
    fetchImpl = defaultFetch,
    now = () => new Date(),
    sleep = defaultSleep,
    timeoutMs,
    retryBaseDelayMs,
    batchSize,
    dailyLimit,
    summary: summaryCallback,
  } = options
  const io = emptyIo()
  const { summary } = makeIo({ summary: summaryCallback }, io)
  let intent
  try {
    intent = await readJsonFile(INTENT_PATH, 'INTENT_INVALID')
  } catch (error) {
    return { ok: false, exitCode: 1, code: error?.code ?? 'INTENT_INVALID', message: '缺少提交意图，拒绝发送', summary: io.summary }
  }
  const parsed = { kind: 'intent', runId, attempt }
  const intentProblem = validateIntentMeta(intent, repo, parsed)
  if (intentProblem || intent.headSha !== headSha) {
    const message = `提交意图与当前运行不匹配：${intentProblem ?? 'headSha 不一致'}`
    summary(`## IndexNow 执行已停止\n\n- ${message}\n`)
    return { ok: false, exitCode: 1, code: 'INTENT_MISMATCH', message, summary: io.summary }
  }

  let manifest
  try {
    const raw = await readJsonFile(manifestPath, 'MANIFEST_INVALID')
    const checked = validateManifest(raw)
    if (!checked.ok) throw new IndexNowError('MANIFEST_INVALID', checked.errors.join('；'))
    manifest = checked.manifest
  } catch (error) {
    summary(`## IndexNow 执行已停止\n\n- 无法读取清单：${error?.message ?? '未知错误'}\n`)
    return { ok: false, exitCode: 1, code: error?.code ?? 'MANIFEST_INVALID', message: error?.message, summary: io.summary }
  }

  let baseState
  try {
    const rawState = await readJsonFile(BASE_STATE_PATH, 'STATE_INVALID')
    const checked = validateState(rawState)
    if (!checked.ok) throw new IndexNowError('STATE_INVALID', checked.errors.join('；'))
    baseState = checked.state
  } catch (error) {
    // 没有基础状态就无法安全写入结果；意图保持未完成，下次运行会暂停并要求人工核对。
    summary(`## IndexNow 执行已停止\n\n- 基础状态不可用：${error?.message ?? '未知错误'}\n`)
    return { ok: false, exitCode: 1, code: error?.code ?? 'STATE_INVALID', message: error?.message, summary: io.summary }
  }

  const writeSnapshot = async (state, report, metaExtra = {}) => {
    const meta = {
      schemaVersion: 1,
      kind: 'state',
      repo,
      origin: SITE_ORIGIN,
      workflow: WORKFLOW_PATH,
      runId,
      attempt,
      headSha,
      mode: intent.mode,
      manifestDigest: intent.manifestDigest,
      stateDigest: stateDigest(state),
      completedAt: new Date(now()).toISOString(),
      intentResolved: true,
      ...metaExtra,
    }
    await writeJsonFile(path.join(STATE_DIR, 'state.json'), state)
    await writeJsonFile(path.join(STATE_DIR, 'meta.json'), meta)
    if (report) await writeJsonFile(path.join(STATE_DIR, 'result.json'), report)
  }

  async function abort(code, message) {
    await writeSnapshot(baseState, { ok: false, code, message, notified: [], failures: [] }, { ok: false, code })
    summary(`## IndexNow 执行已停止\n\n- \`${code}\`：${message}\n- 未发送通知；已写回未变化的状态快照并解除未完成意图。\n`)
    return { ok: false, exitCode: 1, code, message, summary: io.summary }
  }

  if (manifestDigest(manifest) !== intent.manifestDigest) {
    return abort('MANIFEST_MISMATCH', '当前清单与 prepare 时的清单摘要不一致，可能已有新部署；请重新运行')
  }
  let remote
  try {
    remote = await fetchProductionManifest({ fetchImpl })
  } catch (error) {
    return abort('PRODUCTION_VERIFY_FAILED', error?.message ?? '无法重新读取生产清单')
  }
  if (manifestDigest(remote) !== intent.manifestDigest) {
    return abort('MANIFEST_MISMATCH', '线上清单在 prepare 与 execute 之间发生变化，已停止发送')
  }
  if (stateDigest(baseState) !== intent.baseStateDigest) {
    return abort('STATE_INVALID', '基础状态与意图不一致')
  }
  const surface = await verifyProductionSurface({ manifest, fetchImpl })
  if (!surface.ok) return abort('PRODUCTION_VERIFY_FAILED', surface.errors.join('；'))

  let result
  try {
    result = await runIndexNow({
      manifest,
      state: baseState,
      submit: true,
      yes: true,
      fetchImpl,
      now,
      sleep,
      timeoutMs,
      retryBaseDelayMs,
      batchSize,
      dailyLimit,
    })
  } catch (error) {
    // runIndexNow 内部在发送前抛出时通常尚未产生任何成功记录；写回基础状态并报告失败。
    return abort(error?.code ?? 'RUN_FAILED', error?.message ?? '提交失败')
  }

  const nextState = result.nextState ?? baseState
  const report = result.report
  await writeSnapshot(nextState, report, { ok: report.ok })
  const lines = [
    '',
    `- 实际发送：${report.counts.notified} 个 URL；失败 ${report.counts.failed}；延后 ${report.counts.deferred}`,
    `- 当天额度：${report.daily.usedAfter}/${report.daily.limit}（剩余 ${report.daily.remainingAfter}）`,
    ...(report.notified.length > 0
      ? ['', '已接受通知的 URL：', ...report.notified.map((item) => `  - \`${item.url}\` → HTTP ${item.status}`)]
      : []),
    ...(report.failures.length > 0
      ? ['', '失败项：', ...report.failures.map((item) => `  - \`${item.url ?? '(状态保存)'}\`：${item.code}（${item.reason}）`)]
      : []),
    ...(report.deferred.length > 0
      ? ['', `因每日额度延后的 URL：${report.deferred.length} 个，将留待下次 retry 或部署。`]
      : []),
  ]
  summary(renderSummary({
    mode: intent.mode,
    manifestDigestValue: intent.manifestDigest,
    stateInfo: `run ${runId} / attempt ${attempt}`,
    report,
    lines,
    title: report.ok ? 'IndexNow 提交通知完成' : 'IndexNow 提交部分失败',
  }))
  return { ok: report.ok, exitCode: report.ok ? 0 : 1, report, summary: io.summary, state: nextState }
}

/** 读取环境变量执行 prepare（供 CLI 与测试注入）。 */
export function prepareFromEnv(env = process.env, deps = {}) {
  const outputsPath = env.GITHUB_OUTPUT
  const summaryPath = env.GITHUB_STEP_SUMMARY
  return prepare({
    mode: env.INDEXNOW_MODE || 'auto',
    repo: env.GITHUB_REPOSITORY,
    token: env.GITHUB_TOKEN,
    runId: Number(env.GITHUB_RUN_ID),
    attempt: Number(env.GITHUB_RUN_ATTEMPT || '1'),
    headSha: env.GITHUB_SHA || '',
    eventName: env.INDEXNOW_EVENT || env.GITHUB_EVENT_NAME || '',
    hasLocalManifest: (env.INDEXNOW_EVENT || env.GITHUB_EVENT_NAME) === 'push',
    confirmWord: env.INDEXNOW_CONFIRM || '',
    expectedManifestDigest: env.INDEXNOW_MANIFEST_DIGEST || '',
    acknowledgePending: env.INDEXNOW_ACK_PENDING === 'true',
    paused: env.INDEXNOW_PAUSED === 'true',
    manifestPath: env.INDEXNOW_MANIFEST_PATH || DEFAULT_MANIFEST_PATH,
    ...deps,
    summary: (markdown) => {
      if (summaryPath) appendFileSync(summaryPath, markdown, 'utf8')
      deps.summary?.(markdown)
    },
    writeOutputs: (outputs) => {
      if (outputsPath) {
        const text = Object.entries(outputs).map(([key, value]) => `${key}=${value}`).join('\n')
        appendFileSync(outputsPath, `${text}\n`, 'utf8')
      }
      deps.writeOutputs?.(outputs)
    },
  })
}

export function executeFromEnv(env = process.env, deps = {}) {
  const summaryPath = env.GITHUB_STEP_SUMMARY
  return execute({
    repo: env.GITHUB_REPOSITORY,
    runId: Number(env.GITHUB_RUN_ID),
    attempt: Number(env.GITHUB_RUN_ATTEMPT || '1'),
    headSha: env.GITHUB_SHA || '',
    manifestPath: env.INDEXNOW_MANIFEST_PATH || DEFAULT_MANIFEST_PATH,
    ...deps,
    summary: (markdown) => {
      if (summaryPath) appendFileSync(summaryPath, markdown, 'utf8')
      deps.summary?.(markdown)
    },
  })
}

const isDirectRun = (() => {
  const entry = process.argv[1]
  if (!entry) return false
  try {
    const selfPath = fileURLToPath(import.meta.url)
    const entryPath = path.resolve(entry)
    return process.platform === 'win32'
      ? selfPath.toLowerCase() === entryPath.toLowerCase()
      : selfPath === entryPath
  } catch {
    return false
  }
})()

if (isDirectRun) {
  const command = process.argv[2]
  const runner = command === 'prepare' ? prepareFromEnv() : command === 'execute' ? executeFromEnv() : null
  if (!runner) {
    process.stderr.write(JSON.stringify({ ok: false, error: { code: 'USAGE', message: '用法: node scripts/indexnow-ci.mjs prepare|execute' } }) + '\n')
    process.exitCode = 1
  } else {
    runner
      .then((result) => {
        if (result.code) {
          process.stderr.write(JSON.stringify({ ok: false, error: { code: result.code, message: result.message } }) + '\n')
        }
        process.exitCode = result.exitCode ?? (result.ok ? 0 : 1)
      })
      .catch((error) => {
        process.stderr.write(JSON.stringify({ ok: false, error: { code: error?.code ?? 'UNEXPECTED', message: error?.message ?? '未知错误' } }) + '\n')
        process.exitCode = 1
      })
  }
}
