import { describe, expect, it, vi } from 'vitest'
import { DEEPSEEK_API_ENDPOINT, MAX_OUTPUT_TOKENS } from '../config'
import { READING_PROMPT_VERSION } from '../../src/shared/tarot/enhancement-contract'
import { READING_ZH_V5_SYSTEM_PROMPT } from '../prompts'
import { FAKE_API_KEY } from '../testing/fixtures'
import {
  DEEPSEEK_STREAM,
  DEEPSEEK_TEMPERATURE,
  createDeepSeekProvider,
} from './deepseek'

function okPayload(content: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }],
    ...extra,
  }
}

function makeProvider(fetchImpl: typeof fetch) {
  return createDeepSeekProvider(
    {
      endpoint: DEEPSEEK_API_ENDPOINT,
      modelId: 'deepseek-flash',
      apiKey: FAKE_API_KEY,
    },
    fetchImpl,
  )
}

const invocation = (signal = new AbortController().signal) => ({
  systemPrompt: READING_ZH_V5_SYSTEM_PROMPT,
  userData: '{"question":{"text":"我该怎样向主管争取更多反馈？"}}',
  signal,
})

describe('DeepSeek 官方适配器 — 请求', () => {
  it('固定官方端点：只发送 JSON Object 请求，关闭思考且非流式', async () => {
    const fetchSpy = vi.fn(async () =>
      new Response(JSON.stringify(okPayload('{"status":"ok"}')), { status: 200 }),
    )
    const provider = makeProvider(fetchSpy as unknown as typeof fetch)
    expect(provider.modelId).toBe('deepseek-flash')
    const controller = new AbortController()
    expect(await provider.invoke(invocation(controller.signal))).toEqual({
      ok: true,
      content: '{"status":"ok"}',
    })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.deepseek.com/chat/completions')
    expect(init.method).toBe('POST')
    expect(init.redirect).toBe('manual')
    expect(init.signal).toBe(controller.signal)
    const headers = new Headers(init.headers)
    expect([...headers.keys()].sort()).toEqual(['accept', 'authorization', 'content-type'])
    expect(headers.get('authorization')).toBe(`Bearer ${FAKE_API_KEY}`)
    expect(headers.get('content-type')).toBe('application/json')

    const bodyText = init.body as string
    const body = JSON.parse(bodyText) as Record<string, unknown>
    expect(Object.keys(body).sort()).toEqual([
      'max_tokens',
      'messages',
      'model',
      'response_format',
      'stream',
      'temperature',
      'thinking',
    ])
    expect(body).toMatchObject({
      model: 'deepseek-flash',
      response_format: { type: 'json_object' },
      thinking: { type: 'disabled' },
      stream: false,
      temperature: DEEPSEEK_TEMPERATURE,
      max_tokens: MAX_OUTPUT_TOKENS,
    })
    expect(DEEPSEEK_STREAM).toBe(false)
    expect(body).not.toHaveProperty('tools')
    expect(body).not.toHaveProperty('tool_choice')
    expect(body).not.toHaveProperty('functions')
    expect(bodyText).not.toContain(FAKE_API_KEY)
    expect(bodyText).not.toContain('api.deepseek.com')

    const messages = body.messages as Array<{ role: string; content: string }>
    expect(messages).toHaveLength(2)
    expect(messages[0]?.role).toBe('system')
    expect(messages[0]?.content).toBe(READING_ZH_V5_SYSTEM_PROMPT)
    expect(messages[0]?.content).not.toMatch(/topic|examples/)
    for (const field of ['core', 'expressions', 'imbalance', 'tension', 'threads']) {
      expect(messages[0]?.content).toContain(field)
    }
    expect(messages[0]?.content).toContain('json')
    expect(messages[0]?.content.match(/"status"\s*:\s*"ok"/g)).toHaveLength(1)
    expect(messages[0]?.content.match(/"status"\s*:\s*"blocked"/g)).toHaveLength(1)
    expect(messages[0]?.content).not.toContain('我该怎样向主管争取更多反馈？')
    expect(messages[0]?.content).not.toContain(FAKE_API_KEY)
    expect(messages[1]).toEqual({
      role: 'user',
      content: '{"question":{"text":"我该怎样向主管争取更多反馈？"}}',
    })
    expect(messages[1]?.content).not.toContain(FAKE_API_KEY)
    expect(READING_PROMPT_VERSION).toBe('reading-zh-v5')
  })

  it('透传模型正文并解析 usage，不修补内容', async () => {
    const content = '  {"status":"ok","unexpected":"raw"}  '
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

  it('usage 缺失或部分非法时只返回合法数值', async () => {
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
      expect(await provider.invoke(invocation())).toEqual({
        ok: true,
        content: '{"status":"ok"}',
        ...(expected === undefined ? {} : { usage: expected }),
      })
    }
  })

  it('finish_reason=length 是截断输出，不能当作成功', async () => {
    const provider = makeProvider(
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            choices: [
              { message: { content: '{"status":"ok"}' }, finish_reason: 'length' },
            ],
          }),
        ),
      ) as unknown as typeof fetch,
    )
    expect(await provider.invoke(invocation())).toEqual({ ok: false, error: 'INVALID_OUTPUT' })
  })
})

describe('DeepSeek 官方适配器 — 脱敏失败分类', () => {
  it('非 2xx 只返回稳定码、HTTP 状态和安全分类，并取消失败正文', async () => {
    const cases: Array<[number, string]> = [
      [302, 'REDIRECT'],
      [400, 'REQUEST_REJECTED'],
      [401, 'AUTH'],
      [402, 'BALANCE'],
      [403, 'AUTH'],
      [404, 'REQUEST_REJECTED'],
      [422, 'REQUEST_REJECTED'],
      [429, 'RATE_LIMIT'],
      [500, 'SERVER_UNAVAILABLE'],
      [503, 'SERVER_UNAVAILABLE'],
    ]
    for (const [status, reason] of cases) {
      let cancelled = false
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            new TextEncoder().encode(`secret upstream body ${FAKE_API_KEY} 用户问题`),
          )
        },
        cancel() {
          cancelled = true
        },
      })
      const provider = makeProvider(
        vi.fn(async () => new Response(stream, { status })) as unknown as typeof fetch,
      )
      const result = await provider.invoke(invocation())
      expect(result).toEqual({
        ok: false,
        error: 'UPSTREAM_ERROR',
        upstreamReason: reason,
        upstreamStatus: status,
      })
      expect(cancelled).toBe(true)
      expect(JSON.stringify(result)).not.toContain(FAKE_API_KEY)
      expect(JSON.stringify(result)).not.toContain('secret upstream body')
    }
  })

  it('网络异常只返回 NETWORK，绝不转发原始异常文本', async () => {
    const provider = makeProvider(
      vi.fn(async () => {
        throw new Error(`connect ECONNRESET ${FAKE_API_KEY}`)
      }) as unknown as typeof fetch,
    )
    expect(await provider.invoke(invocation())).toEqual({
      ok: false,
      error: 'UPSTREAM_ERROR',
      upstreamReason: 'NETWORK',
    })
  })

  it('中止信号导致 fetch 拒绝时返回 TIMEOUT', async () => {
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

  it('非法 JSON 或缺字段/正文映射为 PROTOCOL，不回显响应', async () => {
    const payloads = [
      { body: 'not json at all', status: 200 },
      { body: 'null', status: 200 },
      { body: '[]', status: 200 },
      { body: JSON.stringify({}), status: 200 },
      { body: JSON.stringify({ choices: [] }), status: 200 },
      { body: JSON.stringify({ choices: [null] }), status: 200 },
      { body: JSON.stringify({ choices: [{ message: { content: null } }] }), status: 200 },
      { body: JSON.stringify({ choices: [{ message: { content: { text: 'x' } } }] }), status: 200 },
    ]
    for (const payload of payloads) {
      const provider = makeProvider(
        vi.fn(async () =>
          new Response(payload.body, { status: payload.status }),
        ) as unknown as typeof fetch,
      )
      const result = await provider.invoke(invocation())
      expect(result).toEqual({
        ok: false,
        error: 'UPSTREAM_ERROR',
        upstreamReason: 'PROTOCOL',
        upstreamStatus: payload.status,
      })
      expect(JSON.stringify(result)).not.toContain(payload.body)
    }
  })
})
