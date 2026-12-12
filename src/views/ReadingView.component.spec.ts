import { describe, expect, it } from 'vitest'
import { mountWebComponent } from '@/test/component/harness'
import ReadingView from '@/views/ReadingView.vue'
import type { ReadingSession } from '@/domain/tarot'

/**
 * 牌局页骨架用例（步骤 4）：直链进来时能显示当前阶段文案。
 * 翻牌流程与动效属于步骤 6。
 */
function session(phase: ReadingSession['phase']): ReadingSession {
  return {
    sessionId: 'session-reading-1',
    schemaVersion: 'tarot-schema-v1',
    contentVersion: 'tarot-content-v0.1-draft',
    engineVersion: 'tarot-engine-v1',
    phase,
    question: { category: 'general', text: '我该先处理哪件事？' },
    spreadId: 'situation-obstacle-advice',
    deckOrder: [],
    cutIndex: null,
    drawnCards: [],
    revealedPositionIds: [],
    result: null,
    createdAt: '2026-08-27T00:00:00.000Z',
    updatedAt: '2026-08-27T00:00:00.000Z',
  }
}

describe('ReadingView', () => {
  it('显示当前阶段的中文标签', async () => {
    const { wrapper } = await mountWebComponent(ReadingView, {
      initialRoute: '/reading',
      initialState: { reading: { session: session('revealing'), recoveryStatus: 'restored' } },
    })

    expect(wrapper.get('[data-testid="reading-phase"]').text()).toBe('翻牌中')
  })

  it('没有牌局时不渲染阶段行', async () => {
    const { wrapper } = await mountWebComponent(ReadingView, {
      initialRoute: '/reading',
      initialState: { reading: { session: null, recoveryStatus: 'empty', recoveryMessage: null } },
    })

    expect(wrapper.find('[data-testid="reading-phase"]').exists()).toBe(false)
  })
})
