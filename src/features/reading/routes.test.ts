import { describe, expect, it } from 'vitest'
import type { ReadingSession } from '@/domain/tarot'
import { APP_ROUTE_PATHS } from '@/router/app-routes'
import { READING_ROUTES, guardResultRoute, guardSessionRoute, routeForContinue } from './routes'

function session(phase: ReadingSession['phase'], result: ReadingSession['result'] = null): ReadingSession {
  return {
    sessionId: 'session-test',
    schemaVersion: 'tarot-schema-v1',
    contentVersion: 'tarot-content-v0.1-draft',
    engineVersion: 'tarot-engine-v1',
    phase,
    question: { category: 'general', text: '一个安全的探索问题' },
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

describe('reading routes', () => {
  it('routes continue based on the current legal session phase', () => {
    expect(routeForContinue(null)).toBe(READING_ROUTES.question)
    expect(routeForContinue(session('question'))).toBe(READING_ROUTES.question)
    expect(routeForContinue(session('ready'))).toBe(READING_ROUTES.session)
    expect(routeForContinue(session('completed'))).toBe(READING_ROUTES.session)
  })

  it('routes completed sessions with a result to the result page', () => {
    expect(routeForContinue(session('completed', {} as ReadingSession['result']))).toBe(READING_ROUTES.result)
  })

  it('protects the session and result pages', () => {
    expect(guardSessionRoute(null).redirect).toBe(READING_ROUTES.home)
    expect(guardSessionRoute(session('question')).redirect).toBe(READING_ROUTES.question)
    expect(guardSessionRoute(session('ready')).allowed).toBe(true)
    expect(guardSessionRoute(session('completed')).redirect).toBe(READING_ROUTES.result)
    expect(guardSessionRoute(session('completed', {} as ReadingSession['result'])).redirect).toBe(READING_ROUTES.result)
    expect(guardResultRoute(session('ready')).allowed).toBe(false)
    expect(guardResultRoute(session('completed')).allowed).toBe(false)
    expect(guardResultRoute(session('completed', {} as ReadingSession['result'])).allowed).toBe(true)
  })

  it('keeps every stable non-question phase in the session placeholder', () => {
    const phases: readonly ReadingSession['phase'][] = [
      'ready',
      'shuffling',
      'cutting',
      'spreading',
      'selecting',
      'placed',
      'revealing',
      'interpreting',
    ]
    for (const phase of phases) {
      expect(guardSessionRoute(session(phase))).toEqual({
        allowed: true,
        redirect: null,
        message: null,
      })
    }
  })

  // 网页端把小程序页面路径换成了 SPA 路径，两处常量分开定义（features 不能依赖 router），
  // 这条用例是它们唯一的绑定：任一处被改动而另一处没跟上，这里立刻失败。
  it('keeps READING_ROUTES aligned with the router path constants', () => {
    expect(READING_ROUTES).toEqual({
      home: APP_ROUTE_PATHS.home,
      question: APP_ROUTE_PATHS.question,
      session: APP_ROUTE_PATHS.reading,
      result: APP_ROUTE_PATHS.result,
    })
  })
})
