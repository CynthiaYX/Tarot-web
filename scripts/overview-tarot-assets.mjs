import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { chromium } from '@playwright/test'

/**
 * 生成 78 张牌面的 13×6 总览图。
 *
 * 为什么需要它：78 张图里错一张（愚者放成魔术师、某花色错位）是纯人工检查
 * 最容易漏、也最丢人的错误。一张总览图能在十秒内看完，也能直接贴进 PR 与文档。
 *
 * 为什么不 import 牌库：`cards.ts` 用了 `@/` 别名，node 直接跑 .mjs 解析不了。
 * 总览的用途是"核对图与 imageKey 是否对应"，所以直接读 asset-release.ts 里
 * 生成的 imageKey → 路径表即可 —— 标签也正好是排查时要 grep 的那个键。
 *
 * 用 Playwright 截图而不是拼图库：项目已有 Playwright，浏览器渲染等于
 * 视觉上真实的呈现（含 WebP 解码），不引入新依赖。
 *
 * 用法：node scripts/overview-tarot-assets.mjs
 */

const COLUMNS = 13
const ROWS = 6
const CELL_WIDTH = 200
const CELL_GAP = 10
const LABEL_HEIGHT = 26
const SHEET_PADDING = 20
const BACKGROUND = '#14110f'
const FOREGROUND = '#f5efe4'

function log(message) {
  process.stdout.write(`${message}\n`)
}

function escapeHtml(value) {
  return value
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;')
}

/** 从生成的清单里取「imageKey → 站内相对路径」，保持牌库顺序。 */
async function loadRelease(root) {
  const source = await readFile(
    join(root, 'src', 'content', 'tarot', 'asset-release.ts'),
    'utf8',
  )
  const files = [...source.matchAll(/^\s*"([^"]+)":\s*"([^"]+)",$/gmu)].map((match) => ({
    imageKey: match[1],
    relativePath: match[2],
  }))
  if (!files.length) {
    throw new Error('asset-release.ts 解析失败，请先运行 npm run assets:build')
  }
  return files
}

async function main() {
  const root = process.cwd()
  const files = await loadRelease(root)

  const cards = files.map((file) => ({
    imageKey: file.imageKey,
    src: pathToFileURL(join(root, 'public', file.relativePath)).href,
  }))

  const sheetWidth =
    SHEET_PADDING * 2 + COLUMNS * CELL_WIDTH + (COLUMNS - 1) * CELL_GAP
  const cellHeight = Math.round((CELL_WIDTH * 1024) / 640) + LABEL_HEIGHT
  const sheetHeight = SHEET_PADDING * 2 + ROWS * cellHeight + (ROWS - 1) * CELL_GAP

  const cells = cards
    .map(
      (card, index) => `      <figure class="cell">
        <img src="${escapeHtml(card.src)}" width="${CELL_WIDTH}" alt="${escapeHtml(card.imageKey)}">
        <figcaption>${String(index + 1).padStart(2, '0')} ${escapeHtml(card.imageKey.replace('tarot/', ''))}</figcaption>
      </figure>`,
    )
    .join('\n')

  const html = `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8">
    <title>Tarot asset overview</title>
    <style>
      * { box-sizing: border-box; }
      body {
        margin: 0;
        width: ${sheetWidth}px;
        background: ${BACKGROUND};
        color: ${FOREGROUND};
        font-family: "Segoe UI", "Microsoft YaHei", system-ui, sans-serif;
      }
      .grid {
        display: grid;
        grid-template-columns: repeat(${COLUMNS}, ${CELL_WIDTH}px);
        gap: ${CELL_GAP}px;
        padding: ${SHEET_PADDING}px;
      }
      .cell { margin: 0; }
      img { display: block; width: ${CELL_WIDTH}px; border-radius: 4px; background: #fff; }
      figcaption {
        height: ${LABEL_HEIGHT}px;
        line-height: ${LABEL_HEIGHT}px;
        font-size: 12px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
    </style>
  </head>
  <body>
    <div class="grid">
${cells}
    </div>
  </body>
</html>
`

  const outputDir = join(root, 'output', 'tarot-sources')
  const htmlPath = join(outputDir, 'overview.html')
  const pngPath = join(outputDir, 'overview.png')
  await mkdir(dirname(htmlPath), { recursive: true })
  await writeFile(htmlPath, html, 'utf8')

  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({
      viewport: { width: sheetWidth, height: sheetHeight },
      deviceScaleFactor: 1,
    })
    await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'load' })

    // 每张都必须是"解码完成且尺寸正确"，否则总览图会静默少几格。
    const bad = await page.evaluate(() =>
      [...document.images]
        .filter((image) => !image.complete || image.naturalWidth !== 640)
        .map((image) => decodeURIComponent(image.src.split('/').pop() ?? '')),
    )
    if (bad.length) {
      throw new Error(`总览图渲染失败（未解码或尺寸不对）：${bad.join(', ')}`)
    }

    await page.screenshot({ path: pngPath, fullPage: true })
  } finally {
    await browser.close()
  }

  log(`总览图：${resolve(pngPath)}（${COLUMNS}×${ROWS}，${cards.length} 张）`)
  log(`可复核的 HTML：${resolve(htmlPath)}`)
}

await main()
