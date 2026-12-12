import { describe, expect, it } from 'vitest'
import { mountWebComponent } from '@/test/component/harness'
import QuestionView from '@/views/QuestionView.vue'

/**
 * 提问页骨架用例（步骤 4）：只验证「直链能进 + 恢复提示能显示」。
 * 表单行为属于步骤 5，这里不碰。
 */
describe('QuestionView', () => {
  it('渲染标题与引导语，不带恢复提示', async () => {
    const { wrapper } = await mountWebComponent(QuestionView, {
      initialRoute: '/question',
      initialState: { reading: { recoveryStatus: 'empty', recoveryMessage: null } },
    })

    expect(wrapper.get('.question-view__title').text()).toBe('提问')
    expect(wrapper.text()).toContain('问题越具体')
    expect(wrapper.find('[data-testid="recovery-notice"]').exists()).toBe(false)
  })

  it('存储异常时把恢复提示显示出来', async () => {
    const { wrapper } = await mountWebComponent(QuestionView, {
      initialRoute: '/question',
      initialState: {
        reading: {
          recoveryStatus: 'storage-failed',
          recoveryMessage: '本地存储暂时不可用，请稍后重试。',
        },
      },
    })

    expect(wrapper.get('[data-testid="recovery-notice"]').text()).toContain('本地存储暂时不可用')
  })
})
