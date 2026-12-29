import { createHash } from 'node:crypto'

const HASHED_ASSET = /(\/assets\/[A-Za-z0-9_.-]+?)-[A-Za-z0-9_-]{8,}(\.[A-Za-z0-9]+)/g
const DIGEST_META = /<meta\b[^>]*name\s*=\s*["']pi-content-digest["'][^>]*>/gi
const STYLESHEET_LINK = /<link\b[^>]*rel\s*=\s*["'](?:stylesheet|modulepreload)["'][^>]*>/gi
const SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .sort()
        .map((key) => [key, sortKeys((value as Record<string, unknown>)[key])]),
    )
  }
  return value
}

function canonicalJsonLd(body: string): string {
  try {
    return JSON.stringify(sortKeys(JSON.parse(body)))
  } catch {
    return body.replace(/\s+/g, ' ').trim()
  }
}

/**
 * 通知指纹的规范化输入：保留公开正文、可见链接、标题、描述、Canonical 与结构化数据；
 * 去掉构建时间、资源文件名哈希、装饰性注释和通知字段本身。
 * 人工审核使用的 contentHash/metadataHash 仍由 publication.ts 独立计算。
 */
export function notificationHtml(html: string): string {
  let normalized = html.replace(/<!--[\s\S]*?-->/g, '')
  normalized = normalized.replace(SCRIPT, (_match, attributes: string, body: string) => {
    if (/type\s*=\s*["']application\/ld\+json["']/i.test(attributes)) {
      return `<script type="application/ld+json">${canonicalJsonLd(body)}</script>`
    }
    return ''
  })
  normalized = normalized.replace(DIGEST_META, '')
  normalized = normalized.replace(STYLESHEET_LINK, '')
  normalized = normalized.replace(HASHED_ASSET, '$1$2')
  normalized = normalized.replace(/©\s*\d{4}/g, '©')
  return normalized.replace(/\s+/g, ' ').replace(/>\s+</g, '><').trim()
}

export function computeNotificationDigest(html: string): string {
  const content = `tarot-web:indexnow:content-v1\n${notificationHtml(html)}`
  return `sha256:${createHash('sha256').update(content, 'utf8').digest('hex')}`
}
