import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'
import sharp from 'sharp'
import {
  MATTE_RGB,
  TARGET_HEIGHT,
  TARGET_WIDTH,
  WEBP_QUALITY,
  expectedImageKeys,
  readContentVersion,
} from './tarot-asset-map.mjs'

/**
 * 把 Commons 原图处理成站点用牌面，并生成清单。
 *
 * 产物分两层，职责不同：
 *   - `public/static/tarot/<contentVersion>/<assetHash>/*.webp` —— 真正被浏览器加载的图，
 *     路径里带内容版本与内容哈希，所以可以放心用 immutable 缓存。
 *   - `src/content/tarot/asset-release.ts` —— 清单的唯一真相：
 *     版本、哈希、尺寸、格式都由这里派生，`asset-manifest.ts` 不再手写常量。
 *
 * 脚本自己就是验收器：处理完立刻回读每个文件，校验
 * 「数量 78 / 尺寸 640×1024 / 格式 webp / 可解码 / 内容互不相同 / 全套 ≤20MB」，
 * 任何一条不满足就非零退出，绝不产出半套素材。
 *
 * 用法：
 *   node scripts/fetch-tarot-assets.mjs && node scripts/build-tarot-assets.mjs
 */

const SIZE_LIMIT_BYTES = 20 * 1024 * 1024
const ASSET_HASH_LENGTH = 16

function log(message) {
  process.stdout.write(`${message}\n`)
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

/** 处理单张：等比缩放到画布内 → 居中垫底色 → WebP。 */
async function renderCard(sourceBytes) {
  const output = await sharp(sourceBytes, { failOn: 'error' })
    .resize({
      width: TARGET_WIDTH,
      height: TARGET_HEIGHT,
      fit: 'contain',
      position: 'centre',
      background: { ...MATTE_RGB, alpha: 1 },
      kernel: 'lanczos3',
    })
    .webp({ quality: WEBP_QUALITY, effort: 6 })
    .toBuffer({ resolveWithObject: true })

  return { bytes: new Uint8Array(output.data), info: output.info }
}

async function readSource(sourceDir, localFile) {
  try {
    return new Uint8Array(await readFile(join(sourceDir, localFile)))
  } catch (error) {
    throw new Error(
      `读取原图失败：${localFile}，请先运行 npm run assets:fetch`,
      { cause: error },
    )
  }
}

/** 清单哈希由「版本 + 每张图的 imageKey/sha256」决定：图变了哈希就变。 */
function computeAssetHash(contentVersion, cards) {
  const digest = createHash('sha256')
  digest.update(contentVersion)
  for (const card of cards) {
    digest.update(`\n${card.imageKey}\u0000${card.sha256}`)
  }
  return `sha256-${digest.digest('hex').slice(0, ASSET_HASH_LENGTH)}`
}

function assertRendered(cards, expected) {
  const problems = []

  if (cards.length !== expected.length) {
    problems.push(`数量不符：期望 ${expected.length}，实际 ${cards.length}`)
  }
  const missing = expected.filter((key) => !cards.some((card) => card.imageKey === key))
  if (missing.length) problems.push(`缺少 ${missing.length} 张：${missing.join(', ')}`)

  const seenSha = new Map()
  for (const card of cards) {
    if (card.width !== TARGET_WIDTH || card.height !== TARGET_HEIGHT) {
      problems.push(`${card.imageKey} 尺寸 ${card.width}×${card.height}`)
    }
    if (card.format !== 'webp') problems.push(`${card.imageKey} 格式 ${card.format}`)
    const previous = seenSha.get(card.sha256)
    if (previous) problems.push(`${card.imageKey} 与 ${previous} 内容完全相同`)
    seenSha.set(card.sha256, card.imageKey)
  }

  const totalByteSize = cards.reduce((sum, card) => sum + card.byteSize, 0)
  if (totalByteSize > SIZE_LIMIT_BYTES) {
    problems.push(
      `总体积 ${(totalByteSize / 1024 / 1024).toFixed(2)} MB 超过 ${
        SIZE_LIMIT_BYTES / 1024 / 1024
      } MB`,
    )
  }

  if (problems.length) {
    throw new Error(`牌面产物校验失败：\n  ${problems.join('\n  ')}`)
  }
  return totalByteSize
}

/** 独立于 sharp 的回读校验：确认落盘的字节能被重新解码且尺寸正确。 */
async function verifyOnDisk(files) {
  const problems = []
  for (const file of files) {
    try {
      const meta = await sharp(file.path).metadata()
      if (meta.width !== TARGET_WIDTH || meta.height !== TARGET_HEIGHT) {
        problems.push(`${file.imageKey} 回读尺寸 ${meta.width}×${meta.height}`)
      }
      if (meta.format !== 'webp') problems.push(`${file.imageKey} 回读格式 ${meta.format}`)
    } catch (error) {
      problems.push(`${file.imageKey} 无法解码：${error.message}`)
    }
  }
  if (problems.length) {
    throw new Error(`回读校验失败：\n  ${problems.join('\n  ')}`)
  }
}

function renderAssetReleaseModule(release, cards) {
  const totalKb = Math.round(release.totalByteSize / 1024)
  return `/**
 * 牌面发布清单（由 npm run assets:build 生成，请勿手动编辑）。
 *
 * version 跟随 TAROT_CONTENT_VERSION，hash 由每张图的 sha256 派生，
 * 因此文件内容一变，URL 就变，CDN 的 immutable 缓存不会读到旧图。
 *
 * 来源：Wikimedia Commons, Category:Rider-Waite tarot deck,
 * RWS Tarot 1910 扫描件（公有领域，绘者 Pamela Colman Smith）。
 * 逐张出处与许可见 output/tarot-sources/provenance.json。
 */

export const TAROT_ASSET_RELEASE = {
  version: ${JSON.stringify(release.version)},
  hash: ${JSON.stringify(release.hash)},
  width: ${TARGET_WIDTH},
  height: ${TARGET_HEIGHT},
  format: 'webp',
  cardCount: ${release.cardCount},
  totalByteSize: ${release.totalByteSize},
} as const

/** 78 张牌面在发布包内的相对路径（以 imageKey 为键），用于静态托管与核对。 */
export const TAROT_ASSET_FILES: Readonly<Record<string, string>> = {
${cards.map((card) => `  ${JSON.stringify(card.imageKey)}: ${JSON.stringify(card.relativePath)},`).join('\n')}
}

// 全套 ${release.cardCount} 张，约 ${totalKb} KB。
`
}

async function main() {
  const root = process.cwd()
  const contentVersion = await readContentVersion(root)
  const sourcesRoot = join(root, 'output', 'tarot-sources')
  const sourceDir = join(sourcesRoot, contentVersion)
  const provenancePath = join(sourcesRoot, 'provenance.json')

  log(`内容版本：${contentVersion}`)

  const provenance = JSON.parse(await readFile(provenancePath, 'utf8'))
  const entries = provenance?.entries
  if (!Array.isArray(entries) || !entries.length) {
    throw new Error(`provenance.json 缺少 entries，请先运行 npm run assets:fetch`)
  }

  const expected = expectedImageKeys()
  const byKey = new Map(entries.map((entry) => [entry.imageKey, entry]))
  const missing = expected.filter((key) => !byKey.has(key))
  if (missing.length) {
    throw new Error(`provenance 缺 ${missing.length} 张：${missing.join(', ')}`)
  }

  const rendered = []
  for (const [index, imageKey] of expected.entries()) {
    const entry = byKey.get(imageKey)
    const sourceBytes = await readSource(sourceDir, entry.localFile)
    const { bytes, info } = await renderCard(sourceBytes)
    rendered.push({
      imageKey,
      bytes,
      width: info.width,
      height: info.height,
      format: info.format,
      byteSize: bytes.byteLength,
      sha256: sha256(bytes),
      sourceWidth: entry.width,
      sourceHeight: entry.height,
      sourceSha1: entry.commonsSha1,
    })
    if ((index + 1) % 10 === 0 || index === expected.length - 1) {
      log(`  已处理 ${index + 1}/${expected.length}`)
    }
  }

  const totalByteSize = assertRendered(rendered, expected)
  const assetHash = computeAssetHash(contentVersion, rendered)

  const targetDir = join(root, 'public', 'static', 'tarot', contentVersion, assetHash)
  await rm(join(root, 'public', 'static', 'tarot', contentVersion), {
    recursive: true,
    force: true,
  })
  await mkdir(targetDir, { recursive: true })

  const written = []
  for (const card of rendered) {
    const relativeWithinVersion = `${assetHash}/${card.imageKey}.webp`
    const absolutePath = join(root, 'public', 'static', 'tarot', contentVersion, relativeWithinVersion)
    await mkdir(join(targetDir, ...card.imageKey.split('/').slice(0, -1)), { recursive: true })
    await writeFile(absolutePath, card.bytes)
    written.push({
      imageKey: card.imageKey,
      path: absolutePath,
      relativePath: `static/tarot/${contentVersion}/${relativeWithinVersion}`,
    })
  }

  log(`产物目录：public/static/tarot/${contentVersion}/${assetHash}/`)
  await verifyOnDisk(written)

  const release = {
    version: contentVersion,
    hash: assetHash,
    cardCount: rendered.length,
    totalByteSize,
  }
  const cards = rendered.map((card, index) => ({
    imageKey: card.imageKey,
    relativePath: written[index].relativePath,
    sha256: card.sha256,
  }))
  const modulePath = join(root, 'src', 'content', 'tarot', 'asset-release.ts')
  await writeFile(modulePath, renderAssetReleaseModule(release, cards), 'utf8')

  const report = {
    generatedAt: new Date().toISOString(),
    version: contentVersion,
    hash: assetHash,
    targetWidth: TARGET_WIDTH,
    targetHeight: TARGET_HEIGHT,
    format: 'webp',
    quality: WEBP_QUALITY,
    cardCount: rendered.length,
    totalByteSize,
    cards: rendered.map((card, index) => ({
      imageKey: card.imageKey,
      file: written[index].relativePath,
      width: card.width,
      height: card.height,
      byteSize: card.byteSize,
      sha256: card.sha256,
      sourceWidth: card.sourceWidth,
      sourceHeight: card.sourceHeight,
      commonsSha1: card.sourceSha1,
    })),
  }
  await writeFile(
    join(sourcesRoot, 'build-report.json'),
    `${JSON.stringify(report, null, 2)}\n`,
    'utf8',
  )

  const files = await readdir(targetDir, { recursive: true })
  log(`\n完成：${files.filter((file) => String(file).endsWith('.webp')).length} 张 WebP，` +
    `共 ${(totalByteSize / 1024 / 1024).toFixed(2)} MB（单张均值 ${Math.round(
      totalByteSize / rendered.length / 1024,
    )} KB）`)
  log(`清单：src/content/tarot/asset-release.ts（hash=${assetHash}）`)
  log(`报告：output/tarot-sources/build-report.json`)
}

await main()
