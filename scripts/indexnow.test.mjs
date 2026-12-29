/**
 * P1-07 自实现 IndexNow 单元测试。
 * 运行：node --test scripts/indexnow.test.mjs
 * 所有“提交通知”测试都只通过注入 fetch 模拟传输层，绝不访问真实网络；
 * 唯一的子进程 CLI 测试仅使用 --dry-run / 缺少 --yes 的失败路径（零网络）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { access, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

import {
  DEFAULT_BATCH_SIZE,
  DEFAULT_DAILY_LIMIT,
  INDEXNOW_ENDPOINT,
  MAX_BATCH_SIZE,
  MAX_DAILY_LIMIT,
  MAX_RETRIES,
  SITE_HOST,
  SITE_ORIGIN,
  parseArgs,
  planChanges,
  runCli,
  runIndexNow,
  submitBatch,
  validateCanonicalUrl,
  validateManifest,
  validateState,
  verifyHtmlPage,
  verifyPublishedUrl,
} from './indexnow.mjs'

const SCRIPT_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'indexnow.mjs')
const KEY = '0123456789abcdef0123456789abcdef'
const KEY_LOCATION = `${SITE_ORIGIN}/${KEY}.txt`
const NOW = '2026-12-29T08:00:00.000Z'
const fixedNow = () => new Date(NOW)
const D1 = `sha256:${'a'.repeat(64)}`
const D2 = `sha256:${'b'.repeat(64)}`
const D3 = `sha256:${'c'.repeat(64)}`
const D4 = `sha256:${'d'.repeat(64)}`
const U = (p) => `${SITE_ORIGIN}${p}`

function htmlPage(url, digest, { robots = 'index, follow', canonical = url } = {}) {
  return [
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">',
    `<meta name="robots" content="${robots}">`,
    `<link rel="canonical" href="${canonical}">`,
    `<meta name="pi-content-digest" content="${digest}">`,
    '</head><body><h1>塔罗</h1></body></html>',
  ].join('')
}

function pageFor(url, digest, options) {
  return { body: htmlPage(url, digest, options) }
}

function entry(url, contentDigest, lastmod = '2026-12-29') {
  return { url, lastmod, contentDigest }
}

function manifestOf(entries, extra = {}) {
  return { schemaVersion: 1, origin: SITE_ORIGIN, key: KEY, keyLocation: KEY_LOCATION, entries, ...extra }
}

function stateOf(urls, daily = { date: '2026-12-29', count: 0 }) {
  return { schemaVersion: 1, origin: SITE_ORIGIN, daily, urls }
}

function toResponse(value) {
  if (value instanceof Response) return value
  if (typeof value === 'number') return new Response(null, { status: value })
  throw new Error('notify handler 返回值不支持')
}

/**
 * 模拟线上站点与 IndexNow 端点。pages: { [url]: pageSpec }。
 * 记录每次请求，并强制检查 redirect:'error' 与通知端点固定为官方端点。
 */
function makeSite({ pages = {}, notify } = {}) {
  const calls = []
  const fetchImpl = async (input, init = {}) => {
    const url = String(input)
    const method = String(init.method ?? 'GET').toUpperCase()
    const call = {
      url,
      method,
      redirect: init.redirect,
      headers: init.headers ?? {},
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
    }
    calls.push(call)
    if (call.redirect !== 'error') throw new Error('通知/校验请求必须设置 redirect: error')
    if (method === 'POST') {
      assert.equal(url, INDEXNOW_ENDPOINT, '通知端点必须固定为官方端点')
      if (notify) {
        const notifyCalls = calls.filter((item) => item.method === 'POST')
        return toResponse(notify(notifyCalls.length, call.body, notifyCalls))
      }
      return new Response(null, { status: 200 })
    }
    const page = pages[url]
    if (!page) return new Response('not found', { status: 404, headers: { 'content-type': 'text/html' } })
    if (page.throws) throw page.throws
    if (page.redirectError) throw new TypeError('fetch failed: redirect not allowed')
    return new Response(page.body ?? '', {
      status: page.status ?? 200,
      headers: { 'content-type': page.contentType ?? 'text/html; charset=utf-8' },
    })
  }
  return {
    calls,
    fetchImpl,
    verifyCalls: () => calls.filter((item) => item.method === 'GET'),
    notifyCalls: () => calls.filter((item) => item.method === 'POST'),
  }
}

function makeSleep() {
  const sleeps = []
  return { sleeps, sleep: async (ms) => { sleeps.push(ms) } }
}

async function fileExists(target) {
  try {
    await access(target)
    return true
  } catch {
    return false
  }
}

async function makeTmpDir() {
  return mkdtemp(path.join(tmpdir(), 'tarot-indexnow-'))
}

// ---------------------------------------------------------------------------
// 常量与端点固定
// ---------------------------------------------------------------------------

test('常量：通知端点固定为官方 IndexNow，限制为每批 30 / 每日 100 / 最多重试 2 次', () => {
  assert.equal(INDEXNOW_ENDPOINT, 'https://api.indexnow.org/indexnow')
  assert.equal(SITE_ORIGIN, 'https://pi-tarot.link')
  assert.equal(SITE_HOST, 'pi-tarot.link')
  assert.equal(MAX_BATCH_SIZE, 30)
  assert.equal(DEFAULT_BATCH_SIZE, 30)
  assert.equal(DEFAULT_DAILY_LIMIT, 100)
  assert.equal(MAX_DAILY_LIMIT, 100)
  assert.equal(MAX_RETRIES, 2)
})

test('无法通过选项改写通知端点：传入 endpoint 会被忽略', async () => {
  const url = U('/a/')
  const site = makeSite({ pages: { [url]: pageFor(url, D1) } })
  await runIndexNow({
    manifest: manifestOf([entry(url, D1)]),
    state: null,
    submit: true,
    yes: true,
    fetchImpl: site.fetchImpl,
    now: fixedNow,
    endpoint: 'https://evil.example/indexnow',
    notifyEndpoint: 'https://10.0.0.1/indexnow',
  })
  assert.deepEqual(
    site.notifyCalls().map((call) => call.url),
    [INDEXNOW_ENDPOINT],
  )
})

// ---------------------------------------------------------------------------
// URL 规则
// ---------------------------------------------------------------------------

test('只接受本站规范 HTTPS URL', () => {
  const accepted = [
    'https://pi-tarot.link/',
    'https://pi-tarot.link/tarot/',
    'https://pi-tarot.link/zh-hant/tarot/foo-bar/',
    'https://pi-tarot.link/a/b/c.html',
  ]
  for (const url of accepted) {
    const result = validateCanonicalUrl(url)
    assert.equal(result.ok, true, `应接受 ${url}`)
    assert.equal(result.url, url)
  }

  const rejected = [
    ['http://pi-tarot.link/a/', '必须使用 https'],
    ['ftp://pi-tarot.link/a/', '必须使用 https'],
    ['https://evil.example/a/', '本站域名'],
    ['https://pi-tarot.link.evil.example/a/', '本站域名'],
    ['https://sub.pi-tarot.link/a/', '本站域名'],
    ['http://127.0.0.1/a/', '必须使用 https'],
    ['http://10.0.0.8/a/', '必须使用 https'],
    ['https://localhost/a/', '本站域名'],
    ['https://10.0.0.8/a/', '本站域名'],
    ['https://192.168.1.10/a/', '本站域名'],
    ['https://pi-tarot.link:8443/a/', '端口'],
    ['https://pi-tarot.link:443/a/', '规范形式'],
    ['https://user:pass@pi-tarot.link/a/', 'userinfo'],
    ['https://user@pi-tarot.link/a/', 'userinfo'],
    ['https://pi-tarot.link/a/?x=1', 'query'],
    ['https://pi-tarot.link/a/?', 'query'],
    ['https://pi-tarot.link/a/#top', 'hash'],
    ['https://pi-tarot.link/a/#', 'hash'],
    ['https://pi-tarot.link/a/../b/', '规范形式'],
    ['https://pi-tarot.link/%2e%2e/admin', '规范形式'],
    ['https://pi-tarot.link', '规范形式'],
    ['https://PI-TAROT.LINK/a/', '规范形式'],
    [' https://pi-tarot.link/a/', '空白'],
    ['https://pi-tarot.link/a/ b', '空白或控制字符'],
    ['https://pi-tarot.link/a\n/', '空白或控制字符'],
    ['/relative/path/', '合法 URL'],
    ['', '非空'],
    [null, '非空'],
    [123, '非空'],
  ]
  for (const [url, reasonPart] of rejected) {
    const result = validateCanonicalUrl(url)
    assert.equal(result.ok, false, `应拒绝 ${JSON.stringify(url)}`)
    assert.ok(result.reason.includes(reasonPart), `${JSON.stringify(url)} 的拒绝原因应包含「${reasonPart}」，实际: ${result.reason}`)
  }
})

// ---------------------------------------------------------------------------
// 清单与状态校验
// ---------------------------------------------------------------------------

test('清单校验：合法清单通过；密钥错误信息不泄露密钥值；非法条目被拒', () => {
  const valid = validateManifest(manifestOf([entry(U('/a/'), D1)]))
  assert.equal(valid.ok, true)
  assert.equal(valid.manifest.entries.length, 1)
  assert.equal(valid.manifest.key, KEY)

  const cases = [
    [manifestOf([entry(U('/a/'), D1)], { key: KEY.toUpperCase() }), '32 位小写十六进制'],
    [manifestOf([entry(U('/a/'), D1)], { key: 'short' }), '32 位小写十六进制'],
    [manifestOf([entry(U('/a/'), D1)], { keyLocation: `${SITE_ORIGIN}/other.txt` }), 'keyLocation'],
    [manifestOf([entry(U('/a/'), D1)], { keyLocation: `https://evil.example/${KEY}.txt` }), 'keyLocation'],
    [manifestOf([entry(U('/a/'), D1)], { origin: 'https://evil.example' }), 'origin'],
    [manifestOf([entry(U('/a/'), D1)], { schemaVersion: 2 }), 'schemaVersion'],
    [manifestOf([entry(U('/a/'), D1), entry(U('/a/'), D2)]), '重复'],
    [manifestOf([entry('https://evil.example/a/', D1)]), 'entries[0].url'],
    [manifestOf([entry(`${U('/a/')}?x=1`, D1)]), 'query'],
    [manifestOf([{ url: U('/a/'), lastmod: '2026-13-01', contentDigest: D1 }]), 'lastmod'],
    [manifestOf([{ url: U('/a/'), lastmod: '2026-12-29', contentDigest: `sha256:${'A'.repeat(64)}` }]), 'contentDigest'],
    [manifestOf([{ url: U('/a/'), lastmod: '2026-12-29', contentDigest: 'md5:abc' }]), 'contentDigest'],
    [manifestOf([entry(U('/a/'), D1)], { withdrawn: ['https://evil.example/x/'] }), 'withdrawn[0]'],
    [manifestOf([entry(U('/a/'), D1)], { withdrawn: [U('/a/')] }), '冲突'],
    [{ ...manifestOf([]), entries: 'nope' }, 'entries'],
    [null, 'JSON 对象'],
  ]
  for (const [raw, part] of cases) {
    const result = validateManifest(raw)
    assert.equal(result.ok, false, `应拒绝: ${JSON.stringify(raw)}`)
    assert.ok(result.errors.join('；').includes(part), `错误应包含「${part}」，实际: ${result.errors.join('；')}`)
    assert.ok(!result.errors.join('；').includes(KEY), '错误信息不得包含验证密钥值')
  }

  // 错误信息不得泄露大写形式或短密钥
  const leakCheck = validateManifest(manifestOf([entry(U('/a/'), D1)], { key: 'zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz' }))
  assert.equal(leakCheck.ok, false)
  assert.ok(!leakCheck.errors.join('；').includes('zzzzzzzz'))
})

test('状态校验：合法状态通过；损坏或不安全状态被拒', () => {
  const ok = validateState(stateOf({ [U('/a/')]: D1 }))
  assert.equal(ok.ok, true)

  const cases = [
    [null, 'JSON 对象'],
    [{ ...stateOf({}), schemaVersion: 2 }, 'schemaVersion'],
    [{ ...stateOf({}), origin: 'https://evil.example' }, 'origin'],
    [{ ...stateOf({}), daily: { date: '2026-12-29', count: -1 } }, 'daily.count'],
    [{ ...stateOf({}), daily: { date: 'yesterday', count: 1 } }, 'daily.date'],
    [{ ...stateOf({}), urls: [] }, 'urls'],
    [stateOf({ 'https://evil.example/a/': D1 }), '非法 URL'],
    [stateOf({ [`${U('/a/')}?x=1`]: D1 }), '非法 URL'],
    [stateOf({ [U('/a/')]: 'sha256:xyz' }), '内容指纹'],
  ]
  for (const [raw, part] of cases) {
    const result = validateState(raw)
    assert.equal(result.ok, false, `应拒绝: ${JSON.stringify(raw)}`)
    assert.ok(result.errors.join('；').includes(part), `错误应包含「${part}」，实际: ${result.errors.join('；')}`)
  }
})

test('runIndexNow 对非法清单/状态抛错且零网络请求', async () => {
  const site = makeSite()
  let called = false
  const fetchImpl = async (...args) => {
    called = true
    return site.fetchImpl(...args)
  }
  await assert.rejects(
    runIndexNow({ manifest: { schemaVersion: 1, origin: 'https://evil.example' }, fetchImpl, submit: true, yes: true }),
    (error) => error.code === 'MANIFEST_INVALID',
  )
  await assert.rejects(
    runIndexNow({ manifest: manifestOf([entry(U('/a/'), D1)]), state: { bad: true }, fetchImpl, submit: true, yes: true }),
    (error) => error.code === 'STATE_INVALID',
  )
  assert.equal(called, false)
})

// ---------------------------------------------------------------------------
// HTML 校验
// ---------------------------------------------------------------------------

test('verifyHtmlPage：可索引、canonical 自指且与 URL 一致、pi-content-digest 一致才通过', () => {
  const url = U('/tarot/foo/')
  assert.equal(verifyHtmlPage(htmlPage(url, D1), url, D1).ok, true)
  assert.equal(verifyHtmlPage(htmlPage(url, D1, { robots: 'index, follow' }), url, D1).ok, true)
  assert.equal(verifyHtmlPage(htmlPage(url, D1, { robots: 'all' }), url, D1).ok, true)
  // 页面无 robots 元数据 → 默认可索引
  assert.equal(
    verifyHtmlPage(`<html><head><link rel="canonical" href="${url}"><meta name="pi-content-digest" content="${D1}"></head></html>`, url, D1).ok,
    true,
  )
  // 属性顺序颠倒、大小写混用、digest 大小写
  assert.equal(
    verifyHtmlPage(
      `<HTML><HEAD><META CONTENT="INDEX" NAME="ROBOTS"><LINK HREF="${url}" REL="Canonical"><META CONTENT="${D2.toUpperCase()}" NAME="PI-CONTENT-DIGEST"></HEAD></HTML>`,
      url,
      D2,
    ).ok,
    true,
  )
  // 相对 canonical 解析后自指
  assert.equal(
    verifyHtmlPage(`<html><head><link rel="canonical" href="/tarot/foo/"><meta name="pi-content-digest" content="${D1}"></head></html>`, url, D1).ok,
    true,
  )

  const failures = [
    [htmlPage(url, D1, { robots: 'noindex' }), 'not_indexable'],
    [htmlPage(url, D1, { robots: 'NOINDEX, follow' }), 'not_indexable'],
    [htmlPage(url, D1, { robots: 'none' }), 'not_indexable'],
    [htmlPage(url, D1).replace('<link rel="canonical" href="' + url + '">', ''), 'missing_canonical'],
    [htmlPage(url, D1, { canonical: U('/tarot/bar/') }), 'canonical_mismatch'],
    [htmlPage(url, D1, { canonical: U('/') }), 'canonical_mismatch'],
    [htmlPage(url, D1, { canonical: `${url}?x=1` }), 'canonical_mismatch'],
    [htmlPage(url, D1).replace(/<meta name="pi-content-digest"[^>]*>/, ''), 'missing_digest'],
    [htmlPage(url, D2), 'digest_mismatch'],
    [htmlPage(url, D1).replace(D1, 'sha256:zzzz'), 'digest_mismatch'],
    ['', 'empty_body'],
  ]
  for (const [html, code] of failures) {
    const result = verifyHtmlPage(html, url, D1)
    assert.equal(result.ok, false, `应拒绝，期望 ${code}`)
    assert.equal(result.code, code)
  }
})

test('verifyPublishedUrl：GET + redirect:error，非 200/非 text/html/重定向/不可索引均拒绝', async () => {
  const url = U('/tarot/foo/')
  const good = pageFor(url, D1)

  {
    const site = makeSite({ pages: { [url]: good } })
    const result = await verifyPublishedUrl({ url, contentDigest: D1, fetchImpl: site.fetchImpl })
    assert.equal(result.ok, true)
    assert.equal(result.status, 200)
    assert.equal(site.verifyCalls().length, 1)
    assert.equal(site.verifyCalls()[0].method, 'GET')
    assert.equal(site.verifyCalls()[0].redirect, 'error')
    assert.equal(site.calls.length, 1, '校验不应触发通知请求')
  }
  {
    const site = makeSite({ pages: {} })
    const result = await verifyPublishedUrl({ url, contentDigest: D1, fetchImpl: site.fetchImpl })
    assert.equal(result.ok, false)
    assert.equal(result.status, 404)
    assert.equal(result.code, 'http_status')
  }
  {
    const site = makeSite({ pages: { [url]: { ...good, contentType: 'application/json' } } })
    const result = await verifyPublishedUrl({ url, contentDigest: D1, fetchImpl: site.fetchImpl })
    assert.equal(result.ok, false)
    assert.equal(result.code, 'content_type')
  }
  {
    const site = makeSite({ pages: { [url]: { ...good, contentType: 'text/plain; charset=utf-8' } } })
    const result = await verifyPublishedUrl({ url, contentDigest: D1, fetchImpl: site.fetchImpl })
    assert.equal(result.ok, false)
    assert.equal(result.code, 'content_type')
  }
  {
    // fetch 在 redirect:'error' 下抛错（真实 fetch 遇 3xx 的行为）
    const site = makeSite({ pages: { [url]: { redirectError: true } } })
    const result = await verifyPublishedUrl({ url, contentDigest: D1, fetchImpl: site.fetchImpl })
    assert.equal(result.ok, false)
    assert.equal(result.code, 'network_error')
    assert.equal(site.verifyCalls().length, 1, '校验失败不重试')
  }
  {
    // 手工构造 302 响应：也必须拒绝
    const site = makeSite({ pages: { [url]: { body: '', status: 302 } } })
    const result = await verifyPublishedUrl({ url, contentDigest: D1, fetchImpl: site.fetchImpl })
    assert.equal(result.ok, false)
    assert.equal(result.code, 'redirect')
    assert.equal(result.status, 302)
  }
  {
    // 200 但 redirected=true（例如非规范 fetch 实现）
    const fetchImpl = async () => ({
      status: 200,
      redirected: true,
      headers: new Headers({ 'content-type': 'text/html' }),
      text: async () => htmlPage(url, D1),
    })
    const result = await verifyPublishedUrl({ url, contentDigest: D1, fetchImpl })
    assert.equal(result.ok, false)
    assert.equal(result.code, 'redirect')
  }
  {
    const site = makeSite({ pages: { [url]: pageFor(url, D1, { robots: 'noindex' }) } })
    const result = await verifyPublishedUrl({ url, contentDigest: D1, fetchImpl: site.fetchImpl })
    assert.equal(result.ok, false)
    assert.equal(result.code, 'not_indexable')
  }
  {
    const site = makeSite({ pages: { [url]: pageFor(url, D2) } })
    const result = await verifyPublishedUrl({ url, contentDigest: D1, fetchImpl: site.fetchImpl })
    assert.equal(result.ok, false)
    assert.equal(result.code, 'digest_mismatch')
  }
  {
    const result = await verifyPublishedUrl({ url: 'https://evil.example/a/', contentDigest: D1, fetchImpl: async () => { throw new Error('不应调用') } })
    assert.equal(result.ok, false)
    assert.equal(result.code, 'invalid_url')
  }
})

// ---------------------------------------------------------------------------
// 通知批次：重试与端点
// ---------------------------------------------------------------------------

test('submitBatch：POST 官方端点、JSON 负载正确，200/202 视为成功', async () => {
  for (const status of [200, 202]) {
    const site = makeSite({ notify: () => status })
    const { sleeps, sleep } = makeSleep()
    const result = await submitBatch({
      urls: [U('/a/'), U('/b/')],
      key: KEY,
      keyLocation: KEY_LOCATION,
      fetchImpl: site.fetchImpl,
      sleep,
      now: fixedNow,
    })
    assert.equal(result.ok, true)
    assert.equal(result.status, status)
    assert.equal(result.attempts, 1)
    assert.deepEqual(sleeps, [])
    assert.equal(site.notifyCalls().length, 1)
    const call = site.notifyCalls()[0]
    assert.equal(call.url, INDEXNOW_ENDPOINT)
    assert.equal(call.method, 'POST')
    assert.equal(call.redirect, 'error')
    assert.equal(call.headers['content-type'], 'application/json; charset=utf-8')
    assert.deepEqual(call.body, {
      host: 'pi-tarot.link',
      key: KEY,
      keyLocation: KEY_LOCATION,
      urlList: [U('/a/'), U('/b/')],
    })
  }
})

test('submitBatch：429/5xx 最多重试 2 次（指数退避）；429 耗尽后失败', async () => {
  {
    const site = makeSite({ notify: () => 429 })
    const { sleeps, sleep } = makeSleep()
    const result = await submitBatch({
      urls: [U('/a/')],
      key: KEY,
      keyLocation: KEY_LOCATION,
      fetchImpl: site.fetchImpl,
      sleep,
      retryBaseDelayMs: 500,
    })
    assert.equal(result.ok, false)
    assert.equal(result.status, 429)
    assert.equal(result.code, 'rate_limited')
    assert.equal(result.attempts, 3)
    assert.equal(site.notifyCalls().length, 3)
    assert.deepEqual(sleeps, [500, 1000])
    assert.ok(!result.reason.includes(KEY))
  }
  {
    // 5xx 两次后成功
    const site = makeSite({ notify: (attempt) => (attempt < 3 ? 500 + attempt : 202) })
    const { sleeps, sleep } = makeSleep()
    const result = await submitBatch({
      urls: [U('/a/')],
      key: KEY,
      keyLocation: KEY_LOCATION,
      fetchImpl: site.fetchImpl,
      sleep,
      retryBaseDelayMs: 100,
    })
    assert.equal(result.ok, true)
    assert.equal(result.status, 202)
    assert.equal(result.attempts, 3)
    assert.deepEqual(sleeps, [100, 200])
    assert.equal(site.notifyCalls().length, 3)
  }
  {
    // 429 一次后成功
    const site = makeSite({ notify: (attempt) => (attempt === 1 ? 429 : 200) })
    const { sleeps, sleep } = makeSleep()
    const result = await submitBatch({
      urls: [U('/a/')],
      key: KEY,
      keyLocation: KEY_LOCATION,
      fetchImpl: site.fetchImpl,
      sleep,
      retryBaseDelayMs: 50,
    })
    assert.equal(result.ok, true)
    assert.equal(result.attempts, 2)
    assert.deepEqual(sleeps, [50])
  }
  {
    // maxRetries 传 10 也会被硬上限 2 截断
    const site = makeSite({ notify: () => 503 })
    const { sleeps, sleep } = makeSleep()
    const result = await submitBatch({
      urls: [U('/a/')],
      key: KEY,
      keyLocation: KEY_LOCATION,
      fetchImpl: site.fetchImpl,
      sleep,
      maxRetries: 10,
      retryBaseDelayMs: 10,
    })
    assert.equal(result.ok, false)
    assert.equal(result.code, 'server_error')
    assert.equal(result.status, 503)
    assert.equal(result.attempts, 3)
    assert.equal(site.notifyCalls().length, 3)
    assert.deepEqual(sleeps, [10, 20])
  }
})

test('submitBatch：其他 4xx 不重试；网络异常不重试', async () => {
  for (const status of [400, 403, 404, 422]) {
    const site = makeSite({ notify: () => status })
    const { sleeps, sleep } = makeSleep()
    const result = await submitBatch({
      urls: [U('/a/')],
      key: KEY,
      keyLocation: KEY_LOCATION,
      fetchImpl: site.fetchImpl,
      sleep,
      retryBaseDelayMs: 50,
    })
    assert.equal(result.ok, false)
    assert.equal(result.status, status)
    assert.equal(result.code, 'client_error')
    assert.equal(result.attempts, 1)
    assert.equal(site.notifyCalls().length, 1)
    assert.deepEqual(sleeps, [])
  }
  {
    const site = makeSite({
      notify: () => {
        throw new TypeError('network down')
      },
    })
    const { sleeps, sleep } = makeSleep()
    const result = await submitBatch({
      urls: [U('/a/')],
      key: KEY,
      keyLocation: KEY_LOCATION,
      fetchImpl: site.fetchImpl,
      sleep,
    })
    assert.equal(result.ok, false)
    assert.equal(result.code, 'network_error')
    assert.equal(result.attempts, 1)
    assert.equal(site.notifyCalls().length, 1)
    assert.deepEqual(sleeps, [])
  }
})

test('submitBatch：空批次、超 30 个 URL、非法密钥被拒', async () => {
  const site = makeSite()
  await assert.rejects(submitBatch({ urls: [], key: KEY, keyLocation: KEY_LOCATION, fetchImpl: site.fetchImpl }), /不能为空/)
  const many = Array.from({ length: 31 }, (_, i) => U(`/p${i}/`))
  await assert.rejects(submitBatch({ urls: many, key: KEY, keyLocation: KEY_LOCATION, fetchImpl: site.fetchImpl }), /最多 30/)
  await assert.rejects(
    submitBatch({ urls: [U('/a/')], key: 'BAD', keyLocation: KEY_LOCATION, fetchImpl: site.fetchImpl }),
    /密钥/,
  )
  assert.equal(site.calls.length, 0)
})

// ---------------------------------------------------------------------------
// 预演 / 新增更新不变 / 部分失败 / 限制
// ---------------------------------------------------------------------------

test('预演（默认）：零网络、零通知、不写状态，列出将提交与撤回清单', async () => {
  const a = U('/a/')
  const b = U('/b/')
  const c = U('/c/')
  const d = U('/d/')
  const site = makeSite({
    pages: { [a]: pageFor(a, D1), [b]: pageFor(b, D2), [c]: pageFor(c, D3) },
  })
  const manifest = manifestOf([entry(a, D1), entry(b, D2), entry(c, D3)])
  const state = stateOf({ [a]: D1, [b]: D1, [d]: D4 }, { date: '2026-12-29', count: 10 })

  const result = await runIndexNow({ manifest, state, fetchImpl: site.fetchImpl, sleep: async () => {}, now: fixedNow })
  assert.equal(site.calls.length, 0, '预演不得发出任何请求（含校验 GET 与通知 POST）')
  assert.equal(site.notifyCalls().length, 0)

  const { report } = result
  assert.equal(report.mode, 'dry-run')
  assert.equal(report.ok, true)
  assert.equal(report.endpoint, INDEXNOW_ENDPOINT)
  assert.equal(report.startedAt, NOW)
  assert.equal(report.finishedAt, NOW)
  assert.equal(report.counts.manifestEntries, 3)
  assert.equal(report.counts.candidates, 2)
  assert.equal(report.counts.new, 1)
  assert.equal(report.counts.updated, 1)
  assert.equal(report.counts.unchanged, 1)
  assert.equal(report.counts.withdrawn, 1)
  assert.equal(report.counts.plannedToNotify, 2)
  assert.equal(report.counts.notified, 0)
  assert.equal(report.counts.failed, 0)
  assert.deepEqual(report.wouldSubmit, [
    { url: b, change: 'updated' },
    { url: c, change: 'new' },
  ])
  assert.deepEqual(report.notified, [])
  assert.deepEqual(report.unchanged, [a])
  assert.deepEqual(report.withdrawn, [d])
  assert.equal(report.daily.usedAfter, 10)
  assert.equal(result.nextState, null)
  assert.equal(result.stateChanged, false)
  assert.ok(!JSON.stringify(report).includes(KEY), '报告不得包含验证密钥')
  assert.ok(!JSON.stringify(report).includes(KEY_LOCATION), '报告不得包含 keyLocation')
})

test('首次无状态：全部按新增提交；成功后才产生状态', async () => {
  const a = U('/a/')
  const b = U('/b/')
  const site = makeSite({ pages: { [a]: pageFor(a, D1), [b]: pageFor(b, D2) } })
  const manifest = manifestOf([entry(a, D1), entry(b, D2)])
  const result = await runIndexNow({ manifest, state: null, submit: true, yes: true, fetchImpl: site.fetchImpl, now: fixedNow })
  assert.equal(result.report.ok, true)
  assert.deepEqual(site.notifyCalls()[0].body.urlList, [a, b])
  assert.equal(result.stateChanged, true)
  assert.deepEqual(result.nextState, {
    schemaVersion: 1,
    origin: SITE_ORIGIN,
    daily: { date: '2026-12-29', count: 2 },
    urls: { [a]: D1, [b]: D2 },
  })
  assert.deepEqual(result.report.notified.map((n) => [n.url, n.change, n.status]), [
    [a, 'new', 200],
    [b, 'new', 200],
  ])
})

test('真实提交缺少 --yes 被拒且零网络请求', async () => {
  const a = U('/a/')
  const site = makeSite({ pages: { [a]: pageFor(a, D1) } })
  await assert.rejects(
    runIndexNow({ manifest: manifestOf([entry(a, D1)]), state: null, submit: true, fetchImpl: site.fetchImpl }),
    (error) => error.code === 'CONFIRMATION_REQUIRED',
  )
  assert.equal(site.calls.length, 0)
})

test('提交：只通知新增与 digest 变化，不变跳过，撤回单列不提交；再次运行零请求', async () => {
  const a = U('/a/')
  const b = U('/b/')
  const c = U('/c/')
  const d = U('/d/')
  const pages = { [b]: pageFor(b, D2), [c]: pageFor(c, D3) }
  // a 不变（无需抓取），d 已撤回（不得抓取）；页面字典中故意不放 a 与 d
  const site = makeSite({ pages })
  const state = stateOf({ [a]: D1, [b]: D1, [d]: D4 }, { date: '2026-12-29', count: 3 })
  // lastmod 变化但 digest 不变仍算不变
  const manifest = manifestOf([entry(a, D1, '2026-12-30'), entry(b, D2), entry(c, D3)])

  const result = await runIndexNow({
    manifest,
    state,
    submit: true,
    yes: true,
    fetchImpl: site.fetchImpl,
    sleep: async () => {},
    now: fixedNow,
  })
  assert.equal(result.report.ok, true)
  assert.deepEqual(site.verifyCalls().map((call) => call.url), [b, c], '只校验待提交 URL，不变与撤回 URL 不请求')
  assert.equal(site.notifyCalls().length, 1)
  const body = site.notifyCalls()[0].body
  assert.equal(body.host, SITE_HOST)
  assert.equal(body.key, KEY)
  assert.equal(body.keyLocation, KEY_LOCATION)
  assert.deepEqual(body.urlList, [b, c])
  assert.deepEqual(result.report.notified.map((n) => [n.url, n.change, n.status]), [
    [b, 'updated', 200],
    [c, 'new', 200],
  ])
  assert.deepEqual(result.report.withdrawn, [d])
  assert.deepEqual(result.report.unchanged, [a])
  assert.ok(!site.calls.some((call) => call.url === d), '撤回 URL 不得被请求')
  assert.equal(result.stateChanged, true)
  assert.equal(result.nextState.daily.count, 5)
  assert.deepEqual(result.nextState.urls, { [a]: D1, [b]: D2, [c]: D3 })
  assert.ok(!JSON.stringify(result.report).includes(KEY), '报告不得包含验证密钥')

  // 第二次运行：全部不变、无撤回 → 零请求、零状态变化
  const site2 = makeSite({ pages })
  const second = await runIndexNow({
    manifest,
    state: result.nextState,
    submit: true,
    yes: true,
    fetchImpl: site2.fetchImpl,
    now: fixedNow,
  })
  assert.equal(site2.calls.length, 0)
  assert.equal(second.report.counts.notified, 0)
  assert.equal(second.report.counts.unchanged, 3)
  assert.equal(second.stateChanged, false)
})

test('构建流程声明的 withdrawn 单列不提交', async () => {
  const a = U('/a/')
  const withdrawnUrl = U('/old/')
  const site = makeSite({ pages: { [a]: pageFor(a, D1) } })
  const manifest = manifestOf([entry(a, D1)], { withdrawn: [withdrawnUrl] })
  const result = await runIndexNow({ manifest, state: null, submit: true, yes: true, fetchImpl: site.fetchImpl, now: fixedNow })
  assert.deepEqual(result.report.withdrawn, [withdrawnUrl])
  assert.deepEqual(site.calls.map((call) => call.url), [a, INDEXNOW_ENDPOINT])
  assert.ok(!site.notifyCalls()[0].body.urlList.includes(withdrawnUrl))
})

test('批次部分失败：校验失败不入通知；通知失败不计入状态；失败项下次仍待提交', async () => {
  const a = U('/a/')
  const b = U('/b/')
  const c = U('/c/')
  const d = U('/d/')
  const pages = {
    [a]: pageFor(a, D1),
    [b]: pageFor(b, D2, { robots: 'noindex' }),
    [c]: pageFor(c, D3),
    [d]: pageFor(d, D4),
  }
  // 批 1: A 校验通过、B 不可索引 → POST [A] 成功
  // 批 2: C、D 校验通过 → POST [C,D] 连续 500 三次 → 失败，C/D 不计入状态
  const site = makeSite({
    pages,
    notify: (attempt) => (attempt === 1 ? 200 : 500),
  })
  const { sleeps, sleep } = makeSleep()
  const manifest = manifestOf([entry(a, D1), entry(b, D2), entry(c, D3), entry(d, D4)])

  const result = await runIndexNow({
    manifest,
    state: null,
    submit: true,
    yes: true,
    fetchImpl: site.fetchImpl,
    sleep,
    now: fixedNow,
    batchSize: 2,
    retryBaseDelayMs: 500,
  })

  assert.equal(result.report.ok, false)
  assert.deepEqual(site.verifyCalls().map((call) => call.url).sort(), [a, b, c, d].sort(), '每个候选恰好校验一次')
  assert.equal(site.notifyCalls().length, 4, '批 1 一次 + 批 2 首次及 2 次重试共三次')
  assert.deepEqual(site.notifyCalls().map((call) => call.body.urlList), [[a], [c, d], [c, d], [c, d]])
  assert.deepEqual(sleeps, [500, 1000])

  assert.deepEqual(result.report.notified.map((n) => n.url), [a])
  assert.equal(result.report.counts.notified, 1)
  assert.equal(result.report.counts.failed, 3)
  const failureByUrl = Object.fromEntries(result.report.failures.map((f) => [f.url, f]))
  assert.equal(failureByUrl[b].stage, 'verify')
  assert.equal(failureByUrl[b].code, 'not_indexable')
  assert.equal(failureByUrl[c].stage, 'notify')
  assert.equal(failureByUrl[c].code, 'server_error')
  assert.equal(failureByUrl[d].status, 500)
  assert.equal(result.report.batches[0].ok, true)
  assert.equal(result.report.batches[0].verified, 1)
  assert.equal(result.report.batches[1].ok, false)
  assert.equal(result.report.batches[1].attempts, 3)

  // 状态只记录成功项：失败的 B/C/D 不得标记为已提交
  assert.deepEqual(result.nextState.urls, { [a]: D1 })
  assert.equal(result.nextState.daily.count, 1)
  assert.equal(result.stateChanged, true)

  // 同一 URL 在单次运行内只被请求一次 GET，且只进入一个批次的 urlList
  for (const url of [a, b, c, d]) {
    assert.equal(site.verifyCalls().filter((call) => call.url === url).length, 1)
  }

  // 下一次运行（模拟重试）：只有已成功的 A 被跳过，B/C/D 仍是待提交项
  const site2 = makeSite({ pages: { [b]: pageFor(b, D2), [c]: pageFor(c, D3), [d]: pageFor(d, D4) } })
  const second = await runIndexNow({
    manifest,
    state: result.nextState,
    submit: true,
    yes: true,
    fetchImpl: site2.fetchImpl,
    now: fixedNow,
    batchSize: 2,
  })
  assert.equal(second.report.ok, true)
  assert.deepEqual(second.report.notified.map((n) => n.url), [b, c, d])
  assert.deepEqual(site2.notifyCalls().map((call) => call.body.urlList), [[b, c], [d]])
})

test('全部校验失败时不发送任何通知，也不更新状态', async () => {
  const a = U('/a/')
  const site = makeSite({ pages: { [a]: pageFor(a, D1, { canonical: U('/other/') }) } })
  const state = stateOf({ [a]: D2 })
  const result = await runIndexNow({
    manifest: manifestOf([entry(a, D1)]),
    state,
    submit: true,
    yes: true,
    fetchImpl: site.fetchImpl,
    now: fixedNow,
  })
  assert.equal(result.report.ok, false)
  assert.equal(site.notifyCalls().length, 0)
  assert.equal(result.report.counts.failed, 1)
  assert.equal(result.report.notified.length, 0)
  assert.equal(result.stateChanged, false)
  assert.deepEqual(result.nextState.urls, { [a]: D2 }, '失败不覆盖旧状态')
})

test('429 耗尽：重试上限 2 次、退避指数增长、状态不更新', async () => {
  const a = U('/a/')
  const site = makeSite({ pages: { [a]: pageFor(a, D1) }, notify: () => 429 })
  const { sleeps, sleep } = makeSleep()
  const result = await runIndexNow({
    manifest: manifestOf([entry(a, D1)]),
    state: null,
    submit: true,
    yes: true,
    fetchImpl: site.fetchImpl,
    sleep,
    now: fixedNow,
    retryBaseDelayMs: 500,
  })
  assert.equal(result.report.ok, false)
  assert.equal(site.notifyCalls().length, 3)
  assert.equal(site.verifyCalls().length, 1)
  assert.deepEqual(sleeps, [500, 1000])
  assert.equal(result.report.batches[0].attempts, 3)
  assert.equal(result.report.batches[0].status, 429)
  assert.equal(result.report.failures[0].code, 'rate_limited')
  assert.equal(result.report.failures[0].stage, 'notify')
  assert.equal(result.stateChanged, false)
  assert.deepEqual(result.nextState.urls, {})
  assert.equal(result.nextState.daily.count, 0)
})

test('其他 4xx 不重试（runIndexNow 级）', async () => {
  const a = U('/a/')
  const site = makeSite({ pages: { [a]: pageFor(a, D1) }, notify: () => 403 })
  const { sleeps, sleep } = makeSleep()
  const result = await runIndexNow({
    manifest: manifestOf([entry(a, D1)]),
    state: null,
    submit: true,
    yes: true,
    fetchImpl: site.fetchImpl,
    sleep,
    now: fixedNow,
  })
  assert.equal(result.report.ok, false)
  assert.equal(site.notifyCalls().length, 1)
  assert.deepEqual(sleeps, [])
  assert.equal(result.report.failures[0].code, 'client_error')
  assert.equal(result.report.failures[0].status, 403)
  assert.equal(result.stateChanged, false)
})

test('每批最多 30：65 个新增分 3 批（30/30/5）；batchSize 超限被截断为 30', async () => {
  const entries = []
  const pages = {}
  const n = 65
  for (let i = 0; i < n; i += 1) {
    const url = U(`/p${String(i).padStart(2, '0')}/`)
    const digest = `sha256:${i.toString(16).padStart(64, '0')}`
    entries.push(entry(url, digest))
    pages[url] = pageFor(url, digest)
  }
  const site = makeSite({ pages })
  const result = await runIndexNow({
    manifest: manifestOf(entries),
    state: null,
    submit: true,
    yes: true,
    fetchImpl: site.fetchImpl,
    now: fixedNow,
    batchSize: 999,
  })
  assert.equal(result.report.ok, true)
  assert.equal(result.report.limits.batchSize, 30)
  assert.deepEqual(site.notifyCalls().map((call) => call.body.urlList.length), [30, 30, 5])
  assert.equal(result.report.counts.notified, 65)
  assert.equal(result.nextState.daily.count, 65)
  assert.equal(Object.keys(result.nextState.urls).length, 65)
  for (const call of site.notifyCalls()) assert.ok(call.body.urlList.length <= 30)
})

test('每日上限：默认 100、可调低且硬上限 100；超出部分 deferred 不提交', async () => {
  function makeEntries(count) {
    const entries = []
    const pages = {}
    for (let i = 0; i < count; i += 1) {
      const url = U(`/p${String(i).padStart(3, '0')}/`)
      const digest = `sha256:${i.toString(16).padStart(64, '0')}`
      entries.push(entry(url, digest))
      pages[url] = pageFor(url, digest)
    }
    return { entries, pages }
  }

  {
    // 当日已用 95，10 个候选 → 只提交 5 个，其余 deferred
    const { entries, pages } = makeEntries(10)
    const site = makeSite({ pages })
    const state = stateOf({}, { date: '2026-12-29', count: 95 })
    const result = await runIndexNow({
      manifest: manifestOf(entries),
      state,
      submit: true,
      yes: true,
      fetchImpl: site.fetchImpl,
      now: fixedNow,
    })
    assert.equal(result.report.ok, true)
    assert.equal(result.report.daily.limit, 100)
    assert.equal(result.report.counts.notified, 5)
    assert.equal(result.report.counts.deferred, 5)
    assert.equal(site.notifyCalls().length, 1)
    assert.equal(site.notifyCalls()[0].body.urlList.length, 5)
    assert.deepEqual(result.report.deferred.map((d) => d.reason), Array(5).fill('daily_limit'))
    assert.equal(result.nextState.daily.count, 100)
    assert.equal(Object.keys(result.nextState.urls).length, 5)

    // 同日再次运行：额度为 0 → 零通知，剩余 5 个仍然 deferred
    const site2 = makeSite({ pages })
    const second = await runIndexNow({
      manifest: manifestOf(entries),
      state: result.nextState,
      submit: true,
      yes: true,
      fetchImpl: site2.fetchImpl,
      now: fixedNow,
    })
    assert.equal(site2.notifyCalls().length, 0)
    assert.equal(second.report.counts.notified, 0)
    assert.equal(second.report.counts.deferred, 5)
    assert.equal(second.stateChanged, false)
  }
  {
    // 传入 dailyLimit 500 会被硬上限 100 截断
    const { entries, pages } = makeEntries(5)
    const site = makeSite({ pages })
    const state = stateOf({}, { date: '2026-12-29', count: 99 })
    const result = await runIndexNow({
      manifest: manifestOf(entries),
      state,
      submit: true,
      yes: true,
      fetchImpl: site.fetchImpl,
      now: fixedNow,
      dailyLimit: 500,
    })
    assert.equal(result.report.daily.limit, 100)
    assert.equal(result.report.limits.dailyLimit, 100)
    assert.equal(result.report.counts.notified, 1)
    assert.equal(result.report.counts.deferred, 4)
  }
  {
    // 可调低：dailyLimit 3，5 个候选 → 提交 3 个，deferred 2 个
    const { entries, pages } = makeEntries(5)
    const site = makeSite({ pages })
    const result = await runIndexNow({
      manifest: manifestOf(entries),
      state: null,
      submit: true,
      yes: true,
      fetchImpl: site.fetchImpl,
      now: fixedNow,
      dailyLimit: 3,
    })
    assert.equal(result.report.daily.limit, 3)
    assert.equal(result.report.counts.notified, 3)
    assert.equal(result.report.counts.deferred, 2)
    assert.equal(site.notifyCalls()[0].body.urlList.length, 3)
    assert.equal(result.nextState.daily.count, 3)
  }
  {
    // 预演也遵守每日额度：dailyLimit 2、5 个候选 → wouldSubmit 2、deferred 3
    const { entries, pages } = makeEntries(5)
    const site = makeSite({ pages })
    const result = await runIndexNow({ manifest: manifestOf(entries), state: null, fetchImpl: site.fetchImpl, now: fixedNow, dailyLimit: 2 })
    assert.equal(result.report.mode, 'dry-run')
    assert.equal(result.report.wouldSubmit.length, 2)
    assert.equal(result.report.deferred.length, 3)
    assert.equal(site.calls.length, 0)
  }
})

test('每日计数跨日重置：前一日 count=100 不影响今天', async () => {
  const a = U('/a/')
  const b = U('/b/')
  const site = makeSite({ pages: { [a]: pageFor(a, D1), [b]: pageFor(b, D2) } })
  const state = stateOf({}, { date: '2026-12-28', count: 100 })
  const result = await runIndexNow({
    manifest: manifestOf([entry(a, D1), entry(b, D2)]),
    state,
    submit: true,
    yes: true,
    fetchImpl: site.fetchImpl,
    now: fixedNow,
  })
  assert.equal(result.report.ok, true)
  assert.equal(result.report.daily.date, '2026-12-29')
  assert.equal(result.report.daily.usedBefore, 0)
  assert.equal(result.report.counts.notified, 2)
  assert.deepEqual(result.nextState.daily, { date: '2026-12-29', count: 2 })
})

test('runIndexNow 返回的 nextState 可被再次校验；planChanges 正确分类', () => {
  const a = U('/a/')
  const b = U('/b/')
  const c = U('/c/')
  const manifest = { entries: [entry(a, D1), entry(b, D2), entry(c, D3)], withdrawn: [U('/gone/')] }
  const state = stateOf({ [a]: D1, [b]: D1, [U('/removed/')]: D4 })
  const plan = planChanges(manifest, state)
  assert.deepEqual(plan.candidates.map((x) => [x.url, x.change]), [[b, 'updated'], [c, 'new']])
  assert.deepEqual(plan.unchanged.map((x) => x.url), [a])
  assert.deepEqual(plan.withdrawn, [U('/gone/'), U('/removed/')].sort())
})

// ---------------------------------------------------------------------------
// CLI（注入 fetch；不触网）
// ---------------------------------------------------------------------------

function makeCliIO() {
  const out = []
  const err = []
  return {
    out,
    err,
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
    json: () => JSON.parse(out.join('\n')),
    errorJson: () => JSON.parse(err.join('\n')),
  }
}

test('CLI：默认预演，零网络、零通知、不写状态文件，输出可见 JSON', async () => {
  const dir = await makeTmpDir()
  await writeFile(path.join(dir, 'indexnow-manifest.json'), JSON.stringify(manifestOf([entry(U('/a/'), D1)])))
  const io = makeCliIO()
  let networkCalled = false
  const fetchImpl = async () => {
    networkCalled = true
    throw new Error('预演不得触网')
  }
  const { exitCode, report } = await runCli([], { cwd: dir, stdout: io.stdout, stderr: io.stderr, fetchImpl, now: fixedNow })
  assert.equal(exitCode, 0)
  assert.equal(networkCalled, false)
  assert.equal(report.mode, 'dry-run')
  const printed = io.json()
  assert.equal(printed.mode, 'dry-run')
  assert.equal(printed.ok, true)
  assert.equal(printed.counts.wouldSubmit, undefined)
  assert.equal(printed.counts.notified, 0)
  assert.equal(printed.wouldSubmit.length, 1)
  assert.equal(await fileExists(path.join(dir, '.indexnow-state.json')), false, '预演不得写状态文件')
  assert.equal(io.err.length, 0)
  assert.ok(!io.out.join('\n').includes(KEY), 'CLI 输出不得包含验证密钥')
})

test('CLI：--submit 缺少 --yes 报错且零网络；--dry-run 优先于 --submit', async () => {
  const dir = await makeTmpDir()
  await writeFile(path.join(dir, 'indexnow-manifest.json'), JSON.stringify(manifestOf([entry(U('/a/'), D1)])))
  let networkCalled = false
  const fetchImpl = async () => {
    networkCalled = true
    throw new Error('不得触网')
  }
  {
    const io = makeCliIO()
    const { exitCode } = await runCli(['--submit'], { cwd: dir, stdout: io.stdout, stderr: io.stderr, fetchImpl })
    assert.equal(exitCode, 1)
    assert.equal(networkCalled, false)
    assert.equal(io.errorJson().error.code, 'CONFIRMATION_REQUIRED')
    assert.equal(await fileExists(path.join(dir, '.indexnow-state.json')), false)
  }
  {
    const io = makeCliIO()
    const { exitCode, report } = await runCli(['--submit', '--dry-run', '--yes'], {
      cwd: dir,
      stdout: io.stdout,
      stderr: io.stderr,
      fetchImpl,
    })
    assert.equal(exitCode, 0)
    assert.equal(networkCalled, false)
    assert.equal(report.mode, 'dry-run')
  }
})

test('CLI：--submit --yes 通过注入 fetch 提交，成功才写状态；再次运行零请求；输出不含密钥', async () => {
  const dir = await makeTmpDir()
  const a = U('/a/')
  const b = U('/b/')
  const manifestPath = path.join(dir, 'indexnow-manifest.json')
  const statePath = path.join(dir, 'custom-state.json')
  await writeFile(manifestPath, JSON.stringify(manifestOf([entry(a, D1), entry(b, D2)])))

  const site = makeSite({ pages: { [a]: pageFor(a, D1), [b]: pageFor(b, D2) } })
  const io = makeCliIO()
  const { exitCode, report } = await runCli(
    ['--manifest', manifestPath, '--state', statePath, '--submit', '--yes'],
    { cwd: dir, stdout: io.stdout, stderr: io.stderr, fetchImpl: site.fetchImpl, now: fixedNow },
  )
  assert.equal(exitCode, 0)
  assert.equal(report.mode, 'submit')
  assert.equal(report.counts.notified, 2)
  assert.equal(site.notifyCalls().length, 1)
  assert.equal(io.err.length, 0)
  assert.ok(!io.out.join('\n').includes(KEY))
  assert.ok(!io.out.join('\n').includes(KEY_LOCATION))

  const saved = JSON.parse(await readFile(statePath, 'utf8'))
  assert.deepEqual(saved, {
    schemaVersion: 1,
    origin: SITE_ORIGIN,
    daily: { date: '2026-12-29', count: 2 },
    urls: { [a]: D1, [b]: D2 },
  })

  // 第二次运行：全部不变，零请求、状态不变
  const site2 = makeSite({ pages: {} })
  const io2 = makeCliIO()
  const second = await runCli(
    ['--manifest', manifestPath, '--state', statePath, '--submit', '--yes'],
    { cwd: dir, stdout: io2.stdout, stderr: io2.stderr, fetchImpl: site2.fetchImpl, now: fixedNow },
  )
  assert.equal(second.exitCode, 0)
  assert.equal(site2.calls.length, 0)
  assert.equal(second.report.counts.notified, 0)
  assert.equal(second.report.counts.unchanged, 2)
})

test('CLI：部分失败时退出码 1，失败项不写入状态；输出含失败原因', async () => {
  const dir = await makeTmpDir()
  const a = U('/a/')
  const b = U('/b/')
  await writeFile(path.join(dir, 'indexnow-manifest.json'), JSON.stringify(manifestOf([entry(a, D1), entry(b, D2)])))
  const site = makeSite({ pages: { [a]: pageFor(a, D1), [b]: pageFor(b, D2) }, notify: () => 400 })
  const io = makeCliIO()
  const { exitCode, report } = await runCli(['--submit', '--yes'], {
    cwd: dir,
    stdout: io.stdout,
    stderr: io.stderr,
    fetchImpl: site.fetchImpl,
    now: fixedNow,
  })
  assert.equal(exitCode, 1)
  assert.equal(report.ok, false)
  assert.equal(report.failures.length, 2)
  assert.equal(report.failures[0].code, 'client_error')
  assert.equal(await fileExists(path.join(dir, '.indexnow-state.json')), false, '无成功记录不得写状态')
  const printed = io.json()
  assert.equal(printed.ok, false)
  assert.equal(printed.failures[0].reason.includes('400'), true)
})

test('CLI：参数与文件错误返回退出码 1 且零网络', async () => {
  const dir = await makeTmpDir()
  const fetchImpl = async () => {
    throw new Error('不得触网')
  }
  {
    const io = makeCliIO()
    const { exitCode } = await runCli(['--bogus', 'SECRET_VALUE'], { cwd: dir, stdout: io.stdout, stderr: io.stderr, fetchImpl })
    assert.equal(exitCode, 1)
    assert.equal(io.errorJson().error.code, 'USAGE')
    assert.ok(!io.err.join('\n').includes('SECRET_VALUE'), '未知参数不回声')
  }
  {
    const io = makeCliIO()
    const { exitCode } = await runCli(['--daily-limit', 'abc'], { cwd: dir, stdout: io.stdout, stderr: io.stderr, fetchImpl })
    assert.equal(exitCode, 1)
    assert.equal(io.errorJson().error.code, 'USAGE')
  }
  {
    const io = makeCliIO()
    const { exitCode } = await runCli(['--manifest', 'missing.json'], { cwd: dir, stdout: io.stdout, stderr: io.stderr, fetchImpl })
    assert.equal(exitCode, 1)
    assert.equal(io.errorJson().error.code, 'MANIFEST_UNREADABLE')
  }
  {
    await writeFile(path.join(dir, 'bad.json'), '{not json')
    const io = makeCliIO()
    const { exitCode } = await runCli(['--manifest', 'bad.json'], { cwd: dir, stdout: io.stdout, stderr: io.stderr, fetchImpl })
    assert.equal(exitCode, 1)
    assert.equal(io.errorJson().error.code, 'MANIFEST_INVALID')
  }
  {
    await writeFile(path.join(dir, 'm.json'), JSON.stringify(manifestOf([entry(U('/a/'), D1)])))
    await writeFile(path.join(dir, 's.json'), '{broken')
    const io = makeCliIO()
    const { exitCode } = await runCli(['--manifest', 'm.json', '--state', 's.json', '--submit', '--yes'], {
      cwd: dir,
      stdout: io.stdout,
      stderr: io.stderr,
      fetchImpl,
    })
    assert.equal(exitCode, 1)
    assert.equal(io.errorJson().error.code, 'STATE_INVALID')
  }
  {
    // 清单非法（key 错误）→ 退出码 1，错误不泄露密钥值
    await writeFile(
      path.join(dir, 'badkey.json'),
      JSON.stringify(manifestOf([entry(U('/a/'), D1)], { key: 'ZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZ' })),
    )
    const io = makeCliIO()
    const { exitCode } = await runCli(['--manifest', 'badkey.json'], { cwd: dir, stdout: io.stdout, stderr: io.stderr, fetchImpl })
    assert.equal(exitCode, 1)
    assert.equal(io.errorJson().error.code, 'MANIFEST_INVALID')
    assert.ok(!io.err.join('\n').includes('ZZZZZZZZ'))
  }
})

test('CLI：状态文件目录不可写时报错且退出码 1', async () => {
  const dir = await makeTmpDir()
  const a = U('/a/')
  await writeFile(path.join(dir, 'indexnow-manifest.json'), JSON.stringify(manifestOf([entry(a, D1)])))
  const site = makeSite({ pages: { [a]: pageFor(a, D1) } })
  const io = makeCliIO()
  const { exitCode, report } = await runCli(
    ['--state', path.join('no-such-dir', 'state.json'), '--submit', '--yes'],
    { cwd: dir, stdout: io.stdout, stderr: io.stderr, fetchImpl: site.fetchImpl, now: fixedNow },
  )
  assert.equal(exitCode, 1)
  assert.equal(report.ok, false)
  assert.equal(report.failures.at(-1).code, 'STATE_WRITE_FAILED')
  assert.equal(report.counts.notified, 1)
})

test('parseArgs：默认值、硬上限截断、缺失参数值报错', () => {
  assert.deepEqual(parseArgs([]), {
    manifest: 'indexnow-manifest.json',
    state: '.indexnow-state.json',
    dryRun: false,
    submit: false,
    yes: false,
    dailyLimit: 100,
    batchSize: 30,
    help: false,
  })
  const parsed = parseArgs(['--manifest', 'm.json', '--state', 's.json', '--submit', '--yes', '--batch-size', '99', '--daily-limit', '500'])
  assert.equal(parsed.manifest, 'm.json')
  assert.equal(parsed.state, 's.json')
  assert.equal(parsed.submit, true)
  assert.equal(parsed.yes, true)
  assert.equal(parsed.batchSize, 30)
  assert.equal(parsed.dailyLimit, 100)
  assert.throws(() => parseArgs(['--manifest']), /需要一个值/)
  assert.throws(() => parseArgs(['--manifest', '--state', 's.json']), /需要一个值/)
  assert.throws(() => parseArgs(['--batch-size', '0']), /正整数/)
  assert.throws(() => parseArgs(['--daily-limit', '1.5']), /正整数/)
})

test('真实 CLI 子进程：仅预演/缺少 --yes 的失败路径，零网络', async () => {
  const dir = await makeTmpDir()
  const manifestPath = path.join(dir, 'indexnow-manifest.json')
  const statePath = path.join(dir, '.indexnow-state.json')
  await writeFile(manifestPath, JSON.stringify(manifestOf([entry(U('/a/'), D1)])))

  const dry = spawnSync(
    process.execPath,
    [SCRIPT_PATH, '--manifest', manifestPath, '--state', statePath, '--dry-run'],
    { cwd: dir, encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '' } },
  )
  assert.equal(dry.status, 0, `stderr: ${dry.stderr}`)
  const report = JSON.parse(dry.stdout)
  assert.equal(report.mode, 'dry-run')
  assert.equal(report.counts.notified, 0)
  assert.equal(report.wouldSubmit.length, 1)
  assert.equal(await fileExists(statePath), false)
  assert.ok(!dry.stdout.includes(KEY))

  const refused = spawnSync(
    process.execPath,
    [SCRIPT_PATH, '--manifest', manifestPath, '--state', statePath, '--submit'],
    { cwd: dir, encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '' } },
  )
  assert.equal(refused.status, 1)
  assert.equal(JSON.parse(refused.stderr).error.code, 'CONFIRMATION_REQUIRED')
  assert.equal(await fileExists(statePath), false)

  const help = spawnSync(process.execPath, [SCRIPT_PATH, '--help'], { cwd: dir, encoding: 'utf8' })
  assert.equal(help.status, 0)
  assert.ok(help.stdout.includes('--submit --yes'))
  assert.ok(help.stdout.includes(INDEXNOW_ENDPOINT))
})
