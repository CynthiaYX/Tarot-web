#!/usr/bin/env node
/**
 * 在 Vite 客户端构建之后生成真正的公开 HTML。
 * - release：仅输出审核与发布均有效的内容，并重写 seo-map/IndexNow 输入；
 * - preview：输出全部未撤回的编辑稿，所有页面 noindex，只供 localhost 审阅。
 */
import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { compile } from 'sass'
import { createServer } from 'vite'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const preview = process.argv.includes('--preview')
const outDir = join(repoRoot, preview ? 'dist-preview' : 'dist')
const origin = 'https://pi-tarot.link'

function fail(message) {
  process.stderr.write(`公开页面构建失败：${message}\n`)
  process.exit(1)
}

function pageFilePath(canonicalPath) {
  if (!canonicalPath.startsWith('/') || !canonicalPath.endsWith('/')) fail(`非法公开路径 ${canonicalPath}`)
  const relative = canonicalPath.slice(1)
  if (relative.split('/').includes('..')) fail(`公开路径不能越界：${canonicalPath}`)
  return join(outDir, relative, 'index.html')
}

const server = await createServer({
  root: repoRoot,
  mode: preview ? 'preview' : 'production',
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'error',
})

try {
  const publication = await server.ssrLoadModule('/src/content/site/publication.ts')
  const catalog = await server.ssrLoadModule('/src/content/site/catalog.ts')
  const seo = await server.ssrLoadModule('/src/seo/site-pages.ts')
  const renderer = await server.ssrLoadModule('/src/site/render-pages.ts')
  const { renderHome } = await server.ssrLoadModule('/src/ssr/render-home.ts')
  const { computeNotificationDigest } = await server.ssrLoadModule('/src/site/notification-digest.ts')
  const { buildSiteLinks, siteLinksAttribute } = await server.ssrLoadModule('/src/site/links.ts')

  const site = publication.resolveSite({ mode: preview ? 'preview' : 'release' })
  publication.assertResolvedSite(site)
  const selected = publication.selectSiteEntries(site)
  const links = buildSiteLinks(selected.map(({ entry }) => entry))
  const linksAttribute = siteLinksAttribute(links)
  const seoPages = preview ? [] : seo.getReleaseSeoPages()

  const templatePath = join(outDir, 'index.html')
  const template = await readFile(templatePath, 'utf8')
  const appShell = await readFile(join(outDir, 'app.html'), 'utf8')
  if (!appShell.includes('name="robots"') || !appShell.includes('noindex')) {
    fail('app.html 私人应用壳必须带 noindex')
  }
  const mount = '<div id="app"></div>'
  if (template.split(mount).length !== 2 || appShell.split(mount).length !== 2) {
    fail('首页和私人应用壳必须分别包含唯一的 #app 挂载点')
  }
  if (template.includes('data-ssr-rendered=')) fail('构建模板已被处理，拒绝重复渲染')

  const css = compile(join(repoRoot, 'src/styles/content.scss'), { style: 'compressed' }).css
  const cssHash = createHash('sha256').update(css).digest('hex').slice(0, 12)
  const stylesheetHref = `/assets/site-${cssHash}.css`
  await mkdir(join(outDir, 'assets'), { recursive: true })
  await writeFile(join(outDir, `assets/site-${cssHash}.css`), css, 'utf8')

  const staticPages = renderer.renderStaticPages(selected, {
    mode: preview ? 'preview' : 'release',
    seoPages,
    stylesheetHref,
  })
  for (const page of staticPages) {
    const target = pageFilePath(page.canonicalPath)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, page.html, 'utf8')
  }

  await writeFile(
    join(outDir, '404.html'),
    renderer.renderNotFoundPage({ stylesheetHref, pages: selected }),
    'utf8',
  )

  // Vite 的 SSR 模块会保留图片的开发路径；用已构建的带指纹文件替换，
  // 让首屏 HTML 与客户端激活后的 img src 完全一致。
  const homeArt = (await readdir(join(outDir, 'assets'))).filter((name) =>
    /^puck-whispers-[A-Za-z0-9_-]+\.png$/u.test(name),
  )
  if (homeArt.length !== 1) fail('无法唯一定位首页已构建的皮球插画')
  const ssrHtml = (await renderHome(links)).replaceAll(
    '/src/assets/puck-whispers.png',
    `/assets/${homeArt[0]}`,
  )
  // 此表达式专门拦截 SSR 输出中残留的 NUL 与未插值模板标记。
  // eslint-disable-next-line no-control-regex
  if (!ssrHtml || /\u0000|\$\{/.test(ssrHtml)) fail('首页 SSR 输出为空或包含占位内容')
  if (/["']\/src\/assets\//u.test(ssrHtml)) fail('首页 SSR 仍包含未构建的源资源路径')
  let homeDocument = template.replace(mount, () =>
    `<div id="app" data-ssr-rendered="home" ${linksAttribute}>${ssrHtml}</div>`,
  )
  if (preview) {
    homeDocument = homeDocument
      .replace('<body>', '<body>\n<div class="preview-banner" role="note">本地内容预览 · 尚未获得发布批准 · 禁止索引</div>')
      .replace(/name="robots" content="[^"]*"/gu, 'name="robots" content="noindex, nofollow, noarchive"')
  }
  if (!homeDocument.includes('name="robots"')) {
    homeDocument = homeDocument.replace('</head>', '    <meta name="robots" content="noindex, nofollow, noarchive" />\n  </head>')
  }
  const homeDigest = computeNotificationDigest(homeDocument)
  homeDocument = homeDocument.replace(
    '</head>',
    `    <meta name="pi-content-digest" content="${homeDigest}" />\n  </head>`,
  )
  if (homeDocument.split('pi-content-digest').length !== 2) fail('首页内容指纹必须唯一')
  await writeFile(templatePath, homeDocument, 'utf8')
  await writeFile(join(outDir, 'app.html'), appShell.replace(mount, `<div id="app" ${linksAttribute}></div>`), 'utf8')

  if (preview) {
    process.stdout.write(`本地内容预览已生成：${outDir}\n包含 ${selected.length} 个未撤回内容页与 1 个 noindex 首页；不会生成发布清单。\n`)
  } else {
    const key = createHash('sha256').update('tarot-web:indexnow:v1').digest('hex').slice(0, 32)
    const staticDigests = new Map(staticPages.map((page) => [page.canonicalPath, page.contentDigest]))
    const manifestEntries = [
      { url: `${origin}/`, lastmod: catalog.SITE_CONTENT_UPDATED_DATE, contentDigest: homeDigest },
      ...selected.map((item) => {
        const contentDigest = staticDigests.get(item.entry.canonicalPath)
        if (!contentDigest) throw new Error(`缺少已生成页面的通知指纹：${item.entry.canonicalPath}`)
        return {
          url: `${origin}${item.entry.canonicalPath}`,
          lastmod: item.entry.updatedDate,
          contentDigest,
        }
      }),
    ]
    const manifest = {
      schemaVersion: 1,
      origin,
      key,
      keyLocation: `${origin}/${key}.txt`,
      entries: manifestEntries,
      withdrawn: [],
    }
    await writeFile(join(outDir, 'indexnow-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
    await writeFile(join(outDir, `${key}.txt`), key, 'utf8')
    process.stdout.write(
      `公开站点已生成：${outDir}\n正式页面 ${selected.length + 1} 个；未发布内容未进入 HTML 或地图；IndexNow 仅预演输入已生成。\n`,
    )
  }
} finally {
  await server.close()
}
