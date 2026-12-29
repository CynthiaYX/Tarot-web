import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import ResultView from '@/views/ResultView.vue'
import { SITE_LINKS_KEY, type SiteLinks } from '@/site/links'
import { buildLocalReadingFacts } from '@/features/reading/local-facts'
import {
  CardAssetAdapter,
  CardAssetLoadError,
} from '@/adapters/assets/card-assets'
import { createCardAssetManifest } from '@/content/tarot'
import { dismissToast, useToast } from '@/components/ui/toast'
import { settleConfirm } from '@/components/ui/confirm'
import { useReadingStore } from '@/stores/reading'
import { HARNESS_ROUTES, mountWebComponent } from '@/test/component/harness'
import {
  createCompletedSession,
  createSelectingSession,
} from '@/test/component/fixtures'
import type { ReadingSession } from '@/domain/tarot'

/**
 * 结果页用例（00 §8 / §11.6）：
 *
 *   - 完成牌局渲染问题与七区块展示组件；
 *   - 两个出口各清局一次并 `replace` 到目标（双击不重复）；
 *   - 清局失败保留牌局并给出各自文案；导航失败给出去处兜底；
 *   - 牌面重试失败只弹降级提示，文字解读不受影响；
 *   - 非 completed 直链被守卫送回首页。
 */
const RESTART_CLEAR_FAILED = '本地记录暂时无法清除，当前牌局仍然保留，请稍后重试。'
const CLEAR_FAILED = '本地存储暂时不可用，当前牌局仍然保留。'
const NAVIGATION_FAILED = '旧牌局已清除，但页面暂时无法打开，请返回首页后重试。'
const RETRY_FAILED = '牌面重试暂时失败，但文字解读仍然可用。'
const GUARD_MESSAGE = '当前还不能查看结果，请先完成一次牌局。'

function failingAdapter(): CardAssetAdapter {
  return new CardAssetAdapter({
    manifest: createCardAssetManifest('https://cdn.example.test/tarot'),
    loader: {
      async load() {
        throw new CardAssetLoadError('NOT_FOUND', '牌面缺失')
      },
    },
  })
}

async function mountResultView(
  session: ReadingSession | null = createCompletedSession(),
  props: Record<string, unknown> = {},
  links?: SiteLinks,
) {
  const initialState = {
    reading: { session, recoveryStatus: 'idle', recoveryMessage: null },
  }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [...HARNESS_ROUTES],
  })
  void router.push('/result')
  await router.isReady()
  const replace = vi.spyOn(router, 'replace').mockResolvedValue(undefined)

  const { wrapper, pinia } = await mountWebComponent(ResultView, {
    global: links ? { provide: { [SITE_LINKS_KEY]: links } } : {},
    initialState,
    router,
    props,
  })
  const readingStore = useReadingStore(pinia)

  return { wrapper, router, replace, readingStore, session }
}

/** 让被 spy 替换的 `clearActiveSession` 真的清空活动牌局。 */
function mockClearSuccess(
  readingStore: ReturnType<typeof useReadingStore>,
): void {
  vi.mocked(readingStore.clearActiveSession).mockImplementation(() => {
    readingStore.$patch({ session: null })
  })
}

describe('ResultView', () => {
  beforeEach(() => {
    dismissToast()
  })

  it('完成牌局：问题文本、眉标与本地牌面、固定牌义都在', async () => {
    const session = createCompletedSession()
    const { wrapper } = await mountResultView(session)

    expect(wrapper.get('[data-testid="result-question"]').text()).toBe(
      session.question.text,
    )
    expect(wrapper.get('.facts-eyebrow').text()).toBe('YOUR READING')
    expect(wrapper.find('[data-testid="reading-facts"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="reading-result"]').exists()).toBe(false)
    expect(wrapper.findAll('[data-testid^="result-card-"]')).toHaveLength(3)
    for (const card of session.drawnCards) {
      const rendered = wrapper.get(`[data-testid="result-card-${card.positionId}"]`)
      expect(rendered.get('.fact-meaning').text().length).toBeGreaterThan(0)
    }
    expect(wrapper.get('[data-testid="ai-disabled"]').text()).toContain('本地牌面与固定牌义')
    expect(wrapper.find('[data-testid="result-related"]').exists()).toBe(false)
  })

  it('延伸阅读按牌阵顺序只展示已发布牌义，不附带牌局信息或来源', async () => {
    const session = createCompletedSession()
    const facts = buildLocalReadingFacts(session)
    const { wrapper } = await mountResultView(session, {}, {
      byCard: {
        [facts[2]!.cardId]: '/cards/third/',
        [facts[0]!.cardId]: '/cards/first/',
      },
    })
    const links = wrapper.findAll('[data-testid="result-related"] a')
    expect(links.map(link => link.text())).toEqual([
      `查看${facts[0]!.cardName}牌义`, `查看${facts[2]!.cardName}牌义`,
    ])
    expect(links.map(link => link.attributes('href'))).toEqual(['/cards/first/', '/cards/third/'])
    for (const link of links) {
      expect(link.attributes('referrerpolicy')).toBe('no-referrer')
      expect(link.attributes('target')).toBeUndefined()
    }
  })

  it('没有对应公开牌义时不显示延伸阅读', async () => {
    const { wrapper } = await mountResultView(createCompletedSession(), {}, {
      byCard: { 'unrelated-card': '/cards/unrelated/' },
    })
    expect(wrapper.find('[data-testid="result-related"]').exists()).toBe(false)
  })

  it('「重新开始」清局一次并 replace 到 /question', async () => {
    const { wrapper, replace, readingStore } = await mountResultView()
    mockClearSuccess(readingStore)

    await wrapper.get('[data-testid="result-restart"]').trigger('click')
    await flushPromises()

    expect(readingStore.clearActiveSession).toHaveBeenCalledTimes(1)
    expect(replace).toHaveBeenCalledWith('/question')
  })

  it('「清除本次」只清局一次并 replace 到 /', async () => {
    const { wrapper, replace, readingStore } = await mountResultView()
    mockClearSuccess(readingStore)

    await wrapper.get('[data-testid="result-clear"]').trigger('click')
    settleConfirm(true)
    await flushPromises()

    expect(readingStore.clearActiveSession).toHaveBeenCalledTimes(1)
    expect(replace).toHaveBeenCalledWith('/')
  })

  it('清局失败保留牌局，两条出口各用对应文案', async () => {
    const { wrapper, replace, readingStore } = await mountResultView()
    vi.mocked(readingStore.clearActiveSession).mockImplementation(() => {
      throw new Error('quota exceeded')
    })

    await wrapper.get('[data-testid="result-restart"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="result-message"]').text()).toBe(
      RESTART_CLEAR_FAILED,
    )

    await wrapper.get('[data-testid="result-clear"]').trigger('click')
    settleConfirm(true)
    await flushPromises()
    expect(wrapper.get('[data-testid="result-message"]').text()).toBe(
      CLEAR_FAILED,
    )

    expect(replace).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="reading-facts"]').exists()).toBe(true)
  })

  it('取消清除会保留牌局；保留本次只返回首页且不清局', async () => {
    const { wrapper, replace, readingStore } = await mountResultView()
    mockClearSuccess(readingStore)

    await wrapper.get('[data-testid="result-clear"]').trigger('click')
    settleConfirm(false)
    await flushPromises()
    expect(readingStore.clearActiveSession).not.toHaveBeenCalled()
    expect(readingStore.currentSession).not.toBeNull()
    expect(replace).not.toHaveBeenCalled()

    await wrapper.get('[data-testid="result-keep-home"]').trigger('click')
    await flushPromises()
    expect(readingStore.clearActiveSession).not.toHaveBeenCalled()
    expect(readingStore.currentSession).not.toBeNull()
    expect(replace).toHaveBeenCalledWith('/')
  })

  it('清局成功但跳转失败：给出兜底文案与返回首页入口', async () => {
    const { wrapper, replace, readingStore } = await mountResultView()
    mockClearSuccess(readingStore)
    replace.mockRejectedValueOnce(new Error('navigation failed'))

    await wrapper.get('[data-testid="result-restart"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="result-message"]').text()).toBe(
      NAVIGATION_FAILED,
    )
    expect(wrapper.find('[data-testid="reading-facts"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="reading-result"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="result-action-fallback"]').exists()).toBe(
      true,
    )

    await wrapper.get('[data-testid="result-fallback-home"]').trigger('click')
    await flushPromises()
    expect(replace).toHaveBeenLastCalledWith('/')
  })

  it('牌面重试仍然失败：弹降级提示，固定牌义保持完整', async () => {
    const { wrapper } = await mountResultView(createCompletedSession(), {
      assetAdapter: failingAdapter(),
    })
    await flushPromises()

    const card = wrapper.get('[data-testid="result-card-situation"]')
    expect(card.get('[data-testid="asset-status"]').text()).toBe('牌面暂不可用')
    expect(card.get('.fact-meaning').text().length).toBeGreaterThan(0)
    expect(card.get('.fact-name').text().length).toBeGreaterThan(0)

    await card.get('[data-testid="asset-retry"]').trigger('click')
    await flushPromises()

    expect(useToast().message.value).toMatchObject({
      text: RETRY_FAILED,
      tone: 'warn',
    })
  })

  it('非 completed 直链：提示并送回首页', async () => {
    const { wrapper, replace } = await mountResultView(createSelectingSession())
    await flushPromises()

    expect(replace).toHaveBeenCalledWith('/')
    expect(useToast().message.value?.text).toBe(GUARD_MESSAGE)
    expect(wrapper.find('[data-testid="result-question"]').exists()).toBe(false)
  })
})
