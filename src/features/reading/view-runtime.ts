/**
 * 视图层运行时注入点（步骤 6，01 §3.2；步骤 7 增补牌面适配器）。
 *
 * `views/` 与 `components/` 不直接依赖 `adapters/`：这里把组件真正需要的
 * 纯常量、类型与工厂集中再导出，保持 `views → components → features → adapters`
 * 的单向依赖。adapter 自身不做任何包装或改写。
 */
export {
  BUNDLED_TAROT_ASSET_PATHS,
  type CardAssetAdapter,
  type CardAssetState,
} from '@/adapters/assets/card-assets'
export { createRuntimeCardAssetAdapter } from '@/adapters/assets/runtime'
export {
  createRuntimeRandomSource,
  type RuntimeRandomSource,
} from '@/adapters/random/runtime'
