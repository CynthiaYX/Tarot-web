import { describe, expect, it } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { nextTick } from 'vue'
import { mountWebComponent } from '@/test/component/harness'
import { useReadingStore } from '@/stores/reading'
import {
  getBrowserStubs,
  REDUCED_MOTION_QUERY,
} from '@/test/component/browser-stubs'
import HomeView from '@/views/HomeView.vue'
import { SITE_LINKS_KEY } from '@/site/links'
import type { ReadingSession } from '@/domain/tarot'
import { COPY } from '@/content/copy'
import { AI_TEST_CONFIG } from '@/features/reading/enhancement-component-helpers'

/**
 * 首页用例（步骤 4）。
 *
 * 公开导航只展示有效链接，原有抽牌入口仍需满足以下条件：
 *
 *   1. 没有牌局时不出牌局卡，只留「写下我的问题」；
 *   2. 有牌局时突出「继续上次 / 查看上次结果」，换个问题不清旧局；
 *   3. 恢复提示会显示，且损坏清除后多一句安抚文案。
 */
function session(
  phase: ReadingSession['phase'],
  result: ReadingSession['result'] = null,
): ReadingSession {
  return {
    sessionId: 'session-home-1',
    schemaVersion: 'tarot-schema-v2',
    contentVersion: 'tarot-content-v0.4',
    engineVersion: 'tarot-engine-v3',
    phase,
    question: { text: '我该如何面对此刻的犹豫？' },
    spreadId: 'situation-obstacle-advice',
    deckOrder: [],
    cutIndex: null,
    drawnCards: [],
    revealedPositionIds: [],
    result,
    createdAt: '2026-08-27T00:00:00.000Z',
    updatedAt: '2026-08-27T00:00:00.000Z',
  }
}

describe('HomeView', () => {
  it('把已发布的内容入口与次级站点说明分开，缺失的目标不生成链接', async () => {
    const links = { cards: '/cards/', guides: '/guides/', faq: '/faq/', byCard: {} }
    const { wrapper } = await mountWebComponent(HomeView, {
      global: { provide: { [SITE_LINKS_KEY]: links } },
    })
    expect(wrapper.findAll('nav[aria-label="继续阅读"] a').map(a => a.attributes('href')))
      .toEqual(['/cards/', '/guides/'])
    expect(wrapper.get('nav[aria-label="站点信息"] a').attributes('href')).toBe('/faq/')
    expect(wrapper.find('a[href="/about/"]').exists()).toBe(false)
  })

  it('无公开入口时不保留空导航', async () => {
    const { wrapper } = await mountWebComponent(HomeView)
    expect(wrapper.find('nav[aria-label="继续阅读"], nav[aria-label="站点信息"]').exists()).toBe(false)
  })

  it('用皮球的开场介绍站点，并让问句与邀请各占一行', async () => {
    const { wrapper } = await mountWebComponent(HomeView, {
      initialRoute: '/',
      initialState: { reading: { session: null, recoveryStatus: 'empty' } },
    })

    expect(wrapper.get('h1').text()).toBe(COPY.common.appName)
    expect(wrapper.get('.home-view__subtitle').text()).toBe(COPY.home.subtitle)
    expect(wrapper.findAll('.home-view__intro-sentence')).toHaveLength(2)
    expect(wrapper.findAll('.home-view__intro-phrase').map((phrase) => phrase.text())).toEqual([
      '有什么心事，',
      '想说给皮球听？',
      '写下你的问题，',
      '翻开塔罗牌，',
      '找找藏在画里的小小暗示。',
    ])
    const puck = wrapper.get('[data-testid="home-puck"]')
    expect(puck.attributes('alt')).toBe('')
    expect(puck.attributes('aria-hidden')).toBe('true')
  })

  it('没有活动牌局时只显示开始按钮', async () => {
    const { wrapper } = await mountWebComponent(HomeView, {
      initialRoute: '/',
      initialState: { reading: { session: null, recoveryStatus: 'empty', recoveryMessage: null } },
    })

    expect(wrapper.get('[data-testid="home-start"]').text()).toBe('写下我的问题')
    expect(wrapper.find('[data-testid="home-continue"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="home-navigation-message"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="home-oracle-default"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="home-oracle-compact"]').exists()).toBe(false)
  })

  it('活动牌局停在选牌阶段时提供「继续上次」并跳到 /reading', async () => {
    const { wrapper, router } = await mountWebComponent(HomeView, {
      initialRoute: '/',
      initialState: {
        reading: { session: session('selecting'), recoveryStatus: 'restored', recoveryMessage: null },
      },
    })

    expect(wrapper.text()).toContain('选牌中')
    expect(wrapper.get('[data-testid="home-continue"]').text()).toBe('继续上次')
    expect(wrapper.find('[data-testid="home-oracle-compact"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="home-oracle-default"]').exists()).toBe(false)

    await wrapper.get('[data-testid="home-continue"]').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.path).toBe('/reading')
  })

  it('有牌局时换个问题只进入空白草稿，不提前清除可恢复的牌局', async () => {
    const { wrapper, router, pinia } = await mountWebComponent(HomeView, {
      initialRoute: '/',
      initialState: {
        reading: {
          session: session('selecting'),
          recoveryStatus: 'restored',
          recoveryMessage: null,
        },
      },
    })
    const readingStore = useReadingStore(pinia)

    expect(wrapper.get('[data-testid="home-start"]').text()).toBe('换个问题')
    expect(wrapper.get('[data-testid="home-continue"]').classes()).toContain(
      'home-view__button--primary',
    )
    await wrapper.get('[data-testid="home-start"]').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.fullPath).toBe('/question?mode=new')
    expect(readingStore.currentSession?.sessionId).toBe('session-home-1')
  })

  it('已完成的牌局提供「查看上次结果」并跳到 /result', async () => {
    const { wrapper, router } = await mountWebComponent(HomeView, {
      initialRoute: '/',
      initialState: {
        reading: {
          session: session('completed', {} as ReadingSession['result']),
          recoveryStatus: 'restored',
          recoveryMessage: null,
        },
      },
    })

    expect(wrapper.get('[data-testid="home-continue"]').text()).toBe('查看上次结果')

    await wrapper.get('[data-testid="home-continue"]').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.path).toBe('/result')
  })

  it('快照损坏时显示恢复提示与安抚文案', async () => {
    const { wrapper } = await mountWebComponent(HomeView, {
      initialRoute: '/',
      initialState: {
        reading: {
          session: null,
          recoveryStatus: 'invalid-cleared',
          recoveryMessage: '上次活动牌局快照已损坏，已安全清除，请重新开始。',
        },
      },
    })

    expect(wrapper.get('[data-testid="recovery-notice"]').text()).toContain('已安全清除')
    expect(wrapper.text()).toContain('不会影响其他本地数据')
  })

  it('版本失效时首页显示规则更新提示', async () => {
    const { wrapper } = await mountWebComponent(HomeView, {
      initialRoute: '/',
      initialState: {
        reading: {
          session: null,
          recoveryStatus: 'version-outdated',
          recoveryMessage: '解读内容或规则已更新，旧版牌局不能沿用，已清除，请重新开始。',
        },
      },
    })

    expect(wrapper.get('[data-testid="recovery-notice"]').text()).toContain('旧版牌局不能沿用')
    expect(wrapper.find('[data-testid="home-continue"]').exists()).toBe(false)
  })

  it('系统偏好减少动态效果时，首页三牌视觉切换到 reduced 模式', async () => {
    const { wrapper } = await mountWebComponent(HomeView, {
      initialRoute: '/',
      initialState: { reading: { session: null, recoveryStatus: 'empty' } },
    })

    expect(wrapper.get('[data-testid="home-oracle-default"]').classes()).toContain(
      'mode-full',
    )

    getBrowserStubs().mediaQuery.emitChange(REDUCED_MOTION_QUERY, true)
    await nextTick()

    expect(wrapper.get('[data-testid="home-oracle-default"]').classes()).toContain(
      'mode-reduced',
    )
    expect(wrapper.get('.home-view').classes()).toContain('animation-still')
  })

  it('悬停或聚焦开始按钮时点亮牌阵，离开后恢复', async () => {
    const { wrapper } = await mountWebComponent(HomeView, {
      initialRoute: '/',
      initialState: { reading: { session: null, recoveryStatus: 'empty' } },
    })

    const oracle = wrapper.get('.home-view__oracle')
    const start = wrapper.get('[data-testid="home-start"]')
    expect(wrapper.find('[data-testid="celestial-backdrop"]').exists()).toBe(false)
    expect(oracle.classes()).not.toContain('is-highlighted')

    await start.trigger('focus')
    expect(oracle.classes()).toContain('is-highlighted')
    await start.trigger('blur')
    expect(oracle.classes()).not.toContain('is-highlighted')

    await start.trigger('pointerenter')
    expect(oracle.classes()).toContain('is-highlighted')
    await start.trigger('pointerleave')
    expect(oracle.classes()).not.toContain('is-highlighted')
  })

  it.each([{}, { aiDisclosureVersion: 1 }, { aiDisclosureVersion: 2 }, { aiDisclosureVersion: 3 }])('未授权或旧版授权的已完成牌局 %j 仅提示固定牌义', async (marker) => {
    const { wrapper } = await mountWebComponent(HomeView, {
      initialRoute: '/',
      props: { aiConfig: AI_TEST_CONFIG },
      initialState: {
        reading: {
          session: { ...session('completed', {} as ReadingSession['result']), ...marker },
          recoveryStatus: 'restored',
          recoveryMessage: null,
        },
      },
    })

    expect(wrapper.get('[data-testid="ai-legacy-note"]').text()).toBe(
      COPY.ai.legacyDisclosureNote,
    )
    expect(wrapper.text()).not.toContain(COPY.ai.consentLabel)
    expect(wrapper.find('[data-testid="ai-consent"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain(AI_TEST_CONFIG.providerName)
  })

  it('已主动授权 v3 的牌局不在首页显示未授权提示', async () => {
    const { wrapper } = await mountWebComponent(HomeView, {
      initialRoute: '/',
      props: { aiConfig: AI_TEST_CONFIG },
      initialState: {
        reading: {
          session: {
            ...session('completed', {} as ReadingSession['result']),
            aiDisclosureVersion: 4,
          },
          recoveryStatus: 'restored',
          recoveryMessage: null,
        },
      },
    })

    expect(wrapper.find('[data-testid="ai-disclosure-notice"]').exists()).toBe(false)
  })
})
