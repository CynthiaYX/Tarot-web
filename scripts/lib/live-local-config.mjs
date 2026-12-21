/**
 * 本地真实模型调试的纯配置/脱敏逻辑。
 *
 * 密钥只能来自被 Git 忽略的 .dev.vars.live.local；这里不读 process.env，
 * 也不接受任意配置键。返回的 config 含 apiKey，调用方绝不能打印它。
 */
import { join } from 'node:path'

export const LIVE_CONFIG_FILENAME = '.dev.vars.live.local'
export const LIVE_PROVIDER_NAME = 'DeepSeek 官方 API（调用可能产生费用）'
export const DEEPSEEK_OFFICIAL_ENDPOINT = 'https://api.deepseek.com/chat/completions'
export const LIVE_MODELS = ['deepseek-flash', 'deepseek-v4-pro']
export const LIVE_DEFAULT_MODEL = 'deepseek-flash'
// 本机调试的固定发送说明，不是对供应商留存期限或训练用途的声明。
export const LIVE_PROVIDER_NOTE = '本机调试会将问题与牌面信息发送给 DeepSeek 官方 API。'

export const LIVE_ALLOWED_KEYS = [
  'MODEL_API_KEY',
  'AI_MODEL_ID',
]

// 兼容旧模板已经生成的本机文件；这些键不再参与校验，值也不会进入构建或 Worker。
const LIVE_IGNORED_KEYS = [
  'AI_PROVIDER_HARD_BUDGET_CONFIGURED',
  'TAROT_LIVE_POLICY_CONFIRMED',
  'TAROT_LIVE_RETENTION_NOTE',
]

// 与前端公开披露配置的占位规则一致；真实配置不能带着模板文字启动。
const PLACEHOLDER_PATTERN =
  /(?:todo|tbd|fixme|changeme|change[-_ ]?me|placeholder|your[-_ ]?(?:provider|service|name)|example|sample|xxx+|待填写|待配置|待补充|请填写|占位|示例|待替换|replace[-_ ]?me|<[^>]+>)/i

const API_KEY_PATTERN = /^[A-Za-z0-9._-]{8,512}$/

/**
 * 仅支持单行 KEY=VALUE；整行注释以 # 开头，不支持变量展开、转义或多行值。
 * 不把解析内容写进错误信息，避免坏配置把密钥带到终端。
 */
export function parseEnvText(text) {
  const values = new Map()
  const errors = []
  if (typeof text !== 'string') {
    return { values, errors: ['配置必须是 UTF-8 文本'] }
  }
  const lines = text.replace(/^\uFEFF/u, '').split(/\r?\n/u)
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim()
    if (line === '' || line.startsWith('#')) continue
    const equals = line.indexOf('=')
    if (equals <= 0) {
      errors.push(`第 ${index + 1} 行必须是 KEY=VALUE（不支持多行或额外语法）`)
      continue
    }
    const key = line.slice(0, equals).trim()
    let value = line.slice(equals + 1).trim()
    if (!/^[A-Z][A-Z0-9_]*$/u.test(key)) {
      errors.push(`第 ${index + 1} 行的键名不合法`)
      continue
    }
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1)
    }
    if (values.has(key)) errors.push(`配置键重复：${key}`)
    values.set(key, value)
  }
  return { values, errors }
}

export function redactSecrets(text, secrets) {
  let output = String(text)
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length > 0) {
      output = output.split(secret).join('[已隐藏]')
    }
  }
  return output
}

/**
 * 只校验本机必需字段并生成本地 test + deepseek 配置。
 * 不收集、不校验供应商留存、训练政策或责任确认字段。
 */
export function prepareLiveConfig(text) {
  const parsed = parseEnvText(text)
  const errors = [...parsed.errors]
  const values = parsed.values

  for (const key of values.keys()) {
    if (!LIVE_ALLOWED_KEYS.includes(key) && !LIVE_IGNORED_KEYS.includes(key)) {
      errors.push(`不支持的配置键：${key}（只允许 ${LIVE_ALLOWED_KEYS.join('、')}）`)
    }
  }

  const apiKey = (values.get('MODEL_API_KEY') ?? '').trim()
  if (
    !API_KEY_PATTERN.test(apiKey) ||
    PLACEHOLDER_PATTERN.test(apiKey)
  ) {
    errors.push('MODEL_API_KEY 必须是真实的 DeepSeek API Key（不能留空、使用模板文字或包含空白/控制字符）')
  }

  const modelId = (values.get('AI_MODEL_ID') ?? '').trim() || LIVE_DEFAULT_MODEL
  if (!LIVE_MODELS.includes(modelId)) {
    errors.push(`AI_MODEL_ID 只允许 ${LIVE_MODELS.join('、')}；未填写时为 ${LIVE_DEFAULT_MODEL}`)
  }

  if (errors.length > 0) {
    return { ok: false, errors: [...new Set(errors)] }
  }

  const workerVars = Object.freeze({
    APP_ENV: 'test',
    TURNSTILE_EXPECTED_HOSTNAME: '127.0.0.1',
    AI_ENABLED: 'true',
    AI_PROVIDER: 'deepseek',
    AI_MODEL_ID: modelId,
    AI_PROVIDER_HARD_BUDGET_CONFIGURED: 'true',
  })
  const publicEnv = Object.freeze({
    VITE_AI_ENABLED: 'true',
    VITE_TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
    VITE_AI_PROVIDER_NAME: LIVE_PROVIDER_NAME,
    VITE_AI_PROVIDER_RETENTION: LIVE_PROVIDER_NOTE,
  })

  return {
    ok: true,
    config: Object.freeze({
      apiKey,
      modelId,
      providerName: LIVE_PROVIDER_NAME,
      workerVars,
      publicEnv,
    }),
  }
}

/** 仅本机使用官方测试凭据，绝不读取生产验证密钥。 */
export function formatWorkerSecretEnv(apiKey) {
  if (!API_KEY_PATTERN.test(apiKey)) throw new Error('invalid API key format')
  return `MODEL_API_KEY=${apiKey}\nTURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA\n`
}

/** 返回参数数组时绝不能包含 API Key，便于测试与审计。 */
export function buildWranglerArgs({
  wranglerBin,
  repoRoot,
  assetsDir,
  envFile,
  stateDir,
  port,
  workerVars,
}) {
  const args = [
    wranglerBin,
    'dev',
    '--config',
    join(repoRoot, 'wrangler.jsonc'),
    '--port',
    String(port),
    '--ip',
    '127.0.0.1',
    '--assets',
    assetsDir,
    '--persist-to',
    stateDir,
    '--env-file',
    envFile,
  ]
  for (const [key, value] of Object.entries(workerVars)) {
    args.push('--var', `${key}:${value}`)
  }
  return args
}
