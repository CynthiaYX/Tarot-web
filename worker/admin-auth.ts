/**
 * Cloudflare Access 管理身份校验。
 *
 * Worker 不依赖 Access 在边缘代为拦截：所有 /admin 页面与接口都在这里再次核对
 * 管理主机名、签名、签发者、受众、有效期与邮箱白名单。配置不完整时直接拒绝，
 * 不会访问 D1，也不会回退到静态资源。
 */
import { createRemoteJWKSet, customFetch, jwtVerify, type RemoteJWKSet } from 'jose'
import type { WorkerEnv } from './config'
import type { AdminErrorResponse } from '../src/shared/admin/analytics'

export interface AdminAuthConfig {
  readonly adminHostname: string
  readonly issuer: string
  readonly audience: string
  readonly allowedEmails: ReadonlySet<string>
  readonly certsUrl: URL
}

export type AdminAuthResult =
  | { readonly ok: true; readonly email: string }
  | {
      readonly ok: false
      readonly status: 401 | 403 | 503
      readonly body: AdminErrorResponse
    }

export interface AdminAuthDeps {
  readonly fetchImpl?: typeof fetch
  readonly now?: () => Date
}

const remoteKeySets = new Map<string, RemoteJWKSet>()

function normalizedHost(value: string | undefined): string | null {
  const raw = (value ?? '').trim().toLowerCase()
  if (raw === '' || raw.includes('/') || raw.includes(':') || raw.includes('@')) return null
  try {
    const parsed = new URL(`https://${raw}`)
    if (parsed.hostname !== raw || parsed.port !== '' || parsed.pathname !== '/') return null
    return parsed.hostname
  } catch {
    return null
  }
}

function normalizedIssuer(value: string | undefined): string | null {
  const raw = (value ?? '').trim()
  if (raw === '') return null
  try {
    const candidate = /^https?:\/\//iu.test(raw) ? raw : `https://${raw}`
    const parsed = new URL(candidate)
    if (
      parsed.protocol !== 'https:' ||
      parsed.username !== '' ||
      parsed.password !== '' ||
      parsed.search !== '' ||
      parsed.hash !== '' ||
      (parsed.pathname !== '/' && parsed.pathname !== '')
    ) {
      return null
    }
    return parsed.origin
  } catch {
    return null
  }
}

function normalizedEmails(value: string | undefined): ReadonlySet<string> | null {
  const raw = (value ?? '').trim()
  if (raw === '') return null
  const entries = raw.split(/[\s,;]+/u).filter((entry) => entry !== '')
  if (entries.length === 0) return null
  const emails = new Set<string>()
  for (const entry of entries) {
    const email = entry.toLowerCase()
    if (!/^[^@\s]+@[^@\s]+$/u.test(email)) return null
    emails.add(email)
  }
  return emails
}

export function resolveAdminAuthConfig(env: WorkerEnv): AdminAuthConfig | null {
  const adminHostname = normalizedHost(env.ADMIN_HOSTNAME)
  const issuer = normalizedIssuer(env.ACCESS_TEAM_DOMAIN)
  const audience = (env.ACCESS_AUD ?? '').trim()
  const allowedEmails = normalizedEmails(env.ACCESS_ALLOWED_EMAILS)
  if (
    adminHostname === null ||
    issuer === null ||
    audience === '' ||
    allowedEmails === null
  ) {
    return null
  }
  return {
    adminHostname,
    issuer,
    audience,
    allowedEmails,
    certsUrl: new URL('/cdn-cgi/access/certs', issuer),
  }
}

function keyResolver(config: AdminAuthConfig, fetchImpl?: typeof fetch): RemoteJWKSet {
  if (fetchImpl !== undefined) {
    return createRemoteJWKSet(config.certsUrl, {
      [customFetch]: (url, options) => fetchImpl(url, options),
    })
  }
  const cacheKey = config.certsUrl.toString()
  const cached = remoteKeySets.get(cacheKey)
  if (cached !== undefined) return cached
  const resolver = createRemoteJWKSet(config.certsUrl)
  remoteKeySets.set(cacheKey, resolver)
  return resolver
}

export async function verifyAdminAccess(
  request: Request,
  env: WorkerEnv,
  deps: AdminAuthDeps = {},
): Promise<AdminAuthResult> {
  const config = resolveAdminAuthConfig(env)
  if (config === null) {
    return { ok: false, status: 503, body: { code: 'NOT_CONFIGURED' } }
  }

  let requestUrl: URL
  try {
    requestUrl = new URL(request.url)
  } catch {
    return { ok: false, status: 403, body: { code: 'FORBIDDEN' } }
  }
  if (requestUrl.hostname.toLowerCase() !== config.adminHostname) {
    return { ok: false, status: 403, body: { code: 'FORBIDDEN' } }
  }

  const token = request.headers.get('cf-access-jwt-assertion')?.trim() ?? ''
  if (token === '') {
    return { ok: false, status: 401, body: { code: 'UNAUTHORIZED' } }
  }

  try {
    const verified = await jwtVerify(token, keyResolver(config, deps.fetchImpl), {
      issuer: config.issuer,
      audience: config.audience,
      algorithms: ['RS256'],
      ...(deps.now !== undefined ? { currentDate: deps.now() } : {}),
    })
    const email =
      typeof verified.payload.email === 'string'
        ? verified.payload.email.trim().toLowerCase()
        : ''
    if (email === '' || !config.allowedEmails.has(email)) {
      return { ok: false, status: 403, body: { code: 'FORBIDDEN' } }
    }
    return { ok: true, email }
  } catch {
    // 不区分签名、签发者、受众、有效期或公钥获取失败，避免回显校验细节。
    return { ok: false, status: 401, body: { code: 'UNAUTHORIZED' } }
  }
}
