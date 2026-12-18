import type { ModelTokenUsage, UpstreamFailureReason } from '../logger'

export interface ModelInvocation {
  /** 服务端选择的静态系统提示词；不得包含任何请求内容。 */
  readonly systemPrompt: string
  /** 独立的白名单 JSON 数据消息；用户问题只出现在这里。 */
  readonly userData: string
  readonly signal: AbortSignal
}

export type ModelProviderError = 'UPSTREAM_ERROR' | 'TIMEOUT' | 'INVALID_OUTPUT'

export type ModelInvocationResult =
  | { readonly ok: true; readonly content: string; readonly usage?: ModelTokenUsage }
  | {
      readonly ok: false
      readonly error: ModelProviderError
      /** 仅安全枚举与 HTTP 状态码，不携带上游响应正文。 */
      readonly upstreamReason?: UpstreamFailureReason
      readonly upstreamStatus?: number
    }

export interface ModelProvider {
  readonly modelId: string
  invoke(invocation: ModelInvocation): Promise<ModelInvocationResult>
}

export interface ModelProviderDeps {
  readonly fetchImpl?: typeof fetch
}

export type FetchLike = typeof fetch
