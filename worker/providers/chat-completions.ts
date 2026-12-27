import { MAX_OUTPUT_TOKENS } from '../config'
import { MODEL_OUTPUT_JSON_SCHEMA } from '../../src/shared/tarot/enhancement-contract'
import { normalizeTokenCount, type ModelTokenUsage } from '../logger'
import type {
  FetchLike,
  ModelInvocation,
  ModelInvocationResult,
  ModelProvider,
} from './types'

export const CHAT_TEMPERATURE = 0.3
export const CHAT_STREAM = false
export const CHAT_JSON_SCHEMA_NAME = MODEL_OUTPUT_JSON_SCHEMA.title

export interface ChatCompletionsOptions {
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

/**
 * 首个兼容聊天接口适配器（OpenAI 风格 chat completions）。
 *
 * - 系统消息是静态提示词；独立 user 消息只装白名单 JSON 数据，问题绝不进入系统消息。
 * - 强制 JSON Schema 结构化输出；不提供工具、不使用流式响应。
 * - 端点、模型、密钥全部来自服务端配置；任何原始上游内容都不返回给调用方或日志。
 */
export function createChatCompletionsProvider(
  options: ChatCompletionsOptions,
  fetchImpl: FetchLike,
): ModelProvider {
  return {
    modelId: options.modelId,
    async invoke(invocation: ModelInvocation): Promise<ModelInvocationResult> {
      const requestBody = {
        model: options.modelId,
        messages: [
          { role: 'system', content: invocation.systemPrompt },
          { role: 'user', content: invocation.userData },
        ],
        response_format: {
          type: 'json_schema',
          json_schema: {
            name: CHAT_JSON_SCHEMA_NAME,
            strict: true,
            schema: MODEL_OUTPUT_JSON_SCHEMA,
          },
        },
        temperature: CHAT_TEMPERATURE,
        max_tokens: MAX_OUTPUT_TOKENS,
        stream: CHAT_STREAM,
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
        return { ok: false, error: invocation.signal.aborted ? 'TIMEOUT' : 'UPSTREAM_ERROR' }
      }

      if (!response.ok) {
        try {
          await response.body?.cancel()
        } catch {
          // 丢弃上游响应体；不读取、不记录、不回显。
        }
        return { ok: false, error: 'UPSTREAM_ERROR' }
      }

      let payload: unknown
      try {
        payload = await response.json()
      } catch {
        return { ok: false, error: invocation.signal.aborted ? 'TIMEOUT' : 'UPSTREAM_ERROR' }
      }

      if (!isRecord(payload)) return { ok: false, error: 'UPSTREAM_ERROR' }
      const choices = payload.choices
      if (!Array.isArray(choices) || choices.length === 0) {
        return { ok: false, error: 'UPSTREAM_ERROR' }
      }
      const choice = choices[0]
      if (!isRecord(choice) || !isRecord(choice.message)) {
        return { ok: false, error: 'UPSTREAM_ERROR' }
      }
      const content = choice.message.content
      if (typeof content !== 'string') return { ok: false, error: 'UPSTREAM_ERROR' }
      if (choice.finish_reason === 'length') {
        return { ok: false, error: 'INVALID_OUTPUT' }
      }

      const usage = usageFrom(payload.usage)
      return usage === undefined ? { ok: true, content } : { ok: true, content, usage }
    },
  }
}
