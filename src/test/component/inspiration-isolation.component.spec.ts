import { expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { RouterView } from 'vue-router'
import QuestionView from '@/views/QuestionView.vue'
import { INSPIRATIONS } from '@/content/question-inspirations'
import { useReadingStore } from '@/stores/reading'
import { buildLocalReadingFacts } from '@/features/reading/local-facts'
import { buildEnhancementRequest } from '@/features/reading/enhancement-request'
import { createDefaultAiReadingCacheRepository, AI_READING_CACHE_KEY } from '@/features/reading/ai-reading-cache'
import { READING_PROMPT_VERSION } from '@/shared/tarot/enhancement-contract'
import { buildModelContext } from '../../../worker/context'
import { mountWebComponent } from './harness'
import { createCompletedSession } from './fixtures'

vi.mock('@/content/question-inspirations', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/content/question-inspirations')>()
  return {
    ...original,
    INSPIRATIONS: [...original.INSPIRATIONS, { id: 'study', label: '学业', examples: ['怎样安排复习？'] }],
  }
})

it('自由提问、五种筛选和新增学业筛选：同题同牌的请求、资料、模型输入与缓存指纹完全一致', async () => {
  const text = '我想边工作边读书，怎样和家人商量周末的安排？'
  const fixed = createCompletedSession()
  const cache = createDefaultAiReadingCacheRepository()
  async function project(filter?: string) {
    const { wrapper, pinia } = await mountWebComponent(RouterView, {
      initialRoute: '/question',
      routes: [
        { path: '/question', component: QuestionView, props: { aiConfig: null } },
        { path: '/reading', component: { template: '<div />' } },
      ],
    })
    try {
      await wrapper.get('textarea').setValue(`  ${text}  `)
      if (filter) await wrapper.get(`[data-testid="question-inspiration-${filter}"]`).trigger('click')
      await wrapper.get('form').trigger('submit')
      await flushPromises()
      const submitted = vi.mocked(useReadingStore(pinia).commitSession).mock.calls[0]?.[0]
      expect(submitted?.question).toStrictEqual({ text })
      if (!submitted) throw new Error('未创建牌局')
      const session = { ...fixed, question: submitted.question }
      const built = buildEnhancementRequest(session)
      if (!built.ok) throw new Error(built.code)
      const { request } = built
      const context = buildModelContext({ request, modelId: 'test', promptVersion: READING_PROMPT_VERSION })
      cache.save(session, { status: 'pending' })
      const { basisKey } = JSON.parse(localStorage.getItem(AI_READING_CACHE_KEY) ?? '{}')
      expect(basisKey).toMatch(/^facts-v4-/)
      return { request, context, basisKey, facts: buildLocalReadingFacts(session) }
    } finally {
      wrapper.unmount()
      cache.clear()
    }
  }
  const reference = await project()
  expect(INSPIRATIONS.some(({ id }) => id === 'study')).toBe(true)
  for (const { id } of INSPIRATIONS) expect(await project(id)).toStrictEqual(reference)
})
