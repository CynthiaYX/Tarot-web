import { describe, expect, it, vi } from 'vitest'
import {
  INTERPRETATION_API_PATH,
  INTERPRETATION_TIMEOUT_MS,
  EnhancementRequestError,
  createBrowserReadingEnhancer as createEnhancer,
  type BrowserReadingEnhancerOptions,
  type EnhancerFetch,
  type EnhancerTimer,
} from './interpretation-api'
import type {
  EnhancementRequest,
  QuestionBlockCategory,
} from '@/domain/tarot/enhancement'
import { validateEnhancementRequest } from '@/shared/tarot/enhancement-contract'
import {
  SAMPLE_ENHANCEMENT_REQUEST,
  cloneEnhancementResponse,
  createEnhancementResponse,
} from '@/features/reading/enhancement-test-fixtures'

function createBrowserReadingEnhancer(options: Omit<BrowserReadingEnhancerOptions, 'getToken'>) {
  return createEnhancer({ ...options, getToken: () => 'test-token' })
}

function jsonResponse(status: number, body: unknown): Response {
  return fakeResponse(status, JSON.stringify(body))
}

function fakeResponse(status: number, text: string): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    text: async () => text,
  } as Response
}

function fakeTimer(): {
  timer: EnhancerTimer
  fire: () => void
  pending: () => number
  delays: () => number[]
} {
  let nextId = 1
  const callbacks = new Map<
    number,
    { callback: () => void; delayMs: number }
  >()
  return {
    timer: {
      setTimeout: (callback, delayMs) => {
        const id = nextId
        nextId += 1
        callbacks.set(id, { callback, delayMs })
        return id
      },
      clearTimeout: (handle) => {
        callbacks.delete(handle as number)
      },
    },
    fire: () => {
      const entries = [...callbacks.entries()]
      callbacks.clear()
      for (const [, entry] of entries) entry.callback()
    },
    pending: () => callbacks.size,
    delays: () => [...callbacks.values()].map((entry) => entry.delayMs),
  }
}

function newSignal(): AbortSignal {
  return new AbortController().signal
}

async function rejection(promise: Promise<unknown>): Promise<EnhancementRequestError> {
  try {
    await promise
  } catch (error) {
    expect(error).toBeInstanceOf(EnhancementRequestError)
    return error as EnhancementRequestError
  }
  throw new Error('expected promise to reject')
}

describe('同源解释适配器', () => {
  it('只 POST 固定同源端点一次，请求体只含规范化后的最小事实', async () => {
    const response = createEnhancementResponse(SAMPLE_ENHANCEMENT_REQUEST)
    const fetchMock = vi.fn<EnhancerFetch>(async () => jsonResponse(200, response))
    const { timer } = fakeTimer()
    const enhancer = createBrowserReadingEnhancer({ fetch: fetchMock, timer })

    const rawRequest = {
      ...SAMPLE_ENHANCEMENT_REQUEST,
      question: {
        category: 'career',
        text: '  我该怎样\n  向主管争取更多反馈？  ',
      },
      cards: [...SAMPLE_ENHANCEMENT_REQUEST.cards].reverse(),
    } as EnhancementRequest
    const normalized = validateEnhancementRequest(rawRequest)
    expect(normalized.ok).toBe(true)
    if (!normalized.ok) return

    const result = await enhancer.enhance(rawRequest, { signal: newSignal() })

    expect(result).toEqual(response)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const firstCall = fetchMock.mock.calls[0]
    if (!firstCall) throw new Error('expected fetch to be called once')
    const [input, init] = firstCall
    expect(input).toBe(INTERPRETATION_API_PATH)
    expect(input).toBe('/api/v1/interpretations')
    expect(input.startsWith('/')).toBe(true)
    expect(init?.method).toBe('POST')
    expect(init?.credentials).toBe('same-origin')
    expect(init?.cache).toBe('no-store')
    expect(init?.redirect).toBe('error')
    expect(init?.signal).toBeInstanceOf(AbortSignal)
    expect(init?.headers).toEqual({
      accept: 'application/json',
      'content-type': 'application/json',
      'X-Turnstile-Token': 'test-token',
    })
    expect(init?.headers).not.toHaveProperty('authorization')

    const body = JSON.parse(String(init?.body)) as Record<string, unknown>
    expect(body).toEqual(normalized.value)
    expect(Object.keys(body).sort()).toEqual([
      'cards',
      'contentVersion',
      'engineVersion',
      'question',
      'spreadId',
      'spreadVersion',
    ])
    expect(Object.keys(body.question as object).sort()).toEqual([
      'category',
      'text',
    ])
    expect(body.cards).toEqual(normalized.value.cards)
    for (const card of body.cards as Record<string, unknown>[]) {
      expect(Object.keys(card).sort()).toEqual([
        'cardId',
        'orientation',
        'positionId',
      ])
    }
    const serialized = String(init?.body)
    for (const forbidden of [
      'deckIndex',
      'drawOrder',
      'deckOrder',
      'cutIndex',
      'sessionId',
      'apiKey',
      'authorization',
      'model',
      'temperature',
      'maxTokens',
    ]) {
      expect(serialized).not.toContain(forbidden)
    }
  })

  it.each([
    [
      '顶层密钥/模型/牌堆索引',
      {
        ...SAMPLE_ENHANCEMENT_REQUEST,
        apiKey: 'sk-should-never-leave-browser',
        model: 'gpt-secret-model',
        deckOrder: ['major-00-the-fool'],
      },
    ],
    [
      '三牌事实夹带牌堆索引',
      {
        ...SAMPLE_ENHANCEMENT_REQUEST,
        cards: SAMPLE_ENHANCEMENT_REQUEST.cards.map((card, index) =>
          index === 0 ? { ...card, deckIndex: 7, drawOrder: 2 } : card,
        ),
      },
    ],
    [
      '问题夹带额外字段',
      {
        ...SAMPLE_ENHANCEMENT_REQUEST,
        question: {
          ...SAMPLE_ENHANCEMENT_REQUEST.question,
          apiKey: 'secret',
        },
      },
    ],
  ])('请求含未契约字段（%s）时拒绝发送且零网络调用', async (_label, raw) => {
    const fetchMock = vi.fn<EnhancerFetch>()
    const enhancer = createBrowserReadingEnhancer({ fetch: fetchMock })

    const error = await rejection(
      enhancer.enhance(raw as unknown as EnhancementRequest, {
        signal: newSignal(),
      }),
    )
    expect(error.code).toBe('INVALID_INPUT')
    expect(error.message).toBe('INVALID_INPUT')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('无效问题在发送前被拦截，不触发网络', async () => {
    const fetchMock = vi.fn<EnhancerFetch>()
    const enhancer = createBrowserReadingEnhancer({ fetch: fetchMock })
    const invalid = {
      ...SAMPLE_ENHANCEMENT_REQUEST,
      question: { category: 'career', text: '啊'.repeat(201) },
    } as EnhancementRequest

    const error = await rejection(
      enhancer.enhance(invalid, { signal: newSignal() }),
    )
    expect(error.code).toBe('INVALID_INPUT')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('200 响应经共享契约严格校验后返回；多余字段、错误提示词版本、损坏 JSON 均拒绝', async () => {
    const valid = createEnhancementResponse(SAMPLE_ENHANCEMENT_REQUEST)
    const cases: unknown[] = [
      { ...valid, extra: true },
      {
        ...valid,
        patch: { ...valid.patch, summary: '<script>alert(1)</script> 这次询问可以从一次小范围尝试开始。' },
      },
      {
        ...valid,
        meta: { ...valid.meta, promptVersion: 'reading-zh-v0' },
      },
      {
        ...valid,
        meta: { ...valid.meta, contentVersion: 'content-other' },
      },
      {
        ...valid,
        meta: { ...valid.meta, extra: '字段' },
      },
      {
        ...valid,
        patch: isRecord(valid.patch)
          ? { ...valid.patch, summary: 'x'.repeat(400) }
          : valid.patch,
      },
    ]
    for (const body of cases) {
      const fetchMock = vi.fn<EnhancerFetch>(async () =>
        jsonResponse(200, body),
      )
      const enhancer = createBrowserReadingEnhancer({ fetch: fetchMock })
      const error = await rejection(
        enhancer.enhance(SAMPLE_ENHANCEMENT_REQUEST, {
          signal: newSignal(),
        }),
      )
      expect(error.code).toBe('INVALID_RESPONSE')
      expect(error.message).toBe('INVALID_RESPONSE')
      expect(fetchMock).toHaveBeenCalledTimes(1)
    }

    for (const text of [
      '<html>RAW_UPSTREAM_SECRET</html>',
      '{"patch": ',
      'null',
      '[]',
    ]) {
      const fetchMock = vi.fn<EnhancerFetch>(async () =>
        fakeResponse(200, text),
      )
      const enhancer = createBrowserReadingEnhancer({ fetch: fetchMock })
      const error = await rejection(
        enhancer.enhance(SAMPLE_ENHANCEMENT_REQUEST, {
          signal: newSignal(),
        }),
      )
      expect(error.code).toBe('INVALID_RESPONSE')
      expect(error.message).not.toContain('RAW_UPSTREAM_SECRET')
    }
  })

  it.each([
    [400, { code: 'INVALID_INPUT' }, 'INVALID_INPUT', undefined],
    [409, { code: 'VERSION_MISMATCH' }, 'VERSION_MISMATCH', undefined],
    [413, { code: 'PAYLOAD_TOO_LARGE' }, 'PAYLOAD_TOO_LARGE', undefined],
    [429, { code: 'RATE_LIMITED' }, 'RATE_LIMITED', undefined],
    [429, { code: 'BUDGET_EXCEEDED' }, 'BUDGET_EXCEEDED', undefined],
    [502, { code: 'UPSTREAM_ERROR' }, 'UPSTREAM_ERROR', undefined],
    [502, { code: 'INVALID_OUTPUT' }, 'INVALID_OUTPUT', undefined],
    [503, { code: 'DISABLED' }, 'DISABLED', undefined],
    [503, { code: 'NOT_CONFIGURED' }, 'NOT_CONFIGURED', undefined],
    [504, { code: 'TIMEOUT' }, 'TIMEOUT', undefined],
    [500, { code: 'INTERNAL_ERROR' }, 'INTERNAL_ERROR', undefined],
    [
      422,
      { code: 'QUESTION_BLOCKED', category: 'crisis' },
      'QUESTION_BLOCKED',
      'crisis',
    ],
    [
      422,
      { code: 'QUESTION_BLOCKED', category: 'high-risk' },
      'QUESTION_BLOCKED',
      'high-risk',
    ],
    [
      422,
      { code: 'QUESTION_BLOCKED', category: 'third-party-privacy' },
      'QUESTION_BLOCKED',
      'third-party-privacy',
    ],
    [
      422,
      { code: 'QUESTION_BLOCKED', category: 'future-prediction' },
      'QUESTION_BLOCKED',
      'future-prediction',
    ],
  ])('HTTP %i 统一错误 %j 解析为 %s', async (status, body, code, category) => {
    const fetchMock = vi.fn<EnhancerFetch>(async () =>
      jsonResponse(status, body),
    )
    const enhancer = createBrowserReadingEnhancer({ fetch: fetchMock })

    const error = await rejection(
      enhancer.enhance(SAMPLE_ENHANCEMENT_REQUEST, { signal: newSignal() }),
    )
    expect(error.code).toBe(code)
    expect(error.category).toBe(category as QuestionBlockCategory | undefined)
    expect(error.message).toBe(code)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('错误体严格解析：错配状态码、额外字段、缺 category、占位符或非 JSON 一律无效响应且不回显正文', async () => {
    const malformed: readonly [number, unknown][] = [
      [400, { code: 'RATE_LIMITED' }],
      [400, { code: 'INVALID_INPUT', detail: 'RAW_UPSTREAM_SECRET' }],
      [429, { code: 'RATE_LIMITED', category: 'crisis' }],
      [422, { code: 'QUESTION_BLOCKED' }],
      [422, { code: 'QUESTION_BLOCKED', category: 'safe' }],
      [422, { code: 'QUESTION_BLOCKED', category: 'unknown' }],
      [
        422,
        { code: 'QUESTION_BLOCKED', category: 'high-risk', message: 'RAW_UPSTREAM_SECRET' },
      ],
      [422, { code: 'INVALID_INPUT' }],
      [418, { code: 'INVALID_INPUT' }],
      [400, 'RAW_UPSTREAM_SECRET'],
      [400, '[]'],
      [400, 'null'],
      [200, { code: 'INVALID_INPUT' }],
    ]
    for (const [status, body] of malformed) {
      const text = typeof body === 'string' ? body : JSON.stringify(body)
      const fetchMock = vi.fn<EnhancerFetch>(async () =>
        fakeResponse(status, text),
      )
      const enhancer = createBrowserReadingEnhancer({ fetch: fetchMock })
      const error = await rejection(
        enhancer.enhance(SAMPLE_ENHANCEMENT_REQUEST, {
          signal: newSignal(),
        }),
      )
      expect(error.code).toBe('INVALID_RESPONSE')
      expect(error.category).toBeUndefined()
      expect(error.message).not.toContain('RAW_UPSTREAM_SECRET')
      expect(error.stack ?? '').not.toContain('RAW_UPSTREAM_SECRET')
    }
  })

  it('网络失败与响应读取失败归类为 NETWORK_ERROR，不重试且不泄露原始错误文本', async () => {
    const fetchReject = vi.fn<EnhancerFetch>(async () => {
      throw new Error('RAW_UPSTREAM_SECRET socket closed')
    })
    const enhancer = createBrowserReadingEnhancer({ fetch: fetchReject })
    const first = await rejection(
      enhancer.enhance(SAMPLE_ENHANCEMENT_REQUEST, { signal: newSignal() }),
    )
    expect(first.code).toBe('NETWORK_ERROR')
    expect(first.message).toBe('NETWORK_ERROR')
    expect(first.stack ?? '').not.toContain('RAW_UPSTREAM_SECRET')
    expect(fetchReject).toHaveBeenCalledTimes(1)

    const readFail = vi.fn<EnhancerFetch>(async () => ({
      status: 200,
      ok: true,
      text: async () => {
        throw new Error('RAW_UPSTREAM_SECRET stream broken')
      },
    }) as unknown as Response)
    const secondEnhancer = createBrowserReadingEnhancer({ fetch: readFail })
    const second = await rejection(
      secondEnhancer.enhance(SAMPLE_ENHANCEMENT_REQUEST, {
        signal: newSignal(),
      }),
    )
    expect(second.code).toBe('NETWORK_ERROR')
    expect(second.message).toBe('NETWORK_ERROR')
    expect(second.stack ?? '').not.toContain('RAW_UPSTREAM_SECRET')
    expect(readFail).toHaveBeenCalledTimes(1)
  })

  it('客户端 20 秒超时：注入 timer 触发后以 CLIENT_TIMEOUT 结束、中止底层 fetch 且不等待永不返回的请求', async () => {
    let capturedSignal: AbortSignal | undefined
    const fetchMock = vi.fn<EnhancerFetch>(
      (_input, init) =>
        new Promise<Response>(() => {
          capturedSignal = init.signal ?? undefined
        }),
    )
    const clock = fakeTimer()
    const enhancer = createBrowserReadingEnhancer({
      fetch: fetchMock,
      timer: clock.timer,
    })

    const promise = enhancer.enhance(SAMPLE_ENHANCEMENT_REQUEST, {
      signal: newSignal(),
    })
    expect(INTERPRETATION_TIMEOUT_MS).toBe(20_000)
    expect(clock.delays()).toEqual([20_000])
    expect(clock.pending()).toBe(1)
    expect(capturedSignal?.aborted).toBe(false)

    clock.fire()
    const error = await rejection(promise)
    expect(error.code).toBe('CLIENT_TIMEOUT')
    expect(error.message).toBe('CLIENT_TIMEOUT')
    expect(capturedSignal?.aborted).toBe(true)
    expect(clock.pending()).toBe(0)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('超时后底层请求迟到返回合法响应也必须保持 CLIENT_TIMEOUT；正常完成会清除计时器', async () => {
    let resolveLate!: (response: Response) => void
    const fetchMock = vi.fn<EnhancerFetch>(
      () =>
        new Promise<Response>((resolve) => {
          resolveLate = resolve
        }),
    )
    const clock = fakeTimer()
    const enhancer = createBrowserReadingEnhancer({
      fetch: fetchMock,
      timer: clock.timer,
    })
    const promise = enhancer.enhance(SAMPLE_ENHANCEMENT_REQUEST, {
      signal: newSignal(),
    })
    clock.fire()
    await expect(promise).rejects.toMatchObject({ code: 'CLIENT_TIMEOUT' })
    resolveLate(
      jsonResponse(
        200,
        createEnhancementResponse(SAMPLE_ENHANCEMENT_REQUEST),
      ),
    )
    await Promise.resolve()
    await Promise.resolve()
    expect(fetchMock).toHaveBeenCalledTimes(1)

    const clock2 = fakeTimer()
    const enhancer2 = createBrowserReadingEnhancer({
      fetch: vi.fn<EnhancerFetch>(async () =>
        jsonResponse(
          200,
          createEnhancementResponse(SAMPLE_ENHANCEMENT_REQUEST),
        ),
      ),
      timer: clock2.timer,
    })
    const result = await enhancer2.enhance(SAMPLE_ENHANCEMENT_REQUEST, {
      signal: newSignal(),
    })
    expect(result.meta.modelId).toBe('model-test')
    expect(clock2.pending()).toBe(0)
  })

  it('已取消的 signal 直接 ABORTED 零请求；请求中取消会中止 fetch、清理计时器且迟到成功无效', async () => {
    const fetchMock = vi.fn<EnhancerFetch>()
    const enhancer = createBrowserReadingEnhancer({ fetch: fetchMock })
    const preAborted = new AbortController()
    preAborted.abort()
    const preError = await rejection(
      enhancer.enhance(SAMPLE_ENHANCEMENT_REQUEST, {
        signal: preAborted.signal,
      }),
    )
    expect(preError.code).toBe('ABORTED')
    expect(fetchMock).not.toHaveBeenCalled()

    let capturedSignal: AbortSignal | undefined
    let resolveLate!: (response: Response) => void
    const pendingFetch = vi.fn<EnhancerFetch>(
      (_input, init) =>
        new Promise<Response>((resolve) => {
          capturedSignal = init.signal ?? undefined
          resolveLate = resolve
        }),
    )
    const clock = fakeTimer()
    const pendingEnhancer = createBrowserReadingEnhancer({
      fetch: pendingFetch,
      timer: clock.timer,
    })
    const abort = new AbortController()
    const promise = pendingEnhancer.enhance(SAMPLE_ENHANCEMENT_REQUEST, {
      signal: abort.signal,
    })
    expect(clock.pending()).toBe(1)
    abort.abort()
    const error = await rejection(promise)
    expect(error.code).toBe('ABORTED')
    expect(capturedSignal?.aborted).toBe(true)
    expect(clock.pending()).toBe(0)
    expect(pendingFetch).toHaveBeenCalledTimes(1)

    resolveLate(
      jsonResponse(
        200,
        cloneEnhancementResponse(
          createEnhancementResponse(SAMPLE_ENHANCEMENT_REQUEST),
        ),
      ),
    )
    await Promise.resolve()
    await Promise.resolve()
    expect(pendingFetch).toHaveBeenCalledTimes(1)
  })
})

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
