/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_APP_NAME?: string
  readonly VITE_TAROT_ASSET_BASE_URL?: string
  readonly VITE_TAROT_ANIMATION_MODE?: 'full' | 'reduced' | 'off'
  readonly VITE_BASE_PATH?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
