import { describe, expect, it } from 'vitest'
import { mountWebComponent } from '@/test/component/harness'
import ResultView from '@/views/ResultView.vue'
import type { ReadingSession } from '@/domain/tarot'

/**
 * 结果页骨架用例（步骤 4）：
 *
 *   - 没结果时不显示出口按钮（否则用户会点到一个空页面）；
 *   - 有结果时「重新开始」回 `/question`、「清除本次」回 `/`（步骤 7 的出口契约）。
 */
function session(phase: ReadingSession['phase']): ReadingSession {
  return {
    sessionId: 'session-result-1',
    schemaVersion: 'tarot-schema-v1',
    contentVersion: 'tarot-content-v0.1-draft',
    engineVersion: 'tarot-engine-v1',
    phase,
    question: { category: 'general', text: '这次探索想看清什么？' },
    spreadId: 'situation-obstacle-advice',
    deckOrder: [],
    cutIndex: null,
    drawnCards: [],
    revealedPositionIds: [],
    result: phase === 'completed' ? ({} as ReadingSession['result']) : null,
    createdAt: '2026-08-27T00:00:00.000Z',
    updatedAt: '2026-08-27T00:00:00.000Z',
  }
}

describe('ResultView', () => {
  it('有结果时显示问题与两个出口', async () => {
    const { wrapper } = await mountWebComponent(ResultView, {
      initialRoute: '/result',
      initialState: { reading: { session: session('completed'), recoveryStatus: 'restored' } },
    })

    expect(wrapper.get('[data-testid="result-question"]').text()).toBe('这次探索想看清什么？')
    expect(wrapper.find('[data-testid="result-restart"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="result-dismiss"]').exists()).toBe(true)
  })

  it('没有结果时不显示出口按钮', async () => {
    const { wrapper } = await mountWebComponent(ResultView, {
      initialRoute: '/result',
      initialState: { reading: { session: null, recoveryStatus: 'empty', recoveryMessage: null } },
    })

    expect(wrapper.find('[data-testid="result-restart"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="result-dismiss"]').exists()).toBe(false)
  })
})
