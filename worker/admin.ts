/**
 * 私有运营看板入口：先校验 Access 身份，再分发管理页面、静态资源与只读 API。
 * 任何未授权请求都不会读取 D1 或进入静态资源回退。
 */
import {
  ADMIN_ANALYTICS_PATH,
  ADMIN_PAGE_PATH,
  type AdminErrorResponse,
} from '../src/shared/admin/analytics'
import { verifyAdminAccess, type AdminAuthDeps } from './admin-auth'
import { adminToday, loadAdminAnalytics, parseAdminRange } from './admin-query'
import type { WorkerEnv } from './config'

const ADMIN_CSP =
  "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'"

export function adminHeaders(
  extra: Readonly<Record<string, string>> = {},
): Record<string, string> {
  return {
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Content-Security-Policy': ADMIN_CSP,
    ...extra,
  }
}

function adminJson(
  status: number,
  body: unknown,
  extraHeaders: Readonly<Record<string, string>> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: adminHeaders({
      'Content-Type': 'application/json; charset=utf-8',
      ...extraHeaders,
    }),
  })
}

function adminError(
  status: number,
  code: AdminErrorResponse['code'],
  extraHeaders: Readonly<Record<string, string>> = {},
): Response {
  return adminJson(status, { code }, extraHeaders)
}

export function isAdminPath(pathname: string): boolean {
  return pathname === '/admin' || pathname.startsWith('/admin/')
}

function pagePath(pathname: string): boolean {
  return (
    pathname === ADMIN_PAGE_PATH ||
    pathname === `${ADMIN_PAGE_PATH}/`
  )
}

function assetPath(pathname: string): boolean {
  return pathname.startsWith('/admin/assets/')
}

export async function handleAdminRequest(
  request: Request,
  env: WorkerEnv,
  deps: AdminAuthDeps = {},
): Promise<Response> {
  const auth = await verifyAdminAccess(request, env, deps)
  if (!auth.ok) return adminJson(auth.status, auth.body)

  let url: URL
  try {
    url = new URL(request.url)
  } catch {
    return adminError(400, 'INVALID_INPUT')
  }
  const pathname = url.pathname
  if (!isAdminPath(pathname)) return adminError(404, 'NOT_FOUND')

  if (pathname === '/admin' || pathname === '/admin/') {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return adminError(405, 'METHOD_NOT_ALLOWED', { Allow: 'GET, HEAD' })
    }
    return new Response(null, {
      status: 308,
      headers: adminHeaders({ Location: ADMIN_PAGE_PATH }),
    })
  }

  if (pagePath(pathname) || assetPath(pathname)) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return adminError(405, 'METHOD_NOT_ALLOWED', { Allow: 'GET, HEAD' })
    }
    if (env.ASSETS === undefined) return adminError(503, 'NOT_CONFIGURED')
    const assetUrl = new URL(
      // 通过目录地址读取 index.html：Cloudflare 默认会将 /admin/index.html
      // 重定向到 /admin/，直接把重定向响应交回 ASSETS 会被误判为非 HTML。
      pagePath(pathname) ? '/admin/' : pathname,
      url.origin,
    )
    let assetResponse: Response
    try {
      assetResponse = await env.ASSETS.fetch(new Request(assetUrl, request))
    } catch {
      return adminError(503, 'NOT_CONFIGURED')
    }
    if (assetResponse.status === 404) return adminError(404, 'NOT_FOUND')
    if (pagePath(pathname) && !(assetResponse.headers.get('content-type') ?? '').includes('text/html')) {
      return adminError(404, 'NOT_FOUND')
    }
    const headers = new Headers(assetResponse.headers)
    for (const [name, value] of Object.entries(adminHeaders())) headers.set(name, value)
    return new Response(assetResponse.body, {
      status: assetResponse.status,
      statusText: assetResponse.statusText,
      headers,
    })
  }

  if (pathname === ADMIN_ANALYTICS_PATH) {
    if (request.method !== 'GET') {
      return adminError(405, 'METHOD_NOT_ALLOWED', { Allow: 'GET' })
    }
    const now = deps.now?.() ?? new Date()
    const range = parseAdminRange(url, adminToday(now))
    if (!range.ok) return adminError(400, 'INVALID_INPUT')
    const db = env.PRODUCT_DB
    if (db === undefined) return adminError(503, 'NOT_CONFIGURED')
    try {
      const payload = await loadAdminAnalytics(db, range, now)
      return adminJson(200, payload)
    } catch {
      return adminError(503, 'DATABASE_UNAVAILABLE')
    }
  }

  return adminError(404, 'NOT_FOUND')
}
