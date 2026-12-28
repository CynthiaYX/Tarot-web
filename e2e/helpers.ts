import { expect, type Page } from '@playwright/test'
import { ACTIVE_SESSION_STORAGE_KEY } from '../src/adapters/storage/active-session'
import type { ReadingSession } from '../src/domain/tarot'

export const READING_POSITIONS = ['situation', 'obstacle', 'advice'] as const

export type ReadingPositionId = (typeof READING_POSITIONS)[number]

/** 在页面脚本执行前写入活动牌局快照，用于直链守卫与恢复用例。 */
export async function seedSession(page: Page, session: ReadingSession): Promise<void> {
  await page.addInitScript(
    ({ key, value }: { key: string; value: string }) => {
      window.localStorage.setItem(key, value)
    },
    { key: ACTIVE_SESSION_STORAGE_KEY, value: JSON.stringify(session) },
  )
}

export async function readStoredSession(page: Page): Promise<ReadingSession | null> {
  return page.evaluate((key) => {
    const value = window.localStorage.getItem(key)
    return value ? (JSON.parse(value) as ReadingSession) : null
  }, ACTIVE_SESSION_STORAGE_KEY)
}

export async function expectLocalFacts(page: Page): Promise<void> {
  const facts = page.getByTestId('reading-facts')
  await expect(facts).toBeVisible()
  await expect(page.getByTestId('reading-result')).toHaveCount(0)
  await expect(facts.locator('.fact-card')).toHaveCount(3)
  for (const position of READING_POSITIONS) {
    const card = facts.getByTestId(`result-card-${position}`)
    await expect(card).toBeVisible()
    await expect(card.locator('.fact-meaning')).toHaveText(/：\s*\S+/)
  }
  const stored = await readStoredSession(page)
  expect(stored?.phase).toBe('completed')
  expect(stored?.result).toBeNull()
  expect(stored?.question).toEqual({ text: stored?.question.text })
  await expect(facts.getByTestId('result-question')).toHaveText(stored!.question.text)
}

export async function waitForReadingPhase(page: Page, label: string): Promise<void> {
  await expect(page.getByTestId('reading-phase')).toContainText(label, { timeout: 10_000 })
}

/**
 * 选一张牌并等待落位真正提交。
 *
 * `CARD_SELECTED` 只进入 pending，不写快照；pending 期间再点下一张会被流程以
 * `BUSY` 静默拒绝。因此这里以 localStorage 的 `drawnCards` 数量为准，再确认
 * 槽位的 pending 样式已消失。
 */
export async function selectDeckCard(
  page: Page,
  deckIndex: number,
  positionId: ReadingPositionId,
  expectedSelectedCount: number,
): Promise<void> {
  await page.getByTestId(`deck-card-${deckIndex}`).click()
  await expect
    .poll(async () => (await readStoredSession(page))?.drawnCards.length ?? 0, {
      timeout: 10_000,
    })
    .toBe(expectedSelectedCount)
  await expect(
    page.getByTestId(`slot-${positionId}`).locator('.flip-card.pending'),
  ).toHaveCount(0)
}

/** 翻前两张牌；最后一张会直接完成解牌并跳转结果页，不适用本助手。 */
export async function revealSlot(page: Page, positionId: ReadingPositionId): Promise<void> {
  const slot = page.getByTestId(`slot-${positionId}`)
  await slot.click()
  await expect(slot).toHaveClass(/is-revealed/, { timeout: 10_000 })
}

export async function expectToast(page: Page, text: string): Promise<void> {
  await expect(page.getByTestId('app-toast')).toContainText(text, { timeout: 5_000 })
}
