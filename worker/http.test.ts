import { describe, expect, it } from 'vitest'
import {
  MAX_REQUEST_BYTES,
  errorBody,
  isJsonContentType,
  isSameOriginRequest,
  readJsonBodyWithLimit,
} from './http'
import { TEST_ENDPOINT, TEST_ORIGIN, makeJsonRequest, makeStreamRequest } from './testing/fixtures'

describe('isJsonContentType', () => {
  it('只接受 application/json 及可选 charset=utf-8/utf8', () => {
    for (const value of [
      'application/json',
      'application/json; charset=utf-8',
      'application/json;charset=UTF-8',
      'Application/JSON; Charset="utf-8"',
      'application/json; charset=utf8',
      'application/json;',
    ]) {
      expect(isJsonContentType(value)).toBe(true)
    }
    for (const value of [
      null,
      '',
      'text/plain',
      'application/jsonp',
      'application/problem+json',
      'application/x-www-form-urlencoded',
      'multipart/form-data',
      'application/json; charset=latin1',
      'application/json; charset=utf-8; boundary=x',
      'application/json; foo=bar',
      'application/json; charset',
      'application/json, text/plain',
    ]) {
      expect(isJsonContentType(value)).toBe(false)
    }
  })
})

describe('isSameOriginRequest', () => {
  it('Origin/Sec-Fetch-Site 任一出现且不同源即拒绝；两者缺失时放行', () => {
    const base = { url: TEST_ENDPOINT }
    const withHeaders = (headers: Record<string, string | null>) =>
      makeJsonRequest({}, { ...base, headers })
    expect(isSameOriginRequest(withHeaders({ Origin: TEST_ORIGIN }))).toBe(true)
    expect(isSameOriginRequest(withHeaders({ Origin: null, 'Sec-Fetch-Site': 'same-origin' }))).toBe(true)
    expect(isSameOriginRequest(withHeaders({ Origin: null, 'Sec-Fetch-Site': null }))).toBe(true)
    expect(isSameOriginRequest(withHeaders({ Origin: 'https://evil.example' }))).toBe(false)
    expect(isSameOriginRequest(withHeaders({ Origin: 'null' }))).toBe(false)
    expect(isSameOriginRequest(withHeaders({ Origin: 'http://tarot.example' }))).toBe(false)
    expect(isSameOriginRequest(withHeaders({ Origin: null, 'Sec-Fetch-Site': 'cross-site' }))).toBe(false)
    expect(isSameOriginRequest(withHeaders({ Origin: null, 'Sec-Fetch-Site': 'same-site' }))).toBe(false)
    expect(isSameOriginRequest(withHeaders({ Origin: null, 'Sec-Fetch-Site': 'none' }))).toBe(false)
    expect(
      isSameOriginRequest(withHeaders({ Origin: 'https://evil.example', 'Sec-Fetch-Site': 'same-origin' })),
    ).toBe(false)
    expect(
      isSameOriginRequest(withHeaders({ Origin: TEST_ORIGIN, 'Sec-Fetch-Site': 'cross-site' })),
    ).toBe(false)
  })
})

describe('readJsonBodyWithLimit', () => {
  it('正常解析 JSON 对象/数组/空值，并保留原始类型交共享校验拒绝', async () => {
    expect(await readJsonBodyWithLimit(makeJsonRequest({ a: 1 }))).toEqual({
      ok: true,
      value: { a: 1 },
    })
    for (const raw of ['[]', 'null', '123', '"text"']) {
      const result = await readJsonBodyWithLimit(makeJsonRequest(undefined, { rawBody: raw }))
      expect(result.ok).toBe(true)
    }
  })

  it('跨多个 chunk 的 UTF-8 中文 JSON 正确拼接', async () => {
    const bytes = new TextEncoder().encode('{"text":"你好，世界"}')
    const chunks = [bytes.slice(0, 12), bytes.slice(12, 15), bytes.slice(15)]
    const request = makeStreamRequest(chunks)
    expect(await readJsonBodyWithLimit(request)).toEqual({
      ok: true,
      value: { text: '你好，世界' },
    })
  })

  it('声明的 Content-Length 超限时直接 413，不读取请求流', async () => {
    let pulls = 0
    const request = makeStreamRequest(['{}'], {
      headers: { 'Content-Length': String(MAX_REQUEST_BYTES + 1) },
      onPull: () => {
        pulls += 1
      },
    })
    expect(await readJsonBodyWithLimit(request)).toEqual({ ok: false, code: 'PAYLOAD_TOO_LARGE' })
    expect(pulls).toBe(0)
  })

  it('声明的 Content-Length 非法（非纯数字）时返回 400', async () => {
    // 注：Fetch Headers 会把前导空白规范化（' 10' → '10'），因此这里只列真正非数字的声明值。
    for (const value of ['abc', '-1', '+5', '1.5', '1e3', '']) {
      const request = makeJsonRequest({}, { headers: { 'Content-Length': value } })
      expect(await readJsonBodyWithLimit(request)).toEqual({ ok: false, code: 'INVALID_INPUT' })
    }
  })

  it('无 Content-Length 的流超限时边读边计数、取消流并返回 413', async () => {
    let cancelled = false
    const request = makeStreamRequest(['{"a":"', 'x'.repeat(4096), 'y'.repeat(4096), 'z'.repeat(10)], {
      onCancel: () => {
        cancelled = true
      },
    })
    expect(request.headers.get('content-length')).toBeNull()
    const result = await readJsonBodyWithLimit(request)
    expect(result).toEqual({ ok: false, code: 'PAYLOAD_TOO_LARGE' })
    expect(cancelled).toBe(true)
  })

  it('声明长度偏小但实际流超限时仍返回 413 并取消', async () => {
    let cancelled = false
    const request = makeStreamRequest(['{"a":"', 'x'.repeat(9000), 'tail-still-pending'], {
      headers: { 'Content-Length': '10' },
      onCancel: () => {
        cancelled = true
      },
    })
    expect(await readJsonBodyWithLimit(request)).toEqual({ ok: false, code: 'PAYLOAD_TOO_LARGE' })
    expect(cancelled).toBe(true)
  })

  it('恰好 8192 字节的合法 JSON（声明或无声明）接受，8193 字节拒绝', async () => {
    const base = '{"ok":true}'
    const exact = base + ' '.repeat(MAX_REQUEST_BYTES - base.length)
    expect(new TextEncoder().encode(exact).byteLength).toBe(8192)
    const declared = await readJsonBodyWithLimit(
      makeJsonRequest(undefined, {
        rawBody: exact,
        headers: { 'Content-Length': String(MAX_REQUEST_BYTES) },
      }),
    )
    expect(declared).toEqual({ ok: true, value: { ok: true } })
    const streamed = await readJsonBodyWithLimit(makeStreamRequest([exact.slice(0, 5000), exact.slice(5000)]))
    expect(streamed).toEqual({ ok: true, value: { ok: true } })

    const tooLong = base + ' '.repeat(MAX_REQUEST_BYTES + 1 - base.length)
    expect(
      await readJsonBodyWithLimit(makeStreamRequest([tooLong])),
    ).toEqual({ ok: false, code: 'PAYLOAD_TOO_LARGE' })
    expect(
      await readJsonBodyWithLimit(
        makeJsonRequest(undefined, { rawBody: exact, headers: { 'Content-Length': '8193' } }),
      ),
    ).toEqual({ ok: false, code: 'PAYLOAD_TOO_LARGE' })
  })

  it('空 body、已消费 body、非法 UTF-8、非法 JSON、流错误均返回 400', async () => {
    const empty = new Request(TEST_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: TEST_ORIGIN },
    })
    expect(await readJsonBodyWithLimit(empty)).toEqual({ ok: false, code: 'INVALID_INPUT' })

    const used = makeJsonRequest({ a: 1 })
    await used.text()
    expect(await readJsonBodyWithLimit(used)).toEqual({ ok: false, code: 'INVALID_INPUT' })

    const badUtf8 = makeStreamRequest([new Uint8Array([0xff, 0xfe, 0xfd])])
    expect(await readJsonBodyWithLimit(badUtf8)).toEqual({ ok: false, code: 'INVALID_INPUT' })

    for (const raw of ['', 'not json', '{"a":', '{"a":1} trailing', '{"a":1,}']) {
      const request = makeJsonRequest(undefined, { rawBody: raw })
      expect(await readJsonBodyWithLimit(request)).toEqual({ ok: false, code: 'INVALID_INPUT' })
    }

    const erring = new Request(TEST_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.error(new Error('stream failed'))
        },
      }),
      duplex: 'half',
    } as RequestInit & { duplex: 'half' })
    expect(await readJsonBodyWithLimit(erring)).toEqual({ ok: false, code: 'INVALID_INPUT' })
  })
})

describe('errorBody', () => {
  it('只有 QUESTION_BLOCKED 附带 category，其余只有 code', () => {
    expect(errorBody('INVALID_INPUT')).toEqual({ code: 'INVALID_INPUT' })
    expect(errorBody('QUESTION_BLOCKED', 'crisis')).toEqual({
      code: 'QUESTION_BLOCKED',
      category: 'crisis',
    })
    expect(errorBody('QUESTION_BLOCKED')).toEqual({ code: 'QUESTION_BLOCKED' })
    expect(errorBody('INVALID_INPUT', 'crisis')).toEqual({ code: 'INVALID_INPUT' })
    expect(errorBody('NOT_CONFIGURED', 'crisis')).toEqual({ code: 'NOT_CONFIGURED' })
  })
})
