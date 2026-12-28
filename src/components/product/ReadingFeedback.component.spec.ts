import { describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import ReadingFeedback from './ReadingFeedback.vue'
import { COPY } from '@/content/copy'
import { FeedbackService, type FeedbackTransport } from '@/features/product/feedback'
import { MemoryProductStore } from '@/features/product/memory-store'

function setup(options: { statuses?: number[]; now?: () => number } = {}) {
  const statuses = options.statuses ?? []
  const sent: { path: string; body: Record<string, unknown> }[] = []
  const transport: FeedbackTransport = {
    async send(path, body) {
      sent.push({ path, body: body as Record<string, unknown> })
      const next = statuses.length > 0 ? statuses.shift()! : 204
      return { status: next }
    },
  }
  let counter = 0
  const service = new FeedbackService({
    store: new MemoryProductStore(),
    transport,
    randomId: () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`,
    ...(options.now ? { now: options.now } : {}),
  })
  return { sent, service }
}

describe('ReadingFeedback', () => {
  it('挂载后读取草稿；点击三档即提交，成功后展开对应原因并一次提交', async () => {
    const h = setup()
    const wrapper = mount(ReadingFeedback, {
      props: { sessionId: 'session-a', service: h.service },
    })
    await flushPromises()
    expect(wrapper.get('[data-testid="reading-feedback"]').text()).toContain(COPY.product.feedback.prompt)
    expect(wrapper.find('[data-testid="feedback-reasons"]').exists()).toBe(false)

    await wrapper.get('[data-testid="feedback-rating-helpful"]').trigger('click')
    await flushPromises()
    expect(h.sent).toHaveLength(1)
    expect(h.sent[0]?.path).toBe('/api/v1/feedback')
    expect(h.sent[0]?.body).toMatchObject({ action: 'rate', rating: 'helpful', v: 1 })
    expect(h.sent[0]?.body).not.toHaveProperty('sessionId')
    expect(wrapper.get('[data-testid="feedback-thanks"]').text()).toBe(COPY.product.feedback.thanks)
    expect(wrapper.find('[data-testid="feedback-reasons"]').exists()).toBe(true)
    // 正向原因，不含负向标签
    expect(wrapper.find('[data-testid="feedback-reason-new_angle"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="feedback-reason-too_generic"]').exists()).toBe(false)

    await wrapper.get('[data-testid="feedback-reason-new_angle"]').trigger('change')
    await wrapper.get('[data-testid="feedback-reason-felt_understood"]').trigger('change')
    await wrapper.get('[data-testid="feedback-reason-other"]').trigger('change')
    // 第 4 个未选项禁用
    expect(wrapper.get<HTMLInputElement>('[data-testid="feedback-reason-clarified_thinking"]').element.disabled).toBe(true)
    await wrapper.get('[data-testid="feedback-reasons-submit"]').trigger('click')
    await flushPromises()
    expect(h.sent).toHaveLength(2)
    expect(h.sent[1]?.body.action).toBe('reasons')
    expect(h.sent[1]?.body.reasons).toEqual(['new_angle', 'felt_understood', 'other'])
    expect(h.sent[1]?.body.feedbackId).toBe(h.sent[0]?.body.feedbackId)
    expect(wrapper.find('[data-testid="feedback-reasons-thanks"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="feedback-reasons"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('基础评价失败保留原选择与同一随机凭据，只提供重试原选择', async () => {
    const h = setup({ statuses: [503, 204] })
    const wrapper = mount(ReadingFeedback, {
      props: { sessionId: 'session-b', service: h.service },
    })
    await flushPromises()
    await wrapper.get('[data-testid="feedback-rating-not_helpful"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="feedback-pending"]').text()).toContain(COPY.product.feedback.pending('没有帮助'))
    expect(wrapper.find('[data-testid="feedback-rating-helpful"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="feedback-retry"]').exists()).toBe(true)

    await wrapper.get('[data-testid="feedback-retry"]').trigger('click')
    await flushPromises()
    expect(h.sent).toHaveLength(2)
    expect(h.sent[0]?.body.feedbackId).toBe(h.sent[1]?.body.feedbackId)
    expect(h.sent[1]?.body).toMatchObject({ action: 'rate', rating: 'not_helpful' })
    expect(wrapper.find('[data-testid="feedback-thanks"]').exists()).toBe(true)
    // 负向原因
    expect(wrapper.find('[data-testid="feedback-reason-missed_question"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="feedback-reason-new_angle"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('原因提交失败保留勾选并提示重试；刷新恢复已确认评价', async () => {
    const h = setup({ statuses: [204, 500, 204] })
    const wrapper = mount(ReadingFeedback, {
      props: { sessionId: 'session-c', service: h.service },
    })
    await flushPromises()
    await wrapper.get('[data-testid="feedback-rating-partly_helpful"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="feedback-reason-too_generic"]').trigger('change')
    await wrapper.get('[data-testid="feedback-reasons-submit"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="feedback-reasons-error"]').text()).toBe(COPY.product.feedback.reasonsError)
    expect(wrapper.get<HTMLInputElement>('[data-testid="feedback-reason-too_generic"]').element.checked).toBe(true)

    await wrapper.get('[data-testid="feedback-reasons-submit"]').trigger('click')
    await flushPromises()
    expect(h.sent[2]?.body).toMatchObject({ action: 'reasons', reasons: ['too_generic'] })
    wrapper.unmount()

    // 同一局重新挂载：已确认评价不重复提交，原因已保存
    const again = mount(ReadingFeedback, {
      props: { sessionId: 'session-c', service: h.service },
    })
    await flushPromises()
    expect(again.find('[data-testid="feedback-thanks"]').exists()).toBe(true)
    expect(again.find('[data-testid="feedback-reasons-thanks"]').exists()).toBe(true)
    expect(again.find('[data-testid="feedback-reasons"]').exists()).toBe(false)
    again.unmount()
  })

  it('超过 24 小时后只保留感谢，不展示原因；切换牌局重新载入', async () => {
    const clock = { now: 1_800_000_000_000 }
    const h = setup({ now: () => clock.now })
    const wrapper = mount(ReadingFeedback, {
      props: { sessionId: 'session-old', service: h.service, now: () => clock.now },
    })
    await flushPromises()
    await wrapper.get('[data-testid="feedback-rating-helpful"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="feedback-reasons"]').exists()).toBe(true)
    clock.now += 24 * 60 * 60 * 1000 + 1
    await wrapper.get('[data-testid="feedback-reason-clarified_thinking"]').trigger('change')
    await wrapper.get('[data-testid="feedback-reasons-submit"]').trigger('click')
    await flushPromises()
    expect(h.sent).toHaveLength(1)
    expect(wrapper.find('[data-testid="feedback-reasons"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="feedback-thanks"]').exists()).toBe(true)

    await wrapper.setProps({ sessionId: 'session-new' })
    await flushPromises()
    expect(wrapper.find('[data-testid="feedback-thanks"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="feedback-rating-helpful"]').exists()).toBe(true)
    wrapper.unmount()
  })
})
