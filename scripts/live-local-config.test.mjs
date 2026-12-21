import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { normalizeEnhancementConfig } from '../src/features/reading/enhancement-config'
import {
  DEEPSEEK_API_ENDPOINT,
  DEEPSEEK_DEFAULT_MODEL,
  DEEPSEEK_MODEL_IDS,
} from '../worker/config'
import {
  DEEPSEEK_OFFICIAL_ENDPOINT,
  LIVE_DEFAULT_MODEL,
  LIVE_MODELS,
  LIVE_PROVIDER_NAME,
  LIVE_PROVIDER_NOTE,
  buildWranglerArgs,
  formatWorkerSecretEnv,
  parseEnvText,
  prepareLiveConfig,
  redactSecrets,
} from './lib/live-local-config.mjs'

const KEY = 'sk-unit-test-fixture-0123456789abcdef'

function validText(overrides = {}) {
  const values = {
    MODEL_API_KEY: KEY,
    AI_MODEL_ID: 'deepseek-flash',
    ...overrides,
  }
  return Object.entries(values)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}=${value}`)
    .join('\n')
}

describe('本地真实调试 — 配置解析与预检', () => {
  it('脚本常量与 Worker 固定端点/模型一致，披露文案能被前端公开配置接受', () => {
    expect(DEEPSEEK_OFFICIAL_ENDPOINT).toBe(DEEPSEEK_API_ENDPOINT)
    expect(LIVE_DEFAULT_MODEL).toBe(DEEPSEEK_DEFAULT_MODEL)
    expect(LIVE_MODELS).toEqual([...DEEPSEEK_MODEL_IDS])
    const parsed = prepareLiveConfig(validText())
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) throw new Error('expected live config')
    const publicConfig = normalizeEnhancementConfig({
      enabled: parsed.config.publicEnv.VITE_AI_ENABLED === 'true',
      providerName: parsed.config.publicEnv.VITE_AI_PROVIDER_NAME,
      providerRetention: parsed.config.publicEnv.VITE_AI_PROVIDER_RETENTION,
    })
    expect(publicConfig).toEqual({
      enabled: true,
      providerName: LIVE_PROVIDER_NAME,
      providerRetention: LIVE_PROVIDER_NOTE,
    })
    expect(LIVE_PROVIDER_NAME).toContain('DeepSeek 官方 API')
    expect(LIVE_PROVIDER_NAME).toContain('可能产生费用')
  })

  it('只接受单行 KEY=VALUE；支持整行注释、可选模型和成对引号，不去掉值内 #/', () => {
    const parsed = parseEnvText(
      '\uFEFF# comment\r\n\r\nMODEL_API_KEY = "a=b#c"  \r\nAI_MODEL_ID=\'deepseek-flash\'\n',
    )
    expect(parsed.errors).toEqual([])
    expect(parsed.values.get('MODEL_API_KEY')).toBe('a=b#c')
    expect(parsed.values.get('AI_MODEL_ID')).toBe('deepseek-flash')
  })

  it('成功时只生成固定 test/deepseek 配置；公开字段与 Worker 字段都不含密钥', () => {
    const result = prepareLiveConfig(validText())
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('expected live config')
    expect(result.config.modelId).toBe('deepseek-flash')
    expect(result.config.workerVars).toEqual({
      APP_ENV: 'test',
      TURNSTILE_EXPECTED_HOSTNAME: '127.0.0.1',
      AI_ENABLED: 'true',
      AI_PROVIDER: 'deepseek',
      AI_MODEL_ID: 'deepseek-flash',
      AI_PROVIDER_HARD_BUDGET_CONFIGURED: 'true',
    })
    expect(result.config.publicEnv).toEqual({
      VITE_AI_ENABLED: 'true',
      VITE_TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
      VITE_AI_PROVIDER_NAME: LIVE_PROVIDER_NAME,
      VITE_AI_PROVIDER_RETENTION: LIVE_PROVIDER_NOTE,
    })
    expect(JSON.stringify(result.config.publicEnv)).not.toContain(KEY)
    expect(JSON.stringify(result.config.workerVars)).not.toContain(KEY)
    expect(formatWorkerSecretEnv(result.config.apiKey)).toBe(`MODEL_API_KEY=${KEY}\nTURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA\n`)
  })

  it('未填模型时默认 deepseek-flash；接受另一个已知官方模型', () => {
    const defaulted = prepareLiveConfig(validText({ AI_MODEL_ID: undefined }))
    expect(defaulted.ok && defaulted.config.modelId).toBe('deepseek-flash')
    const explicit = prepareLiveConfig(validText({ AI_MODEL_ID: 'deepseek-v4-pro' }))
    expect(explicit.ok && explicit.config.modelId).toBe('deepseek-v4-pro')
  })

  it('只填真实密钥和模型即可启动；旧模板附带的政策、留存和预算字段不参与校验或输出', () => {
    const legacy = [
      validText({ AI_MODEL_ID: undefined }),
      'AI_PROVIDER_HARD_BUDGET_CONFIGURED=false',
      'TAROT_LIVE_POLICY_CONFIRMED=false',
      'TAROT_LIVE_RETENTION_NOTE=旧模板文字',
    ].join('\n')
    const result = prepareLiveConfig(legacy)
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('expected live config')
    expect(result.config.modelId).toBe('deepseek-flash')
    expect(result.config.publicEnv.VITE_AI_PROVIDER_RETENTION).toBe(LIVE_PROVIDER_NOTE)
    expect(result.config.workerVars.AI_PROVIDER_HARD_BUDGET_CONFIGURED).toBe('true')
    expect(JSON.stringify(result.config)).not.toContain('旧模板文字')
  })

  it('模板原样不能把占位密钥当成真实密钥启动', async () => {
    const template = await readFile(new URL('../.dev.vars.live.example', import.meta.url), 'utf8')
    const result = prepareLiveConfig(template)
    expect(result.ok).toBe(false)
    const text = result.errors.join('\n')
    expect(text).toContain('MODEL_API_KEY')
    expect(text).not.toContain('TAROT_LIVE')
    expect(text).not.toContain('AI_PROVIDER_HARD_BUDGET_CONFIGURED')
  })

  it.each([
    ['缺密钥', validText({ MODEL_API_KEY: undefined }), 'MODEL_API_KEY'],
    ['空白密钥', validText({ MODEL_API_KEY: '   ' }), 'MODEL_API_KEY'],
    ['占位密钥', validText({ MODEL_API_KEY: 'sk-example-placeholder' }), 'MODEL_API_KEY'],
    ['非法密钥字符', validText({ MODEL_API_KEY: 'sk-bad key-with-space' }), 'MODEL_API_KEY'],
    ['未知模型', validText({ AI_MODEL_ID: 'deepseek-chat' }), 'AI_MODEL_ID'],
  ])('%s → 拒绝启动', (_name, text, field) => {
    const result = prepareLiveConfig(text)
    expect(result.ok).toBe(false)
    expect(result.errors.join('\n')).toContain(field)
    expect(JSON.stringify(result)).not.toContain(KEY)
  })

  it('不接受任意外加键、重复键或无等号的行；错误不回显密钥', () => {
    const extra = prepareLiveConfig(`${validText()}\nCLOUDFLARE_API_TOKEN=not-allowed`)
    expect(extra.ok).toBe(false)
    expect(extra.errors.join('\n')).toContain('CLOUDFLARE_API_TOKEN')
    const duplicate = prepareLiveConfig(`${validText()}\nMODEL_API_KEY=${KEY}\n`)
    expect(duplicate.ok).toBe(false)
    expect(duplicate.errors.join('\n')).toContain('配置键重复：MODEL_API_KEY')
    const malformed = prepareLiveConfig(`${validText()}\n${KEY}`)
    expect(malformed.ok).toBe(false)
    expect(malformed.errors.join('\n')).not.toContain(KEY)
  })
})

describe('本地真实调试 — 参数与输出隔离', () => {
  it('Wrangler 参数只带不含密钥的 --var 与临时 env 文件路径，绝不带密钥', () => {
    const prepared = prepareLiveConfig(validText())
    if (!prepared.ok) throw new Error('expected live config')
    const args = buildWranglerArgs({
      wranglerBin: 'C:/repo/node_modules/wrangler/bin/wrangler.js',
      repoRoot: 'C:/repo',
      assetsDir: 'C:/repo/dist-ai-live',
      envFile: 'C:/Temp/tarot-live-123/worker.env',
      stateDir: 'C:/Temp/tarot-live-123/state',
      port: 8787,
      workerVars: prepared.config.workerVars,
    })
    expect(args).not.toContain(KEY)
    expect(args.join(' ')).not.toContain(KEY)
    expect(args).toContain('--env-file')
    expect(args).toContain('C:/Temp/tarot-live-123/worker.env')
    expect(args).toContain('127.0.0.1')
    expect(args).toContain('C:/repo/dist-ai-live')
    for (const [key, value] of Object.entries(prepared.config.workerVars)) {
      expect(args).toContain(`${key}:${value}`)
    }
  })

  it('输出脱敏覆盖密钥的每次出现；空密钥不会影响原文本', () => {
    const raw = `before ${KEY}\nAuthorization: Bearer ${KEY}\nafter`
    const redacted = redactSecrets(raw, [KEY, ''])
    expect(redacted).not.toContain(KEY)
    expect(redacted).toContain('before [已隐藏]')
    expect(redacted).toContain('Bearer [已隐藏]')
    expect(redacted).toContain('after')
    expect(redactSecrets(raw, [])).toBe(raw)
  })
})
