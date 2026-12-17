import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import ResultView from '@/views/ResultView.vue'
import { COPY } from '@/content/copy'
import { dismissToast } from '@/components/ui/toast'
import { useReadingStore } from '@/stores/reading'
import { HARNESS_ROUTES, mountWebComponent } from '@/test/component/harness'
import { createCompletedSession } from '@/test/component/fixtures'
import type {
  EnhancementPosition,
  ReadingResult,
  ReadingSession,
} from '@/domain/tarot'
import type {
  EnhancementRequest,
} from '@/domain/tarot/enhancement'
import {
  createBrowserReadingEnhancer,
  EnhancementRequestError,
  INTERPRETATION_API_PATH,
  INTERPRETATION_TIMEOUT_MS,
  type EnhancerFetch,
  type ReadingEnhancer,
} from '@/adapters/ai/interpretation-api'
import type { EnhancementEntryConfig } from '@/features/reading/enhancement-config'
import {
  AI_TEST_CONFIG,
  createControlledEnhancer,
  createManualTimer,
  fakeJsonResponse,
  fakeResponse,
  flushView,
} from '@/features/reading/enhancement-component-helpers'
import {
  createEnhancementResponse,
  ENHANCEMENT_TEST_PATCH,
} from '@/features/reading/enhancement-test-fixtures'
import { evaluateQuestionText } from '@/shared/tarot/question-policy'

/**
 * 结果页 · 步骤05 交互回归。
 *
 * 用注入的可控 ReadingEnhancer 替身、假 fetch 与手动计时器驱动时序；
 * 不发真实网络请求，不等待真实 20 秒，也不改 Pinia 的 stubActions 约定。
 */
function baselineOf(session: ReadingSession): ReadingResult {
  if (!session.result) throw new Error('fixture must be completed')
  return session.result
}

async function mountResultView(
  session: ReadingSession | null = createCompletedSession(),
  props: Record<string, unknown> = {},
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
    initialState,
    router,
    props,
  })
  const readingStore = useReadingStore(pinia)

  return { wrapper, router, replace, readingStore, session, pinia }
}

type MountedResult = Awaited<ReturnType<typeof mountResultView>>
type ResultWrapper = MountedResult['wrapper']

function mockClearSuccess(
  readingStore: ReturnType<typeof useReadingStore>,
): void {
  vi.mocked(readingStore.clearActiveSession).mockImplementation(() => {
    readingStore.$patch({ session: null })
  })
}

async function openEntry(wrapper: ResultWrapper): Promise<void> {
  await wrapper.get('[data-testid="ai-entry-button"]').trigger('click')
}

async function confirmEntry(wrapper: ResultWrapper): Promise<void> {
  await wrapper.get('[data-testid="ai-confirm"]').trigger('click')
  await flushView()
}

async function startFromEntry(wrapper: ResultWrapper): Promise<void> {
  await openEntry(wrapper)
  await confirmEntry(wrapper)
}

/** 牌面事实的可观察快照：牌位、牌名、正逆位、牌图 id、关键词。 */
function cardFacts(wrapper: ResultWrapper) {
  return wrapper
    .findAll('[data-testid^="result-card-"]')
    .map((card) => {
      const asset = card.get('.card-asset-view')
      return {
        testid: card.attributes('data-testid'),
        positionName: card.get('.position-name').text(),
        cardName: card.get('.card-asset-name').text(),
        orientationClass: asset
          .classes()
          .find((name) => name.startsWith('orientation-')),
        assetCardId: card
          .get('[data-testid="asset-frame"]')
          .attributes('data-card-id'),
        keywords: card.findAll('.keyword').map((keyword) => keyword.text()),
      }
    })
}

/** 规则版必须完整保留：七区块、问题、摘要、各牌位解读与牌面事实。 */
function expectBaselineVisible(
  wrapper: ResultWrapper,
  baseline: ReadingResult,
  questionText?: string,
): void {
  expect(wrapper.find('[data-testid="reading-result"]').exists()).toBe(true)
  expect(wrapper.find('[data-testid="result-source-badge"]').exists()).toBe(false)
  expect(wrapper.findAll('[data-block]')).toHaveLength(7)
  expect(wrapper.get('.result-summary').text()).toBe(baseline.summary)
  expect(wrapper.get('[data-block="synthesis"] .section-copy').text()).toBe(
    baseline.synthesis,
  )
  if (questionText !== undefined) {
    expect(wrapper.get('[data-testid="result-question"]').text()).toBe(
      questionText,
    )
  }
  for (const original of baseline.cards) {
    const rendered = wrapper.get(
      `[data-testid="result-card-${original.positionId}"]`,
    )
    expect(rendered.get('.interpretation').text()).toBe(original.interpretation)
    expect(rendered.get('.position-name').text()).toBe(original.positionName)
    expect(rendered.get('.card-asset-name').text()).toBe(original.cardName)
    expect(rendered.findAll('.keyword').map((item) => item.text())).toEqual(
      original.keywords,
    )
  }
}

describe('ResultView · 步骤05 AI 增强交互', () => {
  beforeEach(() => {
    dismissToast()
  })

  it('初始未同意零请求；打开披露、取消均不发送，主动确认后才请求一次', async () => {
    const session = createCompletedSession()
    const baseline = baselineOf(session)
    const controlled = createControlledEnhancer()
    const { wrapper, readingStore } = await mountResultView(session, {
      enhancer: controlled.enhancer,
      aiConfig: AI_TEST_CONFIG,
    })
    await flushView()

    expect(controlled.enhance).not.toHaveBeenCalled()
    expect(wrapper.get('[data-testid="ai-panel"]').attributes('data-state')).toBe(
      'idle',
    )
    expect(wrapper.find('[data-testid="ai-disclosure"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="ai-loading"]').exists()).toBe(false)
    expectBaselineVisible(wrapper, baseline, session.question.text)

    await openEntry(wrapper)

    expect(wrapper.find('[data-testid="ai-disclosure"]').exists()).toBe(true)
    expect(controlled.enhance).not.toHaveBeenCalled()
    expect(wrapper.get('[data-testid="ai-provider-name"]').text()).toBe(
      AI_TEST_CONFIG.providerName,
    )
    expect(wrapper.get('[data-testid="ai-provider-retention"]').text()).toBe(
      AI_TEST_CONFIG.providerRetention,
    )
    const normalizedQuestion = evaluateQuestionText(
      session.question.text,
    ).normalizedText
    expect(wrapper.get('[data-testid="ai-disclosure-question"]').text()).toBe(
      normalizedQuestion,
    )
    expect(wrapper.get('[data-testid="ai-disclosure-category"]').text()).toBe(
      COPY.question.categories.find((item) => item.value === 'general')?.label,
    )
    for (const card of baseline.cards) {
      const row = wrapper.get(
        `[data-testid="ai-disclosure-card-${card.positionId}"]`,
      )
      expect(row.text()).toContain(card.cardName)
      expect(row.text()).toContain(
        card.orientation === 'upright'
          ? COPY.cardAsset.upright
          : COPY.cardAsset.reversed,
      )
    }
    expect(wrapper.get('[data-testid="ai-disclosure"]').text()).toContain(
      '牌堆顺序',
    )
    expect(wrapper.get('[data-testid="ai-storage-note"]').text()).toContain('内存')
    expect(wrapper.get('[data-testid="ai-cancel-boundary"]').text()).toContain(
      '不承诺撤销服务商已经产生的处理或费用',
    )
    expect(wrapper.get('[data-testid="ai-disclosure"]').text()).not.toMatch(
      /api[_-]?key|sk-[a-z0-9]|temperature|maxTokens|deckOrder/i,
    )

    // 用户取消披露：不发送任何请求，入口回到初始状态。
    await wrapper.get('[data-testid="ai-dismiss"]').trigger('click')
    expect(wrapper.find('[data-testid="ai-disclosure"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="ai-entry"]').exists()).toBe(true)
    expect(controlled.enhance).not.toHaveBeenCalled()
    expectBaselineVisible(wrapper, baseline)

    // 重新打开并主动确认：此时才发出第一个、也是唯一一个请求。
    await startFromEntry(wrapper)

    expect(controlled.enhance).toHaveBeenCalledTimes(1)
    expect(wrapper.find('[data-testid="ai-loading"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="ai-panel"]').attributes('data-state')).toBe(
      'loading',
    )
    // 加载中基础版完整可读。
    expectBaselineVisible(wrapper, baseline, session.question.text)

    const call = controlled.latest()
    expect(call.signal.aborted).toBe(false)
    const request = call.request
    expect(Object.keys(request).sort()).toEqual([
      'cards',
      'contentVersion',
      'engineVersion',
      'question',
      'spreadId',
      'spreadVersion',
    ])
    expect(request.question).toEqual({
      category: 'general',
      text: normalizedQuestion,
    })
    expect(request.cards).toHaveLength(3)
    for (const card of request.cards) {
      expect(Object.keys(card).sort()).toEqual([
        'cardId',
        'orientation',
        'positionId',
      ])
    }
    for (const original of baseline.cards) {
      const sent = request.cards.find(
        (card) => card.positionId === original.positionId,
      )
      expect(sent).toEqual({
        positionId: original.positionId,
        cardId: original.cardId,
        orientation: original.orientation,
      })
    }
    expect(JSON.stringify(request)).not.toMatch(
      /api[_-]?key|model|temperature|maxTokens|deck|deckIndex/i,
    )

    // 完成后仍只有一次请求。
    call.resolve(createEnhancementResponse(request))
    await flushView()
    expect(controlled.enhance).toHaveBeenCalledTimes(1)
    expect(readingStore.session).toBe(session)
  })

  it('成功合并：标记「AI 辅助解读」，按牌位更新且牌面事实不变，基础/增强可切换', async () => {
    const session = createCompletedSession()
    const baseline = baselineOf(session)
    const controlled = createControlledEnhancer()
    const { wrapper, readingStore } = await mountResultView(session, {
      enhancer: controlled.enhancer,
      aiConfig: AI_TEST_CONFIG,
    })
    await flushView()
    const factsBefore = cardFacts(wrapper)
    const patchSpy = vi.spyOn(readingStore, '$patch')

    await startFromEntry(wrapper)
    const call = controlled.latest()
    call.resolve(createEnhancementResponse(call.request))
    await flushView()

    expect(controlled.enhance).toHaveBeenCalledTimes(1)
    expect(wrapper.get('[data-testid="ai-panel"]').attributes('data-state')).toBe(
      'ready',
    )
    expect(wrapper.get('[data-testid="ai-ready"]').attributes('role')).toBe(
      'status',
    )
    expect(wrapper.get('[data-testid="ai-badge"]').text()).toBe(COPY.ai.badge)
    expect(wrapper.get('[data-testid="result-source-badge"]').text()).toBe(
      COPY.ai.badge,
    )
    expect(wrapper.get('.result-summary').text()).toBe(
      ENHANCEMENT_TEST_PATCH.summary,
    )
    expect(wrapper.get('[data-testid="result-question"]').text()).toBe(
      session.question.text,
    )
    expect(wrapper.get('[data-block="synthesis"] .section-copy').text()).toBe(
      ENHANCEMENT_TEST_PATCH.synthesis,
    )
    expect(
      wrapper
        .findAll('[data-block="actions"] .list-item')
        .map((item) => item.text()),
    ).toEqual([ENHANCEMENT_TEST_PATCH.action])
    expect(
      wrapper
        .findAll('[data-block="cautions"] .list-item')
        .map((item) => item.text()),
    ).toEqual([ENHANCEMENT_TEST_PATCH.caution])
    expect(
      wrapper
        .findAll('[data-block="reflection"] .list-item')
        .map((item) => item.text()),
    ).toEqual([
      ENHANCEMENT_TEST_PATCH.reflections.situation,
      ENHANCEMENT_TEST_PATCH.reflections.obstacle,
      ENHANCEMENT_TEST_PATCH.reflections.advice,
    ])
    expect(
      wrapper
        .findAll('[data-block]')
        .map((element) => element.attributes('data-block')),
    ).toEqual([
      'heading',
      'cards',
      'synthesis',
      'actions',
      'cautions',
      'reflection',
      'controls',
    ])

    for (const original of baseline.cards) {
      const rendered = wrapper.get(
        `[data-testid="result-card-${original.positionId}"]`,
      )
      expect(rendered.get('.interpretation').text()).toBe(
        ENHANCEMENT_TEST_PATCH.interpretations[
          original.positionId as EnhancementPosition
        ],
      )
    }
    // 牌位、牌名、正逆位、牌图、关键词与顺序都不因增强改变。
    expect(cardFacts(wrapper)).toEqual(factsBefore)
    expect(wrapper.get('[data-testid="ai-version-enhanced"]').attributes('aria-pressed')).toBe(
      'true',
    )
    expect(wrapper.get('[data-testid="ai-version-base"]').attributes('aria-pressed')).toBe(
      'false',
    )

    // 增强结果只在本组件内存中：Pinia 会话、结果身份与 $patch 都未被触及。
    expect(readingStore.session).toBe(session)
    expect(readingStore.session?.result).toBe(baseline)
    expect(readingStore.currentResult).toBe(baseline)
    expect(patchSpy).not.toHaveBeenCalled()

    // 切回基础版：标记消失，规则版文字回来，牌面事实与七区块不变。
    await wrapper.get('[data-testid="ai-version-base"]').trigger('click')
    expect(wrapper.find('[data-testid="result-source-badge"]').exists()).toBe(false)
    expect(wrapper.get('.result-summary').text()).toBe(baseline.summary)
    expect(wrapper.get('[data-block="synthesis"] .section-copy').text()).toBe(
      baseline.synthesis,
    )
    for (const original of baseline.cards) {
      const rendered = wrapper.get(
        `[data-testid="result-card-${original.positionId}"]`,
      )
      expect(rendered.get('.interpretation').text()).toBe(original.interpretation)
    }
    expect(cardFacts(wrapper)).toEqual(factsBefore)
    expect(wrapper.get('[data-testid="ai-version-base"]').attributes('aria-pressed')).toBe(
      'true',
    )
    expect(wrapper.get('[data-testid="ai-version-enhanced"]').attributes('aria-pressed')).toBe(
      'false',
    )
    expect(wrapper.get('[data-testid="ai-panel"]').attributes('data-state')).toBe(
      'ready',
    )
    expect(controlled.enhance).toHaveBeenCalledTimes(1)

    // 切回增强版：重新显示合并结果。
    await wrapper.get('[data-testid="ai-version-enhanced"]').trigger('click')
    expect(wrapper.get('[data-testid="result-source-badge"]').text()).toBe(
      COPY.ai.badge,
    )
    expect(wrapper.get('.result-summary').text()).toBe(
      ENHANCEMENT_TEST_PATCH.summary,
    )
    expect(cardFacts(wrapper)).toEqual(factsBefore)
    expect(controlled.enhance).toHaveBeenCalledTimes(1)
    expect(patchSpy).not.toHaveBeenCalled()
  })

  it('连续点击确认只发一个请求；技术失败后手动重试才发新请求（连续点击重试也不重复）', async () => {
    const session = createCompletedSession()
    const baseline = baselineOf(session)
    const controlled = createControlledEnhancer()
    const { wrapper } = await mountResultView(session, {
      enhancer: controlled.enhancer,
      aiConfig: AI_TEST_CONFIG,
    })
    await flushView()

    await openEntry(wrapper)
    const confirm = wrapper.get('[data-testid="ai-confirm"]')
    await Promise.all([
      confirm.trigger('click'),
      confirm.trigger('click'),
      confirm.trigger('click'),
    ])
    await flushView()

    expect(controlled.enhance).toHaveBeenCalledTimes(1)
    expect(controlled.calls).toHaveLength(1)
    expect(wrapper.find('[data-testid="ai-loading"]').exists()).toBe(true)

    const first = controlled.latest()
    first.reject(new EnhancementRequestError('UPSTREAM_ERROR'))
    await flushView()

    expect(controlled.enhance).toHaveBeenCalledTimes(1)
    expect(wrapper.get('[data-testid="ai-error"]').attributes('role')).toBe(
      'alert',
    )
    expect(wrapper.get('[data-testid="ai-error-message"]').text()).toBe(
      COPY.ai.errors.upstream,
    )
    expect(wrapper.get('[data-testid="ai-panel"]').attributes('data-state')).toBe(
      'unavailable',
    )
    expectBaselineVisible(wrapper, baseline, session.question.text)
    expect(wrapper.find('[data-testid="ai-retry"]').exists()).toBe(true)

    const retry = wrapper.get('[data-testid="ai-retry"]')
    await Promise.all([retry.trigger('click'), retry.trigger('click')])
    await flushView()

    expect(controlled.enhance).toHaveBeenCalledTimes(2)
    const second = controlled.latest()
    expect(second).not.toBe(first)
    expect(second.request).toEqual(first.request)
    expect(second.signal).not.toBe(first.signal)
    expect(second.signal.aborted).toBe(false)
    expect(wrapper.get('[data-testid="ai-panel"]').attributes('data-state')).toBe(
      'loading',
    )
    expect(wrapper.find('[data-testid="ai-error"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="ai-loading"]').exists()).toBe(true)
    expectBaselineVisible(wrapper, baseline)

    second.resolve(createEnhancementResponse(second.request))
    await flushView()

    expect(controlled.enhance).toHaveBeenCalledTimes(2)
    expect(wrapper.get('[data-testid="ai-panel"]').attributes('data-state')).toBe(
      'ready',
    )
    expect(wrapper.get('[data-testid="result-source-badge"]').text()).toBe(
      COPY.ai.badge,
    )
    expect(wrapper.get('.result-summary').text()).toBe(
      ENHANCEMENT_TEST_PATCH.summary,
    )
    expect(wrapper.find('[data-testid="ai-error"]').exists()).toBe(false)
  })

  it('加载中取消：中止请求并回到 idle；迟到成功或迟到失败都不影响页面', async () => {
    const session = createCompletedSession()
    const baseline = baselineOf(session)
    const controlled = createControlledEnhancer()
    const { wrapper } = await mountResultView(session, {
      enhancer: controlled.enhancer,
      aiConfig: AI_TEST_CONFIG,
    })
    await flushView()
    await startFromEntry(wrapper)
    const call = controlled.latest()
    expect(call.signal.aborted).toBe(false)

    await wrapper.get('[data-testid="ai-cancel"]').trigger('click')
    await flushView()

    expect(call.signal.aborted).toBe(true)
    expect(wrapper.get('[data-testid="ai-panel"]').attributes('data-state')).toBe(
      'idle',
    )
    expect(wrapper.find('[data-testid="ai-entry"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="ai-loading"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="ai-error"]').exists()).toBe(false)
    expectBaselineVisible(wrapper, baseline, session.question.text)

    call.resolve(createEnhancementResponse(call.request))
    await flushView()

    expect(wrapper.get('[data-testid="ai-panel"]').attributes('data-state')).toBe(
      'idle',
    )
    expect(wrapper.find('[data-testid="result-source-badge"]').exists()).toBe(false)
    expectBaselineVisible(wrapper, baseline)
    expect(controlled.enhance).toHaveBeenCalledTimes(1)

    // 迟到失败同样静默丢弃。
    const second = createControlledEnhancer()
    const secondMount = await mountResultView(createCompletedSession(), {
      enhancer: second.enhancer,
      aiConfig: AI_TEST_CONFIG,
    })
    await flushView()
    await startFromEntry(secondMount.wrapper)
    const secondCall = second.latest()
    await secondMount.wrapper.get('[data-testid="ai-cancel"]').trigger('click')
    await flushView()
    expect(secondCall.signal.aborted).toBe(true)

    secondCall.reject(new EnhancementRequestError('UPSTREAM_ERROR'))
    await flushView()

    expect(
      secondMount.wrapper.get('[data-testid="ai-panel"]').attributes('data-state'),
    ).toBe('idle')
    expect(secondMount.wrapper.find('[data-testid="ai-error"]').exists()).toBe(
      false,
    )
    expect(secondMount.wrapper.find('[data-testid="ai-retry"]').exists()).toBe(
      false,
    )
    expectBaselineVisible(secondMount.wrapper, baselineOf(secondMount.session ?? createCompletedSession()))
    expect(second.enhance).toHaveBeenCalledTimes(1)
  })

  it('加载中清局（清除本次）与重新开始：中止请求、清空状态，迟到响应无效', async () => {
    // 清除本次 → 首页
    const session = createCompletedSession()
    const controlled = createControlledEnhancer()
    const first = await mountResultView(session, {
      enhancer: controlled.enhancer,
      aiConfig: AI_TEST_CONFIG,
    })
    await flushView()
    await startFromEntry(first.wrapper)
    const call = controlled.latest()
    mockClearSuccess(first.readingStore)

    await first.wrapper.get('[data-testid="result-clear"]').trigger('click')
    await flushView()

    expect(call.signal.aborted).toBe(true)
    expect(first.readingStore.clearActiveSession).toHaveBeenCalledTimes(1)
    expect(first.replace).toHaveBeenCalledWith('/')
    expect(first.readingStore.session).toBeNull()
    expect(first.wrapper.find('[data-testid="reading-result"]').exists()).toBe(false)
    expect(first.wrapper.find('[data-testid="result-action-fallback"]').exists()).toBe(
      true,
    )

    call.resolve(createEnhancementResponse(call.request))
    await flushView()

    expect(first.wrapper.find('[data-testid="reading-result"]').exists()).toBe(false)
    expect(first.wrapper.find('[data-testid="ai-panel"]').exists()).toBe(false)
    expect(first.wrapper.find('[data-testid="result-source-badge"]').exists()).toBe(
      false,
    )
    expect(first.wrapper.find('[data-testid="ai-error"]').exists()).toBe(false)
    expect(controlled.enhance).toHaveBeenCalledTimes(1)

    // 重新开始 → 问题页；旧失败即使迟到也不出现错误提示。
    const second = createControlledEnhancer()
    const secondMount = await mountResultView(createCompletedSession(), {
      enhancer: second.enhancer,
      aiConfig: AI_TEST_CONFIG,
    })
    await flushView()
    await startFromEntry(secondMount.wrapper)
    const secondCall = second.latest()
    mockClearSuccess(secondMount.readingStore)

    await secondMount.wrapper.get('[data-testid="result-restart"]').trigger('click')
    await flushView()

    expect(secondCall.signal.aborted).toBe(true)
    expect(secondMount.readingStore.clearActiveSession).toHaveBeenCalledTimes(1)
    expect(secondMount.replace).toHaveBeenCalledWith('/question')
    expect(secondMount.readingStore.session).toBeNull()
    expect(secondMount.wrapper.find('[data-testid="reading-result"]').exists()).toBe(
      false,
    )

    secondCall.reject(new EnhancementRequestError('UPSTREAM_ERROR'))
    await flushView()

    expect(secondMount.wrapper.find('[data-testid="reading-result"]').exists()).toBe(
      false,
    )
    expect(secondMount.wrapper.find('[data-testid="ai-error"]').exists()).toBe(false)
    expect(secondMount.wrapper.find('[data-testid="ai-panel"]').exists()).toBe(false)
    expect(secondMount.wrapper.get('[data-testid="result-message"]').text()).toBe(
      COPY.result.fallback,
    )
    expect(second.enhance).toHaveBeenCalledTimes(1)
  })

  it('路由离开与组件卸载会中止请求；迟到成功不会写回任何状态', async () => {
    const session = createCompletedSession()
    const baseline = baselineOf(session)
    const controlled = createControlledEnhancer()
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        {
          path: '/result',
          component: ResultView,
          props: { enhancer: controlled.enhancer, aiConfig: AI_TEST_CONFIG },
        },
        { path: '/question', component: { template: '<p data-testid="question-route">question</p>' } },
        { path: '/', component: { template: '<p data-testid="home-route">home</p>' } },
      ],
    })
    void router.push('/result')
    await router.isReady()
    const host = defineComponent({ template: '<router-view />' })
    const { wrapper } = await mountWebComponent(host, {
      initialState: {
        reading: { session, recoveryStatus: 'idle', recoveryMessage: null },
      },
      router,
    })
    await flushView()
    await startFromEntry(wrapper as unknown as ResultWrapper)
    const call = controlled.latest()

    await router.push('/question')
    await flushView()

    expect(call.signal.aborted).toBe(true)
    expect(wrapper.find('[data-testid="reading-result"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="question-route"]').exists()).toBe(true)

    call.resolve(createEnhancementResponse(call.request))
    await flushView()

    expect(wrapper.find('[data-testid="reading-result"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="question-route"]').exists()).toBe(true)
    expect(controlled.enhance).toHaveBeenCalledTimes(1)

    // 重新进入结果页后初始仍为规则版，不自动发送、不残留上一轮增强。
    await router.push('/result')
    await flushView()
    expectBaselineVisible(wrapper as unknown as ResultWrapper, baseline)
    expect(
      (wrapper as unknown as ResultWrapper).get('[data-testid="ai-panel"]').attributes(
        'data-state',
      ),
    ).toBe('idle')
    expect(controlled.enhance).toHaveBeenCalledTimes(1)
    wrapper.unmount()

    // 卸载：中止在途请求，迟到响应不抛错、不产生新请求。
    const unmountControlled = createControlledEnhancer()
    const unmountMount = await mountResultView(createCompletedSession(), {
      enhancer: unmountControlled.enhancer,
      aiConfig: AI_TEST_CONFIG,
    })
    await flushView()
    await startFromEntry(unmountMount.wrapper)
    const unmountCall = unmountControlled.latest()

    unmountMount.wrapper.unmount()
    expect(unmountCall.signal.aborted).toBe(true)

    unmountCall.resolve(createEnhancementResponse(unmountCall.request))
    await flushView()
    expect(unmountControlled.enhance).toHaveBeenCalledTimes(1)
  })

  it('刷新语义：内存增强状态不持久化，重新挂载只恢复规则版且不自动发送', async () => {
    const session = createCompletedSession()
    const baseline = baselineOf(session)
    const first = createControlledEnhancer()
    const initial = await mountResultView(session, {
      enhancer: first.enhancer,
      aiConfig: AI_TEST_CONFIG,
    })
    await flushView()
    await startFromEntry(initial.wrapper)
    const call = first.latest()
    call.resolve(createEnhancementResponse(call.request))
    await flushView()
    expect(initial.wrapper.get('[data-testid="result-source-badge"]').text()).toBe(
      COPY.ai.badge,
    )
    expect(initial.wrapper.get('.result-summary').text()).toBe(
      ENHANCEMENT_TEST_PATCH.summary,
    )
    // 会话仍是规则版基准，增强结果没有被写进 Pinia。
    expect(initial.readingStore.session).toBe(session)
    expect(initial.readingStore.session?.result).toBe(baseline)
    initial.wrapper.unmount()

    // 模拟刷新：同一会话重新挂载，新的 enhancer 不应收到任何自动请求。
    const refreshed = createControlledEnhancer()
    const next = await mountResultView(session, {
      enhancer: refreshed.enhancer,
      aiConfig: AI_TEST_CONFIG,
    })
    await flushView()

    expect(refreshed.enhance).not.toHaveBeenCalled()
    expect(next.wrapper.find('[data-testid="ai-disclosure"]').exists()).toBe(false)
    expect(next.wrapper.get('[data-testid="ai-panel"]').attributes('data-state')).toBe(
      'idle',
    )
    expect(next.wrapper.find('[data-testid="ai-entry"]').exists()).toBe(true)
    expectBaselineVisible(next.wrapper, baseline, session.question.text)
    expect(next.wrapper.get('.result-summary').text()).toBe(baseline.summary)
  })

  it('新牌局与旧请求相撞：旧请求的迟到成功不能覆盖新牌局', async () => {
    const session = createCompletedSession()
    const baseline = baselineOf(session)
    const controlled = createControlledEnhancer()
    const { wrapper, readingStore } = await mountResultView(session, {
      enhancer: controlled.enhancer,
      aiConfig: AI_TEST_CONFIG,
    })
    await flushView()
    await startFromEntry(wrapper)
    const oldCall = controlled.latest()
    expect(oldCall.request.question.text).toBe(
      evaluateQuestionText(session.question.text).normalizedText,
    )

    const nextSession: ReadingSession = {
      ...createCompletedSession(),
      sessionId: 'component-session-next',
      question: { ...session.question, text: '下一局：我可以怎样安排本周的节奏？' },
    }
    const nextBaseline = baselineOf(nextSession)
    expect(nextBaseline).not.toBe(baseline)
    // 用函数式 $patch 直接替换 shallowRef，避免对象式 $patch 递归合并到旧会话。
    readingStore.$patch((state) => {
      state.session = nextSession
    })

    // 故意不等 watcher / nextTick：旧请求在同一拍内返回成功，仍必须被识别为过期。
    oldCall.resolve(createEnhancementResponse(oldCall.request))
    await flushView()

    expect(controlled.enhance).toHaveBeenCalledTimes(1)
    expectBaselineVisible(wrapper, nextBaseline, nextSession.question.text)
    expect(wrapper.get('.result-summary').text()).not.toBe(
      ENHANCEMENT_TEST_PATCH.summary,
    )
    expect(wrapper.find('[data-testid="result-source-badge"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="ai-panel"]').attributes('data-state')).toBe(
      'idle',
    )
    expect(wrapper.find('[data-testid="ai-entry"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="ai-error"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="ai-loading"]').exists()).toBe(false)
    expect(readingStore.session).toBe(nextSession)
  })

  it('新牌局与旧请求相撞：旧请求的迟到失败不会在新牌局上报错', async () => {
    const session = createCompletedSession()
    const controlled = createControlledEnhancer()
    const { wrapper, readingStore } = await mountResultView(session, {
      enhancer: controlled.enhancer,
      aiConfig: AI_TEST_CONFIG,
    })
    await flushView()
    await startFromEntry(wrapper)
    const oldCall = controlled.latest()

    const nextSession: ReadingSession = {
      ...createCompletedSession(),
      sessionId: 'component-session-next',
      question: { ...session.question, text: '下一局：我该怎样开口谈分工？' },
    }
    const nextBaseline = baselineOf(nextSession)
    readingStore.$patch((state) => {
      state.session = nextSession
    })

    oldCall.reject(new EnhancementRequestError('RATE_LIMITED'))
    await flushView()

    expect(controlled.enhance).toHaveBeenCalledTimes(1)
    expectBaselineVisible(wrapper, nextBaseline, nextSession.question.text)
    expect(wrapper.find('[data-testid="ai-error"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="ai-retry"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="ai-panel"]').attributes('data-state')).toBe(
      'idle',
    )
    expect(wrapper.find('[data-testid="ai-entry"]').exists()).toBe(true)
    expect(readingStore.session).toBe(nextSession)
  })

  it('真实同源适配器 + 合法响应：只 POST /api/v1/interpretations 一次并完成合并', async () => {
    const session = createCompletedSession()
    const baseline = baselineOf(session)
    const timer = createManualTimer()
    const fetchMock = vi.fn<EnhancerFetch>(async (_input, init) => {
      const request = JSON.parse(String(init.body)) as EnhancementRequest
      return fakeJsonResponse(200, createEnhancementResponse(request))
    })
    const enhancer: ReadingEnhancer = createBrowserReadingEnhancer({
      fetch: fetchMock,
      timer: timer.timer,
    })
    const { wrapper } = await mountResultView(session, {
      enhancer,
      aiConfig: AI_TEST_CONFIG,
    })
    await flushView()

    await startFromEntry(wrapper)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const call = fetchMock.mock.calls[0]
    if (!call) throw new Error('expected one fetch call')
    expect(call[0]).toBe(INTERPRETATION_API_PATH)
    expect(call[0]).toBe('/api/v1/interpretations')
    expect(call[1].method).toBe('POST')
    expect(call[1].credentials).toBe('same-origin')
    expect(call[1].cache).toBe('no-store')
    expect(call[1].redirect).toBe('error')
    expect(call[1].headers).toEqual({
      accept: 'application/json',
      'content-type': 'application/json',
    })
    const request = JSON.parse(String(call[1].body)) as EnhancementRequest
    expect(Object.keys(request).sort()).toEqual([
      'cards',
      'contentVersion',
      'engineVersion',
      'question',
      'spreadId',
      'spreadVersion',
    ])
    expect(wrapper.get('[data-testid="result-source-badge"]').text()).toBe(
      COPY.ai.badge,
    )
    expect(wrapper.get('.result-summary').text()).toBe(
      ENHANCEMENT_TEST_PATCH.summary,
    )
    expect(wrapper.get('[data-testid="result-card-situation"] .interpretation').text()).toBe(
      ENHANCEMENT_TEST_PATCH.interpretations.situation,
    )
    expect(timer.pending()).toBe(0)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(wrapper.find('[data-testid="reading-result"]').exists()).toBe(true)
    expect(wrapper.get('.result-summary').text()).not.toBe(baseline.summary)
  })

  it('20 秒客户端超时（不真实等待）：中止 fetch、保留规则版并显示固定超时说明与重试', async () => {
    const session = createCompletedSession()
    const baseline = baselineOf(session)
    const capture: { signal: AbortSignal | null } = { signal: null }
    const fetchMock = vi.fn<EnhancerFetch>((_input, init) => {
      capture.signal = init.signal as AbortSignal | null
      return new Promise<Response>(() => {
        // 永不返回：模拟卡住的上游。
      })
    })
    const timer = createManualTimer()
    const enhancer = createBrowserReadingEnhancer({
      fetch: fetchMock,
      timer: timer.timer,
    })
    const { wrapper } = await mountResultView(session, {
      enhancer,
      aiConfig: AI_TEST_CONFIG,
    })
    await flushView()

    await startFromEntry(wrapper)

    expect(INTERPRETATION_TIMEOUT_MS).toBe(20_000)
    expect(timer.delays()).toEqual([20_000])
    expect(timer.pending()).toBe(1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(wrapper.find('[data-testid="ai-loading"]').exists()).toBe(true)
    expectBaselineVisible(wrapper, baseline, session.question.text)
    expect(capture.signal?.aborted ?? false).toBe(false)

    // 手动触发 20 秒计时器，不等待真实时间。
    timer.fire()
    await flushView()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(capture.signal?.aborted).toBe(true)
    expect(wrapper.get('[data-testid="ai-panel"]').attributes('data-state')).toBe(
      'unavailable',
    )
    expect(wrapper.get('[data-testid="ai-error-message"]').text()).toBe(
      COPY.ai.errors.timeout,
    )
    expect(wrapper.find('[data-testid="ai-retry"]').exists()).toBe(true)
    expectBaselineVisible(wrapper, baseline, session.question.text)
    expect(timer.pending()).toBe(0)
  })

  it('网络失败：保留规则版、显示固定网络说明与重试，不自动重试', async () => {
    const session = createCompletedSession()
    const baseline = baselineOf(session)
    const fetchMock = vi.fn<EnhancerFetch>(async () => {
      throw new TypeError('Failed to fetch: secret-upstream-detail')
    })
    const timer = createManualTimer()
    const enhancer = createBrowserReadingEnhancer({
      fetch: fetchMock,
      timer: timer.timer,
    })
    const { wrapper } = await mountResultView(session, {
      enhancer,
      aiConfig: AI_TEST_CONFIG,
    })
    await flushView()

    await startFromEntry(wrapper)
    await flushView()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(wrapper.get('[data-testid="ai-error"]').attributes('role')).toBe(
      'alert',
    )
    expect(wrapper.get('[data-testid="ai-error-message"]').text()).toBe(
      COPY.ai.errors.network,
    )
    expect(wrapper.find('[data-testid="ai-retry"]').exists()).toBe(true)
    expectBaselineVisible(wrapper, baseline, session.question.text)
    expect(wrapper.html()).not.toContain('secret-upstream-detail')
    expect(timer.pending()).toBe(0)
    await flushView()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it.each([
    {
      status: 400,
      body: { code: 'INVALID_INPUT' },
      message: COPY.ai.errors.invalidInput,
    },
    {
      status: 409,
      body: { code: 'VERSION_MISMATCH' },
      message: COPY.ai.errors.version,
    },
    {
      status: 413,
      body: { code: 'PAYLOAD_TOO_LARGE' },
      message: COPY.ai.errors.tooLarge,
    },
    {
      status: 429,
      body: { code: 'RATE_LIMITED' },
      message: COPY.ai.errors.rateLimited,
    },
    {
      status: 502,
      body: { code: 'UPSTREAM_ERROR' },
      message: COPY.ai.errors.upstream,
    },
    {
      status: 503,
      body: { code: 'DISABLED' },
      message: COPY.ai.errors.disabled,
    },
    {
      status: 504,
      body: { code: 'TIMEOUT' },
      message: COPY.ai.errors.timeout,
    },
  ])(
    'HTTP $status：解析统一错误、保留规则版并显示固定错误与重试',
    async ({ status, body, message }) => {
      const session = createCompletedSession()
      const baseline = baselineOf(session)
      const fetchMock = vi.fn<EnhancerFetch>(async () =>
        fakeJsonResponse(status, body),
      )
      const timer = createManualTimer()
      const enhancer = createBrowserReadingEnhancer({
        fetch: fetchMock,
        timer: timer.timer,
      })
      const { wrapper } = await mountResultView(session, {
        enhancer,
        aiConfig: AI_TEST_CONFIG,
      })
      await flushView()

      await startFromEntry(wrapper)
      await flushView()

      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(wrapper.get('[data-testid="ai-error"]').attributes('role')).toBe(
        'alert',
      )
      expect(wrapper.get('[data-testid="ai-error-message"]').text()).toBe(message)
      expect(wrapper.find('[data-testid="ai-retry"]').exists()).toBe(true)
      expect(wrapper.find('[data-testid="result-source-badge"]').exists()).toBe(
        false,
      )
      expectBaselineVisible(wrapper, baseline, session.question.text)
      expect(timer.pending()).toBe(0)
      await flushView()
      expect(fetchMock).toHaveBeenCalledTimes(1)
    },
  )

  it('损坏 JSON 响应（200）：整份忽略并保留规则版，不回显正文', async () => {
    const session = createCompletedSession()
    const baseline = baselineOf(session)
    const fetchMock = vi.fn<EnhancerFetch>(async () =>
      fakeResponse(200, '{"patch":{"summary":"SECRET_BROKEN_BODY"'),
    )
    const enhancer = createBrowserReadingEnhancer({
      fetch: fetchMock,
      timer: createManualTimer().timer,
    })
    const { wrapper } = await mountResultView(session, {
      enhancer,
      aiConfig: AI_TEST_CONFIG,
    })
    await flushView()

    await startFromEntry(wrapper)
    await flushView()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(wrapper.get('[data-testid="ai-error-message"]').text()).toBe(
      COPY.ai.errors.invalidResponse,
    )
    expect(wrapper.find('[data-testid="ai-retry"]').exists()).toBe(true)
    expectBaselineVisible(wrapper, baseline, session.question.text)
    expect(wrapper.html()).not.toContain('SECRET_BROKEN_BODY')
  })

  it.each([
    {
      label: '提示词版本被篡改',
      tamper: (valid: ReturnType<typeof createEnhancementResponse>) => ({
        ...valid,
        meta: {
          ...valid.meta,
          promptVersion: 'reading-zh-v0',
          modelId: 'SECRET_UPSTREAM_MARKER_MODEL',
        },
      }),
    },
    {
      label: '补丁正文被注入 HTML/脚本',
      tamper: (valid: ReturnType<typeof createEnhancementResponse>) => ({
        ...valid,
        patch: {
          ...valid.patch,
          summary: '<script>SECRET_UPSTREAM_MARKER_SCRIPT</script>',
          interpretations: {
            ...valid.patch.interpretations,
            situation: '<img src=x onerror="SECRET_UPSTREAM_MARKER_IMG">',
          },
        },
      }),
    },
    {
      label: '响应携带额外字段',
      tamper: (valid: ReturnType<typeof createEnhancementResponse>) => ({
        ...valid,
        extra: 'SECRET_UPSTREAM_MARKER_EXTRA',
      }),
    },
    {
      label: '内容/引擎版本与请求不符',
      tamper: (valid: ReturnType<typeof createEnhancementResponse>) => ({
        ...valid,
        meta: {
          ...valid.meta,
          contentVersion: 'SECRET_UPSTREAM_MARKER_CONTENT',
          engineVersion: 'SECRET_UPSTREAM_MARKER_ENGINE',
        },
      }),
    },
  ])(
    '篡改响应（$label）：整份忽略并保留规则版，敏感正文不上屏',
    async ({ tamper }) => {
      const session = createCompletedSession()
      const baseline = baselineOf(session)
      const fetchMock = vi.fn<EnhancerFetch>(async (_input, init) => {
        const request = JSON.parse(String(init.body)) as EnhancementRequest
        const valid = createEnhancementResponse(request)
        return fakeResponse(200, JSON.stringify(tamper(valid)))
      })
      const enhancer = createBrowserReadingEnhancer({
        fetch: fetchMock,
        timer: createManualTimer().timer,
      })
      const { wrapper } = await mountResultView(session, {
        enhancer,
        aiConfig: AI_TEST_CONFIG,
      })
      await flushView()

      await startFromEntry(wrapper)
      await flushView()

      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(wrapper.get('[data-testid="ai-error-message"]').text()).toBe(
        COPY.ai.errors.invalidResponse,
      )
      expect(wrapper.find('[data-testid="ai-retry"]').exists()).toBe(true)
      expectBaselineVisible(wrapper, baseline, session.question.text)
      const html = wrapper.html()
      expect(html).not.toContain('SECRET_UPSTREAM_MARKER')
      expect(wrapper.text()).not.toContain('SECRET_UPSTREAM_MARKER')
      expect(html).not.toContain('<script>')
      expect(html).not.toContain('onerror=')
    },
  )

  it('422 QUESTION_BLOCKED：停止展示正常解读（不绕过规则版），显示固定安全提示且不误报网络故障', async () => {
    const session = createCompletedSession()
    const baseline = baselineOf(session)
    const timer = createManualTimer()
    const fetchMock = vi.fn<EnhancerFetch>(async () =>
      fakeJsonResponse(422, {
        code: 'QUESTION_BLOCKED',
        category: 'high-risk',
      }),
    )
    const enhancer = createBrowserReadingEnhancer({
      fetch: fetchMock,
      timer: timer.timer,
    })
    const { wrapper, readingStore } = await mountResultView(session, {
      enhancer,
      aiConfig: AI_TEST_CONFIG,
    })
    await flushView()
    await startFromEntry(wrapper)
    await flushView()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(wrapper.find('[data-testid="result-ai-blocked"]').exists()).toBe(true)
    const notice = wrapper.get('[data-testid="result-safety-block"]')
    expect(notice.attributes('role')).toBe('alert')
    expect(wrapper.get('[data-testid="safety-message"]').text()).toBe(
      COPY.safety.highRisk,
    )
    expect(wrapper.get('[data-testid="safety-suggestion"]').text()).toBe(
      COPY.safety.highRiskSuggestion,
    )
    expect(wrapper.get('[data-testid="result-ai-blocked-note"]').text()).toBe(
      COPY.ai.blockedNote,
    )
    expect(wrapper.get('[data-testid="result-ai-blocked-note"]').text()).toContain(
      '安全复核',
    )
    // 不展示任何正常解读内容（含规则版）：没有七区块、没有问题、没有摘要或牌位解读。
    expect(wrapper.find('[data-testid="reading-result"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="result-question"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="result-source-badge"]').exists()).toBe(false)
    expect(wrapper.find('.result-summary').exists()).toBe(false)
    expect(wrapper.findAll('[data-block]')).toHaveLength(0)
    expect(wrapper.findAll('[data-testid^="result-card-"]')).toHaveLength(0)
    const text = wrapper.text()
    expect(text).not.toContain(baseline.summary)
    expect(text).not.toContain(baseline.synthesis)
    expect(text).not.toContain(baseline.cards[0]?.interpretation ?? '__missing__')
    expect(text).not.toContain(ENHANCEMENT_TEST_PATCH.summary)

    // 不是技术失败：没有网络错误提示/重试，也没有把 422 当作通用错误。
    expect(wrapper.find('[data-testid="ai-error"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="ai-retry"]').exists()).toBe(false)
    expect(text).not.toContain(COPY.ai.errors.network)
    expect(text).not.toContain(COPY.ai.errors.generic)
    expect(text).not.toContain('网络')
    // blocked 时整块正常解读（含增强面板）都不再渲染，只保留安全提示与出口。
    expect(wrapper.find('[data-testid="ai-panel"]').exists()).toBe(false)

    // 清局/重新提问仍可用。
    expect(wrapper.find('[data-testid="result-restart"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="result-clear"]').exists()).toBe(true)
    expect(readingStore.clearActiveSession).not.toHaveBeenCalled()
    expect(timer.pending()).toBe(0)
  })

  it('AI blocked 后重新开始仍可清局回问题页；清除本次可清局回首页', async () => {
    async function blockedMount() {
      const session = createCompletedSession()
      const fetchMock = vi.fn<EnhancerFetch>(async () =>
        fakeJsonResponse(422, {
          code: 'QUESTION_BLOCKED',
          category: 'future-prediction',
        }),
      )
      const enhancer = createBrowserReadingEnhancer({
        fetch: fetchMock,
        timer: createManualTimer().timer,
      })
      const mounted = await mountResultView(session, {
        enhancer,
        aiConfig: AI_TEST_CONFIG,
      })
      await flushView()
      await startFromEntry(mounted.wrapper)
      await flushView()
      expect(mounted.wrapper.find('[data-testid="result-ai-blocked"]').exists()).toBe(
        true,
      )
      expect(mounted.wrapper.get('[data-testid="safety-message"]').text()).toBe(
        COPY.safety.future,
      )
      return mounted
    }

    const restart = await blockedMount()
    mockClearSuccess(restart.readingStore)
    await restart.wrapper.get('[data-testid="result-restart"]').trigger('click')
    await flushView()
    expect(restart.readingStore.clearActiveSession).toHaveBeenCalledTimes(1)
    expect(restart.replace).toHaveBeenCalledWith('/question')
    expect(restart.readingStore.session).toBeNull()
    expect(restart.wrapper.find('[data-testid="result-ai-blocked"]').exists()).toBe(
      false,
    )
    expect(restart.wrapper.find('[data-testid="reading-result"]').exists()).toBe(false)
    expect(restart.wrapper.find('[data-testid="result-safety-block"]').exists()).toBe(
      false,
    )

    const clear = await blockedMount()
    mockClearSuccess(clear.readingStore)
    await clear.wrapper.get('[data-testid="result-clear"]').trigger('click')
    await flushView()
    expect(clear.readingStore.clearActiveSession).toHaveBeenCalledTimes(1)
    expect(clear.replace).toHaveBeenCalledWith('/')
    expect(clear.readingStore.session).toBeNull()
    expect(clear.wrapper.find('[data-testid="result-ai-blocked"]').exists()).toBe(false)
    expect(clear.wrapper.find('[data-testid="reading-result"]').exists()).toBe(false)
  })

  it('AI blocked 后清局失败：保留固定安全提示与按钮，绝不因失败而露出规则版', async () => {
    const session = createCompletedSession()
    const baseline = baselineOf(session)
    const fetchMock = vi.fn<EnhancerFetch>(async () =>
      fakeJsonResponse(422, {
        code: 'QUESTION_BLOCKED',
        category: 'third-party-privacy',
      }),
    )
    const enhancer = createBrowserReadingEnhancer({
      fetch: fetchMock,
      timer: createManualTimer().timer,
    })
    const { wrapper, readingStore, replace } = await mountResultView(session, {
      enhancer,
      aiConfig: AI_TEST_CONFIG,
    })
    await flushView()
    await startFromEntry(wrapper)
    await flushView()
    expect(wrapper.get('[data-testid="safety-message"]').text()).toBe(
      COPY.safety.thirdParty,
    )

    vi.mocked(readingStore.clearActiveSession).mockImplementation(() => {
      throw new Error('quota exceeded')
    })
    await wrapper.get('[data-testid="result-clear"]').trigger('click')
    await flushView()

    expect(wrapper.get('[data-testid="result-message"]').text()).toBe(
      COPY.result.errors.clearFailed,
    )
    expect(replace).not.toHaveBeenCalled()
    expect(readingStore.session).toBe(session)
    expect(wrapper.find('[data-testid="result-ai-blocked"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="safety-message"]').text()).toBe(
      COPY.safety.thirdParty,
    )
    expect(wrapper.find('[data-testid="reading-result"]').exists()).toBe(false)
    expect(wrapper.findAll('[data-block]')).toHaveLength(0)
    expect(wrapper.find('[data-testid="ai-error"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="result-restart"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="result-clear"]').exists()).toBe(true)
    expect(wrapper.text()).not.toContain(baseline.summary)

    // 清局失败不破坏后续可用性：再次点击且这次成功，仍按正常出口清局离开。
    mockClearSuccess(readingStore)
    await wrapper.get('[data-testid="result-restart"]').trigger('click')
    await flushView()
    expect(readingStore.clearActiveSession).toHaveBeenCalledTimes(2)
    expect(replace).toHaveBeenCalledWith('/question')
    expect(wrapper.find('[data-testid="result-ai-blocked"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="reading-result"]').exists()).toBe(false)
  })

  it('入口配置未配置、显式关闭或披露不完整时都不显示入口，零请求', async () => {
    const cases: unknown[] = [
      null,
      {
        enabled: false,
        providerName: AI_TEST_CONFIG.providerName,
        providerRetention: AI_TEST_CONFIG.providerRetention,
      },
      { enabled: 'true', providerName: AI_TEST_CONFIG.providerName, providerRetention: AI_TEST_CONFIG.providerRetention },
      {
        enabled: true,
        providerName: '   ',
        providerRetention: AI_TEST_CONFIG.providerRetention,
      },
      {
        enabled: true,
        providerName: AI_TEST_CONFIG.providerName,
        providerRetention: '',
      },
      {
        enabled: true,
        providerName: 'TODO',
        providerRetention: AI_TEST_CONFIG.providerRetention,
      },
    ]

    for (const aiConfig of cases) {
      const controlled = createControlledEnhancer()
      const { wrapper, readingStore } = await mountResultView(
        createCompletedSession(),
        {
          enhancer: controlled.enhancer,
          aiConfig: aiConfig as EnhancementEntryConfig | null,
        },
      )
      await flushView()

      expect(wrapper.find('[data-testid="ai-panel"]').exists()).toBe(false)
      expect(wrapper.find('[data-testid="ai-entry"]').exists()).toBe(false)
      expect(wrapper.find('[data-testid="ai-entry-button"]').exists()).toBe(false)
      expect(wrapper.find('[data-testid="ai-disclosure"]').exists()).toBe(false)
      expect(controlled.enhance).not.toHaveBeenCalled()
      expect(wrapper.find('[data-testid="reading-result"]').exists()).toBe(true)
      expect(readingStore.session).not.toBeNull()
      wrapper.unmount()
    }

    // 默认环境读取公开 VITE_AI_* 配置：关闭或未配置时同样不显示、不发请求。
    vi.stubEnv('VITE_AI_ENABLED', 'false')
    vi.stubEnv('VITE_AI_PROVIDER_NAME', '')
    vi.stubEnv('VITE_AI_PROVIDER_RETENTION', '')
    try {
      const controlled = createControlledEnhancer()
      const { wrapper } = await mountResultView(createCompletedSession(), {
        enhancer: controlled.enhancer,
      })
      await flushView()
      expect(wrapper.find('[data-testid="ai-panel"]').exists()).toBe(false)
      expect(controlled.enhance).not.toHaveBeenCalled()
      wrapper.unmount()
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('现有安全判定继续适用：规则版安全拦截的问题直接显示固定安全提示，不显示 AI 入口也不发请求', async () => {
    const base = createCompletedSession()
    const session: ReadingSession = {
      ...base,
      question: { ...base.question, text: '我该不该继续服药？' },
    }
    const baseline = baselineOf(session)
    const controlled = createControlledEnhancer()
    const { wrapper } = await mountResultView(session, {
      enhancer: controlled.enhancer,
      aiConfig: AI_TEST_CONFIG,
    })
    await flushView()

    expect(controlled.enhance).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="result-safety-blocked"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="safety-message"]').text()).toBe(
      COPY.safety.highRisk,
    )
    expect(wrapper.find('[data-testid="result-ai-blocked"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="reading-result"]').exists()).toBe(false)
    expect(wrapper.findAll('[data-block]')).toHaveLength(0)
    expect(wrapper.find('[data-testid="ai-panel"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="ai-entry-button"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain(baseline.summary)
    expect(wrapper.find('[data-testid="result-restart"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="result-clear"]').exists()).toBe(true)
  })
})
