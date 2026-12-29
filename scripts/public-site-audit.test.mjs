import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { auditPublicSite } from './audit-public-site.mjs'

const ORIGIN = 'https://pi-tarot.link'
const KEY = '0123456789abcdef0123456789abcdef'
const KEY_FILE = `${KEY}.txt`
const AUDIT_SCRIPT = fileURLToPath(new URL('./audit-public-site.mjs', import.meta.url))
const PUBLIC_PATHS = ['/', '/cards/', '/guides/']
const ROBOTS = [
  '# Public Chinese homepage and rendering assets are crawlable.',
  '# Private routes use noindex and access controls; robots.txt is not access control.',
  'User-agent: *',
  'Allow: /',
  '',
  `Sitemap: ${ORIGIN}/sitemap.xml`,
  '',
].join('\n')
const sha = (value) => `sha256:${createHash('sha256').update(value).digest('hex')}`
const DIGESTS = {
  '/': sha('home-v1'),
  '/cards/': sha('cards-v1'),
  '/guides/': sha('guides-v1'),
}
const BANNER =
  '<div class="preview-banner" role="note">本地内容预览 · 尚未获得发布批准 · 禁止索引</div>'
const HOME_BODY =
  '<div id="app" data-ssr-rendered="home"><main><h1>首页正文</h1><p>真实首页内容</p></main></div>'

const anchorList = (links) => links.map(({ href, label }) => `<a href="${href}">${label}</a>`).join('\n')

function releaseHomeHtml({ digest, links }) {
  return `<!doctype html>
<html lang="zh-Hans">
<head>
<meta charset="UTF-8">
<title>皮球的塔罗悄悄话｜测试首页</title>
<meta name="description" content="测试首页摘要">
<meta name="robots" content="index, follow, max-image-preview:large">
<link rel="canonical" href="${ORIGIN}/">
<meta name="pi-content-digest" content="${digest}">
<link rel="stylesheet" href="/assets/site.css">
<script type="module" src="/assets/app.js"></script>
</head>
<body>
${HOME_BODY}
${anchorList(links)}
</body>
</html>
`
}

function releaseContentHtml({ path, title, description, digest, links }) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<title>${title}</title>
<meta name="description" content="${description}">
<meta name="robots" content="index, follow">
<link rel="canonical" href="${ORIGIN}${path}">
<meta name="pi-content-digest" content="${digest}">
<link rel="stylesheet" href="/assets/site.css">
</head>
<body>
<header><a href="/">首页</a></header>
<main><h1>${title}</h1><p>静态正文</p></main>
${anchorList(links)}
</body>
</html>
`
}

function previewHomeHtml({ digest, links }) {
  return `<!doctype html>
<html lang="zh-Hans">
<head>
<meta charset="UTF-8">
<title>皮球的塔罗悄悄话｜本地预览</title>
<meta name="description" content="测试首页摘要">
<meta name="robots" content="noindex, nofollow, noarchive">
<meta name="pi-content-digest" content="${digest}">
<link rel="stylesheet" href="/assets/site.css">
<script type="module" src="/assets/app.js"></script>
</head>
<body>
${BANNER}
${HOME_BODY}
${anchorList(links)}
</body>
</html>
`
}

function previewContentHtml({ title, description, digest, links }) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<title>${title}｜本地预览</title>
<meta name="description" content="${description}">
<meta name="robots" content="noindex, nofollow, noarchive">
<meta name="pi-content-digest" content="${digest}">
<link rel="stylesheet" href="/assets/site.css">
</head>
<body>
${BANNER}
<header><a href="/">首页</a></header>
<main><h1>${title}</h1><p>静态正文</p></main>
${anchorList(links)}
</body>
</html>
`
}

const PRIVATE_NOT_FOUND = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="robots" content="noindex, nofollow">
<title>页面没有找到</title>
<link rel="stylesheet" href="/assets/site.css">
</head>
<body>
<main><h1>页面没有找到</h1><a href="/">回到首页</a><a href="/question">开始抽牌</a></main>
</body>
</html>
`

const PRIVATE_APP = `<!doctype html>
<html lang="zh-Hans">
<head>
<meta charset="UTF-8">
<meta name="robots" content="noindex, nofollow, noarchive">
<title>塔罗抽牌</title>
<link rel="stylesheet" href="/assets/site.css">
<script type="module" src="/assets/app.js"></script>
</head>
<body>
<div id="app"></div>
</body>
</html>
`

const PRIVATE_ADMIN = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="robots" content="noindex, nofollow, noarchive">
<title>运营看板</title>
<link rel="stylesheet" href="/assets/site.css">
</head>
<body>
<div id="app"></div>
</body>
</html>
`

function sitemapXml(urls) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((url) => `  <url>\n    <loc>${url}</loc>\n  </url>`).join('\n')}
</urlset>
`
}

function buildSeoManifest(paths) {
  return {
    schemaVersion: 1,
    origin: ORIGIN,
    pages: paths.map((path) => ({
      type: path === '/' ? 'home' : 'cards-index',
      entityId: path === '/' ? 'home' : path.slice(1, -1),
      locale: 'zh-hans',
      canonicalPath: path,
      canonicalUrl: `${ORIGIN}${path}`,
      shareImage: { url: `${ORIGIN}/brand/share-cover.png`, type: 'image/png', width: 1200, height: 630, alt: 'share' },
      primaryImage: { url: `${ORIGIN}/brand/search-thumbnail.png`, type: 'image/png', width: 600, height: 600, alt: 'primary' },
    })),
    artifacts: {
      robots: ROBOTS,
      sitemap: sitemapXml(paths.map((path) => `${ORIGIN}${path}`)),
    },
  }
}

function buildIndexNowManifest(paths) {
  return {
    schemaVersion: 1,
    origin: ORIGIN,
    key: KEY,
    keyLocation: `${ORIGIN}/${KEY}.txt`,
    entries: paths.map((path) => ({
      url: `${ORIGIN}${path}`,
      lastmod: '2026-12-29',
      contentDigest: DIGESTS[path],
    })),
    withdrawn: [],
  }
}

function defaultReleaseFiles() {
  const files = new Map()
  const homeLinks = [
    { href: '/cards/', label: '牌义图鉴' },
    { href: '/guides/', label: '入门教程' },
    { href: '/question', label: '开始三张牌抽牌' },
  ]
  const contentLinks = [{ href: '/question', label: '开始三张牌抽牌' }]
  files.set('index.html', releaseHomeHtml({ digest: DIGESTS['/'], links: homeLinks }))
  files.set(
    'cards/index.html',
    releaseContentHtml({
      path: '/cards/',
      title: '塔罗牌牌义图鉴',
      description: '牌义图鉴摘要',
      digest: DIGESTS['/cards/'],
      links: contentLinks,
    }),
  )
  files.set(
    'guides/index.html',
    releaseContentHtml({
      path: '/guides/',
      title: '塔罗入门与解读教程',
      description: '入门教程摘要',
      digest: DIGESTS['/guides/'],
      links: contentLinks,
    }),
  )
  files.set('404.html', PRIVATE_NOT_FOUND)
  files.set('app.html', PRIVATE_APP)
  files.set('admin/index.html', PRIVATE_ADMIN)
  files.set('assets/site.css', 'body { color: #111; }\n')
  files.set('assets/app.js', 'globalThis.__app = true\n')
  // Google 站点验证文件是纯文本 .html，不是 HTML 文档，不应被当作未发布页面。
  files.set('google1234567890abcdef.html', 'google-site-verification: google1234567890abcdef.html\n')
  files.set('robots.txt', ROBOTS)
  files.set('sitemap.xml', sitemapXml(PUBLIC_PATHS.map((path) => `${ORIGIN}${path}`)))
  files.set('seo-manifest.json', `${JSON.stringify(buildSeoManifest(PUBLIC_PATHS), null, 2)}\n`)
  files.set('indexnow-manifest.json', `${JSON.stringify(buildIndexNowManifest(PUBLIC_PATHS), null, 2)}\n`)
  files.set(KEY_FILE, KEY)
  return files
}

function defaultPreviewFiles() {
  const files = new Map()
  const homeLinks = [
    { href: '/cards/', label: '牌义图鉴' },
    { href: '/guides/', label: '入门教程' },
    { href: '/question', label: '开始三张牌抽牌' },
  ]
  const contentLinks = [{ href: '/question', label: '开始三张牌抽牌' }]
  files.set('index.html', previewHomeHtml({ digest: DIGESTS['/'], links: homeLinks }))
  files.set(
    'cards/index.html',
    previewContentHtml({
      title: '塔罗牌牌义图鉴',
      description: '牌义图鉴摘要',
      digest: DIGESTS['/cards/'],
      links: contentLinks,
    }),
  )
  files.set(
    'guides/index.html',
    previewContentHtml({
      title: '塔罗入门与解读教程',
      description: '入门教程摘要',
      digest: DIGESTS['/guides/'],
      links: contentLinks,
    }),
  )
  files.set('404.html', PRIVATE_NOT_FOUND)
  files.set('app.html', PRIVATE_APP)
  files.set('admin/index.html', PRIVATE_ADMIN)
  files.set('assets/site.css', 'body { color: #111; }\n')
  files.set('assets/app.js', 'globalThis.__app = true\n')
  files.set('google1234567890abcdef.html', 'google-site-verification: google1234567890abcdef.html\n')
  return files
}

async function writeTree(root, files) {
  for (const [rel, content] of files) {
    const target = join(root, rel)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, content, 'utf8')
  }
}

async function createFixture(kind = 'release') {
  const root = await mkdtemp(join(tmpdir(), `public-site-audit-${kind}-`))
  const files = kind === 'preview' ? defaultPreviewFiles() : defaultReleaseFiles()
  await writeTree(root, files)
  return { root, files }
}

async function setup(t, kind = 'release') {
  const fixture = await createFixture(kind)
  t.after(async () => {
    await rm(fixture.root, { recursive: true, force: true })
  })
  return fixture
}

async function readFixture(root, rel) {
  return readFile(join(root, rel), 'utf8')
}

async function writeFixture(root, rel, content) {
  const target = join(root, rel)
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, content, 'utf8')
}

async function editFixture(root, rel, transform) {
  const before = await readFixture(root, rel)
  const after = transform(before)
  assert.notEqual(after, before, `fixture edit must change ${rel}`)
  await writeFixture(root, rel, after)
}

async function editJson(root, rel, transform) {
  const data = JSON.parse(await readFixture(root, rel))
  const next = transform(data) ?? data
  await writeFixture(root, rel, `${JSON.stringify(next, null, 2)}\n`)
}

async function setSitemap(fixture, urls) {
  const xml = sitemapXml(urls)
  await writeFixture(fixture.root, 'sitemap.xml', xml)
  await editJson(fixture.root, 'seo-manifest.json', (manifest) => {
    manifest.artifacts.sitemap = xml
  })
}

const rulesOf = (result) => new Set(result.issues.map((issue) => issue.rule))

function assertRule(result, rule) {
  assert.ok(rulesOf(result).has(rule), `expected rule ${rule}, got: ${[...rulesOf(result)].join(', ')}`)
}

const audit = (fixture, mode = 'release') => auditPublicSite({ root: fixture.root, mode })

// ---------------------------------------------------------------- release

test('release: 合法夹具通过并给出计数', async (t) => {
  const fixture = await setup(t)
  const result = await audit(fixture)
  assert.deepEqual(result.issues, [])
  assert.equal(result.ok, true)
  assert.equal(result.mode, 'release')
  assert.equal(result.counts.pages, 3)
  assert.equal(result.counts.staticPages, 2)
  assert.equal(result.counts.indexablePages, 3)
  assert.equal(result.counts.indexNowEntries, 3)
  assert.ok(result.counts.links > 0)
})

test('release: 清单公开页缺少 HTML 报缺页', async (t) => {
  const fixture = await setup(t)
  await rm(join(fixture.root, 'guides', 'index.html'))
  const result = await audit(fixture)
  assert.equal(result.ok, false)
  assertRule(result, 'page-html-missing')
  const issue = result.issues.find((item) => item.rule === 'page-html-missing')
  assert.equal(issue.file, 'guides/index.html')
  assert.equal(issue.url, `${ORIGIN}/guides/`)
})

test('release: 重复 canonical 报错', async (t) => {
  const fixture = await setup(t)
  await editFixture(fixture.root, 'cards/index.html', (html) =>
    html.replace(
      '<link rel="canonical"',
      `<link rel="canonical" href="${ORIGIN}/cards/" />\n<link rel="canonical"`,
    ),
  )
  const result = await audit(fixture)
  assertRule(result, 'canonical-count')
})

test('release: canonical 指向错误 URL 报错', async (t) => {
  const fixture = await setup(t)
  await editFixture(fixture.root, 'guides/index.html', (html) =>
    html.replace(`href="${ORIGIN}/guides/"`, `href="${ORIGIN}/cards/"`),
  )
  const result = await audit(fixture)
  assertRule(result, 'canonical-mismatch')
})

test('release: noindex 漏入公开页报错', async (t) => {
  const fixture = await setup(t)
  await editFixture(fixture.root, 'guides/index.html', (html) =>
    html.replace(
      '<meta name="robots" content="index, follow">',
      '<meta name="robots" content="noindex, nofollow">',
    ),
  )
  const result = await audit(fixture)
  assertRule(result, 'public-page-noindex')
  assert.equal(result.counts.indexablePages, 2)
})

test('release: 地图多出 URL 报错', async (t) => {
  const fixture = await setup(t)
  await setSitemap(fixture, [...PUBLIC_PATHS.map((p) => `${ORIGIN}${p}`), `${ORIGIN}/extra/`])
  const result = await audit(fixture)
  assertRule(result, 'sitemap-extra-url')
})

test('release: 地图缺少 URL 报错', async (t) => {
  const fixture = await setup(t)
  await setSitemap(fixture, [`${ORIGIN}/`, `${ORIGIN}/cards/`])
  const result = await audit(fixture)
  assertRule(result, 'sitemap-missing-url')
})

test('release: 地图重复 loc 报错', async (t) => {
  const fixture = await setup(t)
  await setSitemap(fixture, [...PUBLIC_PATHS.map((p) => `${ORIGIN}${p}`), `${ORIGIN}/cards/`])
  const result = await audit(fixture)
  assertRule(result, 'sitemap-duplicate-url')
})

test('release: 重复 description 摘要报错', async (t) => {
  const fixture = await setup(t)
  await editFixture(fixture.root, 'cards/index.html', (html) =>
    html.replace(
      '<meta name="description" content="牌义图鉴摘要">',
      '<meta name="description" content="牌义图鉴摘要">\n<meta name="description" content="重复摘要">',
    ),
  )
  const result = await audit(fixture)
  assertRule(result, 'description-count')
})

test('release: 重复 pi-content-digest meta 报错', async (t) => {
  const fixture = await setup(t)
  await editFixture(fixture.root, 'guides/index.html', (html) =>
    html.replace(
      `<meta name="pi-content-digest" content="${DIGESTS['/guides/']}">`,
      `<meta name="pi-content-digest" content="${DIGESTS['/guides/']}">\n<meta name="pi-content-digest" content="${DIGESTS['/guides/']}">`,
    ),
  )
  const result = await audit(fixture)
  assertRule(result, 'digest-meta-count')
})

test('release: 首页不可达的公开页报孤立页', async (t) => {
  const fixture = await setup(t)
  await editFixture(fixture.root, 'index.html', (html) => html.replace('<a href="/guides/">入门教程</a>', ''))
  const result = await audit(fixture)
  assertRule(result, 'orphan-public-page')
  const issue = result.issues.find((item) => item.rule === 'orphan-public-page')
  assert.equal(issue.url, `${ORIGIN}/guides/`)
})

test('release: 断链报错', async (t) => {
  const fixture = await setup(t)
  await editFixture(fixture.root, 'cards/index.html', (html) =>
    html.replace('<a href="/question">开始三张牌抽牌</a>', '<a href="/missing/">缺失</a>'),
  )
  const result = await audit(fixture)
  assertRule(result, 'broken-link')
  assert.ok(
    result.issues.some((item) => item.rule === 'broken-link' && item.file === 'cards/index.html' && item.detail.includes('/missing/')),
  )
})

test('release: 公开页链接缺少结尾斜杠报错', async (t) => {
  const fixture = await setup(t)
  await editFixture(fixture.root, 'cards/index.html', (html) =>
    html.replace('<a href="/question">开始三张牌抽牌</a>', '<a href="/guides">教程</a>'),
  )
  const result = await audit(fixture)
  assertRule(result, 'public-link-missing-trailing-slash')
})

test('release: 静态内容页 script 数量必须为 0', async (t) => {
  const fixture = await setup(t)
  await editFixture(fixture.root, 'cards/index.html', (html) =>
    html.replace('</head>', '<script>var x = 1</script>\n</head>'),
  )
  const result = await audit(fixture)
  assertRule(result, 'static-page-script')
  const issue = result.issues.find((item) => item.rule === 'static-page-script')
  assert.match(issue.detail, /scriptCount=1/u)
})

test('release: 静态内容页允许 JSON-LD 结构化数据，不把其中的文本当作可执行脚本', async (t) => {
  const fixture = await setup(t)
  await editFixture(fixture.root, 'cards/index.html', (html) =>
    html.replace(
      '</head>',
      `<script nonce="static" TYPE = 'application/ld+json'>{"description":"fetch('/not-runtime')"}</script>\n</head>`,
    ),
  )
  const result = await audit(fixture)
  assert.ok(
    !result.issues.some(
      (item) =>
        item.file === 'cards/index.html' &&
        ['static-page-script', 'static-page-script-fetch'].includes(item.rule),
    ),
  )
})

test('release: 静态内容页脚本含 fetch/XMLHttpRequest 报错', async (t) => {
  const fixture = await setup(t)
  await editFixture(fixture.root, 'cards/index.html', (html) =>
    html.replace('</head>', `<script>fetch('/api/data'); new XMLHttpRequest()</script>\n</head>`),
  )
  const result = await audit(fixture)
  assertRule(result, 'static-page-script')
  assertRule(result, 'static-page-script-fetch')
})

test('release: 静态内容页出现 AI 端点报错', async (t) => {
  const fixture = await setup(t)
  await editFixture(fixture.root, 'guides/index.html', (html) =>
    html.replace('<p>静态正文</p>', '<p>静态正文 /api/v1/interpretations</p>'),
  )
  const result = await audit(fixture)
  assertRule(result, 'static-page-ai-endpoint')
})

test('release: 首页 SSR 空壳报错', async (t) => {
  const fixture = await setup(t)
  await editFixture(fixture.root, 'index.html', (html) =>
    html.replace(HOME_BODY, '<div id="app" data-ssr-rendered="home"></div>'),
  )
  const result = await audit(fixture)
  assertRule(result, 'home-ssr-empty')
  assertRule(result, 'home-h1-missing')
})

test('release: 首页缺少 data-ssr-rendered=home 报错', async (t) => {
  const fixture = await setup(t)
  await editFixture(fixture.root, 'index.html', (html) =>
    html.replace('data-ssr-rendered="home"', 'data-ssr-rendered="shell"'),
  )
  const result = await audit(fixture)
  assertRule(result, 'home-ssr-marker-missing')
})

test('release: 静态内容页缺少 h1 报错', async (t) => {
  const fixture = await setup(t)
  await editFixture(fixture.root, 'cards/index.html', (html) =>
    html.replace('<h1>塔罗牌牌义图鉴</h1>', '<h2>塔罗牌牌义图鉴</h2>'),
  )
  const result = await audit(fixture)
  assertRule(result, 'h1-missing')
  assert.ok(result.issues.some((item) => item.rule === 'h1-missing' && item.file === 'cards/index.html'))
})

test('release: 未批准的额外 HTML 报未发布页面', async (t) => {
  const fixture = await setup(t)
  await writeFixture(
    fixture.root,
    'cards/extra/index.html',
    '<!doctype html><html><head><title>未批准</title></head><body><h1>未批准</h1></body></html>',
  )
  const result = await audit(fixture)
  assertRule(result, 'unexpected-html')
  assert.ok(
    result.issues.some((item) => item.rule === 'unexpected-html' && item.file === 'cards/extra/index.html'),
  )
})

test('release: IndexNow entry digest 被篡改报错', async (t) => {
  const fixture = await setup(t)
  await editJson(fixture.root, 'indexnow-manifest.json', (manifest) => {
    manifest.entries[0].contentDigest = sha('tampered-entry')
  })
  const result = await audit(fixture)
  assertRule(result, 'indexnow-digest-mismatch')
})

test('release: 页面 meta pi-content-digest 被篡改报错', async (t) => {
  const fixture = await setup(t)
  await editFixture(fixture.root, 'guides/index.html', (html) =>
    html.replace(`content="${DIGESTS['/guides/']}"`, `content="${sha('tampered-meta')}"`),
  )
  const result = await audit(fixture)
  assert.ok(
    result.issues.some(
      (item) => item.rule === 'indexnow-digest-mismatch' && item.file === 'guides/index.html',
    ),
  )
})

test('release: IndexNow lastmod 非法或不存在日期报错', async (t) => {
  const fixture = await setup(t)
  await editJson(fixture.root, 'indexnow-manifest.json', (manifest) => {
    manifest.entries[0].lastmod = '2026-13-01'
    manifest.entries[1].lastmod = '2026-02-30'
  })
  const result = await audit(fixture)
  const issues = result.issues.filter((item) => item.rule === 'indexnow-lastmod-invalid')
  assert.equal(issues.length, 2)
})

test('release: IndexNow entry URL 集合缺少/多出/重复报错', async (t) => {
  const missingFixture = await setup(t)
  await editJson(missingFixture.root, 'indexnow-manifest.json', (manifest) => {
    manifest.entries = manifest.entries.slice(0, 2)
  })
  const missingResult = await audit(missingFixture)
  assertRule(missingResult, 'indexnow-missing-url')
  assert.equal(missingResult.counts.indexNowEntries, 2)

  const extraFixture = await setup(t)
  await editJson(extraFixture.root, 'indexnow-manifest.json', (manifest) => {
    manifest.entries.push({
      url: `${ORIGIN}/extra/`,
      lastmod: '2026-12-29',
      contentDigest: sha('extra'),
    })
  })
  assertRule(await audit(extraFixture), 'indexnow-unexpected-url')

  const duplicateFixture = await setup(t)
  await editJson(duplicateFixture.root, 'indexnow-manifest.json', (manifest) => {
    manifest.entries.push({ ...manifest.entries[0] })
  })
  assertRule(await audit(duplicateFixture), 'indexnow-duplicate-url')
})

test('release: 密钥文件缺失或内容被篡改报错', async (t) => {
  const missingFixture = await setup(t)
  await rm(join(missingFixture.root, KEY_FILE))
  assertRule(await audit(missingFixture), 'indexnow-key-file-missing')

  const mismatchFixture = await setup(t)
  await writeFixture(mismatchFixture.root, KEY_FILE, '0'.repeat(32))
  assertRule(await audit(mismatchFixture), 'indexnow-key-file-mismatch')
})

test('release: key 非 32hex 与 keyLocation 非自指报错', async (t) => {
  const fixture = await setup(t)
  await editJson(fixture.root, 'indexnow-manifest.json', (manifest) => {
    manifest.key = 'not-a-valid-key'
  })
  const result = await audit(fixture)
  assertRule(result, 'indexnow-key-invalid')
  assertRule(result, 'indexnow-key-location-invalid')

  const locationFixture = await setup(t)
  await editJson(locationFixture.root, 'indexnow-manifest.json', (manifest) => {
    manifest.keyLocation = `${ORIGIN}/other.txt`
  })
  const locationResult = await audit(locationFixture)
  assertRule(locationResult, 'indexnow-key-location-invalid')
  assert.ok(!rulesOf(locationResult).has('indexnow-key-invalid'))
})

test('release: robots.txt 不符合精确契约报错', async (t) => {
  const fixture = await setup(t)
  await editFixture(fixture.root, 'robots.txt', (text) => text.replace(`Sitemap: ${ORIGIN}/sitemap.xml\n`, ''))
  const result = await audit(fixture)
  assertRule(result, 'robots-invalid')
})

test('release: app.html 缺少 noindex 报错', async (t) => {
  const fixture = await setup(t)
  await editFixture(fixture.root, 'app.html', (html) =>
    html.replace(
      '<meta name="robots" content="noindex, nofollow, noarchive">',
      '<meta name="robots" content="index, follow">',
    ),
  )
  const result = await audit(fixture)
  assertRule(result, 'private-page-noindex-missing')
  assert.ok(
    result.issues.some(
      (item) => item.rule === 'private-page-noindex-missing' && item.file === 'app.html',
    ),
  )
})

test('release: 404 缺少 noindex 且进入 sitemap 报错', async (t) => {
  const fixture = await setup(t)
  await editFixture(fixture.root, '404.html', (html) =>
    html.replace(
      '<meta name="robots" content="noindex, nofollow">',
      '<meta name="robots" content="index, follow">',
    ),
  )
  await setSitemap(fixture, [...PUBLIC_PATHS.map((p) => `${ORIGIN}${p}`), `${ORIGIN}/404.html`])
  const result = await audit(fixture)
  assertRule(result, 'private-page-noindex-missing')
  assertRule(result, 'sitemap-extra-url')
  assertRule(result, 'sitemap-contains-404')
})

test('release: 缺少 404.html / app.html 报错', async (t) => {
  const fixture = await setup(t)
  await rm(join(fixture.root, '404.html'))
  await rm(join(fixture.root, 'app.html'))
  const result = await audit(fixture)
  const files = result.issues
    .filter((item) => item.rule === 'private-page-missing')
    .map((item) => item.file)
    .sort()
  assert.deepEqual(files, ['404.html', 'app.html'])
})

// ---------------------------------------------------------------- preview

test('preview: 合法夹具通过；允许没有 canonical，统计真实页面数', async (t) => {
  const fixture = await setup(t, 'preview')
  const result = await audit(fixture, 'preview')
  assert.deepEqual(result.issues, [])
  assert.equal(result.ok, true)
  assert.equal(result.mode, 'preview')
  assert.equal(result.counts.pages, 3)
  assert.equal(result.counts.staticPages, 2)
  assert.equal(result.counts.indexablePages, 0)
  assert.equal(result.counts.indexNowEntries, 0)
  assert.ok(result.counts.links > 0)
})

test('preview: 公开页漏 noindex 报错并计入可索引页', async (t) => {
  const fixture = await setup(t, 'preview')
  await editFixture(fixture.root, 'cards/index.html', (html) =>
    html.replace(
      '<meta name="robots" content="noindex, nofollow, noarchive">',
      '<meta name="robots" content="index, follow">',
    ),
  )
  const result = await audit(fixture, 'preview')
  assert.equal(result.ok, false)
  assertRule(result, 'preview-noindex-missing')
  assertRule(result, 'preview-robots-conflict')
  assert.equal(result.counts.indexablePages, 1)
})

test('preview: robots 缺少 nofollow/noarchive 报错', async (t) => {
  const fixture = await setup(t, 'preview')
  await editFixture(fixture.root, 'guides/index.html', (html) =>
    html.replace(
      '<meta name="robots" content="noindex, nofollow, noarchive">',
      '<meta name="robots" content="noindex">',
    ),
  )
  const result = await audit(fixture, 'preview')
  assertRule(result, 'preview-robots-incomplete')
  assert.ok(rulesOf(result).has('preview-robots-incomplete'))
  assert.ok(!rulesOf(result).has('preview-noindex-missing'))
  assert.equal(result.counts.indexablePages, 0)
})

test('preview: 缺少可见预览提示报错', async (t) => {
  const fixture = await setup(t, 'preview')
  await editFixture(fixture.root, 'cards/index.html', (html) => html.replace(BANNER, ''))
  const result = await audit(fixture, 'preview')
  assertRule(result, 'preview-banner-missing')
  assert.ok(
    result.issues.some((item) => item.rule === 'preview-banner-missing' && item.file === 'cards/index.html'),
  )
})

test('preview: 混入 seo-manifest / indexnow-manifest 报错', async (t) => {
  const fixture = await setup(t, 'preview')
  await writeFixture(fixture.root, 'seo-manifest.json', '{"schemaVersion":1}\n')
  await writeFixture(fixture.root, 'indexnow-manifest.json', '{"schemaVersion":1}\n')
  const result = await audit(fixture, 'preview')
  const files = result.issues
    .filter((item) => item.rule === 'preview-manifest-present')
    .map((item) => item.file)
    .sort()
  assert.deepEqual(files, ['indexnow-manifest.json', 'seo-manifest.json'])
})

test('preview: 静态内容页允许 JSON-LD 结构化数据，不把其中的文本当作可执行脚本', async (t) => {
  const fixture = await setup(t, 'preview')
  await editFixture(fixture.root, 'cards/index.html', (html) =>
    html.replace(
      '</head>',
      `<script type="application/ld+json">{"description":"fetch('/not-runtime')"}</script>\n</head>`,
    ),
  )
  const result = await audit(fixture, 'preview')
  assert.ok(
    !result.issues.some(
      (item) =>
        item.file === 'cards/index.html' &&
        ['static-page-script', 'static-page-script-fetch'].includes(item.rule),
    ),
  )
})

test('preview: 静态内容页出现 script / fetch / AI 端点报错', async (t) => {
  const fixture = await setup(t, 'preview')
  await editFixture(fixture.root, 'cards/index.html', (html) =>
    html.replace('</head>', `<script>fetch('/api/data'); new XMLHttpRequest()</script>\n</head>`),
  )
  await editFixture(fixture.root, 'cards/index.html', (html) =>
    html.replace('<p>静态正文</p>', '<p>静态正文 /api/v1/interpretations</p>'),
  )
  const result = await audit(fixture, 'preview')
  assertRule(result, 'static-page-script')
  assertRule(result, 'static-page-script-fetch')
  assertRule(result, 'static-page-ai-endpoint')
})

test('preview: 公开页断链报错', async (t) => {
  const fixture = await setup(t, 'preview')
  await editFixture(fixture.root, 'guides/index.html', (html) =>
    html.replace('<a href="/question">开始三张牌抽牌</a>', '<a href="/missing/">缺失</a>'),
  )
  const result = await audit(fixture, 'preview')
  assertRule(result, 'broken-link')
  assert.ok(
    result.issues.some((item) => item.rule === 'broken-link' && item.file === 'guides/index.html'),
  )
})

test('preview: 私有 404 缺少 noindex 报错', async (t) => {
  const fixture = await setup(t, 'preview')
  await editFixture(fixture.root, '404.html', (html) =>
    html.replace(
      '<meta name="robots" content="noindex, nofollow">',
      '<meta name="robots" content="index, follow">',
    ),
  )
  const result = await audit(fixture, 'preview')
  assertRule(result, 'private-page-noindex-missing')
  assert.ok(
    result.issues.some(
      (item) => item.rule === 'private-page-noindex-missing' && item.file === '404.html',
    ),
  )
})

// ---------------------------------------------------------------- CLI

test('CLI: 打印 JSON 并以 0/1 退出', async (t) => {
  const releaseFixture = await setup(t)
  const previewFixture = await setup(t, 'preview')
  const run = (args) =>
    spawnSync(process.execPath, [AUDIT_SCRIPT, ...args], { encoding: 'utf8', cwd: process.cwd() })

  let cli = run(['--root', releaseFixture.root])
  assert.equal(cli.status, 0, cli.stderr)
  let parsed = JSON.parse(cli.stdout)
  assert.equal(parsed.ok, true)
  assert.equal(parsed.mode, 'release')

  cli = run(['--preview', '--root', previewFixture.root])
  assert.equal(cli.status, 0, cli.stderr)
  parsed = JSON.parse(cli.stdout)
  assert.equal(parsed.ok, true)
  assert.equal(parsed.mode, 'preview')
  assert.equal(parsed.counts.pages, 3)

  await rm(join(releaseFixture.root, 'guides', 'index.html'))
  cli = run(['--root', releaseFixture.root])
  assert.equal(cli.status, 1)
  parsed = JSON.parse(cli.stdout)
  assert.equal(parsed.ok, false)
  assert.ok(parsed.issues.some((item) => item.rule === 'page-html-missing'))

  cli = run(['--root', 'definitely-not-a-real-audit-dir-xyz'])
  assert.equal(cli.status, 1)
  parsed = JSON.parse(cli.stdout)
  assert.equal(parsed.ok, false)
  assert.equal(parsed.issues[0].rule, 'root-missing')
})
