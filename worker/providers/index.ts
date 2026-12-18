import type { RuntimeConfig } from '../config'
import { createChatCompletionsProvider } from './chat-completions'
import { createDeepSeekProvider } from './deepseek'
import { createFakeProvider } from './fake'
import type { ModelProvider, ModelProviderDeps } from './types'

export { createChatCompletionsProvider } from './chat-completions'
export { createDeepSeekProvider } from './deepseek'
export { FAKE_OK_CONTENT, createFakeProvider } from './fake'
export type * from './types'

/**
 * 只根据已经通过 fail-closed 校验的服务端配置创建供应商。
 * fake 不会回退到真实接口；普通请求数据无法参与供应商选择。
 */
export function createModelProvider(
  config: RuntimeConfig,
  deps: ModelProviderDeps = {},
): ModelProvider {
  if (config.provider === 'fake') {
    return createFakeProvider(config.modelId, config.fake)
  }
  if (config.provider === 'deepseek') {
    return createDeepSeekProvider(
      {
        endpoint: config.endpoint,
        modelId: config.modelId,
        apiKey: config.apiKey,
      },
      deps.fetchImpl ?? fetch,
    )
  }
  return createChatCompletionsProvider(
    {
      endpoint: config.endpoint,
      modelId: config.modelId,
      apiKey: config.apiKey,
    },
    deps.fetchImpl ?? fetch,
  )
}
