/**
 * 视图层运行时注入点（步骤 6，01 §3.2）。
 *
 * `views/` 与 `components/` 不直接依赖 `adapters/`：这里把组件真正需要的
 * 纯常量、类型与随机源工厂集中再导出，保持 `views → components → features → adapters`
 * 的单向依赖。adapter 自身不做任何包装或改写。
 */
export {
  BUNDLED_TAROT_ASSET_PATHS,
  type CardAssetState,
} from '@/adapters/assets/card-assets'
export {
  createRuntimeRandomSource,
  type RuntimeRandomSource,
} from '@/adapters/random/runtime'
