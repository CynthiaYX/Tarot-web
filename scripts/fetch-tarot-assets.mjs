import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'
import {
  COMMONS_CATEGORY,
  COMMONS_FILE_PREFIX,
  COMMONS_SOURCE_PAGE,
  expectedImageKeys,
  parseCommonsTitle,
  readContentVersion,
  stripHtml,
} from './tarot-asset-map.mjs'

/**
 * 从 Wikimedia Commons 拉取 78 张 RWS 1910 扫描原图。
 *
 * 三条硬规则（比"能下就行"更重要）：
 *   1. **幂等 + 续传**：本地已有且 sha1 与 Commons 记录一致就跳过；中断后重跑不会重复下载。
 *   2. **缺项即失败**：78 个 imageKey 少一个、多一个、对不上牌库，都非零退出，
 *      绝不留下"看起来成功"的半套素材。
 *   3. **许可必须落盘**：`provenance.json` 记录标题、原图 URL、尺寸、字节数、Commons
 *      sha1、许可名与 credit。牌面属于公有领域这件事，必须是仓库里可复核的事实，
 *      而不是"我记得查过"。
 *
 * 用法：
 *   node scripts/fetch-tarot-assets.mjs            # 增量下载
 *   node scripts/fetch-tarot-assets.mjs --force    # 全部重下
 */

const USER_AGENT =
  'TarotWebAssetBot/0.1 (https://github.com/; local build script for a static site)'
const API_ENDPOINT = 'https://commons.wikimedia.org/w/api.php'
const CONCURRENCY = 4
const MAX_ATTEMPTS = 4

const force = process.argv.includes('--force')

function log(message) {
  process.stdout.write(`${message}\n`)
}

function sha1Hex(bytes) {
  return createHash('sha1').update(bytes).digest('hex')
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function fetchWithRetry(url, { asJson = false } = {}) {
  let lastError
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT, 'Accept-Encoding': 'identity' },
      })
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} ${response.statusText}`)
      }
      const buffer = new Uint8Array(await response.arrayBuffer())
      return asJson ? JSON.parse(new TextDecoder().decode(buffer)) : buffer
    } catch (error) {
      lastError = error
      if (attempt === MAX_ATTEMPTS) break
      const backoff = 500 * 2 ** (attempt - 1)
      log(`  重试 ${attempt}/${MAX_ATTEMPTS - 1}（${backoff}ms）：${error.message}`)
      await sleep(backoff)
    }
  }
  throw lastError
}

/** 分类成员只用来核对"Commons 上确实还是这 78 个文件"，真正的元数据走 imageinfo。 */
async function listCategoryFiles() {
  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    formatversion: '2',
    list: 'categorymembers',
    cmtitle: COMMONS_CATEGORY,
    cmtype: 'file',
    cmlimit: '500',
  })
  const data = await fetchWithRetry(`${API_ENDPOINT}?${params}`, { asJson: true })
  const members = data?.query?.categorymembers
  if (!Array.isArray(members)) {
    throw new Error('categorymembers 返回结构异常')
  }
  return members.map((member) => member.title)
}

async function fetchImageInfo(titles) {
  const rows = []
  // 一次最多 50 个标题，78 张分两批，避免 URL 过长。
  for (let index = 0; index < titles.length; index += 50) {
    const batch = titles.slice(index, index + 50)
    const params = new URLSearchParams({
      action: 'query',
      format: 'json',
      formatversion: '2',
      titles: batch.join('|'),
      prop: 'imageinfo',
      iiprop: 'url|size|mime|sha1|extmetadata',
    })
    const data = await fetchWithRetry(`${API_ENDPOINT}?${params}`, { asJson: true })
    const pages = data?.query?.pages
    if (!Array.isArray(pages)) {
      throw new Error('imageinfo 返回结构异常')
    }
    for (const page of pages) {
      const info = page?.imageinfo?.[0]
      if (!info) {
        throw new Error(`缺少 imageinfo：${page?.title ?? '(未知标题)'}`)
      }
      rows.push({
        title: page.title,
        url: info.url,
        width: info.width,
        height: info.height,
        mime: info.mime,
        byteSize: info.size,
        sha1: info.sha1,
        license: stripHtml(info.extmetadata?.LicenseShortName?.value),
        usageTerms: stripHtml(info.extmetadata?.UsageTerms?.value),
        artist: stripHtml(info.extmetadata?.Artist?.value),
        credit: stripHtml(info.extmetadata?.Credit?.value),
        descriptionUrl: info.descriptionurl,
      })
    }
  }
  return rows
}

function assignImageKeys(rows) {
  // 分类里混着大量与 RWS 1910 扫描无关的图（其它牌组、示意图、衍生作品）。
  // 它们不是错误，只是不该被这套素材收录 —— 先按命名前缀圈定候选集，
  // 圈定之后再有解析不了的文件才说明命名规则变了，那时必须报错。
  const candidates = rows.filter((row) => row.title.startsWith(COMMONS_FILE_PREFIX))
  const byKey = new Map()
  const unmatched = []

  for (const row of candidates) {
    const parsed = parseCommonsTitle(row.title)
    if (!parsed) {
      unmatched.push(row.title)
      continue
    }
    if (byKey.has(parsed.imageKey)) {
      throw new Error(`同一 imageKey 命中两个文件：${parsed.imageKey}`)
    }
    byKey.set(parsed.imageKey, { ...row, ...parsed })
  }

  const expected = expectedImageKeys()
  const missing = expected.filter((key) => !byKey.has(key))
  const extra = [...byKey.keys()].filter((key) => !expected.includes(key))

  if (unmatched.length || missing.length || extra.length) {
    const lines = ['牌面清单与牌库不一致，已中止：']
    if (missing.length) lines.push(`  缺 ${missing.length} 张：${missing.join(', ')}`)
    if (extra.length) lines.push(`  多 ${extra.length} 张：${extra.join(', ')}`)
    if (unmatched.length) lines.push(`  无法解析 ${unmatched.length} 个标题：${unmatched.join(', ')}`)
    throw new Error(lines.join('\n'))
  }

  // 按牌库顺序返回，后续产物（清单、总览）因此天然有序。
  return expected.map((imageKey) => byKey.get(imageKey))
}

async function downloadAll(entries, sourceDir) {
  const results = []
  const queue = [...entries]

  async function worker() {
    while (queue.length) {
      const entry = queue.shift()
      if (!entry) return
      const fileName = `${entry.imageKey.replaceAll('/', '__')}.png`
      const filePath = join(sourceDir, fileName)
      const relativePath = fileName

      if (!force) {
        try {
          const existing = new Uint8Array(await readFile(filePath))
          if (sha1Hex(existing) === entry.sha1) {
            log(`  跳过（已存在且 sha1 一致）${entry.imageKey}`)
            results.push({ ...entry, fileName: relativePath, skipped: true })
            continue
          }
          log(`  重新下载（sha1 不符）${entry.imageKey}`)
        } catch {
          // 文件不存在，正常下载。
        }
      }

      const bytes = await fetchWithRetry(entry.url)
      const actualSha1 = sha1Hex(bytes)
      if (actualSha1 !== entry.sha1) {
        throw new Error(
          `${entry.imageKey} sha1 不符：期望 ${entry.sha1}，实际 ${actualSha1}`,
        )
      }
      await writeFile(filePath, bytes)
      log(`  下载 ${entry.imageKey}（${bytes.length} B）`)
      results.push({ ...entry, fileName: relativePath, skipped: false })
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()))

  // 并发完成顺序不确定；按牌库顺序重排，产物与日志才可复现。
  const byKey = new Map(results.map((entry) => [entry.imageKey, entry]))
  return entries.map((entry) => byKey.get(entry.imageKey))
}

async function main() {
  const root = process.cwd()
  const contentVersion = await readContentVersion(root)
  const sourceDir = join(root, 'output', 'tarot-sources', contentVersion)
  const provenancePath = join(root, 'output', 'tarot-sources', 'provenance.json')

  log(`内容版本：${contentVersion}`)
  log(`分类：${COMMONS_CATEGORY}`)

  const categoryFiles = await listCategoryFiles()
  log(`分类内文件 ${categoryFiles.length} 个`)

  const rows = await fetchImageInfo(categoryFiles)
  const entries = assignImageKeys(rows)
  log(`映射完成：${entries.length} 张，全部对上牌库 imageKey`)

  const notPublicDomain = entries.filter(
    (entry) => !/公有领域|public domain/iu.test(`${entry.license} ${entry.usageTerms}`),
  )
  if (notPublicDomain.length) {
    throw new Error(
      `以下文件许可不是公有领域，已中止：${notPublicDomain
        .map((entry) => `${entry.title}(${entry.license})`)
        .join(', ')}`,
    )
  }

  await mkdir(sourceDir, { recursive: true })
  const downloaded = await downloadAll(entries, sourceDir)

  const provenance = {
    source: 'Wikimedia Commons',
    categoryUrl: COMMONS_SOURCE_PAGE,
    generatedAt: new Date().toISOString(),
    contentVersion,
    license: 'Public domain',
    artist: 'Pamela Colman Smith',
    cardCount: downloaded.length,
    totalByteSize: downloaded.reduce((sum, entry) => sum + entry.byteSize, 0),
    entries: downloaded.map((entry) => ({
      imageKey: entry.imageKey,
      title: entry.title,
      descriptionUrl: entry.descriptionUrl,
      originalUrl: entry.url,
      width: entry.width,
      height: entry.height,
      mime: entry.mime,
      byteSize: entry.byteSize,
      commonsSha1: entry.sha1,
      license: entry.license,
      artist: entry.artist,
      credit: entry.credit,
      localFile: entry.fileName,
    })),
  }
  await writeFile(provenancePath, `${JSON.stringify(provenance, null, 2)}\n`, 'utf8')

  const files = await readdir(sourceDir)
  log(`\n完成：${files.length} 个原图落盘于 output/tarot-sources/${contentVersion}/`)
  log(`来源与许可：output/tarot-sources/provenance.json`)

  // 顺手清掉上一次残留的多余文件，避免误用旧图。
  const keep = new Set(downloaded.map((entry) => entry.fileName))
  for (const file of files) {
    if (!keep.has(file)) {
      await rm(join(sourceDir, file))
      log(`  清理多余文件 ${file}`)
    }
  }
}

await main()
