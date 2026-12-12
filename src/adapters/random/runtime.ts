import type { RandomSource } from '@/domain/tarot'
import {
  MathRandomSource,
  WebCryptoFallbackRandomSource,
  defaultWebCryptoProvider,
  type RuntimeRandomMode,
  type WebCryptoValuesProvider,
} from './secure'

/**
 * 随机源运行时工厂。
 *
 * 与参考实现的 `createRuntimeRandomSource()` 保持同形（`source` + `prepare`），
 * 这样 `ReadingView` 里 `random: runtimeRandom.source` / `prepareRandom: runtimeRandom.prepare`
 * 两行不用改。多出的 `getMode()` 是网页端新增的读数口：降级到伪随机后视图层要能
 * 读到并提示，不能静默。
 */
export interface RuntimeRandomSource {
  readonly source: RandomSource
  readonly prepare: (minimum: number) => Promise<void>
  readonly getMode: () => RuntimeRandomMode
}

export function createRuntimeRandomSource(
  provider: WebCryptoValuesProvider = defaultWebCryptoProvider(),
  fallbackSource: RandomSource = new MathRandomSource(),
): RuntimeRandomSource {
  const source = new WebCryptoFallbackRandomSource(provider, fallbackSource)

  return {
    source,
    prepare: (minimum) => source.prepare(minimum),
    getMode: () => source.getMode(),
  }
}
