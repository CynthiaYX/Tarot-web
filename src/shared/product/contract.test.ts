import { describe, expect, it } from 'vitest'
import {
  ANALYTICS_EVENTS_MAX,
  FEEDBACK_PROMPT_VERSIONS,
  beijingDay,
  dayBefore,
  dayDifference,
  feedbackPromptVersion,
  isValidDay,
  normalizeReasons,
  reasonsForRating,
  validateAnalyticsBatch,
  validateFeedbackRequest,
} from './contract'

let counter = 0
function id(): string {
  counter += 1
  return `00000000-0000-4000-8000-${counter.toString(16).padStart(12, '0')}`
}

describe('产品统计共享契约', () => {
  it('接受三种结构的事件并严格拒绝额外字段', () => {
    const ok = validateAnalyticsBatch({
      v: 1,
      events: [
        { eventId: id(), name: 'visit_started', day: '2026-12-28' },
        {
          eventId: id(),
          name: 'reading_completed',
          day: '2026-12-28',
          attributionDay: '2026-12-27',
        },
        { eventId: id(), name: 'first_return_visit', day: '2026-12-01', offset: 27 },
      ],
    })
    expect(ok.ok).toBe(true)

    const withExtra = validateAnalyticsBatch({
      v: 1,
      events: [
        { eventId: id(), name: 'visit_started', day: '2026-12-28', question: '隐私问题' },
      ],
    })
    expect(withExtra.ok).toBe(false)

    const sessionMissingAttribution = validateAnalyticsBatch({
      v: 1,
      events: [{ eventId: id(), name: 'reading_completed', day: '2026-12-28' }],
    })
    expect(sessionMissingAttribution.ok).toBe(false)

    const attributionLater = validateAnalyticsBatch({
      v: 1,
      events: [
        {
          eventId: id(),
          name: 'reading_completed',
          day: '2026-12-27',
          attributionDay: '2026-12-28',
        },
      ],
    })
    expect(attributionLater.ok).toBe(false)

    const plainWithOffset = validateAnalyticsBatch({
      v: 1,
      events: [{ eventId: id(), name: 'visit_started', day: '2026-12-28', offset: 1 }],
    })
    expect(plainWithOffset.ok).toBe(false)
  })

  it('拒绝非法日期、非 v4 凭据、重复凭据与超量批次', () => {
    const events = [
      { eventId: id(), name: 'visit_started', day: '2026-12-28' },
      { eventId: id(), name: 'visit_started', day: '2026-12-28' },
    ]
    expect(
      validateAnalyticsBatch({
        v: 1,
        events: [{ eventId: id(), name: 'visit_started', day: '2026-02-30' }],
      }).ok,
    ).toBe(false)
    expect(
      validateAnalyticsBatch({
        v: 1,
        events: [{ eventId: 'not-a-uuid', name: 'visit_started', day: '2026-12-28' }],
      }).ok,
    ).toBe(false)
    expect(
      validateAnalyticsBatch({
        v: 1,
        events: [
          { eventId: id(), name: 'visit_started', day: '2026-12-28' },
          { eventId: id(), name: 'visit_started', day: '2026-12-28' },
        ],
      }).ok,
    ).toBe(true)
    const duplicate = events[0]!
    expect(
      validateAnalyticsBatch({
        v: 1,
        events: [duplicate, duplicate],
      }).ok,
    ).toBe(false)
    expect(validateAnalyticsBatch({ v: 1, events: [] }).ok).toBe(false)
    expect(
      validateAnalyticsBatch({
        v: 1,
        events: Array.from({ length: ANALYTICS_EVENTS_MAX + 1 }, () => ({
          eventId: id(),
          name: 'visit_started',
          day: '2026-12-28',
        })),
      }).ok,
    ).toBe(false)
    expect(validateAnalyticsBatch({ v: 2, events }).ok).toBe(false)
    expect(
      validateAnalyticsBatch({
        v: 1,
        events: [{ eventId: id(), name: 'question_text', day: '2026-12-28' }],
      }).ok,
    ).toBe(false)
    expect(
      validateAnalyticsBatch({
        v: 1,
        events: [{ eventId: id(), name: 'first_return_visit', day: '2026-12-01', offset: 0 }],
      }).ok,
    ).toBe(false)
    expect(
      validateAnalyticsBatch({
        v: 1,
        events: [{ eventId: id(), name: 'first_return_visit', day: '2026-12-01', offset: 31 }],
      }).ok,
    ).toBe(false)
  })

  it('北京自然日以 UTC 16:00 为界', () => {
    expect(beijingDay(new Date('2026-12-27T15:59:59.999Z'))).toBe('2026-12-27')
    expect(beijingDay(new Date('2026-12-27T16:00:00.000Z'))).toBe('2026-12-28')
    expect(isValidDay('2026-12-28')).toBe(true)
    expect(isValidDay('2026-13-01')).toBe(false)
    expect(dayDifference('2026-12-01', '2026-12-28')).toBe(27)
    expect(dayBefore('2026-12-28', 89)).toBe('2026-09-30')
  })
})

describe('站内反馈共享契约', () => {
  it('基础评价只接受固定评分与提示词版本', () => {
    const ok = validateFeedbackRequest({
      v: 1,
      action: 'rate',
      feedbackId: id(),
      rating: 'helpful',
      promptVersion: FEEDBACK_PROMPT_VERSIONS[0],
    })
    expect(ok.ok).toBe(true)
    expect(
      validateFeedbackRequest({
        v: 1,
        action: 'rate',
        feedbackId: id(),
        rating: 'helpful',
        promptVersion: 'reading-zh-v4',
      }).ok,
    ).toBe(false)
    expect(
      validateFeedbackRequest({
        v: 1,
        action: 'rate',
        feedbackId: id(),
        rating: 'great',
        promptVersion: FEEDBACK_PROMPT_VERSIONS[0],
      }).ok,
    ).toBe(false)
    expect(
      validateFeedbackRequest({
        v: 1,
        action: 'rate',
        feedbackId: id(),
        rating: 'helpful',
        promptVersion: FEEDBACK_PROMPT_VERSIONS[0],
        text: '自由文本',
      }).ok,
    ).toBe(false)
    expect(feedbackPromptVersion('reading-zh-v5')).toBe('reading-zh-v5')
    expect(feedbackPromptVersion('other')).toBeNull()
  })

  it('原因只接受 1..3 个去重标签并归一化顺序', () => {
    const ok = validateFeedbackRequest({
      v: 1,
      action: 'reasons',
      feedbackId: id(),
      reasons: ['felt_understood', 'new_angle'],
    })
    expect(ok.ok).toBe(true)
    if (ok.ok && ok.request.action === 'reasons') {
      expect(ok.request.reasons).toEqual(['new_angle', 'felt_understood'])
    }
    expect(
      validateFeedbackRequest({
        v: 1,
        action: 'reasons',
        feedbackId: id(),
        reasons: ['new_angle', 'new_angle'],
      }).ok,
    ).toBe(false)
    expect(
      validateFeedbackRequest({
        v: 1,
        action: 'reasons',
        feedbackId: id(),
        reasons: ['new_angle', 'clarified_thinking', 'found_omissions', 'other'],
      }).ok,
    ).toBe(false)
    expect(
      validateFeedbackRequest({
        v: 1,
        action: 'reasons',
        feedbackId: id(),
        reasons: [],
      }).ok,
    ).toBe(false)
    expect(
      validateFeedbackRequest({
        v: 1,
        action: 'reasons',
        feedbackId: id(),
        reasons: ['missed_question'],
      }).ok,
    ).toBe(true)
    expect(reasonsForRating('helpful')).toContain('new_angle')
    expect(reasonsForRating('not_helpful')).toContain('missed_question')
    expect(normalizeReasons(['other'])).toEqual(['other'])
  })
})
