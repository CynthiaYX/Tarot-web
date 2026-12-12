import { defineStore } from 'pinia'

const applicationName = import.meta.env.VITE_APP_NAME || '塔罗自我探索'

export const useAppStore = defineStore('app', {
  state: () => ({
    applicationName,
    runtimeStatus: 'ready' as const,
  }),
  getters: {
    architectureSummary: () => 'Vue 3 · TypeScript · Vite · Pinia',
  },
})
