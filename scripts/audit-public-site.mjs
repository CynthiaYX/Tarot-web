#!/usr/bin/env node
/**
 * P1-08 · 公开站点产物审计器。
 *
 * 只读检查构建产物，不修改任何文件：
 * - release：seo-manifest / sitemap / robots / IndexNow 清单与真实 HTML 的发布契约；
 * - preview：dist-preview 的 noindex 预览契约（根首页 + 所有公开内容页，统计真实数量）。
 *
 * 模块导出 async auditPublicSite({root, mode})；直接执行时打印 JSON，exit 0/1。
 */
import { readFile, readdir, stat } from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const SITE_ORIGIN = 'https://pi-tarot.link'
const PREVIEW_ORIGIN = 'https://preview.invalid'
const PRIVATE_ENTRIES = new Set(['/question', '/reading', '/result'])
const PRIVATE_FILES = ['404.html', 'app.html', 'admin/index.html']
const PRIVATE_FILE_SET = new Set(PRIVATE_FILES)
const PREVIEW_FORBIDDEN_MANIFESTS = ['seo-manifest.json', 'indexnow-manifest.json']
const PRIVATE_PATH_PREFIXES = ['admin', 'api', 'question', 'reading', 'result']
const KEY_PATTERN = /^[0-9a-f]{32}$/
const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

/** 与 src/seo/artifacts.ts 的 createRobotsTxt 相同；站点 Sitemap 必须精确出现。 */
const EXPECTED_ROBOTS = [
  '# Public Chinese homepage and rendering assets are crawlable.',
  '# Private routes use noindex and access controls; robots.txt is not access control.',
  'User-agent: *',
  'Allow: /',
  '',
  `Sitemap: ${SITE_ORIGIN}/sitemap.xml`,
  '',
].join('\n')

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function normalizeNewlines(text) {
  return text.replace(/\r\n?/gu, '\n')
}

function decodeEntities(value) {
  return value
    .replace(/&quot;/giu, '"')
    .replace(/&#0*39;|&apos;/giu, "'")
    .replace(/&#x27;/giu, "'")
    .replace(/&lt;/giu, '<')
    .replace(/&gt;/giu, '>')
    .replace(/&amp;/giu, '&')
}

/** 静态内容页只允许 JSON-LD 数据块，其他 script（含无 type / module）都不应进入公开页。 */
function readHtmlScripts(html) {
  return [...html.matchAll(/<script\b([^>]*)>/giu)].map((match) => {
    const bodyStart = match.index + match[0].length
    const closingTag = /<\/script\s*>/giu
    closingTag.lastIndex = bodyStart
    const close = closingTag.exec(html)
    const typeMatch = /(?:^|\s)type\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/iu.exec(match[1])
    const type = (typeMatch?.[1] ?? typeMatch?.[2] ?? typeMatch?.[3] ?? '').trim().toLowerCase()
    return {
      tag: match[0],
      body: html.slice(bodyStart, close ? close.index : html.length),
      isJsonLd: type === 'application/ld+json',
    }
  })
}

function decodeXml(value) {
  return value
    .replace(/&lt;/gu, '<')
    .replace(/&gt;/gu, '>')
    .replace(/&quot;/gu, '"')
    .replace(/&apos;/gu, "'")
    .replace(/&amp;/gu, '&')
}

function isValidYmd(value) {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) return false
  const [y, m, d] = value.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d))
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
}

async function isFile(path) {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

async function readOptionalText(path) {
  try {
    return await readFile(path, 'utf8')
  } catch {
    return null
  }
}

function toPosix(path) {
  return path.split(sep).join('/')
}

/** 只有带 HTML 文档标记的 .html 才算页面；Google 站点验证等纯文本 .html 不算。 */
function isHtmlDocument(text) {
  return /<!doctype\s+html\b/iu.test(text) || /<html\b/iu.test(text) || /<head\b/iu.test(text) || /<body\b/iu.test(text)
}

async function loadHtmlDocuments(root) {
  const docs = []
  const walk = async (dir) => {
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(full)
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.html')) {
        const html = await readFile(full, 'utf8')
        if (!isHtmlDocument(html)) continue
        docs.push({ rel: toPosix(relative(root, full)), abs: full, html })
      }
    }
  }
  await walk(root)
  return docs.sort((a, b) => a.rel.localeCompare(b.rel))
}

function parseAttributes(tag) {
  const attrs = {}
  const body = tag.replace(/^<\s*[^\s/>]+/u, '').replace(/\/?>$/u, '')
  const attrRe = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/gu
  for (const match of body.matchAll(attrRe)) {
    const name = match[1].toLowerCase()
    const raw = match[2] ?? match[3] ?? match[4] ?? ''
    attrs[name] = decodeEntities(raw)
  }
  return attrs
}

function extractTags(html, tagName) {
  const tags = []
  const re = new RegExp(`<${tagName}\\b[^>]*>`, 'giu')
  for (const match of html.matchAll(re)) {
    tags.push({ attrs: parseAttributes(match[0]), raw: match[0], index: match.index })
  }
  return tags
}

function stripBlocks(html) {
  return html
    .replace(/<!--[\s\S]*?-->/gu, ' ')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/giu, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/giu, ' ')
}

function visibleText(html) {
  return decodeEntities(stripBlocks(html).replace(/<[^>]*>/gu, ' '))
    .replace(/\s+/gu, ' ')
    .trim()
}

function bodyContent(html) {
  const match = stripBlocks(html).match(/<body\b[^>]*>([\s\S]*?)<\/body>/iu)
  return match ? match[1] : html
}

function titleInfo(html) {
  const opens = [...html.matchAll(/<title\b[^>]*>/giu)]
  const texts = []
  for (const match of html.matchAll(/<title\b[^>]*>([\s\S]*?)<\/title>/giu)) {
    texts.push(visibleText(match[1]))
  }
  return { count: opens.length, text: texts[0] ?? '' }
}

function metaInfo(html) {
  const metas = extractTags(html, 'meta').map((tag) => tag.attrs)
  const pick = (name) => metas.filter((attrs) => (attrs.name ?? '').trim().toLowerCase() === name)
  return {
    robots: pick('robots'),
    description: pick('description'),
    digest: pick('pi-content-digest'),
  }
}

function robotTokens(robotsMetas) {
  const tokens = new Set()
  for (const attrs of robotsMetas) {
    for (const token of (attrs.content ?? '').toLowerCase().split(/[\s,]+/u).filter(Boolean)) {
      tokens.add(token)
    }
  }
  return tokens
}

function hasNoindex(robotsMetas) {
  const tokens = robotTokens(robotsMetas)
  return tokens.has('noindex') || tokens.has('none')
}

function canonicalHrefs(html) {
  return extractTags(html, 'link')
    .map((tag) => tag.attrs)
    .filter((attrs) =>
      (attrs.rel ?? '').toLowerCase().split(/\s+/u).filter(Boolean).includes('canonical'),
    )
    .map((attrs) => attrs.href ?? '')
}

function h1Texts(html) {
  const out = []
  for (const match of stripBlocks(html).matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/giu)) {
    const text = decodeEntities(match[1].replace(/<[^>]*>/gu, ' '))
      .replace(/\s+/gu, ' ')
      .trim()
    if (text.length > 0) out.push(text)
  }
  return out
}

/** 按标签嵌套深度找到匹配结束标签的元素（用于 #app SSR 外壳）。 */
function findElement(html, tagName, predicate) {
  const openRe = new RegExp(`<${tagName}\\b[^>]*>`, 'giu')
  let match
  while ((match = openRe.exec(html))) {
    const attrs = parseAttributes(match[0])
    if (!predicate(attrs)) continue
    if (/\/>\s*$/u.test(match[0])) {
      return { attrs, inner: '', outer: match[0], index: match.index }
    }
    const start = match.index + match[0].length
    const scanRe = new RegExp(`<\\/?${tagName}\\b[^>]*>`, 'giu')
    scanRe.lastIndex = start
    let depth = 1
    let scan
    while ((scan = scanRe.exec(html))) {
      if (scan[0][1] === '/') depth -= 1
      else if (!/\/>\s*$/u.test(scan[0])) depth += 1
      if (depth === 0) {
        return {
          attrs,
          inner: html.slice(start, scan.index),
          outer: html.slice(match.index, scan.index + scan[0].length),
          index: match.index,
        }
      }
    }
    return { attrs, inner: html.slice(start), outer: html.slice(match.index), index: match.index, unclosed: true }
  }
  return null
}

function hasPreviewBanner(html) {
  const visible = visibleText(bodyContent(html))
  if (visible.includes('本地内容预览') || visible.includes('尚未获得发布批准')) return true
  const clean = stripBlocks(html)
  const re = /<([a-zA-Z][\w:-]*)\b[^>]*class\s*=\s*("([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/\1>/giu
  for (const match of clean.matchAll(re)) {
    const classes = (match[3] ?? match[4] ?? '').split(/\s+/u).filter(Boolean)
    if (!classes.includes('preview-banner')) continue
    const openTag = match[0].slice(0, match[0].indexOf('>') + 1)
    const attrs = parseAttributes(openTag)
    if ('hidden' in attrs) continue
    if (/display\s*:\s*none|visibility\s*:\s*hidden/iu.test(attrs.style ?? '')) continue
    if (visibleText(match[5]).length > 0) return true
  }
  return false
}

/** 提取页面上的本地候选引用：a[href] / link[href] / 任意标签 src。 */
function extractLocalReferences(html) {
  const cleaned = html
    .replace(/<!--[\s\S]*?-->/gu, ' ')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/giu, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/giu, ' ')
  const refs = []
  for (const match of cleaned.matchAll(/<([a-zA-Z][\w:-]*)\b[^>]*>/gu)) {
    const tag = match[1].toLowerCase()
    const attrs = parseAttributes(match[0])
    if (tag === 'a' || tag === 'area' || tag === 'link') {
      if (typeof attrs.href === 'string') {
        refs.push({ tag, attr: 'href', value: attrs.href.trim(), isAnchor: tag === 'a' || tag === 'area' })
      }
    }
    if (typeof attrs.src === 'string') {
      refs.push({ tag, attr: 'src', value: attrs.src.trim(), isAnchor: false })
    }
  }
  return refs
}

/**
 * 解析本地引用：排除 mailto/tel/javascript/data、跨域/外部链接；同源绝对 URL 视为本地。
 * 返回 null 表示跳过；hash 与 query 通过 URL.pathname 剥离。
 */
function resolveLocalTarget(rawValue, pageUrl) {
  const value = rawValue.trim()
  if (value.length === 0 || value.startsWith('#')) return null
  if (/^(?:mailto|tel|sms|javascript|data|blob|about):/iu.test(value)) return null
  let base
  try {
    base = new URL(pageUrl)
  } catch {
    return null
  }
  let url
  try {
    url = new URL(value, base)
  } catch {
    return { invalid: true }
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  if (url.origin !== base.origin) return null
  let pathname = url.pathname
  try {
    pathname = decodeURIComponent(pathname)
  } catch {
    // 保留原始编码
  }
  return { pathname: pathname.length === 0 ? '/' : pathname }
}

function isValidPublicPath(path) {
  if (typeof path !== 'string' || path.length === 0) return false
  if (!path.startsWith('/') || !path.endsWith('/')) return false
  if (/[?#\\]/u.test(path)) return false
  // 路径不允许空白或控制字符；此表达式专门检查 ASCII 控制区间。
  // eslint-disable-next-line no-control-regex
  if (/[\s\u0000-\u001f\u007f]/u.test(path)) return false
  if (path === '/') return true
  const inner = path.slice(1, -1)
  const segments = inner.split('/')
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) return false
  for (const prefix of PRIVATE_PATH_PREFIXES) {
    if (path === `/${prefix}/` || path.startsWith(`/${prefix}/`)) return false
  }
  return true
}

function fileToUrlPath(rel) {
  if (rel === 'index.html') return '/'
  if (rel.endsWith('/index.html')) return `/${rel.slice(0, -'index.html'.length)}`
  return `/${rel}`
}

async function checkLinkTarget(root, pathname, publicPaths) {
  if (PRIVATE_ENTRIES.has(pathname)) return { ok: true }
  if (pathname === '/') {
    return (await isFile(join(root, 'index.html'))) ? { ok: true } : { ok: false, kind: 'missing' }
  }
  if (pathname.endsWith('/')) {
    const rel = `${pathname.slice(1)}index.html`
    const safe = !rel.split('/').includes('..')
    return safe && (await isFile(join(root, rel)))
      ? { ok: true }
      : { ok: false, kind: 'missing' }
  }
  const withSlash = `${pathname}/`
  if (publicPaths.has(withSlash)) {
    return { ok: false, kind: 'public-page-missing-slash', suggestion: withSlash }
  }
  const rel = pathname.slice(1)
  if (rel.length === 0 || rel.split('/').includes('..')) return { ok: false, kind: 'missing' }
  return (await isFile(join(root, rel))) ? { ok: true } : { ok: false, kind: 'missing' }
}

async function auditDocumentLinks(ctx, doc, pageUrl, publicPaths) {
  const origin = new URL(pageUrl).origin
  for (const ref of extractLocalReferences(doc.html)) {
    const target = resolveLocalTarget(ref.value, pageUrl)
    if (target === null) continue
    ctx.counts.links += 1
    if (target.invalid) {
      ctx.issues.push({
        rule: 'invalid-local-link',
        file: doc.rel,
        detail: `<${ref.tag} ${ref.attr}="${ref.value}"> 不是合法 URL`,
      })
      continue
    }
    const checked = await checkLinkTarget(ctx.root, target.pathname, publicPaths)
    if (checked.ok) continue
    if (checked.kind === 'public-page-missing-slash') {
      ctx.issues.push({
        rule: 'public-link-missing-trailing-slash',
        file: doc.rel,
        url: `${origin}${checked.suggestion}`,
        detail: `<${ref.tag} ${ref.attr}="${ref.value}"> 指向公开页 ${checked.suggestion}，链接缺少结尾斜杠`,
      })
    } else {
      ctx.issues.push({
        rule: 'broken-link',
        file: doc.rel,
        detail: `<${ref.tag} ${ref.attr}="${ref.value}"> → ${target.pathname} 不存在`,
      })
    }
  }
}

function checkPrivatePages(ctx) {
  for (const rel of ['404.html', 'app.html']) {
    const doc = ctx.docByRel.get(rel)
    if (!doc) {
      ctx.issues.push({ rule: 'private-page-missing', file: rel, detail: '缺少私有页面/壳文件' })
      continue
    }
    const metas = metaInfo(doc.html)
    if (!hasNoindex(metas.robots)) {
      ctx.issues.push({ rule: 'private-page-noindex-missing', file: rel, detail: '私有页面必须带 noindex' })
    }
    if (rel === '404.html' && hasPreviewBanner(doc.html) && ctx.mode === 'release') {
      // 404 在正式产物中不应出现预览提示；由 release 页面规则统一报告，此处不重复。
    }
  }
  const admin = ctx.docByRel.get('admin/index.html')
  if (admin && !hasNoindex(metaInfo(admin.html).robots)) {
    ctx.issues.push({
      rule: 'private-page-noindex-missing',
      file: 'admin/index.html',
      detail: '运营后台必须带 noindex',
    })
  }
}

function makeContext(root, mode, issues) {
  return {
    root,
    mode,
    issues,
    counts: { pages: 0, staticPages: 0, indexablePages: 0, links: 0, indexNowEntries: 0 },
    docs: [],
    docByRel: new Map(),
  }
}

async function auditRelease(ctx) {
  const { root, issues, counts, docByRel } = ctx

  const manifestText = await readOptionalText(join(root, 'seo-manifest.json'))
  if (manifestText === null) {
    issues.push({ rule: 'seo-manifest-missing', file: 'seo-manifest.json', detail: '缺少发布清单' })
    return
  }
  let manifest
  try {
    manifest = JSON.parse(manifestText)
  } catch {
    issues.push({ rule: 'seo-manifest-invalid-json', file: 'seo-manifest.json', detail: '不是合法 JSON' })
    return
  }
  if (
    !isPlainObject(manifest) ||
    manifest.schemaVersion !== 1 ||
    manifest.origin !== SITE_ORIGIN ||
    !Array.isArray(manifest.pages) ||
    manifest.pages.length === 0
  ) {
    issues.push({
      rule: 'seo-manifest-contract',
      file: 'seo-manifest.json',
      detail: `需要 schemaVersion=1、origin=${SITE_ORIGIN} 与至少一条公开页面`,
    })
    return
  }

  const pages = []
  const seenUrls = new Set()
  const seenPaths = new Set()
  for (const page of manifest.pages) {
    const pathOk = isValidPublicPath(page?.canonicalPath)
    const urlOk = pathOk && page?.canonicalUrl === `${SITE_ORIGIN}${page.canonicalPath}`
    if (!pathOk || !urlOk) {
      issues.push({
        rule: 'manifest-page-invalid',
        file: 'seo-manifest.json',
        ...(typeof page?.canonicalUrl === 'string' ? { url: page.canonicalUrl } : {}),
        detail: 'canonicalPath 必须为公开页规范路径（/ 结尾，非私有），canonicalUrl 必须为 origin + canonicalPath',
      })
      continue
    }
    if (seenUrls.has(page.canonicalUrl) || seenPaths.has(page.canonicalPath)) {
      issues.push({
        rule: 'manifest-page-duplicate',
        file: 'seo-manifest.json',
        url: page.canonicalUrl,
        detail: '清单中公开页重复',
      })
      continue
    }
    seenUrls.add(page.canonicalUrl)
    seenPaths.add(page.canonicalPath)
    pages.push({
      canonicalPath: page.canonicalPath,
      canonicalUrl: page.canonicalUrl,
      file: page.canonicalPath === '/' ? 'index.html' : `${page.canonicalPath.slice(1)}index.html`,
    })
  }
  const manifestUrls = new Set(pages.map((page) => page.canonicalUrl))
  const publicPaths = new Set(pages.map((page) => page.canonicalPath))
  const home = pages.find((page) => page.canonicalPath === '/')
  if (!home) {
    issues.push({ rule: 'home-page-missing', file: 'seo-manifest.json', detail: 'seo-manifest.pages 缺少 /' })
  }
  counts.pages = pages.length
  counts.staticPages = pages.filter((page) => page.canonicalPath !== '/').length

  // robots：精确契约，必须含站点 Sitemap。
  const robotsText = await readOptionalText(join(root, 'robots.txt'))
  if (robotsText === null) {
    issues.push({ rule: 'robots-missing', file: 'robots.txt', detail: '缺少 robots.txt' })
  } else {
    const normalizedRobots = normalizeNewlines(robotsText)
    if (normalizedRobots !== EXPECTED_ROBOTS) {
      issues.push({
        rule: 'robots-invalid',
        file: 'robots.txt',
        detail: `正文必须精确等于约定内容，且包含 Sitemap: ${SITE_ORIGIN}/sitemap.xml`,
      })
    }
    if (
      typeof manifest.artifacts?.robots === 'string' &&
      normalizeNewlines(manifest.artifacts.robots) !== normalizedRobots
    ) {
      issues.push({
        rule: 'manifest-artifacts-mismatch',
        file: 'seo-manifest.json',
        detail: 'manifest.artifacts.robots 与 robots.txt 不一致',
      })
    }
  }

  // sitemap：<loc> 集合必须与 manifest.pages canonicalUrl 集合完全相同且唯一。
  const sitemapText = await readOptionalText(join(root, 'sitemap.xml'))
  if (sitemapText === null) {
    issues.push({ rule: 'sitemap-missing', file: 'sitemap.xml', detail: '缺少 sitemap.xml' })
  } else {
    if (/<!doctype\s+html\b|<html\b/iu.test(sitemapText)) {
      issues.push({ rule: 'sitemap-invalid', file: 'sitemap.xml', detail: '不是 XML 站点地图' })
    }
    if (!/<urlset\b/iu.test(sitemapText)) {
      issues.push({ rule: 'sitemap-invalid', file: 'sitemap.xml', detail: '缺少 <urlset>' })
    }
    const locs = [...sitemapText.matchAll(/<loc>\s*([\s\S]*?)\s*<\/loc>/gu)].map((match) =>
      decodeXml(match[1].trim()),
    )
    const locSet = new Set()
    const duplicateLocs = new Set()
    for (const loc of locs) {
      if (locSet.has(loc)) {
        if (!duplicateLocs.has(loc)) {
          duplicateLocs.add(loc)
          issues.push({ rule: 'sitemap-duplicate-url', file: 'sitemap.xml', url: loc, detail: '<loc> 重复' })
        }
      } else {
        locSet.add(loc)
      }
    }
    for (const url of manifestUrls) {
      if (!locSet.has(url)) {
        issues.push({ rule: 'sitemap-missing-url', file: 'sitemap.xml', url, detail: '地图缺少清单公开页 URL' })
      }
    }
    for (const loc of locSet) {
      if (!manifestUrls.has(loc)) {
        issues.push({ rule: 'sitemap-extra-url', file: 'sitemap.xml', url: loc, detail: '地图包含清单之外的 URL' })
      }
      if (
        loc === `${SITE_ORIGIN}/404.html` ||
        loc === `${SITE_ORIGIN}/404` ||
        loc === `${SITE_ORIGIN}/404/`
      ) {
        issues.push({ rule: 'sitemap-contains-404', file: 'sitemap.xml', url: loc, detail: '404 页面不得进入 sitemap' })
      }
    }
    if (
      typeof manifest.artifacts?.sitemap === 'string' &&
      normalizeNewlines(manifest.artifacts.sitemap) !== normalizeNewlines(sitemapText)
    ) {
      issues.push({
        rule: 'manifest-artifacts-mismatch',
        file: 'seo-manifest.json',
        detail: 'manifest.artifacts.sitemap 与 sitemap.xml 不一致',
      })
    }
  }

  // IndexNow 清单、密钥与 URL 集合。
  const indexNowText = await readOptionalText(join(root, 'indexnow-manifest.json'))
  if (indexNowText === null) {
    issues.push({ rule: 'indexnow-manifest-missing', file: 'indexnow-manifest.json', detail: '缺少 IndexNow 清单' })
  } else {
    let indexNow
    try {
      indexNow = JSON.parse(indexNowText)
    } catch {
      indexNow = null
      issues.push({ rule: 'indexnow-manifest-invalid-json', file: 'indexnow-manifest.json', detail: '不是合法 JSON' })
    }
    if (indexNow !== null && !isPlainObject(indexNow)) {
      issues.push({ rule: 'indexnow-manifest-contract', file: 'indexnow-manifest.json', detail: '清单必须是 JSON 对象' })
    } else if (indexNow) {
      if (indexNow.schemaVersion !== 1 || indexNow.origin !== SITE_ORIGIN) {
        issues.push({
          rule: 'indexnow-manifest-contract',
          file: 'indexnow-manifest.json',
          detail: `需要 schemaVersion=1 且 origin=${SITE_ORIGIN}`,
        })
      }
      const key = typeof indexNow.key === 'string' && KEY_PATTERN.test(indexNow.key) ? indexNow.key : null
      if (key === null) {
        issues.push({
          rule: 'indexnow-key-invalid',
          file: 'indexnow-manifest.json',
          detail: 'key 必须为 32 位小写十六进制',
        })
      }
      const keyLocationOk = key !== null && indexNow.keyLocation === `${SITE_ORIGIN}/${key}.txt`
      if (!keyLocationOk) {
        issues.push({
          rule: 'indexnow-key-location-invalid',
          file: 'indexnow-manifest.json',
          detail: `keyLocation 必须为 ${SITE_ORIGIN}/<key>.txt 且与 key 对应`,
        })
      }
      if (key !== null) {
        const keyFileText = await readOptionalText(join(root, `${key}.txt`))
        if (keyFileText === null) {
          issues.push({ rule: 'indexnow-key-file-missing', file: `${key}.txt`, detail: '缺少 IndexNow 验证密钥文件' })
        } else if (keyFileText.trim() !== key) {
          issues.push({
            rule: 'indexnow-key-file-mismatch',
            file: `${key}.txt`,
            detail: '密钥文件内容 trim 后必须等于 key',
          })
        }
      }

      if (!Array.isArray(indexNow.entries)) {
        issues.push({ rule: 'indexnow-entries-invalid', file: 'indexnow-manifest.json', detail: 'entries 必须是数组' })
      } else {
        counts.indexNowEntries = indexNow.entries.length
        const firstEntryByUrl = new Map()
        const entryUrls = new Set()
        for (const [index, entry] of indexNow.entries.entries()) {
          if (!isPlainObject(entry)) {
            issues.push({
              rule: 'indexnow-entries-invalid',
              file: 'indexnow-manifest.json',
              detail: `entries[${index}] 必须是对象`,
            })
            continue
          }
          const url = entry.url
          if (typeof url !== 'string' || url.length === 0) {
            issues.push({
              rule: 'indexnow-url-invalid',
              file: 'indexnow-manifest.json',
              detail: `entries[${index}].url 必须是非空字符串`,
            })
          } else {
            let parsed
            try {
              parsed = new URL(url)
            } catch {
              parsed = undefined
            }
            if (
              !parsed ||
              parsed.protocol !== 'https:' ||
              parsed.origin !== SITE_ORIGIN ||
              parsed.search !== '' ||
              parsed.hash !== '' ||
              !isValidPublicPath(parsed.pathname) ||
              parsed.href !== url
            ) {
              issues.push({
                rule: 'indexnow-url-invalid',
                file: 'indexnow-manifest.json',
                url,
                detail: `entries[${index}].url 不是本站规范 HTTPS 公开页 URL`,
              })
            }
            if (entryUrls.has(url)) {
              issues.push({
                rule: 'indexnow-duplicate-url',
                file: 'indexnow-manifest.json',
                url,
                detail: `entries[${index}].url 重复`,
              })
            } else {
              entryUrls.add(url)
              firstEntryByUrl.set(url, entry)
            }
          }
          if (!isValidYmd(entry.lastmod)) {
            issues.push({
              rule: 'indexnow-lastmod-invalid',
              file: 'indexnow-manifest.json',
              ...(typeof url === 'string' ? { url } : {}),
              detail: `entries[${index}].lastmod 必须为有效 YYYY-MM-DD：${String(entry.lastmod)}`,
            })
          }
          if (typeof entry.contentDigest !== 'string' || !DIGEST_PATTERN.test(entry.contentDigest)) {
            issues.push({
              rule: 'indexnow-digest-invalid',
              file: 'indexnow-manifest.json',
              ...(typeof url === 'string' ? { url } : {}),
              detail: `entries[${index}].contentDigest 必须为 sha256:<64 位小写十六进制>`,
            })
          }
        }
        for (const url of manifestUrls) {
          if (!entryUrls.has(url)) {
            issues.push({
              rule: 'indexnow-missing-url',
              file: 'indexnow-manifest.json',
              url,
              detail: 'IndexNow entries 缺少清单公开页 URL',
            })
          }
        }
        for (const url of entryUrls) {
          if (!manifestUrls.has(url)) {
            issues.push({
              rule: 'indexnow-unexpected-url',
              file: 'indexnow-manifest.json',
              url,
              detail: 'IndexNow entries 含清单之外的 URL',
            })
          }
        }
        // 每 URL 的 meta pi-content-digest 必须与 entry digest 一致。
        for (const page of pages) {
          const entry = firstEntryByUrl.get(page.canonicalUrl)
          if (!entry || typeof entry.contentDigest !== 'string' || !DIGEST_PATTERN.test(entry.contentDigest)) continue
          const doc = docByRel.get(page.file)
          if (!doc) continue
          const digestMetas = metaInfo(doc.html).digest
          if (digestMetas.length === 0) {
            issues.push({
              rule: 'digest-meta-missing',
              file: page.file,
              url: page.canonicalUrl,
              detail: '缺少 meta name="pi-content-digest"',
            })
            continue
          }
          if (digestMetas.length !== 1) {
            issues.push({
              rule: 'digest-meta-count',
              file: page.file,
              url: page.canonicalUrl,
              detail: `pi-content-digest 必须唯一，发现 ${digestMetas.length} 个`,
            })
          }
          const expected = entry.contentDigest.toLowerCase()
          for (const meta of digestMetas) {
            const actual = (meta.content ?? '').trim().toLowerCase()
            if (actual !== expected) {
              issues.push({
                rule: 'indexnow-digest-mismatch',
                file: page.file,
                url: page.canonicalUrl,
                detail: `meta pi-content-digest=${actual || '(empty)'} 与 IndexNow contentDigest=${expected} 不一致`,
              })
            }
          }
        }
      }
    }
  }

  // 递归 HTML：除公开页与 404/app/admin 外，任何 HTML 都视为未发布/孤立页面。
  const allowedFiles = new Set(['404.html', 'app.html', 'admin/index.html', ...pages.map((page) => page.file)])
  for (const doc of ctx.docs) {
    if (!allowedFiles.has(doc.rel)) {
      issues.push({
        rule: 'unexpected-html',
        file: doc.rel,
        url: `${SITE_ORIGIN}${fileToUrlPath(doc.rel)}`,
        detail: '未在 seo-manifest 发布且不属于允许的私有页面（未发布/孤立页面）',
      })
    }
  }

  // 公开页 HTML 契约。
  for (const page of pages) {
    const doc = docByRel.get(page.file)
    if (!doc) {
      issues.push({
        rule: 'page-html-missing',
        file: page.file,
        url: page.canonicalUrl,
        detail: '清单公开页缺少对应 HTML（根用 index.html，其余用 <path>/index.html）',
      })
      continue
    }
    const html = doc.html
    const metas = metaInfo(html)

    if (hasNoindex(metas.robots)) {
      issues.push({
        rule: 'public-page-noindex',
        file: page.file,
        url: page.canonicalUrl,
        detail: '公开页 meta robots 含 noindex/none，漏入发布',
      })
    } else {
      counts.indexablePages += 1
    }

    const title = titleInfo(html)
    if (title.count !== 1) {
      issues.push({
        rule: 'title-count',
        file: page.file,
        url: page.canonicalUrl,
        detail: `<title> 必须唯一，发现 ${title.count} 个`,
      })
    } else if (title.text.length === 0) {
      issues.push({ rule: 'title-empty', file: page.file, url: page.canonicalUrl, detail: '<title> 不能为空' })
    }

    if (metas.description.length !== 1) {
      issues.push({
        rule: 'description-count',
        file: page.file,
        url: page.canonicalUrl,
        detail: `meta name="description" 必须唯一，发现 ${metas.description.length} 个`,
      })
    } else if ((metas.description[0].content ?? '').trim().length === 0) {
      issues.push({
        rule: 'description-empty',
        file: page.file,
        url: page.canonicalUrl,
        detail: 'meta name="description" 不能为空',
      })
    }

    const canonicals = canonicalHrefs(html)
    if (canonicals.length !== 1) {
      issues.push({
        rule: 'canonical-count',
        file: page.file,
        url: page.canonicalUrl,
        detail: `canonical 必须唯一，发现 ${canonicals.length} 个`,
      })
    } else {
      let resolved
      try {
        resolved = new URL(canonicals[0].trim(), page.canonicalUrl).href
      } catch {
        resolved = undefined
      }
      if (resolved !== page.canonicalUrl) {
        issues.push({
          rule: 'canonical-mismatch',
          file: page.file,
          url: page.canonicalUrl,
          detail: `canonical=${canonicals[0] || '(empty)'} 不是自指 ${page.canonicalUrl}`,
        })
      }
    }

    if (hasPreviewBanner(html)) {
      issues.push({
        rule: 'release-contains-preview-banner',
        file: page.file,
        url: page.canonicalUrl,
        detail: '正式公开页含预览横幅/预览提示',
      })
    }

    const app = findElement(html, 'div', (attrs) => (attrs.id ?? '').trim() === 'app')
    const isHome = page.canonicalPath === '/'
    if (isHome) {
      if (!app) {
        issues.push({
          rule: 'home-ssr-missing',
          file: page.file,
          url: page.canonicalUrl,
          detail: '首页缺少 SSR #app 容器',
        })
      } else {
        if ((app.attrs['data-ssr-rendered'] ?? '') !== 'home') {
          issues.push({
            rule: 'home-ssr-marker-missing',
            file: page.file,
            url: page.canonicalUrl,
            detail: '首页 #app 必须带 data-ssr-rendered="home"',
          })
        }
        if (visibleText(app.inner).length === 0) {
          issues.push({
            rule: 'home-ssr-empty',
            file: page.file,
            url: page.canonicalUrl,
            detail: '首页 #app 是空壳，缺少 SSR 正文',
          })
        }
        if (h1Texts(app.inner).length === 0) {
          issues.push({
            rule: 'home-h1-missing',
            file: page.file,
            url: page.canonicalUrl,
            detail: '首页 #app 内缺少非空真实 h1',
          })
        }
      }
    } else {
      // 静态内容页：不依赖 JS 就有正文 h1 与 canonical；若存在 #app 则必须非空且含 h1。
      if (app) {
        if (visibleText(app.inner).length === 0) {
          issues.push({
            rule: 'ssr-empty',
            file: page.file,
            url: page.canonicalUrl,
            detail: '#app 是空壳，缺少 SSR 正文',
          })
        }
        if (h1Texts(app.inner).length === 0) {
          issues.push({
            rule: 'h1-missing',
            file: page.file,
            url: page.canonicalUrl,
            detail: '#app 内缺少非空真实 h1',
          })
        }
      } else if (h1Texts(bodyContent(html)).length === 0) {
        issues.push({
          rule: 'h1-missing',
          file: page.file,
          url: page.canonicalUrl,
          detail: '静态内容页缺少非空真实 h1（不依赖 JS 的正文）',
        })
      }

      const disallowedScripts = readHtmlScripts(html).filter((script) => !script.isJsonLd)
      const scriptCount = disallowedScripts.length
      if (scriptCount !== 0) {
        issues.push({
          rule: 'static-page-script',
          file: page.file,
          url: page.canonicalUrl,
          detail: `静态内容页 scriptCount=${scriptCount}，必须为 0`,
        })
      }
      if (
        disallowedScripts.some((script) => /\bfetch\s*\(|XMLHttpRequest/u.test(script.body)) ||
        disallowedScripts.some((script) => /\bfetch\s*\(|XMLHttpRequest/u.test(script.tag))
      ) {
        issues.push({
          rule: 'static-page-script-fetch',
          file: page.file,
          url: page.canonicalUrl,
          detail: '静态内容页脚本包含 fetch/XMLHttpRequest',
        })
      }
      if (html.includes('/api/v1/interpretations')) {
        issues.push({
          rule: 'static-page-ai-endpoint',
          file: page.file,
          url: page.canonicalUrl,
          detail: '静态内容页出现 /api/v1/interpretations',
        })
      }
    }
  }

  // 404 / app / admin 私有页面。
  checkPrivatePages(ctx)

  // 出站本地链接目标检查（所有实际 HTML 文档）。
  for (const doc of ctx.docs) {
    await auditDocumentLinks(ctx, doc, `${SITE_ORIGIN}${fileToUrlPath(doc.rel)}`, publicPaths)
  }

  // 从首页出发的公开页可达图：所有非首页公开页必须被至少一条站内公开链接发现。
  const hrefPathByPage = new Map()
  for (const page of pages) {
    const doc = docByRel.get(page.file)
    const targets = new Set()
    if (doc) {
      for (const ref of extractLocalReferences(doc.html)) {
        if (!ref.isAnchor) continue
        const target = resolveLocalTarget(ref.value, page.canonicalUrl)
        if (target === null || target.invalid) continue
        if (publicPaths.has(target.pathname)) targets.add(target.pathname)
      }
    }
    hrefPathByPage.set(page.canonicalPath, targets)
  }
  const reachable = new Set()
  if (home) {
    const queue = [home.canonicalPath]
    reachable.add(home.canonicalPath)
    while (queue.length > 0) {
      const current = queue.shift()
      for (const next of hrefPathByPage.get(current) ?? []) {
        if (!reachable.has(next)) {
          reachable.add(next)
          queue.push(next)
        }
      }
    }
  }
  for (const page of pages) {
    if (!reachable.has(page.canonicalPath)) {
      issues.push({
        rule: 'orphan-public-page',
        file: page.file,
        url: page.canonicalUrl,
        detail: '无法从首页经站内公开链接到达（孤立页）',
      })
    }
  }
}

async function auditPreview(ctx) {
  const { root, issues, counts, docByRel } = ctx

  for (const name of PREVIEW_FORBIDDEN_MANIFESTS) {
    if (await isFile(join(root, name))) {
      issues.push({
        rule: 'preview-manifest-present',
        file: name,
        detail: '预览目录不得包含发布清单（预览不是发布产物）',
      })
    }
  }

  const publicDocs = ctx.docs.filter((doc) => !PRIVATE_FILE_SET.has(doc.rel))
  const homeDoc = docByRel.get('index.html')
  counts.pages = publicDocs.length
  counts.staticPages = publicDocs.filter((doc) => doc.rel !== 'index.html').length
  if (!homeDoc) {
    issues.push({ rule: 'preview-home-missing', file: 'index.html', detail: '预览必须包含根 index.html' })
  }

  for (const doc of publicDocs) {
    const html = doc.html
    const metas = metaInfo(html)
    const tokens = robotTokens(metas.robots)
    const missingNoindex = !tokens.has('noindex') && !tokens.has('none')
    if (missingNoindex) {
      counts.indexablePages += 1
      issues.push({
        rule: 'preview-noindex-missing',
        file: doc.rel,
        detail: '预览公开页必须带 noindex',
      })
    }
    const missingTokens = ['noindex', 'nofollow', 'noarchive'].filter((token) => !tokens.has(token))
    if (missingTokens.length > 0) {
      issues.push({
        rule: 'preview-robots-incomplete',
        file: doc.rel,
        detail: `预览公开页 robots 缺少 ${missingTokens.join(', ')}`,
      })
    }
    if (tokens.has('index') || tokens.has('all')) {
      issues.push({
        rule: 'preview-robots-conflict',
        file: doc.rel,
        detail: '预览公开页 robots 含允许索引的 token',
      })
    }
    if (!hasPreviewBanner(html)) {
      issues.push({
        rule: 'preview-banner-missing',
        file: doc.rel,
        detail: '预览公开页缺少可见预览提示',
      })
    }

    if (doc.rel !== 'index.html') {
      const disallowedScripts = readHtmlScripts(html).filter((script) => !script.isJsonLd)
      const scriptCount = disallowedScripts.length
      if (scriptCount !== 0) {
        issues.push({
          rule: 'static-page-script',
          file: doc.rel,
          detail: `预览静态内容页 scriptCount=${scriptCount}，必须为 0`,
        })
      }
      if (
        disallowedScripts.some((script) => /\bfetch\s*\(|XMLHttpRequest/u.test(script.body)) ||
        disallowedScripts.some((script) => /\bfetch\s*\(|XMLHttpRequest/u.test(script.tag))
      ) {
        issues.push({
          rule: 'static-page-script-fetch',
          file: doc.rel,
          detail: '预览静态内容页脚本包含 fetch/XMLHttpRequest',
        })
      }
      if (html.includes('/api/v1/interpretations')) {
        issues.push({
          rule: 'static-page-ai-endpoint',
          file: doc.rel,
          detail: '预览静态内容页出现 /api/v1/interpretations',
        })
      }
    }
  }

  // 同样检查私有 app.html / 404.html：存在且 noindex；admin 若存在也必须 noindex。
  checkPrivatePages(ctx)

  const publicPaths = new Set(publicDocs.map((doc) => fileToUrlPath(doc.rel)))
  for (const doc of ctx.docs) {
    await auditDocumentLinks(ctx, doc, `${PREVIEW_ORIGIN}${fileToUrlPath(doc.rel)}`, publicPaths)
  }
}

/**
 * 审计公开站点产物。
 * @param {{root?: string, mode?: 'release' | 'preview'}} [options]
 * @returns {Promise<{ok: boolean, mode: 'release' | 'preview', counts: {pages: number, staticPages: number, indexablePages: number, links: number, indexNowEntries: number}, issues: Array<{rule: string, file?: string, url?: string, detail: string}>}>}
 */
export async function auditPublicSite({ root, mode = 'release' } = {}) {
  if (mode !== 'release' && mode !== 'preview') {
    throw new Error(`未知审计模式：${mode}（仅支持 release / preview）`)
  }
  const distRoot = resolve(root ?? (mode === 'preview' ? 'dist-preview' : 'dist'))
  const issues = []
  const ctx = makeContext(distRoot, mode, issues)

  let rootDetails
  try {
    rootDetails = await stat(distRoot)
  } catch {
    rootDetails = null
  }
  if (!rootDetails || !rootDetails.isDirectory()) {
    issues.push({ rule: 'root-missing', file: distRoot, detail: '审计根目录不存在或不是目录' })
    return { ok: false, mode, counts: ctx.counts, issues }
  }

  ctx.docs = await loadHtmlDocuments(distRoot)
  ctx.docByRel = new Map(ctx.docs.map((doc) => [doc.rel, doc]))

  if (mode === 'preview') {
    await auditPreview(ctx)
  } else {
    await auditRelease(ctx)
  }
  return { ok: issues.length === 0, mode, counts: ctx.counts, issues }
}

function parseCliArgs(argv) {
  const options = { preview: false, root: null }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--preview') {
      options.preview = true
    } else if (arg === '--root') {
      const value = argv[index + 1]
      if (typeof value !== 'string' || value.length === 0 || value.startsWith('--')) {
        throw new Error('--root 需要一个目录参数')
      }
      options.root = value
      index += 1
    } else if (arg.startsWith('--root=')) {
      const value = arg.slice('--root='.length)
      if (value.length === 0) throw new Error('--root 需要一个目录参数')
      options.root = value
    } else {
      throw new Error('未知参数；仅支持 --preview、--root <dir>')
    }
  }
  return options
}

async function main() {
  try {
    const options = parseCliArgs(process.argv.slice(2))
    const result = await auditPublicSite({
      ...(options.root ? { root: resolve(options.root) } : {}),
      mode: options.preview ? 'preview' : 'release',
    })
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
    process.exitCode = result.ok ? 0 : 1
  } catch (error) {
    process.stdout.write(
      `${JSON.stringify(
        {
          ok: false,
          error: {
            code: 'USAGE',
            message: error instanceof Error ? error.message : String(error),
          },
        },
        null,
        2,
      )}\n`,
    )
    process.exitCode = 1
  }
}

function isDirectRun() {
  const entry = process.argv[1]
  if (!entry) return false
  try {
    const self = fileURLToPath(import.meta.url)
    const target = resolve(entry)
    return process.platform === 'win32' ? self.toLowerCase() === target.toLowerCase() : self === target
  } catch {
    return false
  }
}

if (isDirectRun()) {
  await main()
}
