import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { createMemoryHistory, type Router } from 'vue-router'
import type { ReadingSession } from '@/domain/tarot'
import { TAROT_ENGINE_VERSION } from '@/domain/tarot'
import {
  TAROT_CONTENT_VERSION,
  TAROT_SCHEMA_VERSION,
  THREE_CARD_SPREAD,
} from '@/content/tarot'
import type { ActiveSessionRepository } from '@/adapters/storage/active-session'
import { createAppRouter } from '@/router'
import { useReadingStore } from '@/stores/reading'
import { dismissToast, useToast } from '@/components/ui/toast'

/**
 * 步骤 4 的路由门槛（00 §7 / 00:892-913）：五条路由断言 + 一条时序断言。
 *
 * 这里测的是**真实路由表 + 真实守卫**，路由实例只用 `createMemoryHistory`
 * 替掉浏览器历史；视图组件会被真实懒加载进来，但用例从不 `mount`，
 * 所以不会执行任何视图的 `setup()`。
 */

const NO_SESSION_MESSAGE = '当前没有可以恢复的活动牌局。'
const NO_RESULT_MESSAGE = '当前还不能查看结果，请先完成一次牌局。'

let shippedSession: ReadingSession | null = null

/** 只覆盖 `load/save/clear` 三个方法的仓储，让恢复流程完全可控。 */
const memoryRepository: ActiveSessionRepository = {
  load: () => shippedSession,
  save: (session) => {
    shippedSession = session
  },
  clear: () => {
    shippedSession = null
  },
}

function session(
  phase: ReadingSession['phase'],
  result: ReadingSession['result'] = null,
): ReadingSession {
  return {
    sessionId: 'session-router-1',
    schemaVersion: TAROT_SCHEMA_VERSION,
    contentVersion: TAROT_CONTENT_VERSION,
    engineVersion: TAROT_ENGINE_VERSION,
    phase,
    question: { category: 'general', text: '我现在可以关注什么？' },
    spreadId: THREE_CARD_SPREAD.id,
    deckOrder: [],
    cutIndex: null,
    drawnCards: [],
    revealedPositionIds: [],
    result,
    createdAt: '2026-08-27T00:00:00.000Z',
    updatedAt: '2026-08-27T00:00:00.000Z',
  }
}

let pinia: Pinia
let router: Router

beforeEach(() => {
  shippedSession = null
  dismissToast()
  pinia = createPinia()
  setActivePinia(pinia)
  useReadingStore(pinia).configureDependencies({ repository: memoryRepository })
  router = createAppRouter({ history: createMemoryHistory() })
})

afterEach(() => {
  dismissToast()
  shippedSession = null
})

describe('app router guards', () => {
  it('/reading 在没有活动牌局时回到首页并给出提示', async () => {
    await router.push('/reading')

    expect(router.currentRoute.value.path).toBe('/')
    expect(useToast().message.value?.text).toBe(NO_SESSION_MESSAGE)
  })

  it('/reading 在牌局仍停于提问阶段时转回 /question（静默重定向）', async () => {
    useReadingStore(pinia).commitSession(session('question'))

    await router.push('/reading')

    expect(router.currentRoute.value.path).toBe('/question')
    expect(useToast().message.value).toBeNull()
  })

  it('/reading 在牌局已完成时转到 /result（静默重定向）', async () => {
    useReadingStore(pinia).commitSession(session('completed', {} as ReadingSession['result']))

    await router.push('/reading')

    expect(router.currentRoute.value.path).toBe('/result')
    expect(useToast().message.value).toBeNull()
  })

  it('/result 在牌局未完成时回到首页并给出提示', async () => {
    useReadingStore(pinia).commitSession(session('selecting'))

    await router.push('/result')

    expect(router.currentRoute.value.path).toBe('/')
    expect(useToast().message.value?.text).toBe(NO_RESULT_MESSAGE)
  })

  it('未知路径回落首页，且不弹提示', async () => {
    await router.push('/no-such-page')

    expect(router.currentRoute.value.path).toBe('/')
    expect(useToast().message.value).toBeNull()
  })

  it('守卫读的是恢复后的状态：先恢复再导航才放行', async () => {
    // 磁盘上有牌局，但还没恢复 —— 此时导航必须被拦，否则会闪出一帧空牌局页。
    shippedSession = session('ready')
    await router.push('/reading')
    expect(router.currentRoute.value.path).toBe('/')
    expect(useToast().message.value?.text).toBe(NO_SESSION_MESSAGE)

    // 恢复完成后同一个地址放行 —— 这正是 `main.ts` 里
    // `bootstrapReadingStore(...)` 必须早于 `app.use(router)` 的原因。
    const store = useReadingStore(pinia)
    store.restoreActiveSession({})

    await router.push('/reading')

    expect(router.currentRoute.value.path).toBe('/reading')
    expect(store.recoveryStatus).toBe('restored')
  })
})
