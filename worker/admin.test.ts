import {
  exportJWK,
  generateKeyPair,
  SignJWT,
  type GenerateKeyPairResult,
  type JWK,
} from 'jose'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { createWorker } from './app'
import { handleAdminRequest } from './admin'
import type { WorkerEnv } from './config'
import type { D1Database, D1PreparedStatement, D1Result } from './d1'
import { ANALYTICS_PATH, FEEDBACK_PATH, handleProductRequest } from './product'
import { createSqliteTestDb } from './testing/sqlite-d1'
import {
  ADMIN_ANALYTICS_PATH,
  ADMIN_ANALYTICS_VERSION,
  ADMIN_PAGE_PATH,
  ADMIN_RETENTION_DAYS,
  ADMIN_TIMEZONE,
  adminDayBefore,
  adminDayDifference,
  enumerateAdminDays,
  type AdminAnalyticsResponse,
} from '../src/shared/admin/analytics'

const NOW = new Date('2026-12-28T04:00:00.000Z') // 北京时间 2026-12-28 12:00
const NOW_SECONDS = Math.floor(NOW.getTime() / 1000)
const TODAY = '2026-12-28'
const OLDEST_DAY = '2026-09-30' // today - 89 天（90 个自然日窗口的最早一天）
const ADMIN_HOST = 'admin.tarot.test'
const ORIGIN = `https://${ADMIN_HOST}`
const ISSUER = 'https://team.tarot.test'
const AUDIENCE = 'tarot-admin-audience'
const ALLOWED_EMAIL = 'owner@example.com'
const KEY_ID = 'test-access-key'
const JWKS_URL = `${ISSUER}/cdn-cgi/access/certs`

type SigningKey = GenerateKeyPairResult['privateKey']

let signingKey: SigningKey
let otherSigningKey: SigningKey
let publicJwk: JWK

beforeAll(async () => {
  const primary = await generateKeyPair('RS256')
  const other = await generateKeyPair('RS256')
  signingKey = primary.privateKey
  otherSigningKey = other.privateKey
  publicJwk = {
    ...(await exportJWK(primary.publicKey)),
    kid: KEY_ID,
    alg: 'RS256',
    use: 'sig',
  }
})

function createJwksFetch(): {
  readonly fetchImpl: typeof fetch
  readonly spy: ReturnType<typeof vi.fn>
} {
  const spy = vi.fn(
    async (
      _input: Parameters<typeof fetch>[0],
      _init?: Parameters<typeof fetch>[1],
    ): Promise<Response> =>
      new Response(JSON.stringify({ keys: [publicJwk] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
  )
  return { fetchImpl: spy as unknown as typeof fetch, spy }
}

async function signAccessToken(
  options: {
    readonly email?: string | null
    readonly issuer?: string
    readonly audience?: string
    readonly issuedAt?: number
    readonly expiresAt?: number
    readonly key?: SigningKey
  } = {},
): Promise<string> {
  const payload: Record<string, unknown> = {}
  if (options.email !== null) payload.email = options.email ?? ALLOWED_EMAIL
  return new SignJWT(payload)
    .setProtectedHeader({ alg: 'RS256', kid: KEY_ID })
    .setIssuer(options.issuer ?? ISSUER)
    .setAudience(options.audience ?? AUDIENCE)
    .setIssuedAt(options.issuedAt ?? NOW_SECONDS)
    .setExpirationTime(options.expiresAt ?? NOW_SECONDS + 3600)
    .sign(options.key ?? signingKey)
}

function adminEnv(overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    ADMIN_HOSTNAME: ADMIN_HOST,
    ACCESS_TEAM_DOMAIN: ISSUER,
    ACCESS_AUD: AUDIENCE,
    ACCESS_ALLOWED_EMAILS: 'owner@example.com, second@example.com',
    ...overrides,
  }
}

interface SpyDb {
  readonly db: D1Database
  readonly prepare: ReturnType<typeof vi.fn>
  readonly batch: ReturnType<typeof vi.fn>
}

function createBadDb(): SpyDb {
  const prepare = vi.fn((_query: string): D1PreparedStatement => {
    throw new Error('D1 prepare should not be called')
  })
  const batch = vi.fn(
    async (_statements: D1PreparedStatement[]): Promise<D1Result[]> => {
      throw new Error('D1 batch should not be called')
    },
  )
  return {
    prepare,
    batch,
    db: {
      prepare: prepare as unknown as D1Database['prepare'],
      batch: batch as unknown as D1Database['batch'],
    },
  }
}

interface AssetsStub {
  readonly binding: { fetch(request: Request): Promise<Response> }
  readonly fetch: ReturnType<typeof vi.fn>
}

function createAssets(
  options: {
    readonly status?: number
    readonly contentType?: string
    readonly body?: string
    readonly fail?: boolean
  } = {},
): AssetsStub {
  const fetch = vi.fn(async (request: Request): Promise<Response> => {
    if (options.fail === true) throw new Error('assets unavailable')
    const pathname = new URL(request.url).pathname
    const contentType =
      options.contentType ??
      (pathname.endsWith('.js')
        ? 'text/javascript; charset=utf-8'
        : pathname.endsWith('.css')
          ? 'text/css; charset=utf-8'
          : 'text/html; charset=utf-8')
    const body =
      request.method === 'HEAD'
        ? null
        : options.body ??
          (contentType.includes('text/html')
            ? '<!doctype html><title>Admin</title>'
            : '/* asset */')
    return new Response(body, {
      status: options.status ?? 200,
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'public, max-age=600',
      },
    })
  })
  return {
    fetch,
    binding: { fetch: (request: Request) => fetch(request) },
  }
}

function expectAdminHeaders(response: Response): void {
  expect(response.headers.get('cache-control')).toBe('private, no-store')
  expect(response.headers.get('x-content-type-options')).toBe('nosniff')
  expect(response.headers.get('content-security-policy')).toContain(
    "frame-ancestors 'none'",
  )
  expect(response.headers.get('x-frame-options')).toBe('DENY')
  expect(response.headers.get('referrer-policy')).toBe('no-referrer')
  expect(response.headers.get('cross-origin-resource-policy')).toBe('same-origin')
}

async function expectAdminJsonError(
  response: Response,
  status: number,
  code: string,
): Promise<void> {
  expect(response.status).toBe(status)
  expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8')
  expectAdminHeaders(response)
  expect(await response.json()).toEqual({ code })
}

interface AdminRequestOptions {
  readonly method?: string
  readonly token?: string | null
  readonly origin?: string
  readonly env?: WorkerEnv
  readonly fetchImpl?: typeof fetch
}

async function requestAdmin(
  path: string,
  options: AdminRequestOptions = {},
): Promise<Response> {
  const headers = new Headers()
  if (options.token !== null) {
    headers.set('cf-access-jwt-assertion', options.token ?? (await signAccessToken()))
  }
  const request = new Request(`${options.origin ?? ORIGIN}${path}`, {
    method: options.method ?? 'GET',
    headers,
  })
  const fetchImpl = options.fetchImpl ?? createJwksFetch().fetchImpl
  return handleAdminRequest(request, options.env ?? adminEnv(), {
    fetchImpl,
    now: () => NOW,
  })
}

function routeEnv(overrides: Partial<WorkerEnv> = {}): {
  readonly assets: AssetsStub
  readonly env: WorkerEnv
} {
  const testDb = createSqliteTestDb()
  const assets = createAssets()
  const env = adminEnv({
    PRODUCT_DB: testDb.db,
    ASSETS: assets.binding,
    ...overrides,
  })
  return { assets, env }
}

let idCounter = 0
function testId(): string {
  idCounter += 1
  return `00000000-0000-4000-8000-${idCounter.toString(16).padStart(12, '0')}`
}

async function postProduct(
  path: string,
  body: unknown,
  at: Date,
  env: WorkerEnv,
): Promise<Response> {
  const response = await handleProductRequest(
    new Request(`${ORIGIN}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify(body),
    }),
    env,
    path,
    { now: () => at, clientKey: () => '198.51.100.7' },
  )
  if (response === null) throw new Error(`expected product response for ${path}`)
  return response
}

describe('管理端 Access 身份校验', () => {
  it('接受本地 JWKS 验签的合法 RS256 token，并规范化白名单邮箱', async () => {
    const assets = createAssets()
    const env = adminEnv({ ASSETS: assets.binding })
    const jwks = createJwksFetch()
    const response = await requestAdmin(ADMIN_PAGE_PATH, {
      env,
      fetchImpl: jwks.fetchImpl,
    })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/html')
    expectAdminHeaders(response)
    expect(jwks.spy).toHaveBeenCalled()
    expect(jwks.spy.mock.calls[0]?.[0]).toBe(JWKS_URL)

    const upper = await requestAdmin(ADMIN_PAGE_PATH, {
      env,
      fetchImpl: jwks.fetchImpl,
      token: await signAccessToken({ email: 'OWNER@Example.COM' }),
    })
    expect(upper.status).toBe(200)
  })

  it('缺失 token 返回 401，且不访问 JWKS、D1 或静态资源', async () => {
    const bad = createBadDb()
    const assets = createAssets()
    const jwks = createJwksFetch()
    const env = adminEnv({ PRODUCT_DB: bad.db, ASSETS: assets.binding })
    const response = await requestAdmin(
      `${ADMIN_ANALYTICS_PATH}?from=${TODAY}&to=${TODAY}`,
      { env, token: null, fetchImpl: jwks.fetchImpl },
    )
    await expectAdminJsonError(response, 401, 'UNAUTHORIZED')
    expect(jwks.spy).not.toHaveBeenCalled()
    expect(bad.prepare).not.toHaveBeenCalled()
    expect(bad.batch).not.toHaveBeenCalled()
    expect(assets.fetch).not.toHaveBeenCalled()
  })

  it('错误签名返回 401，且不访问 D1', async () => {
    const bad = createBadDb()
    const assets = createAssets()
    const env = adminEnv({ PRODUCT_DB: bad.db, ASSETS: assets.binding })
    const response = await requestAdmin(
      `${ADMIN_ANALYTICS_PATH}?from=${TODAY}&to=${TODAY}`,
      { env, token: await signAccessToken({ key: otherSigningKey }) },
    )
    await expectAdminJsonError(response, 401, 'UNAUTHORIZED')
    expect(bad.prepare).not.toHaveBeenCalled()
    expect(bad.batch).not.toHaveBeenCalled()
    expect(assets.fetch).not.toHaveBeenCalled()
  })

  it('错误 issuer 返回 401，且不访问 D1', async () => {
    const bad = createBadDb()
    const assets = createAssets()
    const env = adminEnv({ PRODUCT_DB: bad.db, ASSETS: assets.binding })
    const response = await requestAdmin(
      `${ADMIN_ANALYTICS_PATH}?from=${TODAY}&to=${TODAY}`,
      { env, token: await signAccessToken({ issuer: 'https://evil.example' }) },
    )
    await expectAdminJsonError(response, 401, 'UNAUTHORIZED')
    expect(bad.prepare).not.toHaveBeenCalled()
    expect(bad.batch).not.toHaveBeenCalled()
    expect(assets.fetch).not.toHaveBeenCalled()
  })

  it('错误 audience 返回 401，且不访问 D1', async () => {
    const bad = createBadDb()
    const assets = createAssets()
    const env = adminEnv({ PRODUCT_DB: bad.db, ASSETS: assets.binding })
    const response = await requestAdmin(
      `${ADMIN_ANALYTICS_PATH}?from=${TODAY}&to=${TODAY}`,
      { env, token: await signAccessToken({ audience: 'other-audience' }) },
    )
    await expectAdminJsonError(response, 401, 'UNAUTHORIZED')
    expect(bad.prepare).not.toHaveBeenCalled()
    expect(bad.batch).not.toHaveBeenCalled()
    expect(assets.fetch).not.toHaveBeenCalled()
  })

  it('过期 token 返回 401，且不访问 D1', async () => {
    const bad = createBadDb()
    const assets = createAssets()
    const env = adminEnv({ PRODUCT_DB: bad.db, ASSETS: assets.binding })
    const response = await requestAdmin(
      `${ADMIN_ANALYTICS_PATH}?from=${TODAY}&to=${TODAY}`,
      {
        env,
        token: await signAccessToken({
          issuedAt: NOW_SECONDS - 7200,
          expiresAt: NOW_SECONDS - 3600,
        }),
      },
    )
    await expectAdminJsonError(response, 401, 'UNAUTHORIZED')
    expect(bad.prepare).not.toHaveBeenCalled()
    expect(bad.batch).not.toHaveBeenCalled()
    expect(assets.fetch).not.toHaveBeenCalled()
  })

  it('邮箱不在白名单返回 403，且不访问 D1', async () => {
    const bad = createBadDb()
    const assets = createAssets()
    const env = adminEnv({ PRODUCT_DB: bad.db, ASSETS: assets.binding })
    const jwks = createJwksFetch()
    const response = await requestAdmin(
      `${ADMIN_ANALYTICS_PATH}?from=${TODAY}&to=${TODAY}`,
      {
        env,
        fetchImpl: jwks.fetchImpl,
        token: await signAccessToken({ email: 'intruder@example.com' }),
      },
    )
    await expectAdminJsonError(response, 403, 'FORBIDDEN')
    expect(jwks.spy).toHaveBeenCalled()
    expect(bad.prepare).not.toHaveBeenCalled()
    expect(bad.batch).not.toHaveBeenCalled()
    expect(assets.fetch).not.toHaveBeenCalled()
  })

  it('缺失邮箱声明返回 403，且不访问 D1', async () => {
    const bad = createBadDb()
    const assets = createAssets()
    const env = adminEnv({ PRODUCT_DB: bad.db, ASSETS: assets.binding })
    const response = await requestAdmin(
      `${ADMIN_ANALYTICS_PATH}?from=${TODAY}&to=${TODAY}`,
      { env, token: await signAccessToken({ email: null }) },
    )
    await expectAdminJsonError(response, 403, 'FORBIDDEN')
    expect(bad.prepare).not.toHaveBeenCalled()
    expect(bad.batch).not.toHaveBeenCalled()
    expect(assets.fetch).not.toHaveBeenCalled()
  })

  it('请求主机名不是 ADMIN_HOSTNAME 返回 403，且不访问 D1', async () => {
    const bad = createBadDb()
    const assets = createAssets()
    const jwks = createJwksFetch()
    const env = adminEnv({ PRODUCT_DB: bad.db, ASSETS: assets.binding })
    const response = await requestAdmin(
      `${ADMIN_ANALYTICS_PATH}?from=${TODAY}&to=${TODAY}`,
      {
        env,
        origin: 'https://other.tarot.test',
        fetchImpl: jwks.fetchImpl,
        token: await signAccessToken(),
      },
    )
    await expectAdminJsonError(response, 403, 'FORBIDDEN')
    expect(jwks.spy).not.toHaveBeenCalled()
    expect(bad.prepare).not.toHaveBeenCalled()
    expect(bad.batch).not.toHaveBeenCalled()
    expect(assets.fetch).not.toHaveBeenCalled()
  })

  it('四项 Access 配置任一缺失或为空返回 503，且不访问 JWKS、D1 或静态资源', async () => {
    const token = await signAccessToken()
    const missingConfigs: Partial<WorkerEnv>[] = [
      { ADMIN_HOSTNAME: undefined },
      { ADMIN_HOSTNAME: '' },
      { ACCESS_TEAM_DOMAIN: undefined },
      { ACCESS_TEAM_DOMAIN: '' },
      { ACCESS_AUD: undefined },
      { ACCESS_AUD: '' },
      { ACCESS_ALLOWED_EMAILS: undefined },
      { ACCESS_ALLOWED_EMAILS: '' },
    ]
    for (const override of missingConfigs) {
      const bad = createBadDb()
      const assets = createAssets()
      const jwks = createJwksFetch()
      const env = adminEnv({
        PRODUCT_DB: bad.db,
        ASSETS: assets.binding,
        ...override,
      })
      const response = await requestAdmin(
        `${ADMIN_ANALYTICS_PATH}?from=${TODAY}&to=${TODAY}`,
        { env, token, fetchImpl: jwks.fetchImpl },
      )
      await expectAdminJsonError(response, 503, 'NOT_CONFIGURED')
      expect(jwks.spy).not.toHaveBeenCalled()
      expect(bad.prepare).not.toHaveBeenCalled()
      expect(bad.batch).not.toHaveBeenCalled()
      expect(assets.fetch).not.toHaveBeenCalled()
    }
  })
})

describe('管理页面与只读 API 路由', () => {
  it('页面路由只请求规范目录 /admin/，返回 HTML 并覆盖安全响应头', async () => {
    const { assets, env } = routeEnv()
    const response = await requestAdmin(ADMIN_PAGE_PATH, { env })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(await response.text()).toContain('<title>Admin</title>')
    expectAdminHeaders(response)
    expect(assets.fetch).toHaveBeenCalledTimes(1)
    const forwarded = assets.fetch.mock.calls[0]?.[0] as Request
    expect(new URL(forwarded.url).pathname).toBe('/admin/')
    expect(forwarded.method).toBe('GET')

    assets.fetch.mockClear()
    const trailing = await requestAdmin(`${ADMIN_PAGE_PATH}/`, { env })
    expect(trailing.status).toBe(200)
    expectAdminHeaders(trailing)
    expect(assets.fetch).toHaveBeenCalledTimes(1)
    expect(
      new URL((assets.fetch.mock.calls[0]?.[0] as Request).url).pathname,
    ).toBe('/admin/')

    assets.fetch.mockClear()
    const asset = await requestAdmin('/admin/assets/app.js', { env })
    expect(asset.status).toBe(200)
    expect(asset.headers.get('content-type')).toContain('javascript')
    expectAdminHeaders(asset)
    expect(
      new URL((assets.fetch.mock.calls[0]?.[0] as Request).url).pathname,
    ).toBe('/admin/assets/app.js')
  })

  it('页面资源不是 HTML 时返回 404，不把非页面内容当作看板页面', async () => {
    const assets = createAssets({ contentType: 'application/json; charset=utf-8' })
    const env = adminEnv({ ASSETS: assets.binding })
    const response = await requestAdmin(ADMIN_PAGE_PATH, { env })
    await expectAdminJsonError(response, 404, 'NOT_FOUND')
    expect(assets.fetch).toHaveBeenCalledTimes(1)
  })

  it('按 Cloudflare 规范目录读取页面，不把 index.html 的重定向误判为 404', async () => {
    const fetch = vi.fn(async (request: Request): Promise<Response> => {
      const pathname = new URL(request.url).pathname
      if (pathname === '/admin/index.html') {
        return new Response(null, { status: 307, headers: { Location: '/admin/' } })
      }
      if (pathname === '/admin/') {
        return new Response('<!doctype html><title>Admin</title>', {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        })
      }
      return new Response(null, { status: 404 })
    })
    const env = adminEnv({ ASSETS: { fetch } })
    const response = await requestAdmin(ADMIN_PAGE_PATH, { env })

    expect(response.status).toBe(200)
    expect(await response.text()).toContain('<title>Admin</title>')
    expectAdminHeaders(response)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(new URL((fetch.mock.calls[0]?.[0] as Request).url).pathname).toBe('/admin/')
  })

  it('静态资源 404 映射为 404，ASSETS 异常映射为 503 且不回显内部信息', async () => {
    const missingAssets = createAssets({ status: 404 })
    const missing = await requestAdmin(ADMIN_PAGE_PATH, {
      env: adminEnv({ ASSETS: missingAssets.binding }),
    })
    await expectAdminJsonError(missing, 404, 'NOT_FOUND')

    const failingAssets = createAssets({ fail: true })
    const failing = await requestAdmin(ADMIN_PAGE_PATH, {
      env: adminEnv({ ASSETS: failingAssets.binding }),
    })
    await expectAdminJsonError(failing, 503, 'NOT_CONFIGURED')
  })

  it('非 GET/HEAD 的管理页面返回 405 且不访问 ASSETS 或 D1；HEAD 允许', async () => {
    const bad = createBadDb()
    const assets = createAssets()
    const env = adminEnv({ PRODUCT_DB: bad.db, ASSETS: assets.binding })
    const response = await requestAdmin(ADMIN_PAGE_PATH, { env, method: 'POST' })
    await expectAdminJsonError(response, 405, 'METHOD_NOT_ALLOWED')
    expect(response.headers.get('allow')).toBe('GET, HEAD')
    expect(assets.fetch).not.toHaveBeenCalled()
    expect(bad.prepare).not.toHaveBeenCalled()
    expect(bad.batch).not.toHaveBeenCalled()

    const head = await requestAdmin(ADMIN_PAGE_PATH, { env, method: 'HEAD' })
    expect(head.status).toBe(200)
    expectAdminHeaders(head)
    expect(assets.fetch).toHaveBeenCalledTimes(1)
    expect((assets.fetch.mock.calls[0]?.[0] as Request).method).toBe('HEAD')
  })

  it('/admin 与 /admin/ 返回 308 到 /admin/analytics，非 GET/HEAD 为 405', async () => {
    const bad = createBadDb()
    const assets = createAssets()
    const env = adminEnv({ PRODUCT_DB: bad.db, ASSETS: assets.binding })
    for (const path of ['/admin', '/admin/']) {
      const response = await requestAdmin(path, { env })
      expect(response.status).toBe(308)
      expect(response.headers.get('location')).toBe(ADMIN_PAGE_PATH)
      expectAdminHeaders(response)
      expect(await response.text()).toBe('')
    }
    const post = await requestAdmin('/admin', { env, method: 'POST' })
    await expectAdminJsonError(post, 405, 'METHOD_NOT_ALLOWED')
    expect(post.headers.get('allow')).toBe('GET, HEAD')
    expect(assets.fetch).not.toHaveBeenCalled()
    expect(bad.prepare).not.toHaveBeenCalled()
    expect(bad.batch).not.toHaveBeenCalled()
  })

  it('管理 API 仅接受 GET；非 GET 返回 405 且不访问 D1', async () => {
    const bad = createBadDb()
    const assets = createAssets()
    const env = adminEnv({ PRODUCT_DB: bad.db, ASSETS: assets.binding })
    for (const method of ['POST', 'HEAD', 'DELETE']) {
      const response = await requestAdmin(
        `${ADMIN_ANALYTICS_PATH}?from=${TODAY}&to=${TODAY}`,
        { env, method },
      )
      await expectAdminJsonError(response, 405, 'METHOD_NOT_ALLOWED')
      expect(response.headers.get('allow')).toBe('GET')
    }
    expect(bad.prepare).not.toHaveBeenCalled()
    expect(bad.batch).not.toHaveBeenCalled()
    expect(assets.fetch).not.toHaveBeenCalled()
  })

  it('未知管理路径返回 404，不落到 ASSETS，也不访问 D1', async () => {
    const bad = createBadDb()
    const assets = createAssets()
    const env = adminEnv({ PRODUCT_DB: bad.db, ASSETS: assets.binding })
    for (const path of [
      '/admin/unknown',
      '/admin/api/v1/other',
      '/admin/analytics/extra',
    ]) {
      const response = await requestAdmin(path, { env })
      await expectAdminJsonError(response, 404, 'NOT_FOUND')
    }
    expect(assets.fetch).not.toHaveBeenCalled()
    expect(bad.prepare).not.toHaveBeenCalled()
    expect(bad.batch).not.toHaveBeenCalled()
  })
})

describe('管理只读查询的输入校验与数据库失败处理', () => {
  it('严格拒绝缺失、未知、重复、非法日期、倒序、未来与早于 90 天窗口的参数，且不访问 D1', async () => {
    const bad = createBadDb()
    const assets = createAssets()
    const env = adminEnv({ PRODUCT_DB: bad.db, ASSETS: assets.binding })
    const invalidQueries = [
      '',
      `?from=${TODAY}`,
      `?to=${TODAY}`,
      `?from=2026-12-20&to=${TODAY}&tz=UTC`,
      `?from=2026-12-20&from=2026-12-20&to=${TODAY}`,
      `?from=2026-12-20&to=${TODAY}&to=${TODAY}`,
      `?from=2026-12-20&to=${TODAY}&extra=`,
      '?from=2026-02-31&to=2026-12-28',
      '?from=2026-12-20&to=2026-02-29',
      '?from=2026-9-30&to=2026-12-28',
      '?from=2026-12-20&to=2026-12-28T00:00:00Z',
      `?from=${TODAY}&to=2026-12-27`,
      `?from=${TODAY}&to=2026-12-29`,
      '?from=2026-12-29&to=2026-12-29',
      `?from=2026-09-29&to=${TODAY}`,
    ]
    for (const query of invalidQueries) {
      const response = await requestAdmin(`${ADMIN_ANALYTICS_PATH}${query}`, { env })
      await expectAdminJsonError(response, 400, 'INVALID_INPUT')
    }
    expect(bad.prepare).not.toHaveBeenCalled()
    expect(bad.batch).not.toHaveBeenCalled()
    expect(assets.fetch).not.toHaveBeenCalled()
  })

  it('今天与 today-89 边界合法；没有上期数据时 comparable=false，窗口外为 null', async () => {
    const { assets, env } = routeEnv()
    const fullRange = await requestAdmin(
      `${ADMIN_ANALYTICS_PATH}?from=${OLDEST_DAY}&to=${TODAY}`,
      { env },
    )
    expect(fullRange.status).toBe(200)
    expect(fullRange.headers.get('content-type')).toBe('application/json; charset=utf-8')
    expectAdminHeaders(fullRange)
    const full = (await fullRange.json()) as AdminAnalyticsResponse
    expect(full.version).toBe(ADMIN_ANALYTICS_VERSION)
    expect(full.generatedAt).toBe(NOW.toISOString())
    expect(full.timezone).toBe(ADMIN_TIMEZONE)
    expect(full.today).toBe(TODAY)
    expect(full.retention).toEqual({
      oldestDay: OLDEST_DAY,
      days: ADMIN_RETENTION_DAYS,
    })
    expect(full.window).toEqual({
      from: OLDEST_DAY,
      to: TODAY,
      days: enumerateAdminDays(OLDEST_DAY, TODAY),
    })
    expect(full.window.days).toHaveLength(90)
    expect(full.window.days[0]).toBe(OLDEST_DAY)
    expect(full.window.days.at(-1)).toBe(TODAY)
    expect(full.previous.from).toBe(adminDayBefore(OLDEST_DAY, 90))
    expect(full.previous.from).toBe('2026-07-02')
    expect(full.previous.to).toBe(adminDayBefore(OLDEST_DAY, 1))
    expect(full.previous.to).toBe('2026-09-29')
    expect(full.previous.comparable).toBe(false)
    expect(full.previous.data).toBeNull()
    expect(full.current).toEqual({ metrics: [], feedback: [], hasData: false })
    expect(assets.fetch).not.toHaveBeenCalled()

    // 今天单日合法；上期在保留窗口内但没有任何数据：data 非 null 且 hasData=false。
    const todayOnly = await requestAdmin(
      `${ADMIN_ANALYTICS_PATH}?from=${TODAY}&to=${TODAY}`,
      { env },
    )
    expect(todayOnly.status).toBe(200)
    const todayPayload = (await todayOnly.json()) as AdminAnalyticsResponse
    expect(todayPayload.window.days).toEqual([TODAY])
    expect(todayPayload.previous).toEqual({
      from: adminDayBefore(TODAY, 1),
      to: adminDayBefore(TODAY, 1),
      comparable: false,
      data: { metrics: [], feedback: [], hasData: false },
    })

    // today-89 单日也合法，但上期整体超出保留窗口。
    const oldestOnly = await requestAdmin(
      `${ADMIN_ANALYTICS_PATH}?from=${OLDEST_DAY}&to=${OLDEST_DAY}`,
      { env },
    )
    expect(oldestOnly.status).toBe(200)
    const oldestPayload = (await oldestOnly.json()) as AdminAnalyticsResponse
    expect(oldestPayload.window.days).toEqual([OLDEST_DAY])
    expect(oldestPayload.previous.comparable).toBe(false)
    expect(oldestPayload.previous.data).toBeNull()
  })

  it('PRODUCT_DB 缺失返回 503 NOT_CONFIGURED；D1 异常返回 503 且不泄漏内部文本', async () => {
    const assets = createAssets()
    const missing = await requestAdmin(
      `${ADMIN_ANALYTICS_PATH}?from=${TODAY}&to=${TODAY}`,
      { env: adminEnv({ ASSETS: assets.binding }) },
    )
    await expectAdminJsonError(missing, 503, 'NOT_CONFIGURED')
    expect(assets.fetch).not.toHaveBeenCalled()

    const secret = 'SQLITE_INTERNAL_DETAIL_should_never_leak'
    const testDb = createSqliteTestDb()
    const failingDbs: D1Database[] = [
      {
        prepare: () => {
          throw new Error(secret)
        },
        batch: async () => {
          throw new Error(secret)
        },
      },
      {
        prepare: (query) => testDb.db.prepare(query),
        batch: async () => {
          throw new Error(secret)
        },
      },
    ]
    for (const db of failingDbs) {
      const response = await requestAdmin(
        `${ADMIN_ANALYTICS_PATH}?from=${TODAY}&to=${TODAY}`,
        { env: adminEnv({ PRODUCT_DB: db, ASSETS: assets.binding }) },
      )
      expect(response.status).toBe(503)
      expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8')
      expectAdminHeaders(response)
      const text = await response.text()
      expect(JSON.parse(text)).toEqual({ code: 'DATABASE_UNAVAILABLE' })
      expect(text).not.toContain(secret)
      expect(text).not.toContain('SQLITE_INTERNAL')
    }
    expect(assets.fetch).not.toHaveBeenCalled()
  })
})

describe('管理只读聚合数据', () => {
  it('按北京时间 metric_day 聚合跨 UTC 日界记录，输出等长相邻上期并保留分组与 day_offset', async () => {
    const testDb = createSqliteTestDb()
    const assets = createAssets()
    const env = adminEnv({
      PRODUCT_DB: testDb.db,
      ASSETS: assets.binding,
      ANALYTICS_ENABLED: 'true',
      FEEDBACK_ENABLED: 'true',
      ANALYTICS_RATE_LIMITER: { limit: vi.fn(async () => ({ success: true })) },
      FEEDBACK_RATE_LIMITER: { limit: vi.fn(async () => ({ success: true })) },
      APP_RELEASE_VERSION: 'release-a',
    })

    // 同一 UTC 日 2026-12-27 的两条记录，在北京时间分属 12-27 23:30 与 12-28 00:30。
    const beforeUtcMidnight = new Date('2026-12-27T15:30:00.000Z')
    const afterUtcMidnight = new Date('2026-12-27T16:30:00.000Z')
    const beforeEvents = [
      { eventId: testId(), name: 'visit_started', day: '2026-12-27' },
      { eventId: testId(), name: 'visit_started', day: '2026-12-27' },
    ]
    expect(
      (
        await postProduct(
          ANALYTICS_PATH,
          { v: 1, events: beforeEvents },
          beforeUtcMidnight,
          env,
        )
      ).status,
    ).toBe(204)
    expect(
      (
        await postProduct(
          ANALYTICS_PATH,
          {
            v: 1,
            events: [{ eventId: testId(), name: 'visit_started', day: '2026-12-28' }],
          },
          afterUtcMidnight,
          env,
        )
      ).status,
    ).toBe(204)

    // 同一 cohort 日、不同 day_offset 的归因记录；重复事件验证聚合计数。
    const cohortEvents = [
      { eventId: testId(), name: 'first_return_visit', day: '2026-12-01', offset: 26 },
      { eventId: testId(), name: 'first_return_visit', day: '2026-12-01', offset: 26 },
      { eventId: testId(), name: 'first_return_visit', day: '2026-12-01', offset: 27 },
    ]
    expect(
      (
        await postProduct(
          ANALYTICS_PATH,
          { v: 1, events: cohortEvents },
          NOW,
          env,
        )
      ).status,
    ).toBe(204)

    // 反馈同样在 UTC 日界两侧写入，验证 rating_day 采用北京时间并生成 release/prompt 分组。
    const ratingBody = {
      v: 1,
      action: 'rate',
      feedbackId: testId(),
      rating: 'helpful',
      promptVersion: 'reading-zh-v5',
    }
    expect(
      (await postProduct(FEEDBACK_PATH, ratingBody, beforeUtcMidnight, env)).status,
    ).toBe(204)
    expect(
      (
        await postProduct(
          FEEDBACK_PATH,
          { ...ratingBody, feedbackId: testId() },
          afterUtcMidnight,
          env,
        )
      ).status,
    ).toBe(204)

    const insertMetric = testDb.sqlite.prepare(
      `INSERT INTO metric_counts (metric_day, name, day_offset, count) VALUES (?, ?, ?, ?)`,
    )
    insertMetric.run('2026-11-03', 'visit_started', 0, 5)
    insertMetric.run('2026-11-30', 'reading_completed', 0, 4)
    insertMetric.run('2026-11-30', 'first_return_visit', 30, 2)
    insertMetric.run('2026-11-02', 'visit_started', 0, 99) // 窗口之外

    const insertFeedback = testDb.sqlite.prepare(
      `INSERT INTO feedback_counts (rating_day, release_version, prompt_version, rating, count)
       VALUES (?, ?, ?, ?, ?)`,
    )
    // 当前窗口：不同 release 与不同 prompt 必须保留为独立分组。
    insertFeedback.run('2026-12-27', 'release-b', 'reading-zh-v4', 'rating_total', 2)
    insertFeedback.run('2026-12-27', 'release-b', 'reading-zh-v4', 'helpful', 2)
    insertFeedback.run('2026-12-28', 'release-a', 'reading-zh-v4', 'rating_total', 1)
    insertFeedback.run('2026-12-28', 'release-a', 'reading-zh-v4', 'not_helpful', 1)
    // 上期窗口。
    insertFeedback.run('2026-11-30', 'release-a', 'reading-zh-v5', 'rating_total', 2)
    insertFeedback.run('2026-11-30', 'release-a', 'reading-zh-v5', 'helpful', 2)
    insertFeedback.run('2026-11-30', 'release-2026-11', 'reading-zh-v4', 'rating_total', 1)
    insertFeedback.run('2026-11-30', 'release-2026-11', 'reading-zh-v4', 'helpful', 1)
    // 窗口之外。
    insertFeedback.run('2026-11-02', 'release-a', 'reading-zh-v5', 'helpful', 99)

    // 凭据表中的哨兵数据：接口不应读取，也不应出现在响应中。
    const sentinelEventId = 'receipt-sentinel-event-id'
    const sentinelFeedbackId = 'receipt-sentinel-feedback-id'
    testDb.sqlite
      .prepare(
        `INSERT INTO event_receipts
           (event_id, name, occurred_day, attribution_day, day_offset, created_at)
         VALUES (?, 'visit_started', ?, ?, 0, 0)`,
      )
      .run(sentinelEventId, '2026-12-29', '2026-12-29')
    testDb.sqlite
      .prepare(
        `INSERT INTO feedback_receipts
           (feedback_id, rating, prompt_version, release_version, rating_day, reasons, reasons_updated_at, created_at)
         VALUES (?, 'helpful', 'reading-zh-v5', 'release-a', ?, NULL, NULL, 0)`,
      )
      .run(sentinelFeedbackId, '2026-12-29')

    const prepared: string[] = []
    const bound: Array<{ readonly query: string; readonly values: readonly unknown[] }> = []
    const recordedDb: D1Database = {
      prepare(query: string): D1PreparedStatement {
        prepared.push(query)
        const real = testDb.db.prepare(query)
        return {
          bind(...values: unknown[]): D1PreparedStatement {
            bound.push({ query, values })
            return real.bind(...values)
          },
        } as unknown as D1PreparedStatement
      },
      batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
        return testDb.db.batch<T>(statements)
      },
    }

    const currentFrom = '2026-12-01'
    const response = await requestAdmin(
      `${ADMIN_ANALYTICS_PATH}?from=${currentFrom}&to=${TODAY}`,
      { env: { ...env, PRODUCT_DB: recordedDb } },
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8')
    expectAdminHeaders(response)
    const responseText = await response.text()
    const payload = JSON.parse(responseText) as AdminAnalyticsResponse

    const currentDays = enumerateAdminDays(currentFrom, TODAY)
    const dayCount = currentDays.length
    const previousFrom = adminDayBefore(currentFrom, dayCount)
    const previousTo = adminDayBefore(currentFrom, 1)

    expect(payload.version).toBe(ADMIN_ANALYTICS_VERSION)
    expect(payload.generatedAt).toBe(NOW.toISOString())
    expect(payload.timezone).toBe(ADMIN_TIMEZONE)
    expect(payload.today).toBe(TODAY)
    expect(payload.retention).toEqual({
      oldestDay: OLDEST_DAY,
      days: ADMIN_RETENTION_DAYS,
    })
    expect(payload.window).toEqual({
      from: currentFrom,
      to: TODAY,
      days: currentDays,
    })
    expect(dayCount).toBe(28)
    expect(payload.previous.from).toBe('2026-11-03')
    expect(payload.previous.to).toBe('2026-11-30')
    expect(payload.previous.from).toBe(previousFrom)
    expect(payload.previous.to).toBe(previousTo)
    expect(payload.previous.to).toBe(adminDayBefore(payload.window.from, 1))
    expect(payload.previous.from).toBe(
      adminDayBefore(payload.window.from, payload.window.days.length),
    )
    expect(
      adminDayDifference(payload.previous.from, payload.previous.to) + 1,
    ).toBe(payload.window.days.length)
    expect(
      enumerateAdminDays(payload.previous.from, payload.previous.to),
    ).toHaveLength(payload.window.days.length)
    expect(payload.previous.comparable).toBe(true)
    expect(payload.previous.data).not.toBeNull()

    expect(payload.current).toEqual({
      metrics: [
        { day: '2026-12-01', name: 'first_return_visit', dayOffset: 26, count: 2 },
        { day: '2026-12-01', name: 'first_return_visit', dayOffset: 27, count: 1 },
        { day: '2026-12-27', name: 'visit_started', dayOffset: 0, count: 2 },
        { day: '2026-12-28', name: 'visit_started', dayOffset: 0, count: 1 },
      ],
      feedback: [
        {
          day: '2026-12-27',
          releaseVersion: 'release-a',
          promptVersion: 'reading-zh-v5',
          rating: 'helpful',
          count: 1,
        },
        {
          day: '2026-12-27',
          releaseVersion: 'release-a',
          promptVersion: 'reading-zh-v5',
          rating: 'rating_total',
          count: 1,
        },
        {
          day: '2026-12-27',
          releaseVersion: 'release-b',
          promptVersion: 'reading-zh-v4',
          rating: 'helpful',
          count: 2,
        },
        {
          day: '2026-12-27',
          releaseVersion: 'release-b',
          promptVersion: 'reading-zh-v4',
          rating: 'rating_total',
          count: 2,
        },
        {
          day: '2026-12-28',
          releaseVersion: 'release-a',
          promptVersion: 'reading-zh-v4',
          rating: 'not_helpful',
          count: 1,
        },
        {
          day: '2026-12-28',
          releaseVersion: 'release-a',
          promptVersion: 'reading-zh-v4',
          rating: 'rating_total',
          count: 1,
        },
        {
          day: '2026-12-28',
          releaseVersion: 'release-a',
          promptVersion: 'reading-zh-v5',
          rating: 'helpful',
          count: 1,
        },
        {
          day: '2026-12-28',
          releaseVersion: 'release-a',
          promptVersion: 'reading-zh-v5',
          rating: 'rating_total',
          count: 1,
        },
      ],
      hasData: true,
    })
    expect(payload.previous.data).toEqual({
      metrics: [
        { day: '2026-11-03', name: 'visit_started', dayOffset: 0, count: 5 },
        { day: '2026-11-30', name: 'first_return_visit', dayOffset: 30, count: 2 },
        { day: '2026-11-30', name: 'reading_completed', dayOffset: 0, count: 4 },
      ],
      feedback: [
        {
          day: '2026-11-30',
          releaseVersion: 'release-2026-11',
          promptVersion: 'reading-zh-v4',
          rating: 'helpful',
          count: 1,
        },
        {
          day: '2026-11-30',
          releaseVersion: 'release-2026-11',
          promptVersion: 'reading-zh-v4',
          rating: 'rating_total',
          count: 1,
        },
        {
          day: '2026-11-30',
          releaseVersion: 'release-a',
          promptVersion: 'reading-zh-v5',
          rating: 'helpful',
          count: 2,
        },
        {
          day: '2026-11-30',
          releaseVersion: 'release-a',
          promptVersion: 'reading-zh-v5',
          rating: 'rating_total',
          count: 2,
        },
      ],
      hasData: true,
    })
    expect(responseText).not.toContain(sentinelEventId)
    expect(responseText).not.toContain(sentinelFeedbackId)
    expect(responseText).not.toContain('receipt-sentinel')
    expect(assets.fetch).not.toHaveBeenCalled()

    // 只执行四个只读 SELECT，且只查两张聚合表；四个参数绑定分别对应当前与上期窗口。
    expect(prepared).toHaveLength(4)
    for (const query of prepared) {
      expect(query).toMatch(/^\s*SELECT\b/iu)
      expect(query).toMatch(/\bFROM\s+(metric_counts|feedback_counts)\b/iu)
      expect(query).not.toMatch(/event_receipts|feedback_receipts/iu)
      expect(query).not.toMatch(
        /\b(?:INSERT|UPDATE|DELETE|REPLACE|DROP|ALTER|CREATE|PRAGMA|ATTACH|DETACH)\b/iu,
      )
    }
    expect(prepared[0]).toContain('FROM metric_counts')
    expect(prepared[1]).toContain('FROM feedback_counts')
    expect(prepared[2]).toContain('FROM metric_counts')
    expect(prepared[3]).toContain('FROM feedback_counts')
    expect(bound).toEqual([
      { query: prepared[0], values: [currentFrom, TODAY] },
      { query: prepared[1], values: [currentFrom, TODAY] },
      { query: prepared[2], values: [previousFrom, previousTo] },
      { query: prepared[3], values: [previousFrom, previousTo] },
    ])
  })
})

describe('createWorker 集成：管理路由优先级与公开路径回归', () => {
  it('管理请求由 Worker 优先处理且不进入 AI 日志；公开静态与反馈路径保持原行为', async () => {
    const testDb = createSqliteTestDb()
    const assetsFetch = vi.fn(async (request: Request): Promise<Response> => {
      const pathname = new URL(request.url).pathname
      if (pathname === '/admin/' || pathname.startsWith('/admin/assets/')) {
        return new Response(
          request.method === 'HEAD' ? null : '<!doctype html><title>Admin</title>',
          {
            status: 200,
            headers: {
              'Content-Type': 'text/html; charset=utf-8',
              'Cache-Control': 'public, max-age=600',
            },
          },
        )
      }
      return new Response(
        request.method === 'HEAD' ? null : '<!doctype html><title>Public</title>',
        {
          status: 200,
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'public, max-age=60',
            'X-Public': 'yes',
          },
        },
      )
    })
    const limit = vi.fn(async () => ({ success: true }))
    const env: WorkerEnv = adminEnv({
      PRODUCT_DB: testDb.db,
      ASSETS: { fetch: assetsFetch },
      FEEDBACK_ENABLED: 'true',
      FEEDBACK_RATE_LIMITER: { limit },
      APP_RELEASE_VERSION: 'test-release',
    })
    const log = vi.fn()
    const jwks = createJwksFetch()
    const worker = createWorker({
      fetchImpl: jwks.fetchImpl,
      now: () => NOW.getTime(),
      logger: { log },
    })
    const token = await signAccessToken()
    const adminHeadersInit = { 'cf-access-jwt-assertion': token }

    // 未授权 /admin 请求在 Worker 内拒绝，绝不落到静态资源。
    const unauthorized = await worker.fetch(
      new Request(`${ORIGIN}${ADMIN_PAGE_PATH}`),
      env,
    )
    expect(unauthorized.status).toBe(401)
    expect(await unauthorized.json()).toEqual({ code: 'UNAUTHORIZED' })
    expectAdminHeaders(unauthorized)
    expect(unauthorized.headers.get('x-robots-tag')).toBe('noindex, nofollow, noarchive')
    expect(assetsFetch).not.toHaveBeenCalled()
    expect(log).not.toHaveBeenCalled()

    // 授权页面由 Worker 映射到规范目录，不进入 AI 日志。
    const page = await worker.fetch(
      new Request(`${ORIGIN}${ADMIN_PAGE_PATH}`, { headers: adminHeadersInit }),
      env,
    )
    expect(page.status).toBe(200)
    expect(await page.text()).toContain('Admin')
    expectAdminHeaders(page)
    expect(page.headers.get('x-robots-tag')).toBe('noindex, nofollow, noarchive')
    expect(assetsFetch).toHaveBeenCalledTimes(1)
    expect(
      new URL((assetsFetch.mock.calls[0]?.[0] as Request).url).pathname,
    ).toBe('/admin/')
    expect(log).not.toHaveBeenCalled()
    assetsFetch.mockClear()

    // 授权 API 由 Worker 直接读取 D1，不落到 ASSETS，也不进入 AI 日志。
    const api = await worker.fetch(
      new Request(`${ORIGIN}${ADMIN_ANALYTICS_PATH}?from=${TODAY}&to=${TODAY}`, {
        headers: adminHeadersInit,
      }),
      env,
    )
    expect(api.status).toBe(200)
    const apiPayload = (await api.json()) as AdminAnalyticsResponse
    expect(apiPayload.today).toBe(TODAY)
    expect(apiPayload.window.days).toEqual([TODAY])
    expectAdminHeaders(api)
    expect(api.headers.get('x-robots-tag')).toBe('noindex, nofollow, noarchive')
    expect(assetsFetch).not.toHaveBeenCalled()
    expect(log).not.toHaveBeenCalled()

    // 未知 /admin 子路径仍是 404，不回退到 SPA。
    const unknown = await worker.fetch(
      new Request(`${ORIGIN}/admin/unknown`, { headers: adminHeadersInit }),
      env,
    )
    expect(unknown.status).toBe(404)
    expect(await unknown.json()).toEqual({ code: 'NOT_FOUND' })
    expect(assetsFetch).not.toHaveBeenCalled()
    expect(log).not.toHaveBeenCalled()

    // 公开路径（包括 /administrator 边界）原样交给 ASSETS，不附加管理头。
    // /reading 是私人流程：只映射到 noindex 的应用壳，不进入公开首页或发布页。
    for (const path of ['/reading', '/administrator']) {
      assetsFetch.mockClear()
      const publicRequest = new Request(`${ORIGIN}${path}`, {
        headers: { Accept: 'text/html' },
      })
      const publicResponse = await worker.fetch(publicRequest, env)
      expect(publicResponse.status).toBe(200)
      expect(await publicResponse.text()).toContain('Public')
      expect(publicResponse.headers.get('cache-control')).toBe('public, max-age=60')
      expect(publicResponse.headers.get('x-public')).toBe('yes')
      expect(publicResponse.headers.get('content-security-policy')).toBeNull()
      expect(publicResponse.headers.get('x-robots-tag')).toBe(
        path === '/reading' ? 'noindex, nofollow, noarchive' : null,
      )
      expect(assetsFetch).toHaveBeenCalledTimes(1)
      if (path === '/reading') {
        expect(new URL((assetsFetch.mock.calls[0]?.[0] as Request).url).pathname).toBe('/app')
      } else {
        expect(assetsFetch.mock.calls[0]?.[0]).toBe(publicRequest)
      }
      expect(log).not.toHaveBeenCalled()
    }

    // 公开反馈 API 仍由产品处理器成功处理，不进入 AI 指标日志。
    assetsFetch.mockClear()
    log.mockClear()
    const feedback = await worker.fetch(
      new Request(`${ORIGIN}${FEEDBACK_PATH}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
        body: JSON.stringify({
          v: 1,
          action: 'rate',
          feedbackId: testId(),
          rating: 'helpful',
          promptVersion: 'reading-zh-v5',
        }),
      }),
      env,
    )
    expect(feedback.status).toBe(204)
    expect(feedback.headers.get('cache-control')).toBe('no-store')
    expect(await feedback.text()).toBe('')
    expect(limit).toHaveBeenCalledWith({ key: 'feedback:anonymous' })
    expect(assetsFetch).not.toHaveBeenCalled()
    expect(log).not.toHaveBeenCalled()
    expect(
      testDb.sqlite.prepare('SELECT COUNT(*) AS n FROM feedback_receipts').get(),
    ).toEqual({ n: 1 })
  })
})
