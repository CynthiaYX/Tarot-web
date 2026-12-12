import type { ReadingResult, ReadingSession } from '@/domain/tarot'
import { THREE_CARD_SPREAD } from '@/content/tarot'
import { RuleInterpretationProvider } from './rule-interpretation'

const ruleProvider = new RuleInterpretationProvider()

export function interpretSession(session: ReadingSession): ReadingResult {
  return ruleProvider.interpret({
    question: session.question,
    spread: THREE_CARD_SPREAD,
    drawnCards: session.drawnCards,
  })
}

