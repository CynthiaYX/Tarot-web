import { describe, expect, it, vi } from 'vitest'
import {
  CHAT_JSON_SCHEMA_NAME,
  CHAT_STREAM,
  CHAT_TEMPERATURE,
  createChatCompletionsProvider,
} from './chat-completions'
import {
  MODEL_OUTPUT_JSON_SCHEMA,
  READING_PROMPT_VERSION,
} from '../../src/shared/tarot/enhancement-contract'
import { MAX_OUTPUT_TOKENS } from '../config'
import { CHAT_ENDPOINT, CHAT_MODEL, FAKE_API_KEY } from '../testing/fixtures'

function okPayload(content: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }],
    ...extra,
  }
}

function makeProvider(fetchImpl: typeof fetch) {
  return createChatCompletionsProvider(
    { endpoint: CHAT_ENDPOINT, modelId: CHAT_MODEL, apiKey: FAKE_API_KEY },
    fetchImpl,
  )
}

const invocation = (signal = new AbortController().signal) => ({
  systemPrompt: `STATIC SYSTEM PROMPT ${READING_PROMPT_VERSION}`,
  userData: '{"question":{"text":"我该怎样向主管争取更多反馈？"}}',
  signal,
})

describe('chat completions 适配器 — 请求契约', () => {
  it('只发送 system + 独立 user 数据消息，参数符合计划，无工具、非流式', async () => {
    const fetchSpy = vi.fn(async () =>
      new Response(JSON.stringify(okPayload('{"status":"ok"}')), { status: 200 }),
    )
    const provider = makeProvider(fetchSpy as unknown as typeof fetch)
    expect(provider.modelId).toBe(CHAT_MODEL)
    const inv = invocation()
    const controller = new AbortController()
    const result = await provider.invoke({ ...inv, signal: controller.signal })
    expect(result).toEqual({ ok: true, content: '{"status":"ok"}' })

    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(CHAT_ENDPOINT)
    expect(init.method).toBe('POST')
    expect(init.redirect).toBe('manual')
    expect(init.signal).toBe(controller.signal)

    const headers = new Headers(init.headers)
    expect([...headers.keys()].sort()).toEqual(['accept', 'authorization', 'content-type'])
    expect(headers.get('content-type')).toBe('application/json')
    expect(headers.get('accept')).toBe('application/json')
    expect(headers.get('authorization')).toBe(`Bearer ${FAKE_API_KEY}`)

    expect(typeof init.body).toBe('string')
    const bodyText = init.body as string
    const body = JSON.parse(bodyText) as Record<string, unknown>
    expect(Object.keys(body).sort()).toEqual([
      'max_tokens',
      'messages',
      'model',
      'response_format',
      'stream',
      'temperature',
    ])
    expect(body).not.toHaveProperty('tools')
    expect(body).not.toHaveProperty('tool_choice')
    expect(body).not.toHaveProperty('functions')
    expect(body).not.toHaveProperty('web_search')
    expect(body).not.toHaveProperty('stream_options')
    expect(body.model).toBe(CHAT_MODEL)
    expect(body.temperature).toBe(0.3)
    expect(CHAT_TEMPERATURE).toBe(0.3)
    expect(body.max_tokens).toBe(1_600)
    expect(MAX_OUTPUT_TOKENS).toBe(1_600)
    expect(body.stream).toBe(false)
    expect(CHAT_STREAM).toBe(false)
    expect(body.messages).toEqual([
      { role: 'system', content: inv.systemPrompt },
      { role: 'user', content: inv.userData },
    ])
    const messages = body.messages as Array<{ role: string; content: string }>
    expect(messages).toHaveLength(2)
    expect(messages[0]!.role).toBe('system')
    expect(messages[0]!.content).not.toContain('我该怎样向主管争取更多反馈？')
    expect(messages[1]!.role).toBe('user')
    expect(JSON.parse(messages[1]!.content)).toEqual(JSON.parse(inv.userData))

    expect(body.response_format).toEqual({
      type: 'json_schema',
      json_schema: {
        name: 'tarot_reading_zh_v5',
        strict: true,
        schema: MODEL_OUTPUT_JSON_SCHEMA,
      },
    })
    expect(CHAT_JSON_SCHEMA_NAME).toBe(MODEL_OUTPUT_JSON_SCHEMA.title)
    // 端点、模型、密钥不得进入消息体。
    expect(bodyText).not.toContain(FAKE_API_KEY)
    expect(bodyText).not.toContain(CHAT_ENDPOINT)
  })

  it('透传模型正文而不在适配器内修补；解析 usage token 用量', async () => {
    const content = '  {"status":"ok","extra":"raw"}  '
    const usage = { prompt_tokens: 123, completion_tokens: 45, total_tokens: 168 }
    const provider = makeProvider(
      vi.fn(async () =>
        new Response(JSON.stringify(okPayload(content, { usage })), { status: 200 }),
      ) as unknown as typeof fetch,
    )
    expect(await provider.invoke(invocation())).toEqual({
      ok: true,
      content,
      usage: { inputTokens: 123, outputTokens: 45, totalTokens: 168 },
    })
  })

  it('usage 缺失、部分或非法值不产生无效 token 指标', async () => {
    const cases: Array<[unknown, Record<string, number> | undefined]> = [
      [undefined, undefined],
      [{}, undefined],
      [{ prompt_tokens: '12', completion_tokens: -1, total_tokens: null }, undefined],
      [{ prompt_tokens: 7.5, completion_tokens: Number.NaN }, undefined],
      [{ prompt_tokens: 7 }, { inputTokens: 7 }],
      [{ prompt_tokens: 7, completion_tokens: 8, total_tokens: 'x' }, { inputTokens: 7, outputTokens: 8 }],
    ]
    for (const [usage, expected] of cases) {
      const provider = makeProvider(
        vi.fn(async () =>
          new Response(
            JSON.stringify(okPayload('{"status":"ok"}', usage === undefined ? {} : { usage })),
            { status: 200 },
          ),
        ) as unknown as typeof fetch,
      )
      const result = await provider.invoke(invocation())
      expect(result).toEqual({
        ok: true,
        content: '{"status":"ok"}',
        ...(expected === undefined ? {} : { usage: expected }),
      })
    }
  })

  it('finish_reason=length 视为截断输出（INVALID_OUTPUT）', async () => {
    const provider = makeProvider(
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: { content: '{"status":"ok"}' },
                finish_reason: 'length',
              },
            ],
          }),
          { status: 200 },
        ),
      ) as unknown as typeof fetch,
    )
    expect(await provider.invoke(invocation())).toEqual({ ok: false, error: 'INVALID_OUTPUT' })
  })
})

describe('chat completions 适配器 — 上游失败映射', () => {
  it('非 2xx/重定向返回 UPSTREAM_ERROR，不读取或回显正文并取消响应流', async () => {
    for (const status of [302, 400, 401, 429, 500, 503]) {
      const body = new Response(`upstream leaked body ${FAKE_API_KEY}`, { status })
      const provider = makeProvider(
        vi.fn(async () => body) as unknown as typeof fetch,
      )
      const result = await provider.invoke(invocation())
      expect(result).toEqual({ ok: false, error: 'UPSTREAM_ERROR' })
    }
    let cancelled = false
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('secret raw body'))
      },
      cancel() {
        cancelled = true
      },
    })
    const provider = makeProvider(
      vi.fn(async () => new Response(stream, { status: 502 })) as unknown as typeof fetch,
    )
    expect(await provider.invoke(invocation())).toEqual({ ok: false, error: 'UPSTREAM_ERROR' })
    expect(cancelled).toBe(true)
  })

  it('网络异常返回 UPSTREAM_ERROR，错误信息不向上抛出', async () => {
    const provider = makeProvider(
      vi.fn(async () => {
        throw new Error(`connect ECONNRESET ${FAKE_API_KEY}`)
      }) as unknown as typeof fetch,
    )
    expect(await provider.invoke(invocation())).toEqual({ ok: false, error: 'UPSTREAM_ERROR' })
  })

  it('信号中止导致 fetch 拒绝时返回 TIMEOUT', async () => {
    const fetchImpl = vi.fn(
      (_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('This operation was aborted', 'AbortError'))
          })
        }),
    )
    const controller = new AbortController()
    const provider = makeProvider(fetchImpl as unknown as typeof fetch)
    const pending = provider.invoke(invocation(controller.signal))
    controller.abort()
    await expect(pending).resolves.toEqual({ ok: false, error: 'TIMEOUT' })
  })

  it('非法 JSON / 非对象 / 缺少 choices / 缺少正文均返回 UPSTREAM_ERROR', async () => {
    const payloads: Array<{ body: string; status?: number }> = [
      { body: 'not json at all' },
      { body: 'null' },
      { body: '[]' },
      { body: '"text"' },
      { body: JSON.stringify({}) },
      { body: JSON.stringify({ choices: [] }) },
      { body: JSON.stringify({ choices: 'nope' }) },
      { body: JSON.stringify({ choices: [null] }) },
      { body: JSON.stringify({ choices: [{ message: null }] }) },
      { body: JSON.stringify({ choices: [{ message: { content: null } }] }) },
      { body: JSON.stringify({ choices: [{ message: { content: { text: 'x' } } }] }) },
      { body: JSON.stringify({ choices: [{ message: { content: ['x'] } }] }) },
      { body: JSON.stringify({ choices: [{ message: { role: 'assistant' } }] }) },
      { body: JSON.stringify({ error: { message: `secret ${FAKE_API_KEY}` } }) },
    ]
    for (const payload of payloads) {
      const provider = makeProvider(
        vi.fn(async () => new Response(payload.body, { status: payload.status ?? 200 })) as unknown as typeof fetch,
      )
      const result = await provider.invoke(invocation())
      expect(result).toEqual({ ok: false, error: 'UPSTREAM_ERROR' })
    }
  })
})
