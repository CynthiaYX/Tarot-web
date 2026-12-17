import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFakeProvider, FAKE_OK_CONTENT } from './fake'
import { validateModelOutput } from '../../src/shared/tarot/enhancement-contract'
import { makeValidRequest } from '../testing/fixtures'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const invocation = (signal = new AbortController().signal) => ({
  systemPrompt: 'static system prompt',
  userData: '{"question":{"text":"data"}}',
  signal,
})

const fakeEnv = (overrides: Partial<Parameters<typeof createFakeProvider>[1]> = {}) => ({
  scenario: 'ok' as const,
  responseJson: '',
  delayMs: 0,
  ...overrides,
})

describe('fake provider — 离线受控场景', () => {
  it('默认合法解读能通过共享 validateModelOutput', () => {
    const result = validateModelOutput(JSON.parse(FAKE_OK_CONTENT), makeValidRequest())
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.value.status).toBe('ok')
  })

  it('ok 返回固定合法 JSON；自定义 AI_FAKE_RESPONSE_JSON 原样返回', async () => {
    const provider = createFakeProvider('fake-model', fakeEnv())
    expect(provider.modelId).toBe('fake-model')
    const result = await provider.invoke(invocation())
    expect(result).toEqual({ ok: true, content: FAKE_OK_CONTENT })

    const custom = createFakeProvider('fake-model', fakeEnv({ responseJson: '{"custom":1}' }))
    expect(await custom.invoke(invocation())).toEqual({ ok: true, content: '{"custom":1}' })
  })

  it('blocked 场景返回合法的受限输出', async () => {
    const provider = createFakeProvider('m', fakeEnv({ scenario: 'blocked' }))
    const result = await provider.invoke(invocation())
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(JSON.parse(result.content)).toEqual({
      status: 'blocked',
      category: 'future-prediction',
    })
  })

  it('invalid-json / extra-field / truncated / raw 场景故意产生不合法输出', async () => {
    for (const scenario of ['invalid-json', 'extra-field', 'truncated'] as const) {
      const provider = createFakeProvider('m', fakeEnv({ scenario }))
      const result = await provider.invoke(invocation())
      expect(result.ok).toBe(true)
      if (!result.ok) continue
      let parsed: unknown
      let parseFailed = false
      try {
        parsed = JSON.parse(result.content)
      } catch {
        parseFailed = true
      }
      // invalid-json 与截断场景是非法 JSON；extra-field 可解析但共享校验必须拒绝。
      expect(parseFailed).toBe(scenario === 'invalid-json' || scenario === 'truncated')
      if (!parseFailed) {
        expect(validateModelOutput(parsed, makeValidRequest()).ok).toBe(false)
      }
    }
    const raw = createFakeProvider('m', fakeEnv({ scenario: 'raw', responseJson: '  not-json  ' }))
    expect(await raw.invoke(invocation())).toEqual({ ok: true, content: '  not-json  ' })
  })

  it('upstream-error 返回稳定错误，disconnect 抛错且不泄漏额外信息', async () => {
    const upstream = createFakeProvider('m', fakeEnv({ scenario: 'upstream-error' }))
    expect(await upstream.invoke(invocation())).toEqual({ ok: false, error: 'UPSTREAM_ERROR' })
    const disconnect = createFakeProvider('m', fakeEnv({ scenario: 'disconnect' }))
    await expect(disconnect.invoke(invocation())).rejects.toThrow('fake provider disconnected')
  })

  it('timeout 场景持续等待直到 AbortSignal 触发，然后返回 TIMEOUT', async () => {
    vi.useFakeTimers()
    const provider = createFakeProvider('m', fakeEnv({ scenario: 'timeout' }))
    const controller = new AbortController()
    const pending = provider.invoke(invocation(controller.signal))
    await vi.advanceTimersByTimeAsync(30_000)
    let settled = false
    void pending.then(() => {
      settled = true
    })
    await Promise.resolve()
    expect(settled).toBe(false)
    controller.abort()
    await expect(pending).resolves.toEqual({ ok: false, error: 'TIMEOUT' })
  })

  it('ok 场景的延迟可被信号中断；正常延迟后返回合法内容', async () => {
    vi.useFakeTimers()
    const delayed = createFakeProvider('m', fakeEnv({ delayMs: 50 }))
    const pending = delayed.invoke(invocation())
    await vi.advanceTimersByTimeAsync(49)
    let settled = false
    void pending.then(() => {
      settled = true
    })
    await Promise.resolve()
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await expect(pending).resolves.toEqual({ ok: true, content: FAKE_OK_CONTENT })

    const aborted = new AbortController()
    const interrupted = delayed.invoke(invocation(aborted.signal))
    aborted.abort()
    await expect(interrupted).resolves.toEqual({ ok: false, error: 'TIMEOUT' })
  })

  it('完全不调用全局 fetch（不联网）', async () => {
    const fetchSpy = vi.fn(() => {
      throw new Error('fake provider must not fetch')
    })
    vi.stubGlobal('fetch', fetchSpy)
    const provider = createFakeProvider('m', fakeEnv())
    const result = await provider.invoke(invocation())
    expect(result.ok).toBe(true)
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})
