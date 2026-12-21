import type { EnhancementRequest } from '../../src/domain/tarot/enhancement'
import type { ReadingResult } from '../../src/domain/tarot/types'
import {
  TAROT_CARD_DEFINITIONS,
  TAROT_CONTENT_VERSION,
  TAROT_DISCLAIMER,
  TAROT_SCHEMA_VERSION,
  THREE_CARD_SPREAD,
} from '../../src/content/tarot'
import { TAROT_ENGINE_VERSION } from '../../src/domain/tarot/versions'
import { createRuleBaseline } from '../../src/shared/tarot/rule-baseline'
import type { RateLimiterBinding, WorkerEnv } from '../config'

export const TEST_ORIGIN = 'https://tarot.example'
export const TEST_ENDPOINT = `${TEST_ORIGIN}/api/v1/interpretations`
export const FAKE_API_KEY = 'sk-worker-test-fake-key-never-real-7f3a9c'
export const CHAT_ENDPOINT = 'https://model.example/v1/chat/completions'
export const CHAT_MODEL = 'test-chat-model'
const turnstileEnv = {
  TURNSTILE_SECRET_KEY: '0xMockWorkerSecret',
  TURNSTILE_EXPECTED_HOSTNAME: 'tarot.example',
}

export function makeValidRequest(
  overrides: Partial<EnhancementRequest> = {},
): EnhancementRequest {
  return {
    question: { category: 'career', text: '我该怎样向主管争取更多反馈？' },
    spreadId: 'situation-obstacle-advice',
    spreadVersion: 'spread-v1',
    contentVersion: TAROT_CONTENT_VERSION,
    engineVersion: TAROT_ENGINE_VERSION,
    cards: [
      { positionId: 'situation', cardId: 'major-00-the-fool', orientation: 'upright' },
      { positionId: 'obstacle', cardId: 'major-02-the-high-priestess', orientation: 'upright' },
      { positionId: 'advice', cardId: 'major-03-the-empress', orientation: 'reversed' },
    ],
    ...overrides,
  }
}

/** 用与 Worker 相同的参数重建规则基准（仅返回内容，不含任何模型字段）。 */
export function makeBaselineFor(request: EnhancementRequest = makeValidRequest()): ReadingResult {
  return createRuleBaseline(
    {
      question: request.question,
      facts: request.cards,
      spread: THREE_CARD_SPREAD,
      versions: {
        schemaVersion: TAROT_SCHEMA_VERSION,
        contentVersion: request.contentVersion,
        engineVersion: request.engineVersion,
      },
    },
    {
      cards: TAROT_CARD_DEFINITIONS,
      disclaimer: TAROT_DISCLAIMER,
      expectedVersions: {
        schemaVersion: TAROT_SCHEMA_VERSION,
        contentVersion: TAROT_CONTENT_VERSION,
        engineVersion: TAROT_ENGINE_VERSION,
      },
      expectedSpread: THREE_CARD_SPREAD,
    },
  )
}

export interface MemoryRateLimiter extends RateLimiterBinding {
  readonly calls: string[]
  reset(): void
}

/** 仅用于测试的显式内存限流器；生产默认必须使用 Cloudflare binding。 */
export function createMemoryRateLimiter(limit: number): MemoryRateLimiter {
  const counts = new Map<string, number>()
  const calls: string[] = []
  return {
    calls,
    reset() {
      counts.clear()
      calls.length = 0
    },
    async limit({ key }) {
      calls.push(key)
      const next = (counts.get(key) ?? 0) + 1
      counts.set(key, next)
      return { success: next <= limit }
    },
  }
}

export function makeFakeEnv(overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    APP_ENV: 'test',
    AI_ENABLED: 'true',
    AI_PROVIDER: 'fake',
    AI_MODEL_ID: 'fake-test-model',
    AI_PROVIDER_HARD_BUDGET_CONFIGURED: 'true',
    AI_RATE_LIMITER: createMemoryRateLimiter(1000),
    ...overrides,
  }
}

export function makeChatEnv(overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    APP_ENV: 'test',
    AI_ENABLED: 'true',
    AI_PROVIDER: 'chat-completions',
    ...turnstileEnv,
    AI_MODEL_ID: CHAT_MODEL,
    AI_MODEL_ENDPOINT: CHAT_ENDPOINT,
    MODEL_API_KEY: FAKE_API_KEY,
    AI_PROVIDER_HARD_BUDGET_CONFIGURED: 'true',
    AI_RATE_LIMITER: createMemoryRateLimiter(1000),
    ...overrides,
  }
}

export function makeDeepSeekEnv(overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    APP_ENV: 'test',
    AI_ENABLED: 'true',
    AI_PROVIDER: 'deepseek',
    ...turnstileEnv,
    MODEL_API_KEY: FAKE_API_KEY,
    AI_PROVIDER_HARD_BUDGET_CONFIGURED: 'true',
    AI_RATE_LIMITER: createMemoryRateLimiter(1000),
    ...overrides,
  }
}

export function makeProductionEnv(overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  return makeDeepSeekEnv({ APP_ENV: 'production', AI_MODEL_ID: 'deepseek-flash', ...overrides })
}

export interface RequestOptions {
  readonly method?: string
  readonly url?: string
  /** null 表示移除该默认请求头。 */
  readonly headers?: Readonly<Record<string, string | null>>
  readonly rawBody?: string
  readonly body?: RequestInit['body']
  readonly signal?: AbortSignal
}

export function makeJsonRequest(
  payload: unknown = makeValidRequest(),
  options: RequestOptions = {},
): Request {
  const method = options.method ?? 'POST'
  const headers = new Headers()
  const defaults: Record<string, string | null> = {
    Origin: TEST_ORIGIN,
    'X-Turnstile-Token': 'mock-challenge-token',
    'Content-Type': 'application/json; charset=utf-8',
  }
  for (const [name, value] of Object.entries({ ...defaults, ...(options.headers ?? {}) })) {
    if (value !== null) headers.set(name, value)
  }
  const rawBody = options.rawBody ?? JSON.stringify(payload)
  const init: RequestInit & { duplex?: 'half' } = {
    method,
    headers,
    ...(method === 'GET' || method === 'HEAD' ? {} : { body: options.body ?? rawBody }),
    ...(options.signal !== undefined ? { signal: options.signal } : {}),
  }
  if (options.body instanceof ReadableStream) init.duplex = 'half'
  return new Request(options.url ?? TEST_ENDPOINT, init)
}

export function makeStreamRequest(
  chunks: readonly (string | Uint8Array)[],
  options: RequestOptions & { readonly onCancel?: () => void; readonly onPull?: () => void } = {},
): Request {
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    pull() {
      options.onPull?.()
    },
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(typeof chunk === 'string' ? encoder.encode(chunk) : chunk)
      }
      controller.close()
    },
    cancel() {
      options.onCancel?.()
    },
  })
  return makeJsonRequest(undefined, { ...options, body: stream })
}
