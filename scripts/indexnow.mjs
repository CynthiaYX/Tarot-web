#!/usr/bin/env node
/**
 * P1-07 · 自实现 IndexNow（CLI 与 node:test 均可导入的模块）。
 *
 * 设计边界（见 docs/09-seo-i18n-roadmap.md P1-07）：
 * - 通知端点固定为官方 https://api.indexnow.org/indexnow，不提供任何参数、环境变量或选项改写；
 *   测试可以注入 fetch（只替换传输层），但不能注入通知端点。
 * - 只接受 SITE_ORIGIN（https://pi-tarot.link）的规范 HTTPS URL：拒绝 userinfo、query、hash、
 *   端口、内网/其他域以及非规范写法。
 * - 默认预演（零网络、零通知、不写状态）；只有同时传入 --submit 与 --yes 才会真正发送请求。
 * - 只提交通知清单中新增或 contentDigest 变化的 URL；已通知且未变化的跳过；撤回 URL 单列不提交。
 * - 每批最多 30 个 URL，每日最多 100 个（可调低，硬上限 100）。
 * - 通知请求遇 429/5xx 最多退避重试 2 次（共 3 次尝试）；其余 4xx 不重试；网络异常不重试。
 * - 只有得到 200/202 成功响应的批次才写入状态；失败项不会标记为已提交，同一 URL 在单次运行内
 *   不会被重复请求（校验 GET 一次，至多进入一个通知批次）。
 * - 输出与错误信息绝不包含验证密钥（及 keyLocation）、页面正文或任何用户数据。
 */
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

export const SITE_ORIGIN = 'https://pi-tarot.link'
export const SITE_HOST = 'pi-tarot.link'
/** 固定官方通知端点；不接受外部注入。 */
export const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/indexnow'
export const DEFAULT_MANIFEST_PATH = 'indexnow-manifest.json'
export const DEFAULT_STATE_PATH = '.indexnow-state.json'
export const MANIFEST_SCHEMA_VERSION = 1
export const STATE_SCHEMA_VERSION = 1
export const MAX_BATCH_SIZE = 30
export const DEFAULT_BATCH_SIZE = 30
export const DEFAULT_DAILY_LIMIT = 100
export const MAX_DAILY_LIMIT = 100
export const MAX_RETRIES = 2
export const RETRY_BASE_DELAY_MS = 500
export const REQUEST_TIMEOUT_MS = 15000

const KEY_PATTERN = /^[0-9a-f]{32}$/
const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const DIGEST_META_NAME = 'pi-content-digest'

const USAGE_TEXT = [
  '用法: node scripts/indexnow.mjs [选项]',
  '',
  '默认预演（dry-run）：只读取清单与状态，输出将要通知的 URL，不发任何网络请求，不写状态。',
  '真实提交必须同时显式提供 --submit 与 --yes；通知端点固定为官方 https://api.indexnow.org/indexnow。',
  '',
  '选项:',
  `  --manifest <path>     构建清单路径（默认当前目录 ${DEFAULT_MANIFEST_PATH}）`,
  `  --state <path>        状态文件路径（默认当前目录 ${DEFAULT_STATE_PATH}）`,
  '  --dry-run             预演（默认行为；同时指定时优先于 --submit）',
  '  --submit --yes        真正向 IndexNow 发送通知（两者缺一不可）',
  `  --batch-size <n>      每批 URL 数（默认 ${DEFAULT_BATCH_SIZE}，硬上限 ${MAX_BATCH_SIZE}）`,
  `  --daily-limit <n>     每日 URL 数上限（默认 ${DEFAULT_DAILY_LIMIT}，硬上限 ${MAX_DAILY_LIMIT}）`,
  '  --help                显示本帮助',
  '',
  '提交前逐 URL 校验：线上 GET 返回 200、Content-Type 为 text/html、未重定向、meta robots 可索引、',
  'canonical 自指且等于清单 URL、页面 meta name="pi-content-digest" 与清单 contentDigest 一致。',
  '撤回 URL 只在输出中单列，不提交。',
].join('\n')

export class IndexNowError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'IndexNowError'
    this.code = code
  }
}

function defaultFetch(...args) {
  if (typeof globalThis.fetch !== 'function') throw new Error('fetch 不可用')
  return globalThis.fetch(...args)
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isValidYmd(value) {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) return false
  const [y, m, d] = value.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d))
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
}

function toDate(value) {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) throw new IndexNowError('USAGE', 'now() 返回了无效时间')
  return date
}

function timeoutSignal(timeoutMs) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return undefined
  try {
    return AbortSignal.timeout(timeoutMs)
  } catch {
    return undefined
  }
}

function describeError(error) {
  const name = typeof error?.name === 'string' ? error.name : 'Error'
  const message = typeof error?.message === 'string' ? error.message : String(error)
  const printable = [...message]
    .map((char) => {
      const code = char.codePointAt(0)
      return code <= 0x1f || code === 0x7f ? ' ' : char
    })
    .join('')
  const cleaned = printable.replace(/\s+/g, ' ').trim().slice(0, 160)
  return cleaned.length > 0 ? `${name}: ${cleaned}` : name
}

/** 是否包含空白或控制字符（等价于 /[\s\u0000-\u001f\u007f]/，避免控制字符正则）。 */
function hasWhitespaceOrControl(value) {
  for (const char of value) {
    const code = char.codePointAt(0)
    if (code <= 0x1f || code === 0x7f || /\s/.test(char)) return true
  }
  return false
}

function readHeader(response, name) {
  const headers = response?.headers
  if (headers && typeof headers.get === 'function') return headers.get(name) ?? ''
  return ''
}

async function discardBody(response) {
  try {
    if (response?.body && typeof response.body.cancel === 'function') await response.body.cancel()
  } catch {
    // 忽略清理失败
  }
}

export function normalizeBatchSize(value) {
  const n = Number(value)
  if (!Number.isFinite(n) || n < 1) throw new IndexNowError('USAGE', 'batch-size 必须是正整数')
  return Math.min(MAX_BATCH_SIZE, Math.trunc(n))
}

export function normalizeDailyLimit(value) {
  const n = Number(value)
  if (!Number.isFinite(n) || n < 1) throw new IndexNowError('USAGE', 'daily-limit 必须是正整数')
  return Math.min(MAX_DAILY_LIMIT, Math.trunc(n))
}

/**
 * 校验“本站规范 URL”：HTTPS、同源 https://pi-tarot.link、无 userinfo/query/hash/端口、
 * 非内网或其他域，并且已是 URL 解析后的规范写法（原文必须等于 WHATWG URL 序列化结果）。
 * @returns {{ok: true, url: string} | {ok: false, reason: string}}
 */
export function validateCanonicalUrl(value) {
  const fail = (reason) => ({ ok: false, reason })
  if (typeof value !== 'string' || value.length === 0) return fail('URL 必须是非空字符串')
  if (value !== value.trim()) return fail('URL 不能包含首尾空白')
  if (hasWhitespaceOrControl(value)) return fail('URL 不能包含空白或控制字符')
  let parsed
  try {
    parsed = new URL(value)
  } catch {
    return fail('不是合法 URL')
  }
  if (parsed.protocol !== 'https:') return fail('URL 必须使用 https')
  if (parsed.username || parsed.password) return fail('URL 禁止包含 userinfo')
  if (parsed.search || value.includes('?')) return fail('URL 禁止包含 query')
  if (parsed.hash || value.includes('#')) return fail('URL 禁止包含 hash')
  if (parsed.port) return fail('URL 禁止指定端口')
  if (parsed.hostname !== SITE_HOST || parsed.host !== SITE_HOST) {
    return fail('URL 必须是本站域名 pi-tarot.link（拒绝内网与其他域）')
  }
  if (parsed.origin !== SITE_ORIGIN) return fail(`URL 必须属于本站 origin ${SITE_ORIGIN}`)
  if (parsed.href !== value) return fail('URL 不是规范形式（主机大小写、路径归一化或多余符号）')
  return { ok: true, url: parsed.href }
}

/**
 * 校验构建清单 indexnow-manifest.json。
 * 可选的 withdrawn 数组（如构建流程提供）会被视为撤回 URL：只列出、不提交。
 * 错误信息不包含验证密钥。
 * @returns {{ok: true, errors: string[], manifest: object} | {ok: false, errors: string[]}}
 */
export function validateManifest(raw) {
  if (!isPlainObject(raw)) return { ok: false, errors: ['清单必须是 JSON 对象'] }
  const errors = []
  if (raw.schemaVersion !== MANIFEST_SCHEMA_VERSION) errors.push('schemaVersion 必须为 1')
  if (raw.origin !== SITE_ORIGIN) errors.push(`origin 必须为 ${SITE_ORIGIN}`)
  const keyOk = typeof raw.key === 'string' && KEY_PATTERN.test(raw.key)
  if (!keyOk) errors.push('key 必须是 32 位小写十六进制验证密钥')
  const keyLocationOk = keyOk && raw.keyLocation === `${SITE_ORIGIN}/${raw.key}.txt`
  if (!keyLocationOk) errors.push('keyLocation 必须为 https://pi-tarot.link/<key>.txt（与 key 对应）')

  const entries = []
  if (!Array.isArray(raw.entries)) {
    errors.push('entries 必须是数组')
  } else {
    const seen = new Set()
    raw.entries.forEach((entry, index) => {
      if (!isPlainObject(entry)) {
        errors.push(`entries[${index}] 必须是对象`)
        return
      }
      const urlCheck = validateCanonicalUrl(entry.url)
      if (!urlCheck.ok) {
        errors.push(`entries[${index}].url 无效: ${urlCheck.reason}`)
      } else if (seen.has(entry.url)) {
        errors.push(`entries[${index}].url 重复: ${entry.url}`)
      } else {
        seen.add(entry.url)
      }
      const lastmodOk = isValidYmd(entry.lastmod)
      if (!lastmodOk) errors.push(`entries[${index}].lastmod 必须为有效的 YYYY-MM-DD`)
      const digestOk = typeof entry.contentDigest === 'string' && DIGEST_PATTERN.test(entry.contentDigest)
      if (!digestOk) errors.push(`entries[${index}].contentDigest 必须为 sha256:<64 位小写十六进制>`)
      if (urlCheck.ok && lastmodOk && digestOk) {
        entries.push({ url: entry.url, lastmod: entry.lastmod, contentDigest: entry.contentDigest })
      }
    })
  }

  const withdrawn = []
  if (raw.withdrawn !== undefined) {
    if (!Array.isArray(raw.withdrawn)) {
      errors.push('withdrawn 必须是数组')
    } else {
      raw.withdrawn.forEach((url, index) => {
        const urlCheck = validateCanonicalUrl(url)
        if (!urlCheck.ok) errors.push(`withdrawn[${index}] URL 无效: ${urlCheck.reason}`)
        else if (entries.some((entry) => entry.url === url)) {
          errors.push(`withdrawn[${index}] 与 entries 中的已发布 URL 冲突: ${url}`)
        } else if (!withdrawn.includes(url)) {
          withdrawn.push(url)
        }
      })
    }
  }

  if (errors.length > 0) return { ok: false, errors }
  return {
    ok: true,
    errors: [],
    manifest: {
      schemaVersion: MANIFEST_SCHEMA_VERSION,
      origin: SITE_ORIGIN,
      key: raw.key,
      keyLocation: raw.keyLocation,
      entries,
      withdrawn,
    },
  }
}

/**
 * 校验状态文件内容：{schemaVersion:1, origin, daily:{date,count}, urls:{[规范URL]: contentDigest}}。
 * @returns {{ok: true, errors: string[], state: object} | {ok: false, errors: string[]}}
 */
export function validateState(raw) {
  if (!isPlainObject(raw)) return { ok: false, errors: ['状态必须是 JSON 对象'] }
  const errors = []
  if (raw.schemaVersion !== STATE_SCHEMA_VERSION) errors.push('状态 schemaVersion 必须为 1')
  if (raw.origin !== SITE_ORIGIN) errors.push(`状态 origin 必须为 ${SITE_ORIGIN}`)
  if (!isPlainObject(raw.daily)) {
    errors.push('状态缺少 daily 对象')
  } else {
    if (typeof raw.daily.date !== 'string' || (raw.daily.date.length > 0 && !isValidYmd(raw.daily.date))) {
      errors.push('状态 daily.date 必须为 YYYY-MM-DD')
    }
    if (!Number.isInteger(raw.daily.count) || raw.daily.count < 0) errors.push('状态 daily.count 必须是非负整数')
  }
  const urls = {}
  if (!isPlainObject(raw.urls)) {
    errors.push('状态缺少 urls 对象')
  } else {
    for (const [url, digest] of Object.entries(raw.urls)) {
      const urlCheck = validateCanonicalUrl(url)
      if (!urlCheck.ok) {
        errors.push(`状态 urls 含非法 URL: ${urlCheck.reason}`)
        continue
      }
      if (typeof digest !== 'string' || !DIGEST_PATTERN.test(digest)) {
        errors.push('状态 urls 的内容指纹必须为 sha256:<64 位小写十六进制>')
        continue
      }
      urls[url] = digest
    }
  }
  if (errors.length > 0) return { ok: false, errors }
  return {
    ok: true,
    errors: [],
    state: {
      schemaVersion: STATE_SCHEMA_VERSION,
      origin: SITE_ORIGIN,
      daily: { date: raw.daily.date, count: raw.daily.count },
      urls,
    },
  }
}

export function emptyState() {
  return {
    schemaVersion: STATE_SCHEMA_VERSION,
    origin: SITE_ORIGIN,
    daily: { date: '', count: 0 },
    urls: {},
  }
}

/**
 * 对比清单与上次成功状态：candidates = 新增/更新（待通知），unchanged = 不变，withdrawn = 撤回（不提交）。
 */
export function planChanges(manifest, state) {
  const candidates = []
  const unchanged = []
  for (const entry of manifest.entries) {
    const previous = state.urls[entry.url]
    const base = { url: entry.url, lastmod: entry.lastmod, contentDigest: entry.contentDigest }
    if (previous === undefined) candidates.push({ ...base, change: 'new' })
    else if (previous !== entry.contentDigest) candidates.push({ ...base, change: 'updated' })
    else unchanged.push({ ...base, change: 'unchanged' })
  }
  const published = new Set(manifest.entries.map((entry) => entry.url))
  const withdrawnSet = new Set()
  for (const url of Object.keys(state.urls)) {
    if (!published.has(url)) withdrawnSet.add(url)
  }
  for (const url of manifest.withdrawn ?? []) withdrawnSet.add(url)
  const withdrawn = [...withdrawnSet].sort()
  return { candidates, unchanged, withdrawn }
}

function decodeEntities(value) {
  return value
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
}

function parseAttributes(tag) {
  const attrs = {}
  const body = tag.replace(/^<\s*[^\s/>]+/, '').replace(/\/?>$/, '')
  const attrRe = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
  for (const match of body.matchAll(attrRe)) {
    const name = match[1].toLowerCase()
    const raw = match[2] ?? match[3] ?? match[4] ?? ''
    attrs[name] = decodeEntities(raw)
  }
  return attrs
}

function extractTags(html, tagName) {
  const tags = []
  const re = new RegExp(`<${tagName}\\b[^>]*>`, 'gi')
  for (const match of html.matchAll(re)) tags.push(parseAttributes(match[0]))
  return tags
}

/**
 * 纯函数：校验已抓取的 HTML 是否可索引、canonical 自指且等于清单 URL、pi-content-digest 与清单一致。
 * @returns {{ok: true, code: string, reason: string} | {ok: false, code: string, reason: string}}
 */
export function verifyHtmlPage(html, expectedUrl, expectedDigest) {
  if (typeof html !== 'string' || html.length === 0) {
    return { ok: false, code: 'empty_body', reason: '页面正文为空' }
  }
  if (typeof expectedDigest !== 'string' || !DIGEST_PATTERN.test(expectedDigest)) {
    return { ok: false, code: 'invalid_digest', reason: '清单 contentDigest 格式无效' }
  }
  const metas = extractTags(html, 'meta')
  const links = extractTags(html, 'link')

  for (const attrs of metas) {
    if ((attrs.name ?? '').trim().toLowerCase() === 'robots') {
      const tokens = (attrs.content ?? '').toLowerCase().split(/[\s,]+/).filter(Boolean)
      if (tokens.includes('noindex') || tokens.includes('none')) {
        return { ok: false, code: 'not_indexable', reason: '页面 meta robots 禁止索引（noindex/none）' }
      }
    }
  }

  const canonicalHrefs = []
  for (const attrs of links) {
    const relTokens = (attrs.rel ?? '').toLowerCase().split(/\s+/).filter(Boolean)
    if (relTokens.includes('canonical')) canonicalHrefs.push(attrs.href ?? '')
  }
  if (canonicalHrefs.length === 0) {
    return { ok: false, code: 'missing_canonical', reason: '页面缺少 canonical 链接' }
  }
  for (const href of canonicalHrefs) {
    let resolved = null
    try {
      resolved = new URL(href.trim(), expectedUrl).href
    } catch {
      // 非法 href 保留 null，按不一致处理
    }
    if (resolved !== expectedUrl) {
      return { ok: false, code: 'canonical_mismatch', reason: '页面 canonical 不是自指或与清单 URL 不一致' }
    }
  }

  const digestValues = []
  for (const attrs of metas) {
    if ((attrs.name ?? '').trim().toLowerCase() === DIGEST_META_NAME) {
      digestValues.push((attrs.content ?? '').trim().toLowerCase())
    }
  }
  if (digestValues.length === 0) {
    return { ok: false, code: 'missing_digest', reason: '页面缺少 meta name="pi-content-digest" 元数据' }
  }
  const expected = expectedDigest.toLowerCase()
  if (digestValues.some((value) => value !== expected)) {
    return { ok: false, code: 'digest_mismatch', reason: '页面 pi-content-digest 与清单 contentDigest 不一致' }
  }
  return { ok: true, code: 'verified', reason: '通过' }
}

/**
 * 提交前线上校验（单次 GET，不重试；redirect:'error' 拒绝任何重定向）。
 * 校验：HTTP 200、Content-Type text/html、meta robots 可索引、canonical 自指且等于 URL、
 * 页面 meta name="pi-content-digest" 等于清单 contentDigest。
 * @returns {Promise<{ok: boolean, status: number|null, code: string, reason: string}>}
 */
export async function verifyPublishedUrl({
  url,
  contentDigest,
  fetchImpl = defaultFetch,
  timeoutMs = REQUEST_TIMEOUT_MS,
} = {}) {
  const urlCheck = validateCanonicalUrl(url)
  if (!urlCheck.ok) return { ok: false, status: null, code: 'invalid_url', reason: urlCheck.reason }
  if (typeof contentDigest !== 'string' || !DIGEST_PATTERN.test(contentDigest)) {
    return { ok: false, status: null, code: 'invalid_digest', reason: '清单 contentDigest 格式无效' }
  }
  if (typeof fetchImpl !== 'function') {
    return { ok: false, status: null, code: 'network_error', reason: 'fetch 不可用' }
  }
  let response
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      redirect: 'error',
      headers: { accept: 'text/html', 'cache-control': 'no-cache' },
      signal: timeoutSignal(timeoutMs),
    })
  } catch (error) {
    return {
      ok: false,
      status: null,
      code: 'network_error',
      reason: `验证请求失败（redirect:'error'，重定向或网络异常均拒绝）：${describeError(error)}`,
    }
  }
  if (!response || typeof response.status !== 'number') {
    return { ok: false, status: null, code: 'network_error', reason: '验证响应无效' }
  }
  if (response.redirected === true || (response.status >= 300 && response.status < 400)) {
    return { ok: false, status: response.status, code: 'redirect', reason: `页面发生重定向（HTTP ${response.status}），拒绝提交` }
  }
  if (response.status !== 200) {
    return { ok: false, status: response.status, code: 'http_status', reason: `线上返回 HTTP ${response.status}，需为 200` }
  }
  const contentType = readHeader(response, 'content-type')
  if (!/^text\/html(?:\s*;|$)/i.test(contentType.trim())) {
    return { ok: false, status: 200, code: 'content_type', reason: '页面 Content-Type 不是 text/html' }
  }
  let html
  try {
    html = await response.text()
  } catch (error) {
    return { ok: false, status: 200, code: 'network_error', reason: `读取页面失败：${describeError(error)}` }
  }
  const page = verifyHtmlPage(html, url, contentDigest)
  if (!page.ok) return { ok: false, status: 200, ...page }
  return { ok: true, status: 200, code: 'verified', reason: '通过' }
}

/**
 * 向官方 IndexNow 端点提交一个批次（最多 30 个 URL）。端点不可注入、不可配置。
 * 429/5xx 最多重试 2 次（指数退避 base*2^attempt，通过注入 sleep 便于测试）；其他 4xx 与网络异常不重试。
 * @returns {Promise<{ok: boolean, status: number|null, code: string, reason: string, attempts: number}>}
 */
export async function submitBatch({
  urls,
  key,
  keyLocation,
  fetchImpl = defaultFetch,
  sleep: sleepImpl = defaultSleep,
  retryBaseDelayMs = RETRY_BASE_DELAY_MS,
  maxRetries = MAX_RETRIES,
  timeoutMs = REQUEST_TIMEOUT_MS,
} = {}) {
  if (!Array.isArray(urls) || urls.length === 0) throw new IndexNowError('USAGE', '通知批次不能为空')
  if (urls.length > MAX_BATCH_SIZE) throw new IndexNowError('USAGE', `每批最多 ${MAX_BATCH_SIZE} 个 URL`)
  if (typeof key !== 'string' || !KEY_PATTERN.test(key)) throw new IndexNowError('USAGE', '验证密钥格式无效')
  if (typeof keyLocation !== 'string' || keyLocation !== `${SITE_ORIGIN}/${key}.txt`) {
    throw new IndexNowError('USAGE', 'keyLocation 必须与 key 对应')
  }
  if (typeof fetchImpl !== 'function') throw new IndexNowError('FETCH_UNAVAILABLE', 'fetch 不可用')
  const retries = Math.min(Number.isInteger(maxRetries) && maxRetries >= 0 ? maxRetries : MAX_RETRIES, MAX_RETRIES)
  const base = Number.isFinite(retryBaseDelayMs) && retryBaseDelayMs >= 0 ? retryBaseDelayMs : RETRY_BASE_DELAY_MS
  const sleep = typeof sleepImpl === 'function' ? sleepImpl : defaultSleep
  const payload = JSON.stringify({ host: SITE_HOST, key, keyLocation, urlList: urls })

  let attempts = 0
  let last = null
  for (let attempt = 0; attempt <= retries; attempt++) {
    attempts += 1
    let response
    try {
      response = await fetchImpl(INDEXNOW_ENDPOINT, {
        method: 'POST',
        redirect: 'error',
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: payload,
        signal: timeoutSignal(timeoutMs),
      })
    } catch (error) {
      last = { ok: false, status: null, code: 'network_error', reason: `通知请求未得到响应（不重试）：${describeError(error)}`, attempts }
      break
    }
    if (!response || typeof response.status !== 'number') {
      last = { ok: false, status: null, code: 'network_error', reason: '通知响应无效（不重试）', attempts }
      break
    }
    const status = response.status
    if (status === 200 || status === 202) {
      await discardBody(response)
      return { ok: true, status, code: 'accepted', reason: status === 200 ? 'IndexNow 返回 200 OK' : 'IndexNow 返回 202 Accepted', attempts }
    }
    if (status === 429 || (status >= 500 && status <= 599)) {
      await discardBody(response)
      const code = status === 429 ? 'rate_limited' : 'server_error'
      const label = status === 429 ? '限流' : '服务端错误'
      last = {
        ok: false,
        status,
        code,
        reason: `IndexNow 返回 HTTP ${status}（${label}），已重试 ${retries} 次仍失败`,
        attempts,
      }
      if (attempt < retries) await sleep(base * 2 ** attempt)
      continue
    }
    await discardBody(response)
    return {
      ok: false,
      status,
      code: 'client_error',
      reason: `IndexNow 返回 HTTP ${status}，不重试`,
      attempts,
    }
  }
  return last ?? { ok: false, status: null, code: 'network_error', reason: '通知失败', attempts }
}

function chunk(items, size) {
  const batches = []
  for (let i = 0; i < items.length; i += size) batches.push(items.slice(i, i + size))
  return batches
}

/**
 * 核心流程（不读写文件，便于单测）。
 * @param {object} options
 * @param {object} options.manifest 原始清单对象（indexnow-manifest.json 内容）
 * @param {object|null} [options.state] 原始状态对象；null/undefined 表示首次运行
 * @param {boolean} [options.submit] 是否真正提交；默认 false（预演：零网络）
 * @param {boolean} [options.yes] 确认标志；submit 为 true 时必须同时为 true
 * @param {Function} [options.fetchImpl] 注入 fetch（仅供测试传输层；端点固定不可注入）
 * @param {Function} [options.sleep] 注入退避等待（测试用）
 * @param {Function} [options.now] 时间来源（测试用）
 * @param {number} [options.batchSize] 每批上限（<=30）
 * @param {number} [options.dailyLimit] 每日上限（<=100）
 * @returns {Promise<{report: object, nextState: object|null, stateChanged: boolean}>}
 */
export async function runIndexNow(options = {}) {
  const {
    manifest: rawManifest,
    state: rawState = null,
    submit = false,
    yes = false,
    fetchImpl = defaultFetch,
    sleep: sleepImpl = defaultSleep,
    now = () => new Date(),
    batchSize: rawBatchSize = DEFAULT_BATCH_SIZE,
    dailyLimit: rawDailyLimit = DEFAULT_DAILY_LIMIT,
    retryBaseDelayMs = RETRY_BASE_DELAY_MS,
    maxRetries = MAX_RETRIES,
    timeoutMs = REQUEST_TIMEOUT_MS,
  } = options

  if (submit && !yes) {
    throw new IndexNowError('CONFIRMATION_REQUIRED', '真实提交必须同时提供 --submit 与 --yes；未发送任何请求')
  }
  if (submit && typeof fetchImpl !== 'function') {
    throw new IndexNowError('FETCH_UNAVAILABLE', '当前环境没有可用的 fetch，无法提交通知')
  }
  const fetchFn = typeof fetchImpl === 'function' ? fetchImpl : defaultFetch
  const sleep = typeof sleepImpl === 'function' ? sleepImpl : defaultSleep
  const batchSize = normalizeBatchSize(rawBatchSize)
  const dailyLimit = normalizeDailyLimit(rawDailyLimit)
  const effectiveRetries = Math.min(Number.isInteger(maxRetries) && maxRetries >= 0 ? maxRetries : MAX_RETRIES, MAX_RETRIES)

  const manifestCheck = validateManifest(rawManifest)
  if (!manifestCheck.ok) throw new IndexNowError('MANIFEST_INVALID', `构建清单无效：${manifestCheck.errors.join('；')}`)
  const manifest = manifestCheck.manifest

  let state
  if (rawState === null || rawState === undefined) {
    state = emptyState()
  } else {
    const stateCheck = validateState(rawState)
    if (!stateCheck.ok) throw new IndexNowError('STATE_INVALID', `状态文件无效：${stateCheck.errors.join('；')}`)
    state = stateCheck.state
  }

  const startedAt = toDate(now()).toISOString()
  const today = startedAt.slice(0, 10)

  const plan = planChanges(manifest, state)
  const usedBefore = state.daily.date === today ? state.daily.count : 0
  const remainingBefore = Math.max(0, dailyLimit - usedBefore)
  const allowed = plan.candidates.slice(0, remainingBefore)
  const deferredItems = plan.candidates.slice(allowed.length)

  const newCount = plan.candidates.filter((item) => item.change === 'new').length
  const updatedCount = plan.candidates.length - newCount

  let notified = []
  let failures = []
  let deferred
  let batches = []
  let dailyCount = usedBefore
  let nextState = null
  let stateChanged = false
  let wouldSubmit

  if (!submit) {
    wouldSubmit = allowed.map(({ url, change }) => ({ url, change }))
    deferred = deferredItems.map((item) => ({ url: item.url, change: item.change, reason: 'daily_limit' }))
  } else {
    const nextUrls = { ...state.urls }
    for (const url of plan.withdrawn) delete nextUrls[url]
    deferred = deferredItems.map((item) => ({ url: item.url, change: item.change, reason: 'daily_limit' }))

    let batchIndex = 0
    for (const batch of chunk(allowed, batchSize)) {
      batchIndex += 1
      const verified = []
      for (const item of batch) {
        const verification = await verifyPublishedUrl({
          url: item.url,
          contentDigest: item.contentDigest,
          fetchImpl: fetchFn,
          timeoutMs,
        })
        if (verification.ok) {
          verified.push(item)
        } else {
          failures.push({
            url: item.url,
            stage: 'verify',
            batch: batchIndex,
            status: verification.status ?? null,
            code: verification.code,
            reason: verification.reason,
          })
        }
      }
      const record = { index: batchIndex, planned: batch.length, verified: verified.length, status: null, attempts: 0, ok: false }
      if (verified.length === 0) {
        record.code = 'verification_failed'
        record.reason = '该批次没有通过线上校验的 URL，未发送通知'
      } else {
        const result = await submitBatch({
          urls: verified.map((item) => item.url),
          key: manifest.key,
          keyLocation: manifest.keyLocation,
          fetchImpl: fetchFn,
          sleep,
          retryBaseDelayMs,
          maxRetries: effectiveRetries,
          timeoutMs,
        })
        record.status = result.status ?? null
        record.attempts = result.attempts
        record.ok = result.ok
        if (result.ok) {
          for (const item of verified) {
            notified.push({ url: item.url, change: item.change, batch: batchIndex, status: result.status })
            nextUrls[item.url] = item.contentDigest
          }
          dailyCount += verified.length
        } else {
          record.code = result.code
          record.reason = result.reason
          for (const item of verified) {
            failures.push({
              url: item.url,
              stage: 'notify',
              batch: batchIndex,
              status: result.status ?? null,
              code: result.code,
              reason: result.reason,
            })
          }
        }
      }
      batches.push(record)
    }

    const sortedUrls = Object.fromEntries(
      Object.entries(nextUrls).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    )
    nextState = {
      schemaVersion: STATE_SCHEMA_VERSION,
      origin: SITE_ORIGIN,
      daily: { date: today, count: dailyCount },
      urls: sortedUrls,
    }
    stateChanged = notified.length > 0 || (plan.withdrawn.length > 0 && failures.length === 0)
  }

  const finishedAt = toDate(now()).toISOString()
  const usedAfter = submit ? dailyCount : usedBefore
  const report = {
    ok: failures.length === 0,
    mode: submit ? 'submit' : 'dry-run',
    origin: SITE_ORIGIN,
    endpoint: INDEXNOW_ENDPOINT,
    startedAt,
    finishedAt,
    counts: {
      manifestEntries: manifest.entries.length,
      candidates: plan.candidates.length,
      new: newCount,
      updated: updatedCount,
      unchanged: plan.unchanged.length,
      withdrawn: plan.withdrawn.length,
      plannedToNotify: allowed.length,
      notified: notified.length,
      failed: failures.length,
      deferred: deferred.length,
    },
    daily: {
      date: today,
      limit: dailyLimit,
      usedBefore,
      usedAfter,
      remainingAfter: dailyLimit - usedAfter,
    },
    limits: { batchSize, dailyLimit, maxRetries: effectiveRetries },
    unchanged: plan.unchanged.map((item) => item.url),
    withdrawn: plan.withdrawn,
    notified,
    deferred,
    failures,
    batches,
  }
  if (!submit) report.wouldSubmit = wouldSubmit

  return { report, nextState: submit ? nextState : null, stateChanged: submit ? stateChanged : false }
}

/**
 * 解析 CLI 参数。未知参数不回声（避免误传密钥被打印）。
 */
export function parseArgs(argv = []) {
  const options = {
    manifest: DEFAULT_MANIFEST_PATH,
    state: DEFAULT_STATE_PATH,
    dryRun: false,
    submit: false,
    yes: false,
    dailyLimit: DEFAULT_DAILY_LIMIT,
    batchSize: DEFAULT_BATCH_SIZE,
    help: false,
  }
  const takeValue = (flag, index) => {
    const value = argv[index + 1]
    if (typeof value !== 'string' || value.length === 0 || value.startsWith('--')) {
      throw new IndexNowError('USAGE', `参数 ${flag} 需要一个值`)
    }
    return value
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--manifest') {
      options.manifest = takeValue(arg, i)
      i += 1
    } else if (arg === '--state') {
      options.state = takeValue(arg, i)
      i += 1
    } else if (arg === '--daily-limit') {
      const value = takeValue(arg, i)
      i += 1
      const n = Number(value)
      if (!Number.isInteger(n) || n < 1) throw new IndexNowError('USAGE', '--daily-limit 必须是正整数（硬上限 100）')
      options.dailyLimit = Math.min(MAX_DAILY_LIMIT, n)
    } else if (arg === '--batch-size') {
      const value = takeValue(arg, i)
      i += 1
      const n = Number(value)
      if (!Number.isInteger(n) || n < 1) throw new IndexNowError('USAGE', '--batch-size 必须是正整数（硬上限 30）')
      options.batchSize = Math.min(MAX_BATCH_SIZE, n)
    } else if (arg === '--dry-run') {
      options.dryRun = true
    } else if (arg === '--submit') {
      options.submit = true
    } else if (arg === '--yes') {
      options.yes = true
    } else if (arg === '--help' || arg === '-h') {
      options.help = true
    } else {
      throw new IndexNowError('USAGE', '未知参数；仅支持 --manifest --state --daily-limit --batch-size --dry-run --submit --yes --help')
    }
  }
  return options
}

/**
 * CLI 入口：读取清单/状态 → 运行核心流程 → 仅在真实提交且有成功记录时写状态 → 输出可见 JSON 报告。
 * 错误以 JSON 输出到 stderr，退出码 1；成功（含预演）退出码 0。
 * @param {string[]} argv
 * @param {object} [deps] 注入：cwd、stdout、stderr、fetchImpl、now、sleep、retryBaseDelayMs、timeoutMs
 * @returns {Promise<{exitCode: number, report: object|null}>}
 */
export async function runCli(argv = process.argv.slice(2), deps = {}) {
  const cwd = deps.cwd ?? process.cwd()
  const stdout = typeof deps.stdout === 'function' ? deps.stdout : (text) => process.stdout.write(`${text}\n`)
  const stderr = typeof deps.stderr === 'function' ? deps.stderr : (text) => process.stderr.write(`${text}\n`)
  const fail = (code, message) => {
    stderr(JSON.stringify({ ok: false, error: { code, message } }))
    return { exitCode: 1, report: null }
  }

  let options
  try {
    options = parseArgs(argv)
  } catch (error) {
    return fail(error?.code ?? 'USAGE', error?.message ?? '参数无效')
  }
  if (options.help) {
    stdout(USAGE_TEXT)
    return { exitCode: 0, report: null }
  }

  const dryRun = options.dryRun || !options.submit
  if (!dryRun && !options.yes) {
    return fail('CONFIRMATION_REQUIRED', '真实提交必须同时提供 --submit 与 --yes；未发送任何请求')
  }

  const manifestPath = path.resolve(cwd, options.manifest)
  const statePath = path.resolve(cwd, options.state)

  let manifestRaw
  try {
    manifestRaw = JSON.parse(await readFile(manifestPath, 'utf8'))
  } catch (error) {
    if (error instanceof SyntaxError) return fail('MANIFEST_INVALID', '构建清单不是合法 JSON')
    return fail('MANIFEST_UNREADABLE', `无法读取构建清单（${options.manifest}）`)
  }

  let stateRaw = null
  try {
    stateRaw = JSON.parse(await readFile(statePath, 'utf8'))
  } catch (error) {
    if (error instanceof SyntaxError) return fail('STATE_INVALID', '状态文件不是合法 JSON')
    if (error?.code !== 'ENOENT') return fail('STATE_UNREADABLE', `无法读取状态文件（${options.state}）`)
  }

  let result
  try {
    result = await runIndexNow({
      manifest: manifestRaw,
      state: stateRaw,
      submit: !dryRun,
      yes: options.yes,
      fetchImpl: deps.fetchImpl,
      sleep: deps.sleep,
      now: deps.now,
      retryBaseDelayMs: deps.retryBaseDelayMs,
      timeoutMs: deps.timeoutMs,
      batchSize: options.batchSize,
      dailyLimit: options.dailyLimit,
    })
  } catch (error) {
    return fail(error?.code ?? 'RUN_FAILED', error?.message ?? '运行失败')
  }

  if (!dryRun && result.stateChanged && result.nextState) {
    try {
      await writeFile(statePath, `${JSON.stringify(result.nextState, null, 2)}\n`, 'utf8')
    } catch {
      result.report.ok = false
      result.report.failures.push({
        url: null,
        stage: 'state',
        status: null,
        code: 'STATE_WRITE_FAILED',
        reason: '状态文件写入失败：已成功通知的 URL 未记录，下次运行可能重复通知',
      })
    }
  }

  stdout(JSON.stringify(result.report, null, 2))
  return { exitCode: result.report.ok ? 0 : 1, report: result.report }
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
  runCli()
    .then(({ exitCode }) => {
      process.exitCode = exitCode
    })
    .catch((error) => {
      process.stderr.write(
        `${JSON.stringify({ ok: false, error: { code: 'UNEXPECTED', message: error?.message ?? '未知错误' } })}\n`,
      )
      process.exitCode = 1
    })
}
