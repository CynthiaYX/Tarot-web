import { describe, expect, it } from 'vitest'
import { interpretSession } from './interpret-session'
import {
  TAROT_CONTENT_VERSION,
  TAROT_DISCLAIMER,
  TAROT_SCHEMA_VERSION,
} from '@/content/tarot'
import { TAROT_ENGINE_VERSION } from '@/domain/tarot'
import {
  createCompletedSession,
  createInterpretingSession,
} from '@/test/component/fixtures'

/**
 * 规则解牌的确定性（步骤 7 完成门槛第 5 条）：
 *
 * `interpreting` 阶段刷新恢复时，`bootstrapReadingStore` 会用同一个
 * `interpretSession` 重算一次，再与快照里的结果比较。因此「同一份输入
 * 两次解牌完全相等」不是巧合，而是恢复语义成立的前提。
 */
describe('interpretSession', () => {
  it('同一份输入重复解牌，结果深度相等', () => {
    const session = createInterpretingSession()

    const first = interpretSession(session)
    const second = interpretSession(session)

    expect(second).not.toBe(first)
    expect(second).toEqual(first)
  })

  it('completed 牌局重算后与快照里的结果完全一致', () => {
    const completed = createCompletedSession()
    const stored = completed.result

    expect(stored).not.toBeNull()
    expect(interpretSession(completed)).toEqual(stored)
  })

  it('逐牌文字解读完整，且版本元数据与免责声明逐字固定', () => {
    const result = interpretSession(createInterpretingSession())

    expect(result.source).toBe('rules')
    expect(result.cards).toHaveLength(3)
    for (const card of result.cards) {
      expect(card.interpretation.trim().length).toBeGreaterThan(0)
    }

    expect(result.disclaimer).toBe(TAROT_DISCLAIMER)
    expect(result.versionMetadata).toEqual({
      schemaVersion: TAROT_SCHEMA_VERSION,
      contentVersion: TAROT_CONTENT_VERSION,
      engineVersion: TAROT_ENGINE_VERSION,
    })
  })
})
