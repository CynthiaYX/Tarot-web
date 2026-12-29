import { createHash } from 'node:crypto'
import reviewsData from '../../../content/site/reviews.json' with { type: 'json' }
import publicationsData from '../../../content/site/publications.json' with { type: 'json' }
import {
  SITE_CATALOG,
  validateSiteCatalog,
  type SiteCatalogEntry,
  type SitePageType,
} from './catalog.ts'

export interface ReviewRecord {
  readonly pageId: string
  readonly contentHash: string
  readonly metadataHash: string
  readonly reviewedAt: string
  readonly reviewerRole: string
  readonly evidence: readonly string[]
}

export interface PublicationRecord {
  readonly pageId: string
  readonly contentHash: string
  readonly metadataHash: string
  readonly publishedAt: string
}

export interface WithdrawalRecord {
  readonly pageId: string
  readonly withdrawnAt: string
  readonly reason: string
}

export interface ReviewRegistry {
  readonly schemaVersion: number
  readonly reviews: readonly ReviewRecord[]
}

export interface PublicationRegistry {
  readonly schemaVersion: number
  readonly publications: readonly PublicationRecord[]
  readonly withdrawals: readonly WithdrawalRecord[]
}

export type SitePublicationStatus = 'draft' | 'reviewed' | 'published' | 'withdrawn'
export type SiteBuildMode = 'release' | 'preview'

export interface FingerprintedEntry {
  readonly entry: SiteCatalogEntry
  readonly contentHash: string
  readonly metadataHash: string
}

export interface ResolvedSiteEntry extends FingerprintedEntry {
  readonly status: SitePublicationStatus
}

export interface PublicationIssue {
  readonly code: string
  readonly pageId: string
  readonly message: string
  readonly fatal: boolean
}

export interface ResolvedSite {
  readonly mode: SiteBuildMode
  readonly entries: readonly ResolvedSiteEntry[]
  readonly issues: readonly PublicationIssue[]
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`
  const object = value as Record<string, unknown>
  return `{${Object.keys(object)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(object[key])}`)
    .join(',')}}`
}

export function sha256(value: unknown): string {
  const serialized = typeof value === 'string' ? value : canonicalJson(value)
  return `sha256:${createHash('sha256').update(serialized, 'utf8').digest('hex')}`
}

export function fingerprintEntry(entry: SiteCatalogEntry): FingerprintedEntry {
  const metadata = {
    id: entry.id,
    type: entry.type,
    entityId: entry.entityId,
    canonicalPath: entry.canonicalPath,
    title: entry.title,
    description: entry.description,
    updatedDate: entry.updatedDate,
    authorRole: entry.authorRole,
  }
  return {
    entry,
    contentHash: sha256({ schema: 'tarot-site-content-v1', id: entry.id, body: entry.body }),
    metadataHash: sha256({ schema: 'tarot-site-metadata-v1', ...metadata }),
  }
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/u
const SHA256 = /^sha256:[\da-f]{64}$/u

function isDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value
}

function duplicateIds<T extends { readonly pageId: string }>(records: readonly T[]): string[] {
  const seen = new Set<string>()
  const duplicates = new Set<string>()
  for (const record of records) {
    if (seen.has(record.pageId)) duplicates.add(record.pageId)
    seen.add(record.pageId)
  }
  return [...duplicates]
}

function sameBinding(
  fingerprint: FingerprintedEntry,
  record: { readonly contentHash: string; readonly metadataHash: string },
): boolean {
  return (
    fingerprint.contentHash === record.contentHash &&
    fingerprint.metadataHash === record.metadataHash
  )
}

function recordStructureIssues(
  entries: readonly SiteCatalogEntry[],
  registry: ReviewRegistry,
  publicationRegistry: PublicationRegistry,
  now: string,
): PublicationIssue[] {
  const issues: PublicationIssue[] = []
  const known = new Set(entries.map((entry) => entry.id))
  const fatal = (code: string, pageId: string, message: string) =>
    issues.push({ code, pageId, message, fatal: true })

  if (registry.schemaVersion !== 1) fatal('reviews-schema', 'registry', 'reviews.json 版本必须为 1')
  if (publicationRegistry.schemaVersion !== 1) {
    fatal('publications-schema', 'registry', 'publications.json 版本必须为 1')
  }
  for (const id of duplicateIds(registry.reviews)) fatal('review-duplicate', id, '同一页面只能保留一条当前审核记录')
  for (const id of duplicateIds(publicationRegistry.publications)) {
    fatal('publication-duplicate', id, '同一页面只能保留一条当前发布记录')
  }
  for (const record of registry.reviews) {
    if (!known.has(record.pageId)) fatal('review-unknown-page', record.pageId, '审核记录指向不存在的页面')
    if (!SHA256.test(record.contentHash) || !SHA256.test(record.metadataHash)) {
      fatal('review-hash-format', record.pageId, '审核记录必须绑定 sha256 内容哈希和元数据哈希')
    }
    if (!isDate(record.reviewedAt) || record.reviewedAt > now) {
      fatal('review-date', record.pageId, '审核日期无效或晚于构建日')
    }
    if (!record.reviewerRole.trim() || record.evidence.length === 0 || record.evidence.some((line) => !line.trim())) {
      fatal('review-evidence', record.pageId, '审核记录必须写明审核角色和非空证据')
    }
  }
  for (const record of publicationRegistry.publications) {
    if (!known.has(record.pageId)) fatal('publication-unknown-page', record.pageId, '发布记录指向不存在的页面')
    if (!SHA256.test(record.contentHash) || !SHA256.test(record.metadataHash)) {
      fatal('publication-hash-format', record.pageId, '发布记录必须绑定 sha256 内容哈希和元数据哈希')
    }
    if (!isDate(record.publishedAt) || record.publishedAt > now) {
      fatal('publication-date', record.pageId, '发布日期无效或晚于构建日')
    }
  }
  for (const record of publicationRegistry.withdrawals) {
    if (!known.has(record.pageId)) fatal('withdrawal-unknown-page', record.pageId, '撤回记录指向不存在的页面')
    if (!isDate(record.withdrawnAt) || record.withdrawnAt > now) {
      fatal('withdrawal-date', record.pageId, '撤回日期无效或晚于构建日')
    }
    if (!record.reason.trim()) fatal('withdrawal-reason', record.pageId, '撤回记录必须写明原因')
  }
  const withdrawn = publicationRegistry.withdrawals.map((item) => item.pageId)
  for (const id of duplicateIds(withdrawn.map((pageId) => ({ pageId })))) {
    fatal('withdrawal-duplicate', id, '当前只能有一条生效撤回记录')
  }
  return issues
}

/**
 * 审核和发布各自记录哈希；内容或元数据任一变化都会使旧记录失效。
 * 发布记录还必须绑定当前审核，且晚于最近一次撤回。
 */
export function resolveSite(
  options: {
    readonly mode?: SiteBuildMode
    readonly entries?: readonly SiteCatalogEntry[]
    readonly reviews?: ReviewRegistry
    readonly publications?: PublicationRegistry
    readonly now?: string
  } = {},
): ResolvedSite {
  const mode = options.mode ?? 'release'
  const entries = options.entries ?? SITE_CATALOG
  const reviews = options.reviews ?? (reviewsData as ReviewRegistry)
  const publications = options.publications ?? (publicationsData as PublicationRegistry)
  const now = options.now ?? new Date().toISOString().slice(0, 10)
  const issues: PublicationIssue[] = validateSiteCatalog(entries).map((issue) => ({
    ...issue,
    fatal: true,
  }))
  issues.push(...recordStructureIssues(entries, reviews, publications, now))

  const byId = new Map(entries.map((entry) => [entry.id, fingerprintEntry(entry)]))
  const reviewByPage = new Map(reviews.reviews.map((record) => [record.pageId, record]))
  const publicationByPage = new Map(publications.publications.map((record) => [record.pageId, record]))
  const withdrawalByPage = new Map<string, WithdrawalRecord>()
  for (const record of publications.withdrawals) {
    const existing = withdrawalByPage.get(record.pageId)
    if (!existing || record.withdrawnAt > existing.withdrawnAt) withdrawalByPage.set(record.pageId, record)
  }

  const resolved: ResolvedSiteEntry[] = entries.map((entry) => {
    const fingerprint = byId.get(entry.id)!
    const review = reviewByPage.get(entry.id)
    const publication = publicationByPage.get(entry.id)
    const withdrawal = withdrawalByPage.get(entry.id)
    const approved = review !== undefined && sameBinding(fingerprint, review)
    if (review && !approved) {
      issues.push({ code: 'review-stale', pageId: entry.id, message: '正文或元数据已改变，旧审核失效', fatal: false })
    }
    if (publication && !sameBinding(fingerprint, publication)) {
      issues.push({ code: 'publication-stale', pageId: entry.id, message: '正文或元数据已改变，旧发布失效', fatal: false })
    }
    const republished =
      approved &&
      publication !== undefined &&
      sameBinding(fingerprint, publication) &&
      (withdrawal === undefined || publication.publishedAt > withdrawal.withdrawnAt)
    const withdrawn = !republished && withdrawal !== undefined && withdrawal.withdrawnAt >= (publication?.publishedAt ?? '')
    const status: SitePublicationStatus = republished
      ? 'published'
      : withdrawn
        ? 'withdrawn'
        : approved
          ? 'reviewed'
          : 'draft'
    return { ...fingerprint, status }
  })

  if (mode === 'release') {
    const published = new Set(resolved.filter((item) => item.status === 'published').map((item) => item.entry.type))
    for (const item of resolved) {
      if (item.status !== 'published') continue
      if (item.entry.type === 'card' && !published.has('cards-index')) {
        issues.push({ code: 'missing-parent', pageId: item.entry.id, message: '牌义发布前必须发布牌义索引', fatal: true })
      }
      if (item.entry.type === 'guide' && !published.has('guides-index')) {
        issues.push({ code: 'missing-parent', pageId: item.entry.id, message: '教程发布前必须发布教程索引', fatal: true })
      }
    }
  }
  return { mode, entries: resolved, issues }
}

export function selectSiteEntries(site: ResolvedSite): ResolvedSiteEntry[] {
  return site.entries.filter((item) => site.mode === 'release' ? item.status === 'published' : item.status !== 'withdrawn')
}

export function assertResolvedSite(site: ResolvedSite): void {
  const fatal = site.issues.filter((issue) => issue.fatal)
  if (fatal.length > 0) {
    throw new Error(`公开内容门禁失败：\n${fatal.map((issue) => `- [${issue.code}] ${issue.pageId}: ${issue.message}`).join('\n')}`)
  }
}

export function pageTypeLabel(type: SitePageType): string {
  const labels: Record<SitePageType, string> = {
    card: '牌义',
    'cards-index': '图鉴',
    guide: '教程',
    'guides-index': '教程',
    about: '关于',
    faq: '常见问题',
  }
  return labels[type]
}
