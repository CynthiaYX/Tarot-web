import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { buildSeoArtifacts } from '../src/seo/artifacts.ts'
import { renderSeoHead } from '../src/seo/metadata.ts'
import { SEO_PAGES } from '../src/seo/pages.ts'
import { auditWebArtifacts } from './audit-web-artifacts.mjs'

const temporaryDirectories = []

async function createDistFixture() {
  const root = await mkdtemp(join(tmpdir(), 'tarot-seo-audit-'))
  temporaryDirectories.push(root)
  await mkdir(join(root, 'admin'), { recursive: true })
  await mkdir(join(root, 'brand'), { recursive: true })
  await copyFile('public/brand/share-cover.png', join(root, 'brand', 'share-cover.png'))
  await copyFile('public/brand/search-thumbnail.png', join(root, 'brand', 'search-thumbnail.png'))
  const [home] = SEO_PAGES
  const html = [
    '<!doctype html>',
    '<html lang="zh-Hans">',
    '<head>',
    renderSeoHead(home, [home]),
    '</head>',
    '<body><div id="app"></div><script type="module" src="/assets/main.js"></script></body>',
    '</html>',
    '',
  ].join('\n')
  await writeFile(join(root, 'index.html'), html)
  await writeFile(
    join(root, 'admin', 'index.html'),
    '<!doctype html><html><head><meta name="robots" content="noindex,nofollow" /></head><body><div id="app"></div><script type="module" src="/assets/admin.js"></script></body></html>\n',
  )
  const artifacts = buildSeoArtifacts()
  for (const [name, body] of Object.entries(artifacts.files)) {
    await writeFile(join(root, name), body)
  }
  return root
}

async function updateManifest(root, mutate) {
  const path = join(root, 'seo-manifest.json')
  const manifest = JSON.parse(await readFile(path, 'utf8'))
  mutate(manifest)
  await writeFile(path, JSON.stringify(manifest, null, 2))
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
  )
})

describe('SEO 抓取入口的产物审计', () => {
  it('有效的生成结果可通过审计', async () => {
    const root = await createDistFixture()
    expect(await auditWebArtifacts({ distRoot: root })).toEqual({ ok: true, issues: [] })
  })

  it('首页完成静态预渲染且挂载点保留附加属性时仍通过审计', async () => {
    const root = await createDistFixture()
    const path = join(root, 'index.html')
    const html = await readFile(path, 'utf8')
    await writeFile(
      path,
      html.replace('<div id="app"></div>', '<div id="app" data-ssr-rendered="home"><h1>已渲染首页</h1></div>'),
    )
    expect(await auditWebArtifacts({ distRoot: root })).toEqual({ ok: true, issues: [] })
  })

  it.each([
    {
      name: '首页挂载点被改坏',
      rule: 'index-html-mount-point',
      async mutate(root) {
        const path = join(root, 'index.html')
        await writeFile(
          path,
          (await readFile(path, 'utf8')).replace('<div id="app"></div>', '<main id="app"></main>'),
        )
      },
    },
    {
      name: 'robots 被 SPA 回退成首页 HTML',
      rule: 'robots-invalid-content',
      async mutate(root) {
        await copyFile(join(root, 'index.html'), join(root, 'robots.txt'))
      },
    },
    {
      name: '地图被 SPA 回退成首页 HTML',
      rule: 'sitemap-invalid-content',
      async mutate(root) {
        await copyFile(join(root, 'index.html'), join(root, 'sitemap.xml'))
      },
    },
    {
      name: 'robots 没有随构建产出',
      rule: 'robots-missing',
      async mutate(root) {
        await rm(join(root, 'robots.txt'))
      },
    },
    {
      name: '站点地图没有随构建产出',
      rule: 'sitemap-missing',
      async mutate(root) {
        await rm(join(root, 'sitemap.xml'))
      },
    },
    {
      name: '页面被写入第二个标题',
      rule: 'index-title-count',
      async mutate(root) {
        await writeFile(
          join(root, 'index.html'),
          `${await readFile(join(root, 'index.html'), 'utf8')}<title>重复标题</title>\n`,
        )
      },
    },
    {
      name: 'HTML 语言代码与配置不一致',
      rule: 'index-html-lang-mismatch',
      async mutate(root) {
        const path = join(root, 'index.html')
        await writeFile(path, (await readFile(path, 'utf8')).replace('lang="zh-Hans"', 'lang="zh-CN"'))
      },
    },
    {
      name: '清单声明的图片尺寸与真实 PNG 不一致',
      rule: 'seo-image-dimensions-mismatch',
      async mutate(root) {
        await updateManifest(root, (manifest) => {
          manifest.pages[0].primaryImage.width = 601
        })
      },
    },
    {
      name: '地图被手工加入私有路由',
      rule: 'seo-manifest-public-page-invalid',
      async mutate(root) {
        await updateManifest(root, (manifest) => {
          manifest.pages.push({
            ...manifest.pages[0],
            canonicalPath: '/question/',
            canonicalUrl: `${manifest.origin}/question/`,
          })
        })
      },
    },
    {
      name: '清单不是可解析 JSON',
      rule: 'seo-manifest-invalid-json',
      async mutate(root) {
        await writeFile(join(root, 'seo-manifest.json'), '{ broken')
      },
    },
  ])('$name 时审计失败', async ({ rule, mutate }) => {
    const root = await createDistFixture()
    await mutate(root)
    const result = await auditWebArtifacts({ distRoot: root })
    expect(result.ok).toBe(false)
    expect(result.issues.map((issue) => issue.rule)).toContain(rule)
  })
})
