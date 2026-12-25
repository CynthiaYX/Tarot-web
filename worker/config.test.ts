import { describe, expect, it } from 'vitest'
import {
  FAKE_MODEL_ID_DEFAULT,
  FAKE_SCENARIOS,
  DEEPSEEK_API_ENDPOINT,
  DEEPSEEK_DEFAULT_MODEL,
  DEEPSEEK_MODEL_IDS,
  MAX_OUTPUT_TOKENS,
  MODEL_TIMEOUT_MS,
  resolveRuntimeConfig,
  type WorkerEnv,
} from './config'
import { READING_PROMPT_VERSION } from '../src/shared/tarot/enhancement-contract'
import {
  CHAT_ENDPOINT,
  CHAT_MODEL,
  FAKE_API_KEY,
  createMemoryRateLimiter,
  makeChatEnv,
  makeDeepSeekEnv,
  makeFakeEnv,
  makeProductionEnv,
} from './testing/fixtures'

describe('resolveRuntimeConfig — 功能开关与供应商选择', () => {
  it('AI_ENABLED 只有严格字符串 "true" 才开启', () => {
    for (const value of [undefined, '', 'false', 'TRUE', 'true ', '1', 'yes']) {
      const env = makeFakeEnv(value === undefined ? { AI_ENABLED: undefined } : { AI_ENABLED: value })
      expect(resolveRuntimeConfig(env)).toEqual({ ok: false, reason: 'disabled' })
    }
  })

  it('固定协议常量：15 秒超时、1600 输出 token、提示词版本', () => {
    expect(MODEL_TIMEOUT_MS).toBe(15_000)
    expect(MAX_OUTPUT_TOKENS).toBe(1_600)
    expect(READING_PROMPT_VERSION).toBe('reading-zh-v2')
  })

  it('缺少或未知供应商一律拒绝', () => {
    expect(resolveRuntimeConfig(makeChatEnv({ AI_PROVIDER: undefined }))).toEqual({
      ok: false,
      reason: 'provider',
    })
    expect(resolveRuntimeConfig(makeChatEnv({ AI_PROVIDER: 'openai' }))).toEqual({
      ok: false,
      reason: 'provider',
    })
    expect(resolveRuntimeConfig(makeChatEnv({ AI_PROVIDER: '' }))).toEqual({
      ok: false,
      reason: 'provider',
    })
  })

  it('fake 仅在 APP_ENV=test 时可选；其他环境拒绝且不读取密钥', () => {
    for (const appEnv of ['production', 'staging', 'development', '', undefined]) {
      const env = makeFakeEnv(appEnv === undefined ? { APP_ENV: undefined } : { APP_ENV: appEnv })
      Object.defineProperty(env, 'MODEL_API_KEY', {
        get() {
          throw new Error('fake 路径不应读取密钥')
        },
        configurable: true,
      })
      expect(resolveRuntimeConfig(env)).toEqual({ ok: false, reason: 'fake-not-allowed' })
    }
  })

  it('测试环境 fake 成功解析默认值且不读取 MODEL_API_KEY', () => {
    const env: WorkerEnv = {
      APP_ENV: 'test',
      AI_ENABLED: 'true',
      AI_PROVIDER: 'fake',
      AI_PROVIDER_HARD_BUDGET_CONFIGURED: 'true',
      AI_RATE_LIMITER: createMemoryRateLimiter(3),
    }
    Object.defineProperty(env, 'MODEL_API_KEY', {
      get() {
        throw new Error('fake 路径不应读取密钥')
      },
      configurable: true,
    })
    Object.defineProperty(env, 'AI_MODEL_ENDPOINT', {
      get() {
        throw new Error('fake 路径不应读取端点')
      },
      configurable: true,
    })
    const result = resolveRuntimeConfig(env)
    expect(result.ok).toBe(true)
    if (!result.ok || result.config.provider !== 'fake') throw new Error('expected fake config')
    expect(result.config.appEnv).toBe('test')
    expect(result.config.modelId).toBe(FAKE_MODEL_ID_DEFAULT)
    expect(result.config.fake).toEqual({ scenario: 'ok', responseJson: '', delayMs: 0 })
    expect(result.config.hardBudgetConfigured).toBe(true)
  })

  it('fake 支持全部受控场景、响应文本、延迟与模型 ID', () => {
    for (const scenario of FAKE_SCENARIOS) {
      const result = resolveRuntimeConfig(
        makeFakeEnv({
          AI_FAKE_SCENARIO: scenario,
          AI_FAKE_RESPONSE_JSON: '{"custom":true}',
          AI_FAKE_DELAY_MS: '25',
          AI_MODEL_ID: 'fake-custom',
        }),
      )
      expect(result.ok).toBe(true)
      if (!result.ok || result.config.provider !== 'fake') throw new Error('expected fake config')
      expect(result.config.fake).toEqual({
        scenario,
        responseJson: '{"custom":true}',
        delayMs: 25,
      })
      expect(result.config.modelId).toBe('fake-custom')
    }
  })

  it('fake 非法场景/延迟/过长模型 ID 都拒绝', () => {
    expect(resolveRuntimeConfig(makeFakeEnv({ AI_FAKE_SCENARIO: 'anything' }))).toEqual({
      ok: false,
      reason: 'fake-scenario',
    })
    for (const delay of ['-1', '1.5', 'abc', '120001', '99999999999999999999']) {
      expect(resolveRuntimeConfig(makeFakeEnv({ AI_FAKE_DELAY_MS: delay }))).toEqual({
        ok: false,
        reason: 'fake-delay',
      })
    }
    expect(resolveRuntimeConfig(makeFakeEnv({ AI_MODEL_ID: 'x'.repeat(201) }))).toEqual({
      ok: false,
      reason: 'model-id',
    })
  })

  it('fake 同样必须配置限流 binding 与硬预算保护', () => {
    expect(resolveRuntimeConfig(makeFakeEnv({ AI_PROVIDER_HARD_BUDGET_CONFIGURED: 'false' }))).toEqual({
      ok: false,
      reason: 'budget',
    })
    const withoutBinding = { ...makeFakeEnv() }
    delete withoutBinding.AI_RATE_LIMITER
    expect(resolveRuntimeConfig(withoutBinding)).toEqual({ ok: false, reason: 'rate-limiter' })
  })
})

describe('resolveRuntimeConfig — 真实聊天供应商', () => {
  it('完整配置成功解析，端点/模型来自服务端 env', () => {
    const result = resolveRuntimeConfig(makeChatEnv())
    expect(result.ok).toBe(true)
    if (!result.ok || result.config.provider !== 'chat-completions') {
      throw new Error('expected chat config')
    }
    expect(result.config.endpoint).toBe(CHAT_ENDPOINT)
    expect(result.config.modelId).toBe(CHAT_MODEL)
    expect(result.config.apiKey).toBe(FAKE_API_KEY)
    expect(result.config.hardBudgetConfigured).toBe(true)
  })

  it('缺少或非法端点拒绝（只接受无凭据、无 hash 的 https URL）', () => {
    for (const endpoint of [
      undefined,
      '',
      'http://model.example/v1/chat/completions',
      'ftp://model.example/v1',
      'not a url',
      'https://user:pass@model.example/v1',
      'https://user@model.example/v1',
      'https://model.example/v1#fragment',
      'file:///etc/passwd',
    ]) {
      expect(resolveRuntimeConfig(makeChatEnv({ AI_MODEL_ENDPOINT: endpoint }))).toEqual({
        ok: false,
        reason: 'endpoint',
      })
    }
  })

  it('缺少模型 ID、模型 ID 过长或缺少密钥拒绝', () => {
    for (const modelId of [undefined, '', '   ', 'm'.repeat(201)]) {
      expect(resolveRuntimeConfig(makeChatEnv({ AI_MODEL_ID: modelId }))).toEqual({
        ok: false,
        reason: 'model-id',
      })
    }
    for (const apiKey of [undefined, '', '   ']) {
      expect(resolveRuntimeConfig(makeChatEnv({ MODEL_API_KEY: apiKey }))).toEqual({
        ok: false,
        reason: 'api-key',
      })
    }
  })

  it('通用适配器缺少限流 binding 或硬预算声明任一都不得启用', () => {
    for (const value of [undefined, '', 'false', 'TRUE', '1', 'yes']) {
      expect(
        resolveRuntimeConfig(makeChatEnv({ AI_PROVIDER_HARD_BUDGET_CONFIGURED: value })),
      ).toEqual({ ok: false, reason: 'budget' })
    }
    const withoutBinding = { ...makeChatEnv() }
    delete withoutBinding.AI_RATE_LIMITER
    expect(resolveRuntimeConfig(withoutBinding)).toEqual({
      ok: false,
      reason: 'rate-limiter',
    })
    expect(
      resolveRuntimeConfig(
        makeChatEnv({ AI_RATE_LIMITER: { limit: 'nope' } as unknown as WorkerEnv['AI_RATE_LIMITER'] }),
      ),
    ).toEqual({ ok: false, reason: 'rate-limiter' })
    expect(
      resolveRuntimeConfig(makeChatEnv({ AI_RATE_LIMITER: {} as unknown as WorkerEnv['AI_RATE_LIMITER'] })),
    ).toEqual({ ok: false, reason: 'rate-limiter' })
  })

  it('通用适配器只允许显式 test，不能在生产切换到自定义地址', () => {
    for (const APP_ENV of ['production', 'staging', '', undefined]) {
      expect(resolveRuntimeConfig(makeChatEnv({ APP_ENV }))).toEqual({ ok: false, reason: 'provider' })
    }
  })
})

describe('resolveRuntimeConfig — DeepSeek 官方供应商', () => {
  it('生产必须显式选择 deepseek-flash，不读取可覆写端点', () => {
    const env = makeProductionEnv()
    Object.defineProperty(env, 'AI_MODEL_ENDPOINT', {
      get() { throw new Error('生产不应读取可配置端点') },
    })
    expect(resolveRuntimeConfig(env)).toMatchObject({
      ok: true,
      config: {
        provider: 'deepseek', appEnv: 'production', modelId: 'deepseek-flash',
        endpoint: DEEPSEEK_API_ENDPOINT, hardBudgetConfigured: true,
      },
    })
  })

  it('生产模型未指定、非精确匹配或缺少保护时，读取密钥前拒绝', () => {
    for (const overrides of [
      ...[undefined, '', ' ', 'deepseek-flash ', 'deepseek-v4-pro'].map(AI_MODEL_ID => ({ AI_MODEL_ID })),
      { AI_PROVIDER: ' deepseek' },
      { AI_PROVIDER_HARD_BUDGET_CONFIGURED: 'TRUE' },
      { AI_RATE_LIMITER: undefined },
    ]) {
      const env = makeProductionEnv(overrides)
      Object.defineProperty(env, 'MODEL_API_KEY', {
        get() { throw new Error('配置不合法时不应读取密钥') },
      })
      expect(resolveRuntimeConfig(env).ok).toBe(false)
    }
  })

  it('默认 deepseek-flash，固定官方端点；仅允许已知官方模型', () => {
    const result = resolveRuntimeConfig(makeDeepSeekEnv())
    expect(result.ok).toBe(true)
    if (!result.ok || result.config.provider !== 'deepseek') throw new Error('expected deepseek')
    expect(result.config).toMatchObject({
      provider: 'deepseek',
      appEnv: 'test',
      modelId: DEEPSEEK_DEFAULT_MODEL,
      endpoint: DEEPSEEK_API_ENDPOINT,
      apiKey: FAKE_API_KEY,
      hardBudgetConfigured: true,
    })
    expect(DEEPSEEK_API_ENDPOINT).toBe('https://api.deepseek.com/chat/completions')
    expect(DEEPSEEK_DEFAULT_MODEL).toBe('deepseek-flash')
    for (const modelId of DEEPSEEK_MODEL_IDS) {
      const withModel = resolveRuntimeConfig(makeDeepSeekEnv({ AI_MODEL_ID: modelId }))
      expect(withModel.ok && withModel.config.modelId).toBe(modelId)
    }
  })

  it('固定端点：环境中的 AI_MODEL_ENDPOINT 被忽略，不能指向代理或其它地址', () => {
    const result = resolveRuntimeConfig(
      makeDeepSeekEnv({ AI_MODEL_ENDPOINT: 'https://proxy.example/v1/chat/completions' }),
    )
    expect(result.ok).toBe(true)
    if (!result.ok || result.config.provider !== 'deepseek') throw new Error('expected deepseek')
    expect(result.config.endpoint).toBe('https://api.deepseek.com/chat/completions')
  })

  it('未明确选择 test 或 production 时拒绝 deepseek，且不读取密钥', () => {
    for (const appEnv of [undefined, '', 'production ', 'staging', 'development', 'TEST']) {
      const env = makeDeepSeekEnv(appEnv === undefined ? { APP_ENV: undefined } : { APP_ENV: appEnv })
      Object.defineProperty(env, 'MODEL_API_KEY', {
        get() {
          throw new Error('未知环境不应读取密钥')
        },
        configurable: true,
      })
      expect(resolveRuntimeConfig(env)).toEqual({ ok: false, reason: 'deepseek-not-allowed' })
    }
  })

  it('模型未知、缺密钥、缺预算声明、缺限流任一都拒绝', () => {
    for (const modelId of ['deepseek-chat', 'other', 'gpt-4o', 'deepseek-flash-v2']) {
      expect(resolveRuntimeConfig(makeDeepSeekEnv({ AI_MODEL_ID: modelId }))).toEqual({
        ok: false,
        reason: 'deepseek-model',
      })
    }
    for (const apiKey of [undefined, '', '   ']) {
      expect(resolveRuntimeConfig(makeDeepSeekEnv({ MODEL_API_KEY: apiKey }))).toEqual({
        ok: false,
        reason: 'api-key',
      })
    }
    for (const flag of [undefined, '', 'false', 'TRUE', '1', 'yes']) {
      expect(
        resolveRuntimeConfig(makeDeepSeekEnv({ AI_PROVIDER_HARD_BUDGET_CONFIGURED: flag })),
      ).toEqual({ ok: false, reason: 'budget' })
    }
    const withoutBinding = { ...makeDeepSeekEnv() }
    delete withoutBinding.AI_RATE_LIMITER
    expect(resolveRuntimeConfig(withoutBinding)).toEqual({
      ok: false,
      reason: 'rate-limiter',
    })
  })

  it('AI_ENABLED 未严格为 true 时不读取密钥', () => {
    for (const value of [undefined, '', 'false', 'TRUE', 'true ', '1']) {
      const env = makeDeepSeekEnv(value === undefined ? { AI_ENABLED: undefined } : { AI_ENABLED: value })
      Object.defineProperty(env, 'MODEL_API_KEY', {
        get() {
          throw new Error('disabled 不应读取密钥')
        },
        configurable: true,
      })
      expect(resolveRuntimeConfig(env)).toEqual({ ok: false, reason: 'disabled' })
    }
  })
})
