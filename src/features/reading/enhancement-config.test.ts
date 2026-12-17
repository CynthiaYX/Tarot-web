import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AI_PROVIDER_NAME_MAX_LENGTH,
  AI_PROVIDER_RETENTION_MAX_LENGTH,
  normalizeEnhancementConfig,
  parseEnhancementConfig,
  readEnhancementConfigFromEnv,
} from './enhancement-config'

const VALID_ENV = {
  VITE_AI_ENABLED: 'true',
  VITE_AI_PROVIDER_NAME: '星云解读服务',
  VITE_AI_PROVIDER_RETENTION: '服务商仅处理本次请求，不用于训练；留存说明以服务商政策为准。',
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('AI 入口公开配置', () => {
  it('默认关闭：空环境、任何非精确 true 的开关一律不启用', () => {
    expect(parseEnhancementConfig({})).toBeNull()
    for (const value of ['', 'false', 'TRUE', 'True', '1', 'yes', 'on', ' true ', 'true ']) {
      expect(
        parseEnhancementConfig({ ...VALID_ENV, VITE_AI_ENABLED: value }),
      ).toBeNull()
    }
  })

  it('完整披露才启用：服务商名或留存说明缺失、空白、超长、含控制字符都关闭', () => {
    for (const key of ['VITE_AI_PROVIDER_NAME', 'VITE_AI_PROVIDER_RETENTION'] as const) {
      const missing = { ...VALID_ENV }
      delete (missing as Partial<typeof missing>)[key]
      expect(parseEnhancementConfig(missing)).toBeNull()
      expect(parseEnhancementConfig({ ...VALID_ENV, [key]: '' })).toBeNull()
      expect(parseEnhancementConfig({ ...VALID_ENV, [key]: ' \t\n ' })).toBeNull()
      expect(parseEnhancementConfig({ ...VALID_ENV, [key]: '真实名称\u0000' })).toBeNull()
    }

    expect(
      parseEnhancementConfig({
        ...VALID_ENV,
        VITE_AI_PROVIDER_NAME: '服'.repeat(AI_PROVIDER_NAME_MAX_LENGTH + 1),
      }),
    ).toBeNull()
    expect(
      parseEnhancementConfig({
        ...VALID_ENV,
        VITE_AI_PROVIDER_RETENTION: '存'.repeat(AI_PROVIDER_RETENTION_MAX_LENGTH + 1),
      }),
    ).toBeNull()
    expect(
      parseEnhancementConfig({
        ...VALID_ENV,
        VITE_AI_PROVIDER_NAME: '服'.repeat(AI_PROVIDER_NAME_MAX_LENGTH),
        VITE_AI_PROVIDER_RETENTION: '存'.repeat(AI_PROVIDER_RETENTION_MAX_LENGTH),
      }),
    ).not.toBeNull()
  })

  it.each([
    'TODO',
    'todo',
    'TBD',
    'placeholder',
    'your-provider-name',
    'example',
    'sample',
    'xxx',
    '待填写',
    '待配置',
    '请填写实际服务商',
    '占位配置',
    '示例服务商',
    '待替换',
    '<provider>',
  ])('占位文案 %s 不算有效披露：任一字段为占位即关闭', (placeholder) => {
    expect(
      parseEnhancementConfig({ ...VALID_ENV, VITE_AI_PROVIDER_NAME: placeholder }),
    ).toBeNull()
    expect(
      parseEnhancementConfig({
        ...VALID_ENV,
        VITE_AI_PROVIDER_RETENTION: placeholder,
      }),
    ).toBeNull()
  })

  it('有效配置修剪两端空白并冻结；只包含三个公开字段', () => {
    const config = parseEnhancementConfig({
      ...VALID_ENV,
      VITE_AI_PROVIDER_NAME: '  星云解读服务  ',
      VITE_AI_PROVIDER_RETENTION: '  服务商仅处理本次请求，不用于训练；留存说明以服务商政策为准。 ',
      VITE_AI_API_KEY: 'sk-should-be-ignored',
      VITE_AI_MODEL: 'ignored-model',
      VITE_AI_ENDPOINT: 'https://evil.example',
    })
    expect(config).toEqual({
      enabled: true,
      providerName: '星云解读服务',
      providerRetention:
        '服务商仅处理本次请求，不用于训练；留存说明以服务商政策为准。',
    })
    expect(Object.isFrozen(config)).toBe(true)
    expect(Object.keys(config ?? {}).sort()).toEqual([
      'enabled',
      'providerName',
      'providerRetention',
    ])
    expect(JSON.stringify(config)).not.toContain('sk-should-be-ignored')
  })

  it('normalizeEnhancementConfig 同样拒绝不完整或非布尔启用值', () => {
    expect(normalizeEnhancementConfig(null)).toBeNull()
    expect(normalizeEnhancementConfig(undefined)).toBeNull()
    expect(
      normalizeEnhancementConfig({
        enabled: 'true',
        providerName: '星云解读服务',
        providerRetention: '留存说明',
      }),
    ).toBeNull()
    expect(
      normalizeEnhancementConfig({
        enabled: true,
        providerName: '   ',
        providerRetention: '留存说明',
      }),
    ).toBeNull()
    expect(
      normalizeEnhancementConfig({
        enabled: true,
        providerName: '星云解读服务',
        providerRetention: '留存说明',
      }),
    ).toEqual({
      enabled: true,
      providerName: '星云解读服务',
      providerRetention: '留存说明',
    })
  })

  it('构建环境默认读取器：仅当三个 VITE_* 公开变量完整有效时启用', () => {
    vi.stubEnv('VITE_AI_ENABLED', 'false')
    vi.stubEnv('VITE_AI_PROVIDER_NAME', '星云解读服务')
    vi.stubEnv('VITE_AI_PROVIDER_RETENTION', '留存说明')
    expect(readEnhancementConfigFromEnv()).toBeNull()

    vi.stubEnv('VITE_AI_ENABLED', 'true')
    expect(readEnhancementConfigFromEnv()).toEqual({
      enabled: true,
      providerName: '星云解读服务',
      providerRetention: '留存说明',
    })

    vi.stubEnv('VITE_AI_PROVIDER_NAME', 'TODO')
    expect(readEnhancementConfigFromEnv()).toBeNull()
  })
})
