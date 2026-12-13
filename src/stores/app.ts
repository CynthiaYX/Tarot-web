import { defineStore } from 'pinia'
import { COPY } from '@/content/copy'

const applicationName = import.meta.env.VITE_APP_NAME || COPY.common.appName

export const useAppStore = defineStore('app', {
  state: () => ({
    applicationName,
    runtimeStatus: 'ready' as const,
  }),
  getters: {
    architectureSummary: () => 'Vue 3 · TypeScript · Vite · Pinia',
  },
})
