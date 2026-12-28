import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import ReadingResultView from '@/components/reading/ReadingResultView.vue'
import { TAROT_DISCLAIMER } from '@/content/tarot'
import type { CardReading, ReadingResult } from '@/domain/tarot'
import type { CardAssetState } from '@/features/reading/view-runtime'

/**
 * 结果页展示组件用例（00 §8）：
 *
 *   - 八个区块按固定顺序渲染；
 *   - 空列表的第 4/5/6 块整块不渲染（连标题都不留）；
 *   - 牌面失败只降级图片，文字解读完整，重试事件带对牌 id；
 *   - 不再渲染免责声明、内容状态声明与版本号；
 *   - 两个出口各发一次事件。
 */
function card(overrides: Partial<CardReading> = {}): CardReading {
  return {
    positionId: 'situation',
    positionName: '现状',
    cardId: 'minor-wands-02',
    cardName: '权杖二',
    orientation: 'upright',
    keywords: ['选择', '远望'],
    interpretation: '你已经在权衡两个方向，真正的难点不是信息不足，而是取舍。',
    ...overrides,
  }
}

function createResult(overrides: Partial<ReadingResult> = {}): ReadingResult {
  return {
    source: 'rules',
    title: '先稳住，再选择',
    summary: '这组牌更像是在提醒你把节奏放慢，把选择放回自己的判断里。',
    cards: [
      card(),
      card({
        positionId: 'obstacle',
        positionName: '阻碍',
        cardId: 'major-08',
        cardName: '力量',
        orientation: 'reversed',
        keywords: ['耐心'],
        interpretation: '阻碍不在外部，而是你对自己的要求过高。',
      }),
      card({
        positionId: 'advice',
        positionName: '建议',
        cardId: 'minor-cups-01',
        cardName: '圣杯首牌',
        keywords: ['开启'],
        interpretation: '允许自己从最小的那一步开始。',
      }),
    ],
    synthesis: '现状在权衡，阻碍来自内心的紧绷，建议从小处开始，三者指向同一个方向。',
    actions: ['把两个选项各写三条可观察的事实。'],
    cautions: ['别用一次决定证明自己。'],
    progressSignal: '如果你能把问题说得更具体，说明这次尝试正在起作用。',
    reflectionQuestions: ['如果没有人评价，我会怎么选？'],
    disclaimer: TAROT_DISCLAIMER,
    versionMetadata: {
      schemaVersion: 'tarot-schema-v2',
      contentVersion: 'tarot-content-v0.4',
      engineVersion: 'tarot-engine-v3',
    },
    ...overrides,
  }
}

function failedAsset(cardId: string): CardAssetState {
  return {
    cardId,
    status: 'failed',
    source: 'error-placeholder',
    src: '/static/tarot/card-error.svg',
    failureReason: 'not-found',
    retryable: true,
  }
}

function firstCard(result: ReadingResult): CardReading {
  const [card] = result.cards
  if (!card) throw new Error('fixture result has no cards')
  return card
}

function mountResult(
  result: ReadingResult = createResult(),
  assets: Readonly<Record<string, CardAssetState>> = {},
) {
  return mount(ReadingResultView, { props: { result, assets } })
}

describe('ReadingResultView', () => {
  it('按固定顺序渲染八个区块', () => {
    const wrapper = mountResult()

    const blocks = wrapper
      .findAll('[data-block]')
      .map((element) => element.attributes('data-block'))

    expect(blocks).toEqual([
      'heading',
      'synthesis',
      'cards',
      'actions',
      'cautions',
      'progress',
      'reflection',
      'controls',
    ])
    expect(wrapper.get('.result-title').text()).toBe('先稳住，再选择')
    expect(wrapper.get('.result-summary').text()).toContain('把节奏放慢')
    expect(wrapper.text()).toContain('综合解读')
    expect(wrapper.text()).toContain('可以尝试')
    expect(wrapper.get('[data-block="progress"] .section-copy').text()).toBe(
      '如果你能把问题说得更具体，说明这次尝试正在起作用。',
    )
    expect(wrapper.findAll('[data-testid^="result-card-"]')).toHaveLength(3)
  })

  it('空列表时整块隐藏，不留下标题', () => {
    const wrapper = mountResult(
      createResult({ actions: [], cautions: [], reflectionQuestions: [] }),
    )

    expect(wrapper.find('[data-block="actions"]').exists()).toBe(false)
    expect(wrapper.find('[data-block="cautions"]').exists()).toBe(false)
    expect(wrapper.find('[data-block="reflection"]').exists()).toBe(false)

    const text = wrapper.text()
    expect(text).not.toContain('可以尝试')
    expect(text).not.toContain('不妨留意')
    expect(text).not.toContain('留给自己的问题')
  })

  it('保留旧的末栏综合解读模式，不重复展示综合解读或进展信号', () => {
    const wrapper = mount(ReadingResultView, {
      props: { result: createResult(), assets: {}, synthesisFirst: false },
    })

    expect(wrapper.findAll('[data-block="synthesis"]')).toHaveLength(1)
    expect(wrapper.findAll('[data-block="progress"]')).toHaveLength(1)
    expect(
      wrapper.findAll('[data-block]').map((element) => element.attributes('data-block')),
    ).toEqual([
      'heading', 'cards', 'synthesis', 'actions', 'cautions', 'progress', 'reflection', 'controls',
    ])
  })

  it('牌面失败时占位可重试，文字解读保持完整', async () => {
    const result = createResult()
    const situation = firstCard(result)
    const wrapper = mountResult(result, {
      [situation.cardId]: failedAsset(situation.cardId),
    })

    const cardElement = wrapper.get('[data-testid="result-card-situation"]')
    expect(cardElement.get('[data-testid="asset-status"]').text()).toBe('牌面暂不可用')
    expect(cardElement.find('[data-testid="asset-retry"]').exists()).toBe(true)
    expect(cardElement.get('.interpretation').text()).toBe(situation.interpretation)
    expect(wrapper.get('[data-block="synthesis"]').text()).toContain(
      '三者指向同一个方向',
    )

    await cardElement.get('[data-testid="asset-retry"]').trigger('click')
    expect(wrapper.emitted('assetRetry')).toEqual([[situation.cardId]])
  })

  it('资源状态缺失时回落到骨架占位而不是报错', () => {
    const wrapper = mountResult()

    const image = wrapper.get('[data-testid="result-card-situation"] [data-testid="asset-image"]')
    expect(image.attributes('src')).toBe('/static/tarot/card-skeleton.svg')
  })

  it('不渲染免责声明、内容状态声明与版本号', () => {
    const wrapper = mountResult()

    expect(wrapper.find('[data-block="disclaimer"]').exists()).toBe(false)
    expect(wrapper.find('[data-block="version"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="result-disclaimer"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="result-content-notice"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="result-version"]').exists()).toBe(false)
    expect(wrapper.findAll('.section-title').map((title) => title.text())).not.toContain('说明')
    expect(wrapper.text()).not.toContain(TAROT_DISCLAIMER)
    expect(wrapper.text()).not.toContain('tarot-content-v0.3')
  })

  it('「重新开始」「清除本次」各发一次事件', async () => {
    const wrapper = mountResult()

    await wrapper.get('[data-testid="result-restart"]').trigger('click')
    await wrapper.get('[data-testid="result-clear"]').trigger('click')

    expect(wrapper.emitted('restart')).toEqual([[]])
    expect(wrapper.emitted('clear')).toEqual([[]])
  })

  it('逆位牌带反转样式与逆位文案', () => {
    const wrapper = mountResult()

    const obstacle = wrapper.get('[data-testid="result-card-obstacle"]')
    expect(obstacle.find('.orientation-reversed').exists()).toBe(true)
    expect(obstacle.text()).toContain('逆位')
  })
})
