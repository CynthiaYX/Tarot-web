import type { ReadingPhase, ReadingSession } from '@/domain/tarot'
import { COPY } from '@/content/copy'

// 网页端路径。与 src/router/app-routes.ts 的 APP_ROUTE_PATHS 必须逐字一致，
// routes.test.ts 有一条用例专门盯住这一点，改一处必须同时改另一处。
// 不直接 import APP_ROUTE_PATHS：features 不允许反向依赖 router。
export const READING_ROUTES = {
  home: '/',
  question: '/question',
  session: '/reading',
  result: '/result',
} as const

export type ReadingRoute = (typeof READING_ROUTES)[keyof typeof READING_ROUTES]

export interface RouteGuardDecision {
  readonly allowed: boolean
  readonly redirect: ReadingRoute | null
  readonly message: string | null
}

export const READING_PHASE_LABELS: Readonly<Record<ReadingPhase, string>> = {
  ...COPY.phases,
}

export function routeForContinue(session: ReadingSession | null): ReadingRoute {
  if (!session || session.phase === 'question') return READING_ROUTES.question
  if (session.phase === 'completed' && session.result !== null) {
    return READING_ROUTES.result
  }
  return READING_ROUTES.session
}

export function guardSessionRoute(
  session: ReadingSession | null,
): RouteGuardDecision {
  if (!session) {
    return {
      allowed: false,
      redirect: READING_ROUTES.home,
      message: COPY.errors.noActiveSession,
    }
  }

  if (session.phase === 'question') {
    return {
      allowed: false,
      redirect: READING_ROUTES.question,
      message: null,
    }
  }

  if (session.phase === 'completed') {
    return {
      allowed: false,
      redirect: READING_ROUTES.result,
      message: null,
    }
  }

  return { allowed: true, redirect: null, message: null }
}

export function guardResultRoute(
  session: ReadingSession | null,
): RouteGuardDecision {
  if (session?.phase === 'completed' && session.result !== null) {
    return { allowed: true, redirect: null, message: null }
  }

  return {
    allowed: false,
    redirect: READING_ROUTES.home,
    message: COPY.errors.resultGuard,
  }
}
