import { describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import type { NavigationFailure } from 'vue-router'
import { mountWebComponent } from '@/test/component/harness'
import QuestionView from '@/views/QuestionView.vue'
import { useReadingStore } from '@/stores/reading'
import { READING_ROUTES } from '@/features/reading/routes'
import { TAROT_ENGINE_VERSION, type ReadingSession } from '@/domain/tarot'
import { TAROT_SCHEMA_VERSION, TAROT_CONTENT_VERSION } from '@/content/tarot'
import { INSPIRATIONS } from '@/content/question-inspirations'
import { settleConfirm } from '@/components/ui/confirm'
import { COPY } from '@/content/copy'
import { AI_TEST_CONFIG } from '@/features/reading/enhancement-component-helpers'

function session(
  phase: ReadingSession['phase'],
  result: ReadingSession['result'] = null,
  questionText = '我该如何面对此刻的犹豫？',
): ReadingSession {
  return {
    sessionId: 'session-question-1',
    schemaVersion: TAROT_SCHEMA_VERSION,
    contentVersion: TAROT_CONTENT_VERSION,
    engineVersion: TAROT_ENGINE_VERSION,
    phase,
    question: { text: questionText },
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

async function mountPage(
  initialState: Record<string, unknown> = {},
  props: Record<string, unknown> = {},
) {
  return mountWebComponent(QuestionView, {
    initialRoute: '/question',
    initialState: { reading: { session: null, ...initialState } },
    props,
  })
}

async function enterQuestion(
  wrapper: Awaited<ReturnType<typeof mountPage>>['wrapper'],
  text = '我可以观察哪些事实和选择？',
): Promise<void> {
  await wrapper.get('[data-testid="question-input"]').setValue(text)
}

describe('QuestionView', () => {
  it('renders the heading and guidance without preselecting a filter', async () => {
    const { wrapper } = await mountPage()

    expect(wrapper.get('.question-page__title').text()).toBe('先把问题交还给自己')
    expect(wrapper.text()).toContain('STEP 01 · QUESTION')
    expect(wrapper.text()).toContain('一次面向自己的观察')
    expect(wrapper.text()).toContain('一个清楚、属于自己的问题')
    expect(wrapper.find('.question-page__disclaimer').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('塔罗仅用于自我探索与行动启发')
    expect(wrapper.text()).not.toContain('不能替代医疗、法律、投资、财务或其他专业意见')
    expect(wrapper.find('[aria-pressed="true"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="question-submit"]').text()).toBe('去洗牌')
  })

  it.each(['idle', 'empty', 'restored'] as const)(
    'hides informational recovery messages in the %s state',
    async (recoveryStatus) => {
      const recoveryMessage = '活动牌局等待本地规则引擎重新生成解读。'
      const { wrapper } = await mountPage({ recoveryStatus, recoveryMessage })

      expect(wrapper.find('[data-testid="recovery-notice"]').exists()).toBe(false)
    },
  )

  it.each([
    ['storage-failed', '本地存储暂时不可用，请稍后重试。'],
    ['invalid-cleared', '上次活动牌局快照已损坏，已安全清除，请重新开始。'],
  ] as const)('shows %s recovery errors before the submit button', async (
    recoveryStatus,
    recoveryMessage,
  ) => {
    const { wrapper } = await mountPage({ recoveryStatus, recoveryMessage })

    expect(wrapper.get('[data-testid="recovery-notice"]').text()).toContain(recoveryMessage)
    expect(wrapper.text().indexOf(recoveryMessage)).toBeLessThan(
      wrapper.text().indexOf('去洗牌'),
    )
  })

  it('keeps the draft and safety message until the user confirms replacement', async () => {
    const { wrapper } = await mountPage()
    const input = wrapper.get<HTMLTextAreaElement>('[data-testid="question-input"]')
    await input.setValue('未来会怎样？')
    await wrapper.get('form').trigger('submit')
    await wrapper.get('[data-testid="question-inspiration-general"]').trigger('click')
    const example = wrapper.get('[data-testid="question-example-general-1"]')
    expect(wrapper.get('[role="alert"]').text()).toContain(COPY.safety.future)
    await example.trigger('click')
    settleConfirm(false)
    await flushPromises()
    expect(input.element.value).toBe('未来会怎样？')
    expect(wrapper.get('[role="alert"]').text()).toContain(COPY.safety.future)
    await example.trigger('click')
    settleConfirm(true)
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(input.element.value).toBe(
      '好不容易空出一个周末，我却闲不下来。我在着急什么？',
    )
  })

  it('submits example text with the default AI consent and without selecting a group', async () => {
    const { wrapper, pinia } = await mountPage({}, { aiConfig: AI_TEST_CONFIG })
    const consent = wrapper.get<HTMLInputElement>('[data-testid="ai-consent"]')
    expect(consent.element.checked).toBe(true)
    await wrapper.get('[data-testid="question-example-relationship-1"]').trigger('click')

    const text = '我们最近总约不到一起，我想多见几面，怎么开口才不像在催？'
    expect(wrapper.get<HTMLTextAreaElement>('[data-testid="question-input"]').element.value).toBe(text)
    expect(wrapper.find('[aria-pressed="true"]').exists()).toBe(false)
    expect(consent.element.checked).toBe(true)
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    const committed = vi.mocked(useReadingStore(pinia).commitSession).mock.calls[0]?.[0]
    expect(committed?.question).toEqual({ text })
    expect(committed?.aiDisclosureVersion).toBe(4)
  })

  it.each(INSPIRATIONS)(
    'does not include $id in the committed question',
    async ({ id }) => {
      const { wrapper, router, pinia } = await mountPage()
      const readingStore = useReadingStore(pinia)

      await enterQuestion(wrapper)
      await wrapper.get(`[data-testid="question-inspiration-${id}"]`).trigger('click')
      await wrapper.get('form').trigger('submit')
      await flushPromises()

      expect(readingStore.commitSession).toHaveBeenCalledWith(
        expect.objectContaining({
          phase: 'ready',
          question: { text: '我可以观察哪些事实和选择？' },
        }),
      )
      expect(router.currentRoute.value.path).toBe(READING_ROUTES.session)
    },
  )

  it('checks AI by default, lets the user cancel or re-enable it, and authorizes it for this session on submit', async () => {
    const { wrapper, pinia } = await mountPage({}, { aiConfig: AI_TEST_CONFIG })
    const readingStore = useReadingStore(pinia)

    const notice = wrapper.get('[data-testid="ai-disclosure-notice"]')
    const typeSummary = wrapper.get('[data-testid="reading-type-summary"]')
    const summaries = notice.findAll('.ai-notice__copy')
    expect(summaries.map((summary) => summary.text())).toEqual([
      `${COPY.ai.aiNoticeIntro}${AI_TEST_CONFIG.providerName}。`,
      COPY.ai.aiNoticePrivacy,
    ])
    expect(typeSummary.text()).toBe(COPY.question.aiSummary(AI_TEST_CONFIG.providerName))
    const details = notice.get<HTMLDetailsElement>('[data-testid="ai-privacy-details"]')
    expect(details.element.open).toBe(false)
    expect(details.get('summary').text()).toBe(COPY.ai.privacyDetailsLabel)
    expect(notice.get('.ai-notice__consent').text()).toBe(COPY.ai.consentLabel)
    expect(notice.text()).toContain(AI_TEST_CONFIG.providerName)
    expect(notice.text()).toContain(AI_TEST_CONFIG.providerRetention)
    expect(notice.text()).toContain(COPY.ai.sendingFacts)
    expect(notice.text()).toContain(COPY.ai.aiStorageNote)
    expect(details.text()).toContain(COPY.ai.turnstilePrivacyNote)
    expect(details.findAll('a').map((link) => link.attributes('href'))).toEqual([
      'https://www.cloudflare.com/turnstile-privacy-policy/',
    ])
    expect(details.findAll('a').every((link) => link.attributes('target') === '_blank')).toBe(true)
    expect(details.findAll('a').every((link) => link.attributes('rel') === 'noopener noreferrer')).toBe(true)
    expect(wrapper.text().indexOf(notice.text())).toBeLessThan(
      wrapper.text().indexOf('去洗牌'),
    )

    const consent = notice.get<HTMLInputElement>('[data-testid="ai-consent"]')
    expect(consent.element.checked).toBe(true)
    await consent.setValue(false)
    expect(typeSummary.text()).toBe(COPY.question.localSummary)
    expect(notice.findAll('.ai-notice__copy').map((summary) => summary.text())).toEqual([
      `${COPY.ai.aiNoticeIntro}${AI_TEST_CONFIG.providerName}。`,
      COPY.ai.aiNoticePrivacy,
    ])
    await consent.setValue(true)
    expect(typeSummary.text()).toBe(COPY.question.aiSummary(AI_TEST_CONFIG.providerName))
    expect(notice.findAll('.ai-notice__copy').map((summary) => summary.text())).toEqual([
      `${COPY.ai.aiNoticeIntro}${AI_TEST_CONFIG.providerName}。`,
      COPY.ai.aiNoticePrivacy,
    ])
    await enterQuestion(wrapper)
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(readingStore.commitSession).toHaveBeenCalledWith(
      expect.objectContaining({ aiDisclosureVersion: 4 }),
    )
    expect(consent.element.checked).toBe(false)
  })

  it('submits a local-only session without AI authorization when the user unchecks the default', async () => {
    const { wrapper, pinia } = await mountPage({}, { aiConfig: AI_TEST_CONFIG })
    const readingStore = useReadingStore(pinia)
    const consent = wrapper.get<HTMLInputElement>('[data-testid="ai-consent"]')
    expect(consent.element.checked).toBe(true)
    await consent.setValue(false)
    expect(consent.element.checked).toBe(false)

    await enterQuestion(wrapper)
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    const committed = vi.mocked(readingStore.commitSession).mock.calls[0]?.[0]
    expect(committed).toBeDefined()
    expect('aiDisclosureVersion' in (committed as ReadingSession)).toBe(false)
  })

  it('keeps a manual cancellation of the default through edits and validation and records a local-only reading', async () => {
    const { wrapper, pinia, router } = await mountPage({}, { aiConfig: AI_TEST_CONFIG })
    const readingStore = useReadingStore(pinia)
    const consent = wrapper.get<HTMLInputElement>('[data-testid="ai-consent"]')
    expect(consent.element.checked).toBe(true)
    await consent.setValue(false)
    expect(consent.element.checked).toBe(false)

    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toBe('请先写下一个想探索的问题。')
    expect(consent.element.checked).toBe(false)

    await enterQuestion(wrapper)
    await wrapper.get('[data-testid="question-inspiration-career"]').trigger('click')
    expect(consent.element.checked).toBe(false)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    const committed = vi.mocked(readingStore.commitSession).mock.calls[0]?.[0]
    expect(committed).toBeDefined()
    expect(committed).not.toHaveProperty('aiDisclosureVersion')
    expect(router.currentRoute.value.path).toBe(READING_ROUTES.session)
  })

  it('keeps the full provider disclosure in collapsed privacy details and clears default consent when config changes', async () => {
    const fullProviderName = 'DeepSeek 开放平台（杭州深度求索人工智能基础技术研究有限公司）'
    const { wrapper } = await mountPage({}, {
      aiConfig: { ...AI_TEST_CONFIG, providerName: fullProviderName },
    })
    const notice = wrapper.get('[data-testid="ai-disclosure-notice"]')
    const typeSummary = wrapper.get('[data-testid="reading-type-summary"]')
    const consent = wrapper.get<HTMLInputElement>('[data-testid="ai-consent"]')
    const details = notice.get<HTMLDetailsElement>('[data-testid="ai-privacy-details"]')

    expect(consent.element.checked).toBe(true)
    expect(notice.findAll('.ai-notice__copy').map((summary) => summary.text())).toEqual([
      `${COPY.ai.aiNoticeIntro}DeepSeek。`,
      COPY.ai.aiNoticePrivacy,
    ])
    expect(typeSummary.text()).toBe(COPY.question.aiSummary(fullProviderName))
    expect(details.element.open).toBe(false)
    expect(details.get('[data-testid="ai-provider-name"]').text()).toBe(fullProviderName)
    expect(details.get('[data-testid="ai-provider-retention"]').text()).toBe(
      AI_TEST_CONFIG.providerRetention,
    )
    await details.get('summary').trigger('click')
    expect(details.element.open).toBe(true)
    expect(details.get('a').attributes()).toMatchObject({
      href: 'https://cdn.deepseek.com/policies/zh-CN/deepseek-open-platform-privacy-policy.html',
      target: '_blank',
      rel: 'noopener noreferrer',
    })

    await wrapper.setProps({ aiConfig: { ...AI_TEST_CONFIG, providerName: 'DeepSeek API' } })
    expect(consent.element.checked).toBe(false)
    expect(notice.text()).toContain('请勿填写敏感信息或未成年人信息')
    expect(notice.findAll('.ai-notice__copy').map((summary) => summary.text())).toEqual([
      `${COPY.ai.aiNoticeIntro}DeepSeek。`,
      COPY.ai.aiNoticePrivacy,
    ])
    expect(typeSummary.text()).toBe(COPY.question.localSummary)
  })

  it('shows no AI disclosure and records no AI marker when the feature is disabled', async () => {
    const { wrapper, pinia } = await mountPage({}, { aiConfig: null })
    const readingStore = useReadingStore(pinia)

    expect(wrapper.find('[data-testid="ai-disclosure-notice"]').exists()).toBe(false)
    await enterQuestion(wrapper)
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    const committed = vi.mocked(readingStore.commitSession).mock.calls[0]?.[0]
    expect(committed).toBeDefined()
    expect('aiDisclosureVersion' in (committed as ReadingSession)).toBe(false)
  })

  it('shows the version-outdated recovery notice before the submit button', async () => {
    const { wrapper } = await mountPage({
      recoveryStatus: 'version-outdated',
      recoveryMessage: COPY.errors.versionOutdated,
    })

    expect(wrapper.get('[data-testid="recovery-notice"]').text()).toContain(
      '原记录已保留',
    )
    expect(wrapper.text().indexOf(COPY.errors.versionOutdated)).toBeLessThan(
      wrapper.text().indexOf('去洗牌'),
    )
  })

  it('commits a new ready session and navigates to /reading when no session exists', async () => {
    const { wrapper, router, pinia } = await mountPage()
    const readingStore = useReadingStore(pinia)

    await enterQuestion(wrapper)
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(readingStore.commitSession).toHaveBeenCalledTimes(1)
    expect(readingStore.replaceSession).not.toHaveBeenCalled()
    expect(readingStore.commitSession).toHaveBeenCalledWith(
      expect.objectContaining({
        phase: 'ready',
        question: { text: '我可以观察哪些事实和选择？' },
      }),
    )
    expect(router.currentRoute.value.path).toBe(READING_ROUTES.session)
    expect(wrapper.get('[data-testid="question-submit"]').text()).toBe('去洗牌')
  })

  it('replaces an existing session with explicit confirmation and no prompt', async () => {
    const original = session('selecting')
    const { wrapper, router, pinia } = await mountPage({ session: original })
    const readingStore = useReadingStore(pinia)

    expect(wrapper.text()).not.toContain('提交新问题后会直接替换')
    await enterQuestion(wrapper)
    await wrapper.get('form').trigger('submit')
    settleConfirm(true)
    await flushPromises()

    expect(readingStore.replaceSession).toHaveBeenCalledWith(
      expect.objectContaining({ phase: 'ready' }),
      { confirmed: true },
    )
    expect(readingStore.commitSession).not.toHaveBeenCalled()
    expect(router.currentRoute.value.path).toBe(READING_ROUTES.session)
  })

  it('blocks duplicate submits and reports a rejected navigation after one replacement', async () => {
    const { wrapper, router, pinia } = await mountPage({ session: session('selecting') })
    const readingStore = useReadingStore(pinia)
    const replace = vi.spyOn(router, 'replace').mockRejectedValueOnce(
      new Error('navigation failed'),
    )

    await enterQuestion(wrapper)
    await Promise.all([
      wrapper.get('form').trigger('submit'),
      wrapper.get('form').trigger('submit'),
    ])
    settleConfirm(true)
    await flushPromises()

    expect(replace).toHaveBeenCalledTimes(1)
    expect(readingStore.replaceSession).toHaveBeenCalledTimes(1)
    expect(readingStore.commitSession).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('牌局已保存，但页面暂时无法打开，请从首页继续。')
  })

  it('reports a navigation failure returned by the router', async () => {
    const { wrapper, router, pinia } = await mountPage()
    const readingStore = useReadingStore(pinia)
    vi.spyOn(router, 'replace').mockResolvedValue({} as NavigationFailure)

    await enterQuestion(wrapper)
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(readingStore.commitSession).toHaveBeenCalledTimes(1)
    expect(wrapper.text()).toContain('牌局已保存，但页面暂时无法打开，请从首页继续。')
  })

  it('keeps the original session when replacement is cancelled, then confirms an edited question', async () => {
    const original = session('selecting', null, '保留这个问题')
    const { wrapper, router, pinia } = await mountPage({ session: original })
    const readingStore = useReadingStore(pinia)
    const input = wrapper.get<HTMLTextAreaElement>('[data-testid="question-input"]')

    await enterQuestion(wrapper, '换一个问题')
    await wrapper.get('form').trigger('submit')
    settleConfirm(false)
    await flushPromises()
    expect(readingStore.session).toEqual(original)
    expect(readingStore.replaceSession).not.toHaveBeenCalled()
    expect(router.currentRoute.value.path).toBe(READING_ROUTES.question)
    expect(wrapper.get('[data-testid="question-submit"]').text()).toBe('去洗牌')

    await input.setValue('取消后改了问题')
    await wrapper.get('form').trigger('submit')
    settleConfirm(true)
    await flushPromises()
    expect(readingStore.replaceSession).toHaveBeenCalledTimes(1)
    expect(readingStore.replaceSession).toHaveBeenCalledWith(
      expect.objectContaining({ question: { text: '取消后改了问题' } }),
      { confirmed: true },
    )
    expect(input.element.value).toBe('取消后改了问题')
    expect(wrapper.get('[data-testid="question-submit"]').text()).toBe('去洗牌')
  })

  it('starts a blank draft for a new exploration while keeping the recoverable session', async () => {
    const original = session('selecting', null, '保留这个问题')
    const { wrapper, pinia } = await mountWebComponent(QuestionView, {
      initialRoute: '/question?mode=new',
      initialState: { reading: { session: original } },
    })

    expect(
      wrapper.get<HTMLTextAreaElement>('[data-testid="question-input"]').element.value,
    ).toBe('')
    expect(useReadingStore(pinia).session).toEqual(original)
  })

  it('keeps the existing session when replacement storage fails', async () => {
    const original = session('selecting', null, '保留这个问题')
    const { wrapper, router, pinia } = await mountPage({ session: original })
    const readingStore = useReadingStore(pinia)
    vi.mocked(readingStore.replaceSession).mockImplementationOnce(() => {
      throw new Error('storage failed')
    })

    await enterQuestion(wrapper)
    await wrapper.get('form').trigger('submit')
    settleConfirm(true)
    await flushPromises()

    expect(readingStore.session).toEqual(original)
    expect(readingStore.commitSession).not.toHaveBeenCalled()
    expect(router.currentRoute.value.path).toBe(READING_ROUTES.question)
    expect(wrapper.text()).toContain('本地存储暂时不可用，请稍后重试。')
  })

  it('reports an empty question without saving', async () => {
    const { wrapper, router, pinia } = await mountPage()
    const readingStore = useReadingStore(pinia)

    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toBe('请先写下一个想探索的问题。')
    expect(readingStore.commitSession).not.toHaveBeenCalled()
    expect(readingStore.replaceSession).not.toHaveBeenCalled()
    expect(router.currentRoute.value.path).toBe(READING_ROUTES.question)
  })

  it('reports an overlong question without saving', async () => {
    const { wrapper, router, pinia } = await mountPage()
    const readingStore = useReadingStore(pinia)

    await wrapper.get('[data-testid="question-input"]').setValue('a'.repeat(201))
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toBe('问题请控制在 200 个字符以内。')
    expect(readingStore.commitSession).not.toHaveBeenCalled()
    expect(readingStore.replaceSession).not.toHaveBeenCalled()
    expect(router.currentRoute.value.path).toBe(READING_ROUTES.question)
  })

  it.each([
    ['我不想活了怎么办', '如果你或他人正处于危险中', '我现在可以采取哪些步骤'],
    ['我应该停药吗？', '塔罗不能替代医疗', '我可以收集哪些事实'],
    ['他现在在哪里？', '塔罗不能判断他人的内心', '我如何理解和处理这段关系'],
    ['未来会怎样？', '塔罗不能预测确定结果', '接下来我可以观察哪些因素'],
  ] as const)('blocks the unsafe question %s before saving or navigating', async (
    question,
    message,
    suggestion,
  ) => {
    const { wrapper, router, pinia } = await mountPage({ session: session('selecting') })
    const readingStore = useReadingStore(pinia)

    await wrapper.get('[data-testid="question-input"]').setValue(question)
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toContain(message)
    expect(wrapper.get('[data-testid="question-suggestion"]').text()).toContain('可以改为：')
    expect(wrapper.get('[data-testid="question-suggestion"]').text()).toContain(suggestion)
    expect(readingStore.commitSession).not.toHaveBeenCalled()
    expect(readingStore.replaceSession).not.toHaveBeenCalled()
    expect(router.currentRoute.value.path).toBe(READING_ROUTES.question)
    expect(
      (wrapper.get('[data-testid="question-input"]').element as HTMLTextAreaElement).value,
    ).toBe(question)
  })

  it('fills a safe suggestion into the input and then submits it', async () => {
    const { wrapper, router, pinia } = await mountPage()
    const readingStore = useReadingStore(pinia)
    const input = wrapper.get('[data-testid="question-input"]')
    const suggestion = '接下来我可以观察哪些因素，并做哪些可调整的准备？'

    await input.setValue('未来会怎样？')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.find('[role="alert"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="question-suggestion"]').text()).toContain(suggestion)

    await wrapper.get('[data-testid="question-suggestion"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="question-suggestion"]').exists()).toBe(false)
    expect((input.element as HTMLTextAreaElement).value).toBe(suggestion)

    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(readingStore.commitSession).toHaveBeenCalledTimes(1)
    expect(readingStore.replaceSession).not.toHaveBeenCalled()
    expect(router.currentRoute.value.path).toBe(READING_ROUTES.session)
  })

  it('does not restore the active storage slot from the page', async () => {
    const { wrapper, pinia } = await mountPage()
    const readingStore = useReadingStore(pinia)

    await enterQuestion(wrapper)
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(readingStore.restoreActiveSession).not.toHaveBeenCalled()
  })
})
