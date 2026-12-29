import test from 'node:test'
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import process from 'node:process'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { IndexNowError, INDEXNOW_ENDPOINT, SITE_ORIGIN, runIndexNow } from './indexnow.mjs'
import {
  CONFIRM_WORD,
  DEFAULT_MANIFEST_PATH,
  INTENT_PATH,
  PRODUCTION_MANIFEST_URL,
  PRODUCTION_SITEMAP_URL,
  STATE_DIR,
  WORKFLOW_PATH,
  createGitHubApi,
  createStoredZip,
  execute,
  manifestDigest,
  parseArtifactName,
  prepare,
  readZip,
  recoverState,
  sha256,
  verifyProductionSurface,
} from './indexnow-ci.mjs'

const REPO = 'owner/tarot-web'
const KEY = 'a'.repeat(32)
const NOW = () => new Date('2026-12-29T08:00:00Z')

function digestFor(label) {
  return sha256(`test-content:${label}`)
}

function makeManifest(items, overrides = {}) {
  const entries = items.map((item) => {
    if (typeof item === 'string') {
      return { url: `${SITE_ORIGIN}${item}`, lastmod: '2026-12-29', contentDigest: digestFor(item) }
    }
    return { url: `${SITE_ORIGIN}${item.path}`, lastmod: '2026-12-29', contentDigest: item.digest ?? digestFor(item.path) }
  })
  return {
    schemaVersion: 1,
    origin: SITE_ORIGIN,
    key: KEY,
    keyLocation: `${SITE_ORIGIN}/${KEY}.txt`,
    entries,
    withdrawn: [],
    ...overrides,
  }
}

function pageHtml(url, digest) {
  return `<!doctype html><html><head><title>页面</title><meta name="robots" content="index, follow"><link rel="canonical" href="${url}" /><meta name="pi-content-digest" content="${digest}" /></head><body><h1>正文</h1></body></html>`
}

function sitemapXml(manifest) {
  return `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${manifest.entries.map((entry) => `<url><loc>${entry.url.replaceAll('&', '&amp;')}</loc></url>`).join('')}</urlset>`
}

function makeSite(initialManifest, { notifyResponses = [], keyBody, sitemap, badKeyStatus } = {}) {
  let manifest = initialManifest
  const notifyCalls = []
  const requests = []
  const responses = [...notifyResponses]
  const fetchImpl = async (url, init = {}) => {
    requests.push({ url, method: init.method ?? 'GET' })
    if (url === PRODUCTION_MANIFEST_URL) {
      return new Response(JSON.stringify(manifest), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (url === manifest.keyLocation) {
      return new Response(keyBody ?? manifest.key, {
        status: badKeyStatus ?? 200,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      })
    }
    if (url === PRODUCTION_SITEMAP_URL) {
      return new Response(sitemap ?? sitemapXml(manifest), {
        status: 200,
        headers: { 'content-type': 'application/xml' },
      })
    }
    if (url === INDEXNOW_ENDPOINT) {
      const body = JSON.parse(init.body)
      notifyCalls.push(body)
      const status = responses.shift() ?? 200
      if (status instanceof Error) throw status
      return new Response('', { status })
    }
    const entry = manifest.entries.find((item) => item.url === url)
    if (entry) {
      return new Response(pageHtml(url, entry.contentDigest), {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      })
    }
    return new Response('not found', { status: 404, headers: { 'content-type': 'text/plain' } })
  }
  return {
    fetchImpl,
    notifyCalls,
    requests,
    setManifest(next) {
      manifest = next
    },
    getManifest() {
      return manifest
    },
  }
}

class FakeGitHub {
  constructor(repo = REPO) {
    this.repo = repo
    this.artifacts = []
    this.runs = new Map()
    this.nextId = 1
  }
  addRun(runId, overrides = {}) {
    this.runs.set(Number(runId), {
      id: Number(runId),
      path: WORKFLOW_PATH,
      head_branch: 'main',
      event: 'push',
      conclusion: 'success',
      repository: { full_name: this.repo },
      ...overrides,
    })
  }
  addArtifact(name, files, { runId, event = 'push', workflowPath = WORKFLOW_PATH, branch = 'main', expired = false } = {}) {
    const parsed = parseArtifactName(name)
    assert.ok(parsed, `artifact name should parse: ${name}`)
    const id = runId ?? parsed.runId
    if (!this.runs.has(id)) this.addRun(id, { event, path: workflowPath, head_branch: branch })
    this.artifacts.push({ id: this.nextId++, name, expired, workflow_run: { id } })
    this.filesById = this.filesById ?? new Map()
    this.filesById.set(this.artifacts.at(-1).id, files)
  }
  async listArtifacts(page = 1) {
    return {
      artifacts: this.artifacts.map((a) => ({ id: a.id, name: a.name, expired: a.expired, workflow_run: a.workflow_run })).slice((page - 1) * 100, page * 100),
    }
  }
  async getRun(runId) {
    const run = this.runs.get(Number(runId))
    if (!run) throw new IndexNowError('GITHUB_API', `run not found: ${runId}`)
    return run
  }
  async downloadArtifact(id) {
    const files = this.filesById?.get(id)
    if (!files) throw new IndexNowError('GITHUB_API', `artifact not found: ${id}`)
    return createStoredZip(files)
  }
}

async function withTempDir(fn) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'indexnow-ci-'))
  const previous = process.cwd()
  process.chdir(dir)
  try {
    return await fn(dir)
  } finally {
    process.chdir(previous)
    await rm(dir, { recursive: true, force: true })
  }
}

async function uploadIntent(api, runId, attempt) {
  const intent = await readFile(INTENT_PATH, 'utf8')
  api.addArtifact(`indexnow-intent-${runId}-${attempt}`, { 'intent.json': intent })
}

async function uploadState(api, runId, attempt) {
  const files = {}
  for (const name of ['state.json', 'meta.json', 'result.json']) {
    try {
      files[name] = await readFile(path.join(STATE_DIR, name), 'utf8')
    } catch {
      // result.json 可能不存在
    }
  }
  if (!files['state.json']) return false
  api.addArtifact(`indexnow-state-${runId}-${attempt}`, files)
  return true
}

async function runFlow(api, site, options) {
  const {
    mode,
    runId,
    attempt = 1,
    confirmWord = '',
    expectedManifestDigest = '',
    acknowledgePending = false,
    paused = false,
    hasLocalManifest = false,
    propagationAttempts = 1,
    propagationDelayMs = 0,
    batchSize,
    dailyLimit,
    beforeExecute,
  } = options
  const sleep = async (ms) => {
    sleeps.push(ms)
  }
  const sleeps = []
  if (hasLocalManifest) {
    await mkdir('dist', { recursive: true })
    await writeFile(DEFAULT_MANIFEST_PATH, JSON.stringify(site.getManifest()))
  }
  const summaryParts = []
  const outputs = {}
  const prepareResult = await prepare({
    mode,
    repo: REPO,
    runId,
    attempt,
    headSha: 'abc123',
    hasLocalManifest,
    confirmWord,
    expectedManifestDigest,
    acknowledgePending,
    paused,
    api,
    fetchImpl: site.fetchImpl,
    sleep,
    now: NOW,
    propagationAttempts,
    propagationDelayMs,
    summary: (markdown) => summaryParts.push(markdown),
    writeOutputs: (value) => Object.assign(outputs, value),
  })
  if (prepareResult.outputs?.intent === 'true') {
    const intent = JSON.parse(await readFile(INTENT_PATH, 'utf8'))
    api.addArtifact(`indexnow-intent-${runId}-${attempt}`, { 'intent.json': JSON.stringify(intent) })
  }
  let executeResult = null
  if (prepareResult.outputs?.submit === 'true') {
    beforeExecute?.()
    executeResult = await execute({
      repo: REPO,
      runId,
      attempt,
      headSha: 'abc123',
      fetchImpl: site.fetchImpl,
      sleep: async () => {},
      now: NOW,
      batchSize,
      dailyLimit,
      summary: (markdown) => summaryParts.push(markdown),
    })
  }
  if (prepareResult.outputs?.save_state === 'true') {
    await uploadState(api, runId, attempt)
  }
  return { prepare: prepareResult, execute: executeResult, outputs, summary: summaryParts.join(''), sleeps }
}

test('readZip / createStoredZip 往返与损坏输入', () => {
  const zip = createStoredZip({ 'state.json': '{"a":1}', 'meta.json': '{"kind":"state"}' })
  const files = readZip(zip)
  assert.equal(files.get('state.json').toString('utf8'), '{"a":1}')
  assert.equal(files.get('meta.json').toString('utf8'), '{"kind":"state"}')
  assert.throws(() => readZip(Buffer.from('not a zip')), /ARTIFACT_INVALID|中央目录/u)
})

test('GitHub Artifact 重定向到签名地址后匿名下载，不向外部地址转发令牌', async () => {
  const zip = createStoredZip({ 'intent.json': '{"ok":true}' })
  const calls = []
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, headers: init.headers ?? {}, redirect: init.redirect })
    if (url.endsWith('/actions/artifacts/7/zip')) {
      return new Response(null, {
        status: 302,
        headers: { location: 'https://pipelines.actions.githubusercontent.com/signed-download' },
      })
    }
    if (url === 'https://pipelines.actions.githubusercontent.com/signed-download') {
      return new Response(zip, { status: 200 })
    }
    throw new Error(`unexpected request: ${url}`)
  }
  const api = createGitHubApi({ token: 'job-token', repo: REPO, fetchImpl })
  const files = readZip(await api.downloadArtifact(7))
  assert.equal(files.get('intent.json').toString('utf8'), '{"ok":true}')
  assert.equal(calls.length, 2)
  assert.equal(calls[0].redirect, 'manual')
  assert.equal(calls[0].headers.authorization, 'Bearer job-token')
  assert.equal(calls[1].headers.authorization, undefined)
  assert.equal(calls[1].redirect, 'follow')
})

test('verifyProductionSurface：密钥、文本类型与 Sitemap 集合必须匹配', async () => {
  const manifest = makeManifest(['/', '/cards/'])
  const good = makeSite(manifest)
  assert.deepEqual(await verifyProductionSurface({ manifest, fetchImpl: good.fetchImpl }), { ok: true, errors: [] })

  const badKey = makeSite(manifest, { keyBody: 'b'.repeat(32) })
  const badKeyResult = await verifyProductionSurface({ manifest, fetchImpl: badKey.fetchImpl })
  assert.equal(badKeyResult.ok, false)
  assert.match(badKeyResult.errors.join(' '), /内容与清单不一致/u)

  const htmlSitemap = makeSite(manifest, { sitemap: '<!doctype html><html></html>' })
  const htmlResult = await verifyProductionSurface({ manifest, fetchImpl: htmlSitemap.fetchImpl })
  assert.equal(htmlResult.ok, false)
  assert.match(htmlResult.errors.join(' '), /有效的 urlset XML/u)

  const missing = makeSite(manifest, { sitemap: sitemapXml(makeManifest(['/'])) })
  const missingResult = await verifyProductionSurface({ manifest, fetchImpl: missing.fetchImpl })
  assert.equal(missingResult.ok, false)
  assert.match(missingResult.errors.join(' '), /Sitemap 缺少/u)
})

test('未初始化时 dry-run 只显示计划并提示 bootstrap，不发送通知', async () => {
  await withTempDir(async () => {
    const manifest = makeManifest(['/', '/cards/'])
    const site = makeSite(manifest)
    const api = new FakeGitHub()
    const result = await runFlow(api, site, { mode: 'dry-run', runId: 1 })
    assert.equal(result.prepare.ok, true)
    assert.equal(result.prepare.exitCode, 0)
    assert.equal(result.prepare.report.counts.candidates, 2)
    assert.equal(result.prepare.report.counts.plannedToNotify, 2)
    assert.match(result.summary, new RegExp(CONFIRM_WORD, 'u'))
    assert.match(result.summary, new RegExp(manifestDigest(manifest), 'u'))
    assert.equal(result.outputs.submit, 'false')
    assert.equal(site.notifyCalls.length, 0)
    assert.equal(api.artifacts.length, 0)
  })
})

test('bootstrap 需要确认词与最新清单摘要，准备阶段不发送通知', async () => {
  await withTempDir(async () => {
    const manifest = makeManifest(['/', '/cards/'])
    const site = makeSite(manifest)
    const api = new FakeGitHub()
    const digest = manifestDigest(manifest)
    const wrongWord = await runFlow(api, site, { mode: 'bootstrap', runId: 1, confirmWord: 'no', expectedManifestDigest: digest })
    assert.equal(wrongWord.prepare.code, 'CONFIRMATION_REQUIRED')
    assert.equal(wrongWord.outputs.submit, 'false')
    const wrongDigest = await runFlow(api, site, { mode: 'bootstrap', runId: 1, confirmWord: CONFIRM_WORD, expectedManifestDigest: 'sha256:bad' })
    assert.equal(wrongDigest.prepare.code, 'MANIFEST_CONFIRM_MISMATCH')
    const ready = await prepare({
      mode: 'bootstrap',
      repo: REPO,
      runId: 1,
      headSha: 'abc123',
      confirmWord: CONFIRM_WORD,
      expectedManifestDigest: digest,
      api,
      fetchImpl: site.fetchImpl,
      now: NOW,
    })
    assert.equal(ready.ok, true)
    assert.equal(ready.outputs.intent, 'true')
    assert.equal(ready.outputs.submit, 'true')
    assert.equal(site.notifyCalls.length, 0)
    const intent = JSON.parse(await readFile(INTENT_PATH, 'utf8'))
    assert.deepEqual(intent.candidateUrls, manifest.entries.map((entry) => entry.url))
    assert.equal(intent.manifestDigest, digest)
    assert.equal(intent.baseStateDigest, sha256({ schemaVersion: 1, origin: SITE_ORIGIN, daily: { date: '', count: 0 }, urls: {} }))
  })
})

test('首次 bootstrap 成功发送并保存状态；再次预演为 0 条待发', async () => {
  await withTempDir(async () => {
    const manifest = makeManifest(['/', '/cards/', '/guides/'])
    const site = makeSite(manifest)
    const api = new FakeGitHub()
    const first = await runFlow(api, site, {
      mode: 'bootstrap',
      runId: 1,
      confirmWord: CONFIRM_WORD,
      expectedManifestDigest: manifestDigest(manifest),
    })
    assert.equal(first.execute.ok, true)
    assert.equal(site.notifyCalls.length, 1)
    assert.deepEqual(site.notifyCalls[0].urlList, manifest.entries.map((entry) => entry.url))
    assert.equal(site.notifyCalls[0].host, 'pi-tarot.link')
    const state = JSON.parse(await readFile(path.join(STATE_DIR, 'state.json'), 'utf8'))
    assert.equal(Object.keys(state.urls).length, 3)
    assert.equal(state.urls[`${SITE_ORIGIN}/cards/`], manifest.entries[1].contentDigest)
    assert.equal(api.artifacts.filter((a) => a.name.startsWith('indexnow-state-')).length, 1)
    assert.equal(api.artifacts.filter((a) => a.name.startsWith('indexnow-intent-')).length, 1)

    const second = await runFlow(api, site, { mode: 'dry-run', runId: 2 })
    assert.equal(second.prepare.report.counts.candidates, 0)
    assert.equal(second.prepare.report.counts.unchanged, 3)
    assert.equal(site.notifyCalls.length, 1)
  })
})

test('首次成功后禁止再次 bootstrap；自动无变化运行不发送并刷新状态快照', async () => {
  await withTempDir(async () => {
    const manifest = makeManifest(['/', '/cards/'])
    const site = makeSite(manifest)
    const api = new FakeGitHub()
    await runFlow(api, site, { mode: 'bootstrap', runId: 1, confirmWord: CONFIRM_WORD, expectedManifestDigest: manifestDigest(manifest) })
    const again = await runFlow(api, site, { mode: 'bootstrap', runId: 2, confirmWord: CONFIRM_WORD, expectedManifestDigest: manifestDigest(manifest) })
    assert.equal(again.prepare.code, 'ALREADY_INITIALIZED')
    assert.equal(site.notifyCalls.length, 1)

    const auto = await runFlow(api, site, { mode: 'auto', runId: 3, hasLocalManifest: true })
    assert.equal(auto.prepare.ok, true)
    assert.equal(auto.outputs.intent, 'false')
    assert.equal(auto.outputs.submit, 'false')
    assert.equal(auto.outputs.save_state, 'true')
    assert.equal(site.notifyCalls.length, 1)
    const stateArtifacts = api.artifacts.filter((a) => a.name.startsWith('indexnow-state-'))
    assert.equal(stateArtifacts.length, 2)
    const secondState = api.filesById.get(stateArtifacts[1].id)
    assert.equal(secondState['meta.json'] !== undefined, true)
    assert.equal((await runFlow(api, site, { mode: 'auto', runId: 4 })).prepare.noChange, true)
    assert.equal((await runFlow(api, site, { mode: 'dry-run', runId: 5 })).prepare.ok, true)
    site.setManifest(makeManifest(['/', '/cards/', '/new/']))
    assert.equal((await runFlow(api, site, { mode: 'auto', runId: 6 })).execute.ok, true)
    assert.deepEqual(site.notifyCalls[1].urlList, [`${SITE_ORIGIN}/new/`])
    assert.equal(site.notifyCalls.length, 2)
  })
})

test('同一运行的后续尝试不能替代原始完成证明，历史配对快照也要验证', async () => {
  await withTempDir(async () => {
    const manifest = makeManifest(['/'])
    const site = makeSite(manifest)
    const api = new FakeGitHub()
    await runFlow(api, site, { mode: 'bootstrap', runId: 1, confirmWord: CONFIRM_WORD, expectedManifestDigest: manifestDigest(manifest) })
    await runFlow(api, site, { mode: 'auto', runId: 1, attempt: 2 })
    const original = api.artifacts.find(a => a.name === 'indexnow-state-1-1')
    const files = api.filesById.get(original.id)
    const meta = JSON.parse(files['meta.json'])
    files['meta.json'] = JSON.stringify({ ...meta, stateDigest: 'invalid' })
    await assert.rejects(recoverState({ api, repo: REPO }), { code: 'STATE_INVALID' })
    original.expired = true
    assert.equal((await recoverState({ api, repo: REPO })).pendingIntent.attempt, 1)
    assert.equal(site.notifyCalls.length, 1)
  })
})

test('较新无关状态不能解除缺失的完成证据；人工确认无变化后可持续恢复', async () => {
  await withTempDir(async () => {
    const manifest = makeManifest(['/'])
    const site = makeSite(manifest)
    const api = new FakeGitHub()
    await runFlow(api, site, { mode: 'bootstrap', runId: 1, confirmWord: CONFIRM_WORD, expectedManifestDigest: manifestDigest(manifest) })
    await runFlow(api, site, { mode: 'auto', runId: 2 })
    const original = api.artifacts.find(a => a.name === 'indexnow-state-1-1')
    original.expired = true
    assert.equal((await runFlow(api, site, { mode: 'auto', runId: 3 })).prepare.code, 'PENDING_INTENT_REVIEW')
    assert.equal((await runFlow(api, site, { mode: 'retry', runId: 4, acknowledgePending: true })).prepare.noChange, true)
    for (const runId of [5, 6]) assert.equal((await runFlow(api, site, { mode: 'auto', runId })).prepare.noChange, true)
    assert.equal(site.notifyCalls.length, 1)
  })
})

test('自动增量只提交新增与内容摘要变化的页面', async () => {
  await withTempDir(async () => {
    const v1 = makeManifest(['/', '/cards/'])
    const site = makeSite(v1)
    const api = new FakeGitHub()
    await runFlow(api, site, { mode: 'bootstrap', runId: 1, confirmWord: CONFIRM_WORD, expectedManifestDigest: manifestDigest(v1) })
    assert.equal(site.notifyCalls.length, 1)

    const v2 = makeManifest(['/', { path: '/cards/', digest: digestFor('metadata-changed') }, '/guides/'])
    site.setManifest(v2)
    const auto = await runFlow(api, site, { mode: 'auto', runId: 2, hasLocalManifest: true })
    assert.equal(auto.prepare.ok, true)
    assert.equal(auto.prepare.report.counts.new, 1)
    assert.equal(auto.prepare.report.counts.updated, 1)
    assert.equal(auto.prepare.report.counts.unchanged, 1)
    assert.equal(site.notifyCalls.length, 2)
    assert.deepEqual(site.notifyCalls[1].urlList.sort(), [`${SITE_ORIGIN}/cards/`, `${SITE_ORIGIN}/guides/`].sort())
    const state = JSON.parse(await readFile(path.join(STATE_DIR, 'state.json'), 'utf8'))
    assert.equal(state.urls[`${SITE_ORIGIN}/cards/`], digestFor('metadata-changed'))
    assert.equal(state.urls[`${SITE_ORIGIN}/guides/`], digestFor('/guides/'))
  })
})

test('撤回从状态移除且不发通知；重新发布按新增提交', async () => {
  await withTempDir(async () => {
    const v1 = makeManifest(['/', '/cards/', '/guides/'])
    const site = makeSite(v1)
    const api = new FakeGitHub()
    await runFlow(api, site, { mode: 'bootstrap', runId: 1, confirmWord: CONFIRM_WORD, expectedManifestDigest: manifestDigest(v1) })
    assert.equal(site.notifyCalls.length, 1)

    const v2 = makeManifest(['/', '/cards/'])
    site.setManifest(v2)
    const withdrawRun = await runFlow(api, site, { mode: 'auto', runId: 2, hasLocalManifest: true })
    assert.equal(withdrawRun.prepare.ok, true)
    assert.equal(withdrawRun.prepare.report.counts.withdrawn, 1)
    assert.equal(withdrawRun.outputs.submit, 'true')
    assert.equal(withdrawRun.execute.ok, true)
    assert.equal(site.notifyCalls.length, 1)
    const stateAfterWithdraw = JSON.parse(await readFile(path.join(STATE_DIR, 'state.json'), 'utf8'))
    assert.equal(Object.keys(stateAfterWithdraw.urls).length, 2)

    const v3 = makeManifest(['/', '/cards/', '/guides/'])
    site.setManifest(v3)
    const republish = await runFlow(api, site, { mode: 'auto', runId: 3, hasLocalManifest: true })
    assert.equal(republish.prepare.report.counts.new, 1)
    assert.equal(site.notifyCalls.length, 2)
    assert.deepEqual(site.notifyCalls[1].urlList, [`${SITE_ORIGIN}/guides/`])
  })
})

test('部分失败先保存成功项，下一次增量只补发失败项', async () => {
  await withTempDir(async () => {
    const v1 = makeManifest(['/a/', '/b/', '/c/'])
    const site = makeSite(v1, { notifyResponses: [200, 400, 200, 200] })
    const api = new FakeGitHub()
    const first = await runFlow(api, site, {
      mode: 'bootstrap',
      runId: 1,
      confirmWord: CONFIRM_WORD,
      expectedManifestDigest: manifestDigest(v1),
      batchSize: 1,
    })
    assert.equal(first.execute.ok, false)
    assert.equal(first.execute.exitCode, 1)
    assert.equal(site.notifyCalls.length, 3)
    const state = JSON.parse(await readFile(path.join(STATE_DIR, 'state.json'), 'utf8'))
    assert.deepEqual(Object.keys(state.urls).sort(), [`${SITE_ORIGIN}/a/`, `${SITE_ORIGIN}/c/`].sort())
    assert.equal(state.daily.count, 2)
    assert.equal(api.artifacts.filter((a) => a.name.startsWith('indexnow-state-')).length, 1)

    const retry = await runFlow(api, site, { mode: 'auto', runId: 2, hasLocalManifest: true, batchSize: 1 })
    assert.equal(retry.execute.ok, true)
    assert.equal(site.notifyCalls.length, 4)
    assert.deepEqual(site.notifyCalls[3].urlList, [`${SITE_ORIGIN}/b/`])
  })
})

test('每日额度用尽时延后，不超出上限', async () => {
  await withTempDir(async () => {
    const v1 = makeManifest(['/a/', '/b/', '/c/'])
    const site = makeSite(v1)
    const api = new FakeGitHub()
    const first = await runFlow(api, site, {
      mode: 'bootstrap',
      runId: 1,
      confirmWord: CONFIRM_WORD,
      expectedManifestDigest: manifestDigest(v1),
      dailyLimit: 1,
      batchSize: 1,
    })
    assert.equal(first.execute.ok, true)
    assert.equal(site.notifyCalls.length, 1)
    assert.equal(first.execute.report.counts.notified, 1)
    assert.equal(first.execute.report.counts.deferred, 2)
    const retry = await runFlow(api, site, { mode: 'retry', runId: 2, dailyLimit: 3, batchSize: 2 })
    assert.equal(retry.execute.ok, true)
    assert.equal(site.notifyCalls.length, 2)
    assert.equal(site.notifyCalls[1].urlList.length, 2)
  })
})

test('未完成意图会暂停所有模式；人工确认后可解除并继续', async () => {
  await withTempDir(async () => {
    const manifest = makeManifest(['/', '/cards/'])
    const site = makeSite(manifest)
    const api = new FakeGitHub()
    const digest = manifestDigest(manifest)
    // prepare 成功并上传意图，但模拟 execute 中断、未上传状态快照。
    await mkdir('dist', { recursive: true })
    const prepared = await prepare({
      mode: 'bootstrap',
      repo: REPO,
      runId: 1,
      attempt: 1,
      headSha: 'abc123',
      confirmWord: CONFIRM_WORD,
      expectedManifestDigest: digest,
      api,
      fetchImpl: site.fetchImpl,
      now: NOW,
    })
    assert.equal(prepared.outputs.intent, 'true')
    await uploadIntent(api, 1, 1)

    const blockedAuto = await runFlow(api, site, { mode: 'auto', runId: 2, hasLocalManifest: false })
    assert.equal(blockedAuto.prepare.code, 'PENDING_INTENT_REVIEW')
    assert.equal(blockedAuto.prepare.exitCode, 1)
    const blockedDry = await runFlow(api, site, { mode: 'dry-run', runId: 2 })
    assert.equal(blockedDry.prepare.code, 'PENDING_INTENT_REVIEW')
    assert.equal(site.notifyCalls.length, 0)

    const ackAuto = await runFlow(api, site, {
      mode: 'auto',
      runId: 2,
      hasLocalManifest: false,
      acknowledgePending: true,
    })
    assert.equal(ackAuto.prepare.code, 'PENDING_INTENT_REVIEW')

    const resolved = await runFlow(api, site, {
      mode: 'bootstrap',
      runId: 2,
      confirmWord: CONFIRM_WORD,
      expectedManifestDigest: digest,
      acknowledgePending: true,
    })
    assert.equal(resolved.prepare.ok, true)
    assert.equal(resolved.execute.ok, true)
    assert.equal(site.notifyCalls.length, 1)
  })
})

test('人工解除未完成意图后 retry 可继续（已有状态时）', async () => {
  await withTempDir(async () => {
    const v1 = makeManifest(['/a/', '/b/'])
    const site = makeSite(v1)
    const api = new FakeGitHub()
    await runFlow(api, site, { mode: 'bootstrap', runId: 1, confirmWord: CONFIRM_WORD, expectedManifestDigest: manifestDigest(v1) })
    assert.equal(site.notifyCalls.length, 1)
    // 模拟 run 2 的增量意图已上传但执行中断：/a/ 内容已变化。
    const v2 = makeManifest([{ path: '/a/', digest: digestFor('a-updated') }, '/b/'])
    site.setManifest(v2)
    await mkdir('dist', { recursive: true })
    await writeFile(DEFAULT_MANIFEST_PATH, JSON.stringify(v2))
    const prepared = await prepare({
      mode: 'auto',
      repo: REPO,
      runId: 2,
      attempt: 1,
      headSha: 'abc123',
      hasLocalManifest: true,
      api,
      fetchImpl: site.fetchImpl,
      now: NOW,
    })
    assert.equal(prepared.outputs.intent, 'true')
    await uploadIntent(api, 2, 1)
    const pending = await runFlow(api, site, { mode: 'auto', runId: 3, hasLocalManifest: true })
    assert.equal(pending.prepare.code, 'PENDING_INTENT_REVIEW')
    assert.equal(site.notifyCalls.length, 1)

    const resolved = await runFlow(api, site, {
      mode: 'retry',
      runId: 4,
      acknowledgePending: true,
    })
    // 解除后按已有状态增量提交 /a/。
    assert.equal(resolved.prepare.ok, true)
    assert.equal(resolved.execute.ok, true)
    assert.equal(site.notifyCalls.length, 2)
    assert.deepEqual(site.notifyCalls[1].urlList, [`${SITE_ORIGIN}/a/`])
  })
})

test('状态 Artifact 过期、损坏或来源不受信时不自动全量重发', async () => {
  await withTempDir(async () => {
    const manifest = makeManifest(['/', '/cards/'])
    const site = makeSite(manifest)
    const api = new FakeGitHub()
    // 过期状态
    api.addArtifact('indexnow-state-1-1', { 'state.json': '{}', 'meta.json': '{}' })
    api.artifacts[0].expired = true
    const autoExpired = await runFlow(api, site, { mode: 'auto', runId: 2, hasLocalManifest: false })
    assert.equal(autoExpired.prepare.ok, true)
    assert.equal(autoExpired.prepare.skipped, 'not-initialized')
    assert.equal(site.notifyCalls.length, 0)
    const retryExpired = await runFlow(api, site, { mode: 'retry', runId: 2 })
    assert.equal(retryExpired.prepare.code, 'NOT_INITIALIZED')

    // 来源不受信的工作流
    api.addArtifact('indexnow-state-3-1', { 'state.json': '{}', 'meta.json': '{}' }, { runId: 3, workflowPath: '.github/workflows/other.yml' })
    const autoUntrusted = await runFlow(api, site, { mode: 'auto', runId: 4, hasLocalManifest: false })
    assert.equal(autoUntrusted.prepare.skipped, 'not-initialized')
    assert.equal(site.notifyCalls.length, 0)

    // 损坏的状态快照
    api.addArtifact('indexnow-state-5-1', { 'state.json': '{"schemaVersion":1}', 'meta.json': '{}' }, { runId: 5 })
    const corrupt = await runFlow(api, site, { mode: 'auto', runId: 6, hasLocalManifest: false })
    assert.equal(corrupt.prepare.ok, false)
    assert.equal(corrupt.prepare.code, 'STATE_INVALID')
    assert.equal(site.notifyCalls.length, 0)
  })
})

test('部署产物与线上清单传播延迟后仍不一致时停止通知，并重试三次', async () => {
  await withTempDir(async () => {
    const local = makeManifest(['/a/'])
    const remote = makeManifest(['/a/', '/b/'])
    const site = makeSite(remote)
    const api = new FakeGitHub()
    await mkdir('dist', { recursive: true })
    await writeFile(DEFAULT_MANIFEST_PATH, JSON.stringify(local))
    const result = await prepare({
      mode: 'auto',
      repo: REPO,
      runId: 1,
      hasLocalManifest: true,
      api,
      fetchImpl: site.fetchImpl,
      sleep: async () => {},
      propagationAttempts: 3,
      propagationDelayMs: 20,
      now: NOW,
    })
    assert.equal(result.ok, false)
    assert.equal(result.code, 'MANIFEST_MISMATCH')
    assert.equal(result.outputs.submit, 'false')
    assert.equal(site.notifyCalls.length, 0)
    assert.equal(site.requests.filter((r) => r.url === PRODUCTION_MANIFEST_URL).length, 3)
  })
})

test('暂停开关：预演可运行，自动跳过，手动提交被拒绝', async () => {
  await withTempDir(async () => {
    const manifest = makeManifest(['/a/'])
    const site = makeSite(manifest)
    const api = new FakeGitHub()
    const dry = await runFlow(api, site, { mode: 'dry-run', runId: 1, paused: true })
    assert.equal(dry.prepare.ok, true)
    assert.match(dry.summary, /停发/u)
    const auto = await runFlow(api, site, { mode: 'auto', runId: 2, paused: true })
    assert.equal(auto.prepare.ok, true)
    assert.equal(auto.prepare.skipped, 'paused')
    const retry = await runFlow(api, site, { mode: 'retry', runId: 3, paused: true })
    assert.equal(retry.prepare.code, 'PAUSED')
    assert.equal(site.notifyCalls.length, 0)
  })
})

test('execute 在 prepare 与发送之间发现线上清单变化会中止并解除意图', async () => {
  await withTempDir(async () => {
    const v1 = makeManifest(['/a/', '/b/'])
    const site = makeSite(v1)
    const api = new FakeGitHub()
    const result = await runFlow(api, site, {
      mode: 'bootstrap',
      runId: 1,
      confirmWord: CONFIRM_WORD,
      expectedManifestDigest: manifestDigest(v1),
      beforeExecute: () => site.setManifest(makeManifest(['/a/', '/b/', '/c/'])),
    })
    assert.equal(result.execute.ok, false)
    assert.equal(result.execute.code, 'MANIFEST_MISMATCH')
    assert.equal(site.notifyCalls.length, 0)
    const state = JSON.parse(await readFile(path.join(STATE_DIR, 'state.json'), 'utf8'))
    assert.equal(Object.keys(state.urls).length, 0)
    assert.equal(api.artifacts.filter((a) => a.name.startsWith('indexnow-state-')).length, 1)
    const next = await runFlow(api, site, { mode: 'dry-run', runId: 2 })
    assert.equal(next.prepare.ok, true)
    assert.equal(next.prepare.report.counts.candidates, 3)
  })
})

test('runIndexNow 429/5xx 重试后成功，不重复提交其他批次', async () => {
  const manifest = makeManifest(['/a/', '/b/'])
  const site = makeSite(manifest, { notifyResponses: [429, 202] })
  const result = await runIndexNow({
    manifest,
    submit: true,
    yes: true,
    fetchImpl: site.fetchImpl,
    sleep: async () => {},
    now: NOW,
  })
  assert.equal(result.report.ok, true)
  assert.equal(result.report.notified.length, 2)
  assert.equal(site.notifyCalls.length, 2)
  assert.equal(result.report.batches[0].status, 202)
})

test('recoverState 按 runId/attempt 选择最新可信快照，并忽略非 main 分支', async () => {
  const manifest = makeManifest(['/a/'])
  const api = new FakeGitHub()
  const state = { schemaVersion: 1, origin: SITE_ORIGIN, daily: { date: '2026-12-29', count: 1 }, urls: { [`${SITE_ORIGIN}/a/`]: digestFor('/a/') } }
  const meta = (runId, attempt) => ({
    schemaVersion: 1,
    kind: 'state',
    repo: REPO,
    origin: SITE_ORIGIN,
    workflow: WORKFLOW_PATH,
    runId,
    attempt,
    stateDigest: sha256(state),
  })
  api.addArtifact('indexnow-state-1-1', { 'state.json': JSON.stringify(state), 'meta.json': JSON.stringify(meta(1, 1)) }, { runId: 1 })
  api.addArtifact('indexnow-state-2-1', { 'state.json': JSON.stringify(state), 'meta.json': JSON.stringify(meta(2, 1)) }, { runId: 2, branch: 'feature' })
  api.addArtifact('indexnow-state-1-2', { 'state.json': JSON.stringify(state), 'meta.json': JSON.stringify(meta(1, 2)) }, { runId: 1 })
  const recovered = await recoverState({ api, repo: REPO })
  assert.equal(recovered.pendingIntent, null)
  assert.deepEqual(recovered.state, state)
  assert.equal(recovered.stateMeta.attempt, 2)
  assert.ok(manifest.entries.length === 1)
})
