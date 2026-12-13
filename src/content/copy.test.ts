import { describe, expect, it } from 'vitest'
import { COPY, TAROT_DISCLAIMER } from './copy'
import { TAROT_DISCLAIMER as SOURCE_DISCLAIMER } from './tarot/metadata'

describe('用户可见固定文案', () => {
  it('集中维护业务文档 §11 的关键文案', () => {
    expect(COPY.common.appName).toBe('塔罗自我探索')
    expect(COPY.common.confirm).toBe('确定')
    expect(COPY.common.cancel).toBe('取消')
    expect(COPY.home.eyebrow).toBe('SELF-EXPLORATION')
    expect(COPY.home.start).toBe('开始一次新探索')
    expect(COPY.home.continue).toBe('继续上次')
    expect(COPY.home.viewResult).toBe('查看上次结果')
    expect(COPY.question.eyebrow).toBe('STEP 01 · QUESTION')
    expect(COPY.question.title).toBe('先把问题交还给自己')
    expect(COPY.question.submit).toBe('开始探索')
    expect(COPY.reading.eyebrow).toBe('STEP 02 · READING FLOW')
    expect(COPY.reading.empty).toBe('当前没有可以恢复的活动牌局。')
    expect(COPY.result.eyebrow).toBe('YOUR READING')
    expect(COPY.result.questionLabel).toBe('本次问题')
    expect(COPY.result.backHome).toBe('返回首页')
  })

  it('五个问题主题与顺序保持稳定', () => {
    expect(COPY.question.categories.map((item) => item.label)).toEqual([
      '关系',
      '事业',
      '成长',
      '选择',
      '综合',
    ])
    expect(COPY.question.categories.map((item) => item.value)).toEqual([
      'relationship',
      'career',
      'personal-growth',
      'decision',
      'general',
    ])
  })

  it('免责声明只有一个来源，不在 copy 模块里另写一份', () => {
    expect(TAROT_DISCLAIMER).toBe(SOURCE_DISCLAIMER)
    expect(TAROT_DISCLAIMER).toContain('不能替代医疗')
  })

  it('阶段标签覆盖全部阶段', () => {
    expect(Object.keys(COPY.phases)).toEqual([
      'question',
      'ready',
      'shuffling',
      'cutting',
      'spreading',
      'selecting',
      'placed',
      'revealing',
      'interpreting',
      'completed',
    ])
  })
})
