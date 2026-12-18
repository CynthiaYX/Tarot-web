// 仅验证公开站点和拒绝路径。永远不发送有效牌局或读取密钥。
import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import process from 'node:process'

const mode = process.argv[2]
assert.ok(['off', 'on'].includes(mode), 'Expected off or on')
const origin = 'https://tarot-web.447019859.workers.dev'
const html = await readFile('dist/index.html', 'utf8')
const config = html.match(/\/assets\/enhancement-config-[\w-]+\.js/)?.[0]
assert.ok(config)
const card = (await readdir('dist/static/tarot', { recursive: true })).find(p => p.endsWith('.webp'))
assert.ok(card)

async function check(path, status, cache, type, init = {}) {
  const response = await fetch(origin + path, { ...init, redirect: 'manual', signal: AbortSignal.timeout(15000) })
  assert.equal(response.status, status, `${path}: HTTP ${response.status}`)
  assert.ok(response.headers.get('cache-control')?.includes(cache), `${path}: cache`)
  assert.ok(response.headers.get('content-type')?.includes(type), `${path}: type`)
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
  if (type === 'text/html') assert.equal(response.headers.get('x-frame-options'), 'DENY')
  process.stdout.write(`${status} ${path} ${cache}\n`)
  return response
}
for (const path of ['/', '/question', '/reading', '/result']) {
  const page = await check(path, 200, 'no-cache', 'text/html', { headers: { 'Sec-Fetch-Mode': 'navigate' } })
  assert.ok((await page.text()).includes(config), '线上入口与本次构建不一致')
}
const js = await (await check(config, 200, 'immutable', 'javascript')).text()
assert.equal(js === await readFile(`dist${config}`, 'utf8'), true)
assert.equal(js.includes('DeepSeek'), mode === 'on')
await check(`/static/tarot/${card.replaceAll('\\', '/')}`, 200, 'immutable', 'image/webp')
await check('/static/tarot/card-back.png', 200, 'max-age=3600', 'image/png')
async function api(path, status, code, init) {
  const response = await check(path, status, 'no-store', 'application/json', init)
  assert.deepEqual(await response.json(), { code })
}
await api('/api/missing', 404, 'NOT_FOUND')
const endpoint = '/api/v1/interpretations'
const invalid = { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: '{}' }
if (mode === 'off') await api(endpoint, 503, 'DISABLED', invalid)
else {
  await api(endpoint, 405, 'METHOD_NOT_ALLOWED')
  await api(endpoint, 400, 'INVALID_INPUT', invalid)
  await api(endpoint, 403, 'FORBIDDEN', { ...invalid, headers: { ...invalid.headers, Origin: 'https://example.org' } })
}
