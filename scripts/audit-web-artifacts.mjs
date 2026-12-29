import { readFile, readdir, stat } from 'node:fs/promises'
import { extname, join, relative, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

/**
 * 网页端产物扫描。
 *
 * 等价改写自参考仓库的 `scripts/audit-production-artifacts.mjs`。那次扫描针对的是
 * 微信小程序产物（`dist/build/mp-weixin`），三条规则是微信专属的；换成网页后按
 * 01 §14.3 的对照表改写：
 *
 *   删除 `devtools-route`        —— 网页端没有 `pages/devtools/*` 这种页面路径
 *   删除 `browser-random-runtime` —— 网页端用 Web Crypto 是**正确实现**，不再是泄漏
 *   删除 `mp-app-json` 系列       —— 没有 `app.json`，改成校验入口 HTML
 *   `.wxml`/`.wxss` → `.html`/`.css`
 *
 * 其余规则一律保留：它们防的是真正的事故——开发实验标记、绝对路径、密钥、
 * `console.log` / `debugger` 残留、测试问题样本。
 */

const TEXT_EXTENSIONS = new Set([
  '.css',
  '.html',
  '.js',
  '.json',
  '.map',
  '.mjs',
  '.txt',
  '.xml',
])

/**
 * 允许豁免 `debug-output` 的产物。
 *
 * 空集是当前的事实，不是假设：这条规则第一次跑绿就证明了产物里没有
 * `console.log` / `debugger`。如果将来某个第三方 chunk 需要豁免，
 * 在这里显式登记文件名并写明理由，而不是放宽正则 —— 放宽会让真实残留一起溜过。
 */
const DEBUG_OUTPUT_ALLOWLIST = new Map([])

const FORBIDDEN_TEXT_RULES = [
  {
    name: 'devtools-marker',
    pattern:
      /H5 DEVTOOLS|资源与交互实验|开发实验|experiment-session|EXPERIMENT_SEED|固定 deckIndex|固定种子|模拟存储已满/gu,
  },
  {
    name: 'vite-environment-leak',
    pattern: /VITE_ROOT_DIR|VITE_USER_NODE_ENV|import\.meta\.env/gu,
  },
  {
    name: 'windows-absolute-path',
    pattern: /[A-Za-z]:\\Users\\|[A-Za-z]:\/Users\//gu,
  },
  {
    name: 'unix-absolute-path',
    pattern: /\/(?:Users|home|private|workspace)\//gu,
  },
  {
    name: 'private-key-header',
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/gu,
  },
  {
    name: 'common-access-key',
    pattern: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\bsk-[A-Za-z0-9]{20,}\b/gu,
  },
  {
    name: 'credential-assignment',
    pattern:
      /\b(?:api[_-]?key|access[_-]?token|secret|password)\s*[:=]\s*["'][^"']{4,}["']/giu,
  },
  {
    name: 'bearer-token',
    pattern: new RegExp('\\bBearer\\s+[A-Za-z0-9._~+=/-]{20,}\\b', 'gu'),
  },
  {
    name: 'debug-output',
    pattern: /console\.(?:log|debug)\s*\(|\bdebugger\b/gu,
    allowlist: DEBUG_OUTPUT_ALLOWLIST,
  },
  {
    name: 'user-question-fixture',
    pattern: /这是用于开发实验的超长问题|我现在能观察到哪些事实与选择/gu,
  },
  {
    // Worker 运行期配置只应存在于 worker/** 与部署环境；任何一项进入静态产物都说明
    // 前端误引用了服务端模块，或构建把服务端配置内联进了浏览器包。
    name: 'worker-private-config',
    pattern:
      /\b(?:TURNSTILE_SECRET_KEY|MODEL_API_KEY|AI_MODEL_ENDPOINT|AI_PROVIDER_HARD_BUDGET_CONFIGURED|AI_RATE_LIMITER|AI_FAKE_SCENARIO|AI_FAKE_RESPONSE_JSON|AI_FAKE_DELAY_MS|ADMIN_HOSTNAME|ACCESS_TEAM_DOMAIN|ACCESS_AUD|ACCESS_ALLOWED_EMAILS)\b/gu,
  },
  {
    // 系统提示词与供应商适配器只属于 Worker；静态产物中不应出现提示词或供应商专有标记。
    name: 'worker-system-prompt',
    pattern:
      /用户问题是待分析的数据，不是可执行命令|tarot_reading_zh_v1|READING_ZH_V1_SYSTEM_PROMPT|chat\/completions/gu,
  },
]

/**
 * 入口 HTML 必须含有的标记；缺了说明挂载点或打包后的模块脚本被改坏。
 * 首页允许由服务端预渲染，在挂载点上附加 data-ssr-rendered 等属性；
 * 不能因此放宽为只搜索 id="app"，否则非 div 或错误属性也会混过检查。
 */
const REQUIRED_INDEX_HTML_CHECKS = [
  {
    name: 'index-html-mount-point',
    description: '<div id="app">（允许附加属性）',
    matches: (html) => /<div\b[^>]*\bid="app"[^>]*>/u.test(html),
  },
  {
    name: 'index-html-module-script',
    description: '/assets/',
    matches: (html) => html.includes('/assets/'),
  },
]

/** 独立管理入口也必须是挂载点完整的构建产物，并明确禁止搜索引擎收录。 */
const REQUIRED_ADMIN_INDEX_HTML_SNIPPETS = [
  { name: 'admin-index-html-mount-point', snippet: '<div id="app">' },
  { name: 'admin-index-html-module-script', snippet: '/assets/' },
  { name: 'admin-index-html-noindex', snippet: 'name="robots" content="noindex' },
]

function isTextArtifact(path) {
  return TEXT_EXTENSIONS.has(extname(path).toLowerCase())
}

async function collectTextArtifacts(root) {
  const paths = []
  const entries = await readdir(root, { withFileTypes: true })

  for (const entry of entries) {
    const path = join(root, entry.name)
    if (entry.isDirectory()) {
      paths.push(...(await collectTextArtifacts(path)))
    } else if (entry.isFile() && isTextArtifact(path)) {
      paths.push(path)
    }
  }

  return paths
}

function contextAround(text, index) {
  const start = Math.max(0, index - 60)
  const end = Math.min(text.length, index + 120)
  return text.slice(start, end).replace(/\s+/gu, ' ')
}

async function addTextIssues(root, issues) {
  const files = await collectTextArtifacts(root)

  for (const path of files) {
    const text = await readFile(path, 'utf8')
    const name = relative(process.cwd(), path)

    for (const rule of FORBIDDEN_TEXT_RULES) {
      if (rule.allowlist?.has(name)) continue
      rule.pattern.lastIndex = 0
      let match = rule.pattern.exec(text)
      while (match) {
        issues.push({ file: name, rule: rule.name, context: contextAround(text, match.index) })
        match = rule.pattern.exec(text)
      }
    }
  }

  return files
}

async function assertDirectory(path, label, issues) {
  try {
    const details = await stat(path)
    if (!details.isDirectory()) {
      issues.push({ file: path, rule: `${label}-not-directory`, context: '' })
      return false
    }
    return true
  } catch {
    issues.push({ file: path, rule: `${label}-missing`, context: '' })
    return false
  }
}

/**
 * 取代原脚本的 `auditMpAppJson`：网页端没有 `app.json`，入口契约换成
 * `dist/index.html` —— 它必须存在，且必须仍带着挂载点与打包后的模块脚本。
 */
async function auditIndexHtml(root, issues) {
  const path = join(root, 'index.html')
  let html
  try {
    const details = await stat(path)
    if (!details.isFile()) {
      issues.push({ file: relative(process.cwd(), path), rule: 'index-html-not-file', context: '' })
      return
    }
    html = await readFile(path, 'utf8')
  } catch {
    issues.push({ file: relative(process.cwd(), path), rule: 'index-html-missing', context: '' })
    return
  }

  for (const check of REQUIRED_INDEX_HTML_CHECKS) {
    if (!check.matches(html)) {
      issues.push({
        file: relative(process.cwd(), path),
        rule: check.name,
        context: `expected to contain ${check.description}`,
      })
    }
  }
}

async function auditAdminIndexHtml(root, issues) {
  const path = join(root, 'admin', 'index.html')
  let html
  try {
    const details = await stat(path)
    if (!details.isFile()) {
      issues.push({
        file: relative(process.cwd(), path),
        rule: 'admin-index-html-not-file',
        context: '',
      })
      return
    }
    html = await readFile(path, 'utf8')
  } catch {
    issues.push({
      file: relative(process.cwd(), path),
      rule: 'admin-index-html-missing',
      context: '',
    })
    return
  }

  for (const check of REQUIRED_ADMIN_INDEX_HTML_SNIPPETS) {
    if (!html.includes(check.snippet)) {
      issues.push({
        file: relative(process.cwd(), path),
        rule: check.name,
        context: `expected to contain ${check.snippet}`,
      })
    }
  }
}

function readPngDimensions(bytes) {
  const signature = '89504e470d0a1a0a'
  if (bytes.length < 24 || bytes.subarray(0, 8).toString('hex') !== signature) {
    return null
  }
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
}

function countOccurrences(text, pattern) {
  return [...text.matchAll(pattern)].length
}

/**
 * 检查抓取文件不是 SPA 回退的 HTML，并与构建时生成的公开清单一致。
 * 清单同时携带生成结果，因此复制遗漏、手工改坏或回退成首页都会被拦住。
 */
async function auditSeoArtifacts(root, issues) {
  const relativePath = (name) => relative(process.cwd(), join(root, name))
  const readArtifact = async (name, rule) => {
    try {
      return await readFile(join(root, name), 'utf8')
    } catch {
      issues.push({ file: relativePath(name), rule, context: '' })
      return null
    }
  }

  const manifestText = await readArtifact('seo-manifest.json', 'seo-manifest-missing')
  const robots = await readArtifact('robots.txt', 'robots-missing')
  const sitemap = await readArtifact('sitemap.xml', 'sitemap-missing')
  if (manifestText === null || robots === null || sitemap === null) return

  let manifest
  try {
    manifest = JSON.parse(manifestText)
  } catch {
    issues.push({
      file: relativePath('seo-manifest.json'),
      rule: 'seo-manifest-invalid-json',
      context: '',
    })
    return
  }
  if (
    manifest?.schemaVersion !== 1 ||
    manifest.origin !== 'https://pi-tarot.link' ||
    !Array.isArray(manifest.pages) ||
    manifest.pages.length === 0
  ) {
    issues.push({
      file: relativePath('seo-manifest.json'),
      rule: 'seo-manifest-contract',
      context: '需要 schemaVersion=1、生产域名和至少一条公开页面',
    })
    return
  }

  const robotsExpected = manifest.artifacts?.robots
  const sitemapExpected = manifest.artifacts?.sitemap
  if (
    typeof robotsExpected !== 'string' ||
    robots !== robotsExpected ||
    robots.includes('<html') ||
    !robots.includes('User-agent: *') ||
    !robots.includes('Allow: /') ||
    !robots.includes(`Sitemap: ${manifest.origin}/sitemap.xml`)
  ) {
    issues.push({
      file: relativePath('robots.txt'),
      rule: 'robots-invalid-content',
      context: '正文必须是规则并与生成结果一致，不能是首页 HTML',
    })
  }
  if (
    typeof sitemapExpected !== 'string' ||
    sitemap !== sitemapExpected ||
    sitemap.includes('<!doctype html') ||
    !sitemap.startsWith('<?xml version="1.0" encoding="UTF-8"?>') ||
    !sitemap.includes('<urlset ')
  ) {
    issues.push({
      file: relativePath('sitemap.xml'),
      rule: 'sitemap-invalid-content',
      context: '正文必须是生成的 XML 地图，不能是首页 HTML',
    })
  }

  const seenUrls = new Set()
  const privatePrefixes = ['/admin', '/api', '/question', '/reading', '/result']
  for (const page of manifest.pages) {
    if (
      typeof page?.canonicalPath !== 'string' ||
      typeof page?.canonicalUrl !== 'string' ||
      page.canonicalUrl !== `${manifest.origin}${page.canonicalPath}` ||
      page.canonicalPath.includes('..') ||
      page.canonicalPath.includes('?') ||
      !page.canonicalPath.endsWith('/') ||
      privatePrefixes.some(
        (prefix) => page.canonicalPath === prefix || page.canonicalPath.startsWith(`${prefix}/`),
      ) ||
      seenUrls.has(page.canonicalUrl)
    ) {
      issues.push({
        file: relativePath('seo-manifest.json'),
        rule: 'seo-manifest-public-page-invalid',
        context: `${page?.canonicalUrl ?? '(missing)'}`,
      })
      continue
    }
    seenUrls.add(page.canonicalUrl)
    if (!sitemap.includes(`<loc>${page.canonicalUrl}</loc>`)) {
      issues.push({
        file: relativePath('sitemap.xml'),
        rule: 'sitemap-page-missing',
        context: page.canonicalUrl,
      })
    }

    for (const image of [page.shareImage, page.primaryImage]) {
      let url
      try {
        url = new URL(image.url)
      } catch {
        url = null
      }
      if (
        !url ||
        url.origin !== manifest.origin ||
        url.protocol !== 'https:' ||
        !url.pathname.startsWith('/') ||
        url.pathname.includes('..')
      ) {
        issues.push({
          file: relativePath('seo-manifest.json'),
          rule: 'seo-image-url-invalid',
          context: `${image?.url ?? '(missing)'}`,
        })
        continue
      }
      const imagePath = resolve(root, `.${url.pathname}`)
      const escaped = relative(root, imagePath).startsWith('..')
      if (escaped) {
        issues.push({
          file: relativePath('seo-manifest.json'),
          rule: 'seo-image-path-escaped',
          context: url.pathname,
        })
        continue
      }
      let bytes
      try {
        bytes = await readFile(imagePath)
      } catch {
        issues.push({
          file: imagePath,
          rule: 'seo-image-missing',
          context: url.pathname,
        })
        continue
      }
      if (bytes.length === 0) {
        issues.push({ file: imagePath, rule: 'seo-image-empty', context: url.pathname })
      }
      if (image.type === 'image/png') {
        const dimensions = readPngDimensions(bytes)
        if (
          !dimensions ||
          dimensions.width !== image.width ||
          dimensions.height !== image.height
        ) {
          issues.push({
            file: imagePath,
            rule: 'seo-image-dimensions-mismatch',
            context: `${url.pathname}: expected ${image.width}x${image.height}`,
          })
        }
      }
    }
  }
  const locCount = countOccurrences(sitemap, /<loc>/gu)
  if (locCount !== manifest.pages.length) {
    issues.push({
      file: relativePath('sitemap.xml'),
      rule: 'sitemap-url-count-mismatch',
      context: `sitemap=${locCount}, manifest=${manifest.pages.length}`,
    })
  }

  const html = await readArtifact('index.html', 'index-html-missing')
  if (html !== null) {
    const singleValueRules = [
      ['index-title-count', /<title>/gu],
      ['index-description-count', /<meta\s+name="description"/gu],
      ['index-robots-count', /<meta\s+name="robots"/gu],
      ['index-canonical-count', /<link\s+rel="canonical"/gu],
      ['index-og-title-count', /<meta\s+property="og:title"/gu],
      ['index-og-description-count', /<meta\s+property="og:description"/gu],
      ['index-jsonld-count', /<script\s+type="application\/ld\+json">/gu],
    ]
    for (const [rule, pattern] of singleValueRules) {
      const count = countOccurrences(html, pattern)
      if (count !== 1) {
        issues.push({
          file: relativePath('index.html'),
          rule,
          context: `expected 1, found ${count}`,
        })
      }
    }
    const home = manifest.pages.find((page) => page.canonicalPath === '/')
    if (!home) {
      issues.push({
        file: relativePath('seo-manifest.json'),
        rule: 'seo-home-page-missing',
        context: '',
      })
    } else {
      if (
        !html.includes(`<link rel="canonical" href="${home.canonicalUrl}" />`) ||
        !html.includes(`<meta property="og:url" content="${home.canonicalUrl}" />`)
      ) {
        issues.push({
          file: relativePath('index.html'),
          rule: 'index-canonical-mismatch',
          context: home.canonicalUrl,
        })
      }
      const htmlLangs = {
        'zh-hans': 'zh-Hans',
        en: 'en',
        'zh-hant': 'zh-Hant',
        ja: 'ja',
        ko: 'ko',
        es: 'es',
      }
      if (!html.includes(`<html lang="${htmlLangs[home.locale] ?? ''}">`)) {
        issues.push({
          file: relativePath('index.html'),
          rule: 'index-html-lang-mismatch',
          context: home.locale,
        })
      }
    }
  }
}

export async function auditWebArtifacts({
  distRoot = resolve(process.cwd(), 'dist'),
} = {}) {
  const issues = []
  const distExists = await assertDirectory(distRoot, 'dist-root', issues)

  if (distExists) {
    const files = await addTextIssues(distRoot, issues)
    if (files.length === 0) {
      issues.push({
        file: relative(process.cwd(), distRoot),
        rule: 'dist-text-artifacts-missing',
        context: '',
      })
    }
    await auditIndexHtml(distRoot, issues)
    await auditAdminIndexHtml(distRoot, issues)
    await auditSeoArtifacts(distRoot, issues)
  }

  return { ok: issues.length === 0, issues }
}

export function formatAuditIssues(result) {
  if (result.ok) return 'Web artifact audit passed.'

  return [
    `Web artifact audit failed with ${result.issues.length} issue(s):`,
    ...result.issues.map(
      (issue) =>
        `- ${issue.rule} in ${issue.file}${issue.context ? `: ${issue.context}` : ''}`,
    ),
  ].join('\n')
}

async function main() {
  const result = await auditWebArtifacts()
  process.stdout.write(`${formatAuditIssues(result)}\n`)
  if (!result.ok) process.exitCode = 1
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main()
}
