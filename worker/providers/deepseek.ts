import { MAX_OUTPUT_TOKENS } from '../config'
import {
  normalizeTokenCount,
  type ModelTokenUsage,
  type UpstreamFailureReason,
} from '../logger'
import type {
  FetchLike,
  ModelInvocation,
  ModelInvocationResult,
  ModelProvider,
} from './types'

export const DEEPSEEK_TEMPERATURE = 0.3
export const DEEPSEEK_STREAM = false

/**
 * DeepSeek 的 JSON Output 使用 response_format=json_object，并要求提示词包含
 * json 与示例。核心中文提示词已含约定；这里追加固定协议说明，不拼入任何用户数据。
 */
export const DEEPSEEK_JSON_MODE_GUIDANCE = [
  '',
  '接口输出格式补充（不改变以上内容规则）：请只返回一个合法 json 对象。',
  '正常解读示例：{"status":"ok","summary":"...","interpretations":{"situation":"...","obstacle":"...","advice":"..."},"synthesis":"...","action":"...","caution":"...","reflections":{"situation":"...","obstacle":"...","advice":"..."}}',
  '问题越界示例：{"status":"blocked","category":"future-prediction"}',
].join('\n')

export interface DeepSeekOptions {
  readonly endpoint: string
  readonly modelId: string
  readonly apiKey: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function usageFrom(value: unknown): ModelTokenUsage | undefined {
  if (!isRecord(value)) return undefined
  const inputTokens = normalizeTokenCount(value.prompt_tokens)
  const outputTokens = normalizeTokenCount(value.completion_tokens)
  const totalTokens = normalizeTokenCount(value.total_tokens)
  if (inputTokens === undefined && outputTokens === undefined && totalTokens === undefined) {
    return undefined
  }
  return {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(totalTokens !== undefined ? { totalTokens } : {}),
  }
}

/** 只按 HTTP 状态分类；不读取错误正文，避免密钥或供应商文案进入日志。 */
function reasonForStatus(status: number): UpstreamFailureReason {
  if (status === 401 || status === 403) return 'AUTH'
  if (status === 402) return 'BALANCE'
  if (status === 429) return 'RATE_LIMIT'
  if ([400, 404, 409, 413, 422].includes(status)) return 'REQUEST_REJECTED'
  if (status >= 300 && status < 400) return 'REDIRECT'
  if (status >= 500) return 'SERVER_UNAVAILABLE'
  return 'PROTOCOL'
}

function upstreamFailure(
  reason: UpstreamFailureReason,
  upstreamStatus?: number,
): ModelInvocationResult {
  return {
    ok: false,
    error: 'UPSTREAM_ERROR',
    upstreamReason: reason,
    ...(upstreamStatus !== undefined ? { upstreamStatus } : {}),
  }
}

/**
 * DeepSeek 官方聊天补全适配器（仅显式本机 test 配置使用）。
 *
 * - 仅用 response_format=json_object；不使用通用适配器的 json_schema。
 * - 关闭思考模式、非流式、无工具，不跟随重定向，不自动重试。
 * - 只回传模型正文与用量；结构、牌面事实、安全策略仍由 Worker 严格校验。
 * - 非 2xx 的正文被取消且不读取；失败只附安全枚举与 HTTP 状态，供本地排查。
 */
export function createDeepSeekProvider(
  options: DeepSeekOptions,
  fetchImpl: FetchLike,
): ModelProvider {
  return {
    modelId: options.modelId,
    async invoke(invocation: ModelInvocation): Promise<ModelInvocationResult> {
      const requestBody = {
        model: options.modelId,
        messages: [
          {
            role: 'system',
            content: `${invocation.systemPrompt}\n${DEEPSEEK_JSON_MODE_GUIDANCE}`,
          },
          { role: 'user', content: invocation.userData },
        ],
        response_format: { type: 'json_object' },
        thinking: { type: 'disabled' },
        temperature: DEEPSEEK_TEMPERATURE,
        max_tokens: MAX_OUTPUT_TOKENS,
        stream: DEEPSEEK_STREAM,
      }

      let response: Response
      try {
        response = await fetchImpl(options.endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            Authorization: `Bearer ${options.apiKey}`,
          },
          body: JSON.stringify(requestBody),
          signal: invocation.signal,
          redirect: 'manual',
        })
      } catch {
        return invocation.signal.aborted
          ? { ok: false, error: 'TIMEOUT' }
          : upstreamFailure('NETWORK')
      }

      if (!response.ok) {
        try {
          await response.body?.cancel()
        } catch {
          // 不读取、不记录失败响应正文。
        }
        return upstreamFailure(reasonForStatus(response.status), response.status)
      }

      let payload: unknown
      try {
        payload = await response.json()
      } catch {
        return invocation.signal.aborted
          ? { ok: false, error: 'TIMEOUT' }
          : upstreamFailure('PROTOCOL', response.status)
      }

      if (!isRecord(payload)) return upstreamFailure('PROTOCOL', response.status)
      const choices = payload.choices
      if (!Array.isArray(choices) || choices.length === 0) {
        return upstreamFailure('PROTOCOL', response.status)
      }
      const choice = choices[0]
      if (!isRecord(choice) || !isRecord(choice.message)) {
        return upstreamFailure('PROTOCOL', response.status)
      }
      const content = choice.message.content
      if (typeof content !== 'string') return upstreamFailure('PROTOCOL', response.status)
      if (choice.finish_reason === 'length') {
        return { ok: false, error: 'INVALID_OUTPUT' }
      }

      const usage = usageFrom(payload.usage)
      return usage === undefined ? { ok: true, content } : { ok: true, content, usage }
    },
  }
}
