import { describe, expect, it } from 'vitest'
import {
  PAGE_TRANSITION_TIMING,
  resolvePageTransition,
} from './page-transition'

describe('page transition rules', () => {
  it('只为提问到抽牌、抽牌到结果两段正向流程衔接过渡', () => {
    expect(resolvePageTransition('question', 'reading')).toBe('reading')
    expect(resolvePageTransition('reading', 'result')).toBe('result')

    expect(resolvePageTransition(undefined, 'question')).toBeNull()
    expect(resolvePageTransition('home', 'question')).toBeNull()
    expect(resolvePageTransition('question', 'result')).toBeNull()
    expect(resolvePageTransition('reading', 'question')).toBeNull()
    expect(resolvePageTransition('result', 'reading')).toBeNull()
    expect(resolvePageTransition('home', 'reading')).toBeNull()
  })

  it('快加载的幕布只等待短淡化；关闭动画时不等待任何过渡时长', () => {
    expect(PAGE_TRANSITION_TIMING.full).toEqual({
      enter: 180,
      exit: 260,
      slowHintDelay: 400,
    })
    expect(PAGE_TRANSITION_TIMING.reduced.enter).toBeLessThan(
      PAGE_TRANSITION_TIMING.full.enter,
    )
    expect(PAGE_TRANSITION_TIMING.reduced.exit).toBeLessThan(
      PAGE_TRANSITION_TIMING.full.exit,
    )
    expect(PAGE_TRANSITION_TIMING.off).toEqual({
      enter: 0,
      exit: 0,
      slowHintDelay: 400,
    })
  })
})
