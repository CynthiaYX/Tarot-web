/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_APP_NAME?: string
  readonly VITE_TAROT_ASSET_BASE_URL?: string
  readonly VITE_TAROT_ANIMATION_MODE?: 'full' | 'reduced' | 'off'
  readonly VITE_BASE_PATH?: string
  /** 公开构建开关：仅 'true' 开启步骤05入口，默认关闭。 */
  readonly VITE_AI_ENABLED?: string
  readonly VITE_TURNSTILE_SITE_KEY?: string
  readonly VITE_TURNSTILE_FAKE?: string
  /** 实际接收问题的服务商展示名，必填；不得填写密钥或私密配置。 */
  readonly VITE_AI_PROVIDER_NAME?: string
  /** 服务商留存/数据处理说明，必填；展示在发送前披露中。 */
  readonly VITE_AI_PROVIDER_RETENTION?: string
  /** 公开构建开关：仅 'true' 开启最小使用统计，默认关闭。 */
  readonly VITE_ANALYTICS_ENABLED?: string
  /** 公开构建开关：仅 'true' 开启站内解读评价，默认关闭。 */
  readonly VITE_FEEDBACK_ENABLED?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
