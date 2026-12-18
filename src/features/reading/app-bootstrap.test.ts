import { describe, expect, it } from 'vitest'
import mainSource from '@/main.ts?raw'
import appSource from '@/App.vue?raw'
import { LocalActiveSessionRepository } from '@/adapters/storage/active-session'
import { LocalAiReadingCacheRepository } from './ai-reading-cache'
import {
  TAROT_CARD_DEFINITIONS,
  TAROT_CONTENT_VERSION,
  TAROT_DISCLAIMER,
  TAROT_SCHEMA_VERSION,
  THREE_CARD_SPREAD,
} from '@/content/tarot'
import { TAROT_ENGINE_VERSION } from '@/domain/tarot'
import { interpretSession } from './interpret-session'
import {
  bootstrapReadingStore,
  READING_BOOTSTRAP_CONTEXT,
} from './app-bootstrap'

describe('reading app bootstrap', () => {
  it('configures the complete Tarot context before restoring exactly once', () => {
    const calls: string[] = []
    let configuredRepository: unknown
    let configuredAiCache: unknown
    let restoreOptions: { interpret?: typeof interpretSession } | undefined

    bootstrapReadingStore({
      configureDependencies: ({ repository, aiCache }) => {
        calls.push('configure')
        configuredRepository = repository
        configuredAiCache = aiCache
      },
      restoreActiveSession: (options) => {
        calls.push('restore')
        restoreOptions = options
      },
    })

    expect(calls).toEqual(['configure', 'restore'])
    expect(calls.filter((call) => call === 'restore')).toHaveLength(1)
    expect(configuredRepository).toBeInstanceOf(LocalActiveSessionRepository)
    expect(configuredAiCache).toBeInstanceOf(LocalAiReadingCacheRepository)
    expect(restoreOptions?.interpret).toBe(interpretSession)
    expect(READING_BOOTSTRAP_CONTEXT).toEqual({
      cardIds: TAROT_CARD_DEFINITIONS.map((card) => card.id),
      spread: THREE_CARD_SPREAD,
      schemaVersion: TAROT_SCHEMA_VERSION,
      contentVersion: TAROT_CONTENT_VERSION,
      engineVersion: TAROT_ENGINE_VERSION,
      disclaimer: TAROT_DISCLAIMER,
    })
    expect(READING_BOOTSTRAP_CONTEXT.cardIds).toHaveLength(78)
  })

  it('bootstraps from main.ts once, before the router is installed', () => {
    const bootstrapIndex = mainSource.indexOf(
      'bootstrapReadingStore(useReadingStore(pinia))',
    )

    expect(bootstrapIndex).toBeGreaterThan(-1)
    expect(mainSource.match(/bootstrapReadingStore\(/g)).toHaveLength(1)
    expect(mainSource.indexOf('createPinia()')).toBeLessThan(bootstrapIndex)
    expect(bootstrapIndex).toBeLessThan(mainSource.indexOf('app.use(router)'))
    expect(mainSource.indexOf('app.use(router)')).toBeLessThan(
      mainSource.indexOf('router.isReady()'),
    )
    expect(mainSource.indexOf('router.isReady()')).toBeLessThan(
      mainSource.indexOf("app.mount('#app')"),
    )
  })

  it('keeps the recovery responsibility out of App.vue', () => {
    expect(appSource).not.toContain('bootstrapReadingStore')
    expect(appSource).not.toContain('useReadingStore')
    expect(appSource).not.toContain('onLaunch')
  })
})
