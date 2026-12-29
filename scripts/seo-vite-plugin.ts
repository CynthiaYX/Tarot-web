import type { Plugin } from 'vite'
import {
  buildSeoArtifacts,
  SEO_HEAD_PLACEHOLDER,
} from '../src/seo/artifacts.ts'
import { LOCALE_DEFINITIONS } from '../src/seo/locales.ts'
import { renderSeoHead } from '../src/seo/metadata.ts'
import { isPublicIndexable, type SeoPage } from '../src/seo/pages.ts'
import { getReleaseSeoPages } from '../src/seo/site-pages.ts'
import { buildSiteLinks, siteLinksAttribute } from '../src/site/links.ts'

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  'robots.txt': 'text/plain; charset=utf-8',
  'sitemap.xml': 'application/xml; charset=utf-8',
  'seo-manifest.json': 'application/json; charset=utf-8',
}

/**
 * 让开发服务与构建产物都从同一份 SEO 配置生成首页头信息、robots、地图和
 * 供产物审计使用的清单。只有前台 index.html 包含元数据占位符。
 */
export function seoVitePlugin(
  pages: readonly SeoPage[] = getReleaseSeoPages(),
  options: { readonly preview?: boolean } = {},
): Plugin {
  if (options.preview) {
    return {
      name: 'tarot-seo-preview-shell',
      transformIndexHtml: {
        order: 'pre',
        handler(html) {
          if (!html.includes(SEO_HEAD_PLACEHOLDER)) return html
          return html
            .replace(/<meta name="robots" content="[^"]*"\s*\/?>/u, '')
            .replace(SEO_HEAD_PLACEHOLDER, '<meta name="robots" content="noindex, nofollow, noarchive" />')
        },
      },
    }
  }
  const artifacts = buildSeoArtifacts(pages)
  const home = pages.find(
    (page) =>
      page.type === 'home' &&
      page.entityId === 'home' &&
      page.locale === 'zh-hans' &&
      isPublicIndexable(page),
  )
  if (!home) throw new Error('缺少已发布、可索引的简体中文首页 SEO 配置')
  const homeHead = renderSeoHead(home, pages)
  const generatedFiles = new Map(Object.entries(artifacts.files))
  const generatedResponse = new Map(
    [...generatedFiles].map(([path, body]) => [
      `/${path}`,
      { body, contentType: CONTENT_TYPES[path] },
    ]),
  )

  return {
    name: 'tarot-seo-generated-files',
    enforce: 'pre',
    transformIndexHtml: {
      order: 'pre',
      handler(html, context) {
        if (context?.server && (context.path === '/app.html' || html.includes(SEO_HEAD_PLACEHOLDER))) {
          const links = buildSiteLinks(pages.filter((page) => page.locale === 'zh-hans' && isPublicIndexable(page)))
          html = html.replace('<div id="app">', `<div id="app" ${siteLinksAttribute(links)}>`)
        }
        if (!html.includes(SEO_HEAD_PLACEHOLDER)) return html
        if (html.split(SEO_HEAD_PLACEHOLDER).length !== 2) {
          throw new Error('首页 SEO 元数据占位符必须恰好出现一次')
        }
        const htmlLang = LOCALE_DEFINITIONS[home.locale].htmlLang
        const withLang = /<html\b[^>]*\slang="[^"]*"/u.test(html)
          ? html.replace(/(<html\b[^>]*)\slang="[^"]*"/u, `$1 lang="${htmlLang}"`)
          : html.replace(/<html\b/u, `<html lang="${htmlLang}"`)
        return withLang.replace(SEO_HEAD_PLACEHOLDER, homeHead)
      },
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const pathname = (request.url ?? '/').split('?', 1)[0] ?? '/'
        const file = generatedResponse.get(pathname)
        if (!file || !['GET', 'HEAD'].includes(request.method ?? '')) {
          next()
          return
        }
        response.statusCode = 200
        response.setHeader('Content-Type', file.contentType)
        response.setHeader('Cache-Control', 'no-cache')
        response.setHeader('X-Content-Type-Options', 'nosniff')
        response.end(request.method === 'HEAD' ? undefined : file.body)
      })
    },
    generateBundle() {
      for (const [fileName, source] of generatedFiles) {
        this.emitFile({ type: 'asset', fileName, source })
      }
    },
  }
}
