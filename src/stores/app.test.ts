import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useAppStore } from './app'

describe('application store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it('exposes the initialized application state', () => {
    const store = useAppStore()

    expect(store.applicationName).toBe('皮球的塔罗悄悄话')
    expect(store.runtimeStatus).toBe('ready')
    expect(store.architectureSummary).toContain('Vue 3')
    expect(store.architectureSummary).not.toContain('uni-app')
  })

  it('prefers the configured application name over the fallback', async () => {
    vi.stubEnv('VITE_APP_NAME', '自定义应用名')
    vi.resetModules()

    const module = await import('./app')
    setActivePinia(createPinia())
    const store = module.useAppStore()

    expect(store.applicationName).toBe('自定义应用名')
  })
})
