/**
 * 步骤05入口的公开非密配置。VITE_* 会被打进静态前端产物，因此只能放
 * “展示给用户看”的开关与服务商披露文案，禁止放密钥、模型参数或私有端点。
 * 端点固定为同源 `/api/v1/interpretations`，不提供任何覆写入口。
 */

export const AI_ENABLED_KEY = 'VITE_AI_ENABLED'
export const AI_PROVIDER_NAME_KEY = 'VITE_AI_PROVIDER_NAME'
export const AI_PROVIDER_RETENTION_KEY = 'VITE_AI_PROVIDER_RETENTION'

export const AI_PROVIDER_NAME_MAX_LENGTH = 80
export const AI_PROVIDER_RETENTION_MAX_LENGTH = 500

export interface EnhancementEntryConfig {
  readonly enabled: boolean
  readonly providerName: string
  readonly providerRetention: string
}

export type EnhancementEnv = Readonly<Record<string, string | undefined>>

/**
 * 明显的占位文案（TODO / 示例 / 待填写 等）不算完成披露配置。
 * 宁可关闭入口让运营补全真实服务商与留存说明，也不能把占位文字当披露展示。
 */
const PLACEHOLDER_PATTERN =
  /(?:todo|tbd|fixme|changeme|change[-_ ]?me|placeholder|your[-_ ]?(?:provider|service|name)|example|sample|xxx+|待填写|待配置|待补充|请填写|占位|示例|待替换|replace[-_ ]?me|<[^>]+>)/i

function readDisclosureText(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (trimmed.length === 0 || trimmed.length > maxLength) return null
  for (let index = 0; index < trimmed.length; index += 1) {
    const code = trimmed.charCodeAt(index)
    if (code <= 0x1f || code === 0x7f) return null
  }
  if (PLACEHOLDER_PATTERN.test(trimmed)) return null
  return trimmed
}

/**
 * 校验一份入口配置；任何缺项、开关不严格为 true、空白、超长或占位文案
 * 都返回 null（入口关闭）。纯函数，便于测试与组件注入。
 */
export function normalizeEnhancementConfig(
  input:
    | {
        readonly enabled?: unknown
        readonly providerName?: unknown
        readonly providerRetention?: unknown
      }
    | null
    | undefined,
): EnhancementEntryConfig | null {
  if (!input || input.enabled !== true) return null
  const providerName = readDisclosureText(
    input.providerName,
    AI_PROVIDER_NAME_MAX_LENGTH,
  )
  const providerRetention = readDisclosureText(
    input.providerRetention,
    AI_PROVIDER_RETENTION_MAX_LENGTH,
  )
  if (providerName === null || providerRetention === null) return null
  return Object.freeze({
    enabled: true,
    providerName,
    providerRetention,
  })
}

/**
 * 从静态构建环境读取。只接受开关严格等于小写字符串 'true'；
 * 任一键缺失或无效即关闭，绝不默认开启。
 */
export function parseEnhancementConfig(
  source: EnhancementEnv,
): EnhancementEntryConfig | null {
  return normalizeEnhancementConfig({
    enabled: source[AI_ENABLED_KEY] === 'true',
    providerName: source[AI_PROVIDER_NAME_KEY],
    providerRetention: source[AI_PROVIDER_RETENTION_KEY],
  })
}

/**
 * 默认从 Vite 的公开构建变量读取；测试与运行时可整体注入 aiConfig 替换。
 * 这里用字面量属性访问，确保静态构建时 Vite 能替换这三个公开值。
 */
export function readEnhancementConfigFromEnv(): EnhancementEntryConfig | null {
  return normalizeEnhancementConfig({
    enabled: import.meta.env.VITE_AI_ENABLED === 'true',
    providerName: import.meta.env.VITE_AI_PROVIDER_NAME,
    providerRetention: import.meta.env.VITE_AI_PROVIDER_RETENTION,
  })
}
