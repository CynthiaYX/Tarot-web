import { describe, expect, it } from 'vitest'
import { TAROT_CARD_DEFINITIONS, THREE_CARD_SPREAD, TAROT_CONTENT_VERSION, TAROT_SCHEMA_VERSION } from '@/content/tarot'
import { TAROT_ENGINE_VERSION } from '@/domain/tarot'
import { createSessionFromQuestion, createSessionId } from './session-factory'

describe('reading session factory', () => {
  it('accepts injected time and id dependencies and creates a ready session', () => {
    const session = createSessionFromQuestion(
      { category: 'career', text: '  我想整理工作方向。 ' },
      {
        now: () => '2026-08-27T08:00:00.000Z',
        createSessionId: () => 'session-fixed',
      },
    )

    expect(session.sessionId).toBe('session-fixed')
    expect(session.phase).toBe('ready')
    expect(session.question.text).toBe('我想整理工作方向。')
    expect(session.spreadId).toBe(THREE_CARD_SPREAD.id)
    expect(session.deckOrder).toEqual([])
    expect(session.drawnCards).toEqual([])
    expect(session.schemaVersion).toBe(TAROT_SCHEMA_VERSION)
    expect(session.contentVersion).toBe(TAROT_CONTENT_VERSION)
    expect(session.engineVersion).toBe(TAROT_ENGINE_VERSION)
    expect(session.createdAt).toBe('2026-08-27T08:00:00.000Z')
  })

  it('uses a complete 78-card source only when the domain starts the real flow', () => {
    expect(TAROT_CARD_DEFINITIONS).toHaveLength(78)
    const first = createSessionId(() => 1000)
    const second = createSessionId(() => 1000)
    expect(first).not.toBe(second)
    expect(first).toMatch(/^session-/)
  })
})

