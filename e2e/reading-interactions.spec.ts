import { expect, test, type Locator, type Page } from '@playwright/test'
import { ACTIVE_SESSION_STORAGE_KEY } from '../src/adapters/storage/active-session'
import type { ReadingSession } from '../src/domain/tarot'
import {
  createCuttingSession,
  createReadySession,
  createSelectingSession,
} from '../src/test/component/fixtures'
import {
  READING_POSITIONS,
  readStoredSession,
  revealSlot,
  seedSession,
  selectDeckCard,
  waitForReadingPhase,
  type ReadingPositionId,
} from './helpers'

/**
 * Reading 牌桌改版端到端契约。
 *
 * 覆盖：切牌（点按/横拖预览、松手不提交、确认旋转、键盘与无障碍读屏、Escape/pointercancel
 * 取消恢复、写入失败重试）、多排牌带（78 张全见、无分页、悬停/聚焦抬牌、键盘选牌与跳过
 * 已选、上下跨行）、落位（pending 飞入锁定、原位暗槽、焦点交接、第三张后放大牌位并收起
 * 牌带、翻牌到结果页）、触控布局（390/320，目标 ≥44px、仅纵向滚动、轻点抽牌）、
 * 桌面布局矩阵（1920/1024）与 prefers-reduced-motion。
 *
 * 说明：“关闭动画”(mode-off) 只在 DEV 构建中通过 VITE_TAROT_ANIMATION_MODE 可选；
 * preview 生产构建没有本地开关，其行为由组件测试覆盖，这里只覆盖 reduced 模式。
 */

const DECK_TOTAL = 78
const DEFAULT_CUT = 39
const READING_URL = '/reading'

function deckCard(page: Page, deckIndex: number): Locator {
  return page.getByTestId(`deck-card-${deckIndex}`)
}

function deckItem(page: Page, deckIndex: number): Locator {
  return page.locator(`.deck-item[data-deck-index="${deckIndex}"]`)
}

async function openReading(
  page: Page,
  session: ReadingSession,
  phaseLabel: string,
  reducedMotion = false,
): Promise<void> {
  if (reducedMotion) await page.emulateMedia({ reducedMotion: 'reduce' })
  await seedSession(page, session)
  await page.goto(READING_URL)
  await expect(page.getByTestId('tarot-deck')).toBeVisible()
  await waitForReadingPhase(page, phaseLabel)
}

interface CutPreviewState {
  readonly now: number
  readonly valueText: string | null
  readonly before: string
  readonly after: string
  readonly phase: string | null
}

async function readCutPreview(page: Page): Promise<CutPreviewState> {
  const arena = page.getByTestId('cut-arena')
  const [now, valueText, before, after, session] = await Promise.all([
    arena.getAttribute('aria-valuenow'),
    arena.getAttribute('aria-valuetext'),
    page.getByTestId('cut-before-count').innerText(),
    page.getByTestId('cut-after-count').innerText(),
    readStoredSession(page),
  ])
  return {
    now: Number(now),
    valueText,
    before: before.trim(),
    after: after.trim(),
    phase: session?.phase ?? null,
  }
}

/** 滑杆的 aria-valuenow / aria-valuetext 与两段计数文案必须同步，且未提交时存储仍为 cutting。 */
async function expectCutPreview(page: Page, expected: number): Promise<void> {
  const afterCount = DECK_TOTAL - expected
  await expect
    .poll(() => readCutPreview(page), { timeout: 5_000 })
    .toEqual({
      now: expected,
      valueText: `切点前 ${expected} 张，切点后 ${afterCount} 张`,
      before: `前 ${expected} 张`,
      after: `后 ${afterCount} 张`,
      phase: 'cutting',
    })
}

/** 从 computed transform 的 matrix(a, b, c, d, e, f) 提取缩放：hypot(a, b) 消去旋转影响。 */
async function deckCardScale(cardButton: Locator): Promise<number> {
  return cardButton.locator('.deck-card').evaluate((node) => {
    const raw = getComputedStyle(node).transform
    if (!raw || raw === 'none') return 1
    const values = raw
      .slice(raw.indexOf('(') + 1, -1)
      .split(',')
      .map(Number)
    return Math.hypot(values[0] ?? 1, values[1] ?? 0)
  })
}

interface DeckLayoutReport {
  readonly columns: number
  readonly rows: number
  readonly scrollWidth: number
  readonly clientWidth: number
  readonly scrollHeight: number
  readonly clientHeight: number
  readonly scrollTop: number
  readonly itemCount: number
  readonly outside: readonly string[]
  readonly minBoxWidth: number
  readonly minBoxHeight: number
}

/**
 * 在浏览器里一次性量取牌带：列/行、滚动尺寸、每张牌按钮（.deck-item）的尺寸以及
 * 是否全部落在 `.deck-scroll` 的可视矩形内（允许 2px 亚像素/描边误差）。
 */
async function readDeckLayoutReport(page: Page): Promise<DeckLayoutReport> {
  return page.getByTestId('deck-scroll').evaluate((scroll) => {
    const viewport = scroll.getBoundingClientRect()
    const items = Array.from(scroll.querySelectorAll<HTMLElement>('.deck-item'))
    const outside: string[] = []
    let minBoxWidth = Number.POSITIVE_INFINITY
    let minBoxHeight = Number.POSITIVE_INFINITY
    const tolerance = 2
    for (const item of items) {
      const box = item.getBoundingClientRect()
      minBoxWidth = Math.min(minBoxWidth, box.width)
      minBoxHeight = Math.min(minBoxHeight, box.height)
      if (
        box.left < viewport.left - tolerance ||
        box.right > viewport.right + tolerance ||
        box.top < viewport.top - tolerance ||
        box.bottom > viewport.bottom + tolerance
      ) {
        outside.push(item.dataset.deckIndex ?? 'unknown')
      }
    }
    return {
      columns: Number(scroll.getAttribute('data-columns')),
      rows: Number(scroll.getAttribute('data-rows')),
      scrollWidth: scroll.scrollWidth,
      clientWidth: scroll.clientWidth,
      scrollHeight: scroll.scrollHeight,
      clientHeight: scroll.clientHeight,
      scrollTop: scroll.scrollTop,
      itemCount: items.length,
      outside,
      minBoxWidth,
      minBoxHeight,
    }
  })
}

async function horizontalOverflowPx(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
}

async function slotWidths(page: Page): Promise<number[]> {
  return page.locator('.spread-slot').evaluateAll((nodes) =>
    nodes.map((node) => node.getBoundingClientRect().width),
  )
}

async function expectSlotsFitViewport(page: Page, minWidth: number): Promise<void> {
  const viewport = page.viewportSize()
  if (!viewport) throw new Error('该用例需要显式 viewport')
  const boxes = await page.locator('.spread-slot').evaluateAll((nodes) =>
    nodes.map((node) => {
      const rect = node.getBoundingClientRect()
      return { left: rect.left, right: rect.right, width: rect.width }
    }),
  )
  expect(boxes).toHaveLength(3)
  for (const box of boxes) {
    expect(box.width).toBeGreaterThanOrEqual(minWidth)
    expect(box.left).toBeGreaterThanOrEqual(-1)
    expect(box.right).toBeLessThanOrEqual(viewport.width + 1)
  }
}

interface PendingFlightSnapshot {
  readonly animationName: string
  readonly animationDuration: string
  readonly hasFlightVector: boolean
  readonly rootIsSelecting: boolean
  readonly ariaBusy: string | null
  readonly lockedCount: number
  readonly lockedDisabled: boolean
  readonly lockedAriaLabel: string
  readonly lockedTagText: string
  readonly otherDisabledCount: number
  readonly otherTotal: number
  readonly visualStatus: string
  readonly drawnCountInStorage: number
}

/**
 * pending 只持续一个落位动画（全动效 520ms / 减少动态 120ms），逐条 locator 断言容易在
 * 慢机上错过窗口。这里在动作前挂一个 MutationObserver，在 `.flip-card.pending` 出现的
 * 那一帧原子地记录锁定、读屏与存储事实，随后再慢慢等待落位提交。
 */
async function watchPendingFlight(page: Page, positionId: ReadingPositionId): Promise<void> {
  await page.evaluate(
    ({ positionId: id, key }) => {
      const state = window as Window & { __pendingFlightSnapshot?: PendingFlightSnapshot }
      state.__pendingFlightSnapshot = undefined
      const slot = document.querySelector(`[data-testid="slot-${id}"]`)
      if (!slot) throw new Error(`slot-${id} 尚未渲染`)
      const observer = new MutationObserver(() => {
        if (state.__pendingFlightSnapshot) return
        const pending = slot.querySelector<HTMLElement>('.flip-card.pending')
        if (!pending) return
        const root = document.querySelector<HTMLElement>('[data-testid="tarot-deck"]')
        const scroll = document.querySelector<HTMLElement>('[data-testid="deck-scroll"]')
        const locked = document.querySelector<HTMLButtonElement>('.deck-item.locked')
        const items = Array.from(document.querySelectorAll<HTMLButtonElement>('.deck-item'))
        const selectable = items.filter((item) => !item.classList.contains('locked'))
        const computed = getComputedStyle(pending)
        let drawnCount = -1
        const raw = localStorage.getItem(key)
        if (raw) {
          const parsed: unknown = JSON.parse(raw)
          if (
            parsed &&
            typeof parsed === 'object' &&
            'drawnCards' in parsed &&
            Array.isArray(parsed.drawnCards)
          ) {
            drawnCount = parsed.drawnCards.length
          }
        }
        state.__pendingFlightSnapshot = {
          animationName: computed.animationName,
          animationDuration: computed.animationDuration,
          hasFlightVector: pending.style.getPropertyValue('--flight-x') !== '',
          rootIsSelecting: root?.classList.contains('is-selecting') ?? false,
          ariaBusy: scroll?.getAttribute('aria-busy') ?? null,
          lockedCount: document.querySelectorAll('.deck-item.locked').length,
          lockedDisabled: locked?.disabled ?? false,
          lockedAriaLabel: locked?.getAttribute('aria-label') ?? '',
          lockedTagText: locked?.querySelector('.deck-lock')?.textContent?.trim() ?? '',
          otherDisabledCount: selectable.filter((item) => item.disabled).length,
          otherTotal: selectable.length,
          visualStatus: document.querySelector('.deck-visual-status')?.textContent?.trim() ?? '',
          drawnCountInStorage: drawnCount,
        }
        observer.disconnect()
      })
      observer.observe(slot, { subtree: true, attributes: true, attributeFilter: ['class'] })
    },
    { positionId, key: ACTIVE_SESSION_STORAGE_KEY },
  )
}

async function readPendingFlightSnapshot(page: Page): Promise<PendingFlightSnapshot | null> {
  return page.evaluate(() => {
    const state = window as Window & { __pendingFlightSnapshot?: PendingFlightSnapshot }
    return state.__pendingFlightSnapshot ?? null
  })
}

async function waitForPendingFlightSnapshot(page: Page): Promise<PendingFlightSnapshot> {
  await expect
    .poll(async () => (await readPendingFlightSnapshot(page)) !== null, { timeout: 3_000 })
    .toBe(true)
  const snapshot = await readPendingFlightSnapshot(page)
  if (!snapshot) throw new Error('pending 飞入快照未生成')
  return snapshot
}

/* -------------------------------------------------------------------------- */
/* 切牌                                                                        */
/* -------------------------------------------------------------------------- */

test.describe('切牌：实时预览、确认提交与取消', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('点按与横拖实时更新切点，松手不提交；确认后旋转真实牌序', async ({ page }) => {
    const cuttingSession = createCuttingSession()
    const originalDeckOrder = [...cuttingSession.deckOrder]
    await openReading(page, cuttingSession, '切牌中')

    const arena = page.getByTestId('cut-arena')
    const stage = page.getByTestId('cut-stage')
    const confirm = page.getByTestId('cut-confirm')

    // 无障碍读屏契约：唯一 slider、可聚焦、范围 1..77、默认 39
    await expect(page.getByRole('slider', { name: '选择切牌位置' })).toHaveCount(1)
    await expect(arena).toHaveAttribute('tabindex', '0')
    await expect(arena).toHaveAttribute('aria-valuemin', '1')
    await expect(arena).toHaveAttribute('aria-valuemax', '77')
    await expect(arena).toHaveAttribute('aria-valuenow', String(DEFAULT_CUT))
    await expect(arena).toHaveAttribute('aria-valuetext', '切点前 39 张，切点后 39 张')
    await expectCutPreview(page, DEFAULT_CUT)
    await expect(confirm).toBeEnabled()
    await expect(confirm).toHaveText('确认切牌')

    const box = await arena.boundingBox()
    if (!box) throw new Error('cut-arena 不可见')
    const y = box.y + box.height / 2

    // 点按左侧边缘：按比例换算预览值，实时同步计数文案与读屏文本
    await page.mouse.click(box.x + box.width * 0.02, y)
    await expect.poll(async () => (await readCutPreview(page)).now).toBeLessThanOrEqual(4)
    const tapped = await readCutPreview(page)
    expect(tapped.now).toBeGreaterThanOrEqual(1)
    await expectCutPreview(page, tapped.now)
    const storedAfterTap = await readStoredSession(page)
    expect(storedAfterTap?.phase).toBe('cutting')
    expect(storedAfterTap?.cutIndex).toBeNull()
    expect(storedAfterTap?.deckOrder).toEqual(originalDeckOrder)

    // 横向拖动：按下只进入待定态；越过分界阈值后才跟随指针实时刷新，未松手不写存储。
    await page.mouse.move(box.x + box.width * 0.3, y)
    await page.mouse.down()
    await expect(stage).not.toHaveClass(/is-dragging/)
    const pressState = await readCutPreview(page)
    expect(pressState.now).toBe(tapped.now)
    await page.mouse.move(box.x + box.width * 0.34, y, { steps: 2 })
    await expect(stage).toHaveClass(/is-dragging/)
    await expect
      .poll(async () => (await readCutPreview(page)).now)
      .toBeGreaterThanOrEqual(pressState.now + 8)
    const dragStartState = await readCutPreview(page)
    expect(dragStartState.now).toBeLessThanOrEqual(32)
    await expectCutPreview(page, dragStartState.now)

    await page.mouse.move(box.x + box.width * 0.6, y, { steps: 4 })
    await expect
      .poll(async () => (await readCutPreview(page)).now)
      .toBeGreaterThanOrEqual(dragStartState.now + 15)
    const midDragState = await readCutPreview(page)
    await expectCutPreview(page, midDragState.now)

    await page.mouse.move(box.x + box.width * 0.86, y, { steps: 4 })
    await expect.poll(async () => (await readCutPreview(page)).now).toBeGreaterThanOrEqual(60)
    const releaseState = await readCutPreview(page)
    expect(releaseState.now).toBeLessThanOrEqual(77)
    await expectCutPreview(page, releaseState.now)
    expect((await readStoredSession(page))?.cutIndex).toBeNull()

    // 松手（pointerup）不提交：仍停留在 cutting，预览保持松手时的值，牌序未旋转
    await page.mouse.up()
    await expect(stage).not.toHaveClass(/is-dragging/)
    await expectCutPreview(page, releaseState.now)
    const storedAfterRelease = await readStoredSession(page)
    expect(storedAfterRelease?.phase).toBe('cutting')
    expect(storedAfterRelease?.cutIndex).toBeNull()
    expect(storedAfterRelease?.deckOrder).toEqual(originalDeckOrder)
    await expect(confirm).toBeEnabled()

    // 确认：铺牌 → 选牌；存储 cutIndex 等于预览值，牌序为真实旋转。
    // 全动效下先锁定并收拢两叠牌 240ms，再提交切点并进入 spreading。
    const confirmedCut = releaseState.now
    await confirm.click()
    await waitForReadingPhase(page, '铺牌中')
    await expect(stage).toHaveCount(0)
    await waitForReadingPhase(page, '选牌中')
    await expect(page.getByTestId('deck-scroll')).toBeVisible()

    const stored = await readStoredSession(page)
    expect(stored?.phase).toBe('selecting')
    expect(stored?.cutIndex).toBe(confirmedCut)
    expect(stored?.deckOrder).toEqual([
      ...originalDeckOrder.slice(confirmedCut),
      ...originalDeckOrder.slice(0, confirmedCut),
    ])
    expect(stored?.deckOrder).not.toEqual(originalDeckOrder)
    expect(stored?.drawnCards).toEqual([])
  })

  test('滑杆键盘边界与读屏文本同步；Escape 与 pointercancel 取消拖动并恢复起点', async ({ page }) => {
    await openReading(page, createCuttingSession(), '切牌中')
    const arena = page.getByTestId('cut-arena')
    const stage = page.getByTestId('cut-stage')
    const confirm = page.getByTestId('cut-confirm')

    await arena.focus()
    await expect(arena).toBeFocused()

    // Home = 1，向左夹紧；右/左 ±1；End = 77，向右夹紧
    await page.keyboard.press('Home')
    await expectCutPreview(page, 1)
    await page.keyboard.press('ArrowLeft')
    await expectCutPreview(page, 1)
    await page.keyboard.press('ArrowRight')
    await expectCutPreview(page, 2)
    await page.keyboard.press('ArrowLeft')
    await expectCutPreview(page, 1)
    await page.keyboard.press('End')
    await expectCutPreview(page, 77)
    await page.keyboard.press('ArrowRight')
    await expectCutPreview(page, 77)
    await page.keyboard.press('ArrowLeft')
    await expectCutPreview(page, 76)
    expect((await readStoredSession(page))?.cutIndex).toBeNull()

    const box = await arena.boundingBox()
    if (!box) throw new Error('cut-arena 不可见')
    const y = box.y + box.height / 2

    // Escape 取消：从起点 1 按下并拖到右侧，预览先实时增大；按 Escape 恢复 1
    await page.keyboard.press('Home')
    await expectCutPreview(page, 1)
    await arena.focus()
    await page.mouse.move(box.x + box.width * 0.5, y)
    await page.mouse.down()
    await expect(arena).toBeFocused()
    await expect(stage).not.toHaveClass(/is-dragging/)
    await expectCutPreview(page, 1)
    await page.mouse.move(box.x + box.width * 0.8, y, { steps: 5 })
    await expect(stage).toHaveClass(/is-dragging/)
    await expect.poll(async () => (await readCutPreview(page)).now).toBeGreaterThanOrEqual(55)
    const draggedByEscapeTest = await readCutPreview(page)
    expect(draggedByEscapeTest.now).toBeGreaterThan(1)
    await expectCutPreview(page, draggedByEscapeTest.now)

    await page.keyboard.press('Escape')
    await expectCutPreview(page, 1)
    await expect(stage).not.toHaveClass(/is-dragging/)
    expect((await readStoredSession(page))?.cutIndex).toBeNull()

    // 松手时拖动会话已取消，不会把预览重新改回拖动值
    await page.mouse.up()
    await expectCutPreview(page, 1)
    await expect(confirm).toBeEnabled()

    // pointercancel 同理：记录真实指针的 pointerId，拖动中派发 pointercancel 后恢复起点
    await page.evaluate(() => {
      const target = document.querySelector('[data-testid="cut-arena"]')
      if (!target) throw new Error('cut-arena 不存在')
      const state = window as Window & { __cutPointerId?: number }
      target.addEventListener(
        'pointerdown',
        (event) => {
          state.__cutPointerId = (event as PointerEvent).pointerId
        },
        { capture: true, once: true },
      )
    })
    await page.mouse.move(box.x + box.width * 0.45, y)
    await page.mouse.down()
    await expect(stage).not.toHaveClass(/is-dragging/)
    await expectCutPreview(page, 1)
    await page.mouse.move(box.x + box.width * 0.78, y, { steps: 5 })
    await expect(stage).toHaveClass(/is-dragging/)
    await expect.poll(async () => (await readCutPreview(page)).now).toBeGreaterThanOrEqual(52)
    const draggedByPointerTest = await readCutPreview(page)
    expect(draggedByPointerTest.now).toBeGreaterThan(1)
    const pointerId = await page.evaluate(
      () => (window as Window & { __cutPointerId?: number }).__cutPointerId ?? null,
    )
    expect(pointerId).not.toBeNull()
    await arena.evaluate((node, id) => {
      node.dispatchEvent(
        new PointerEvent('pointercancel', { pointerId: id, bubbles: true, cancelable: true }),
      )
    }, pointerId ?? 0)

    await expectCutPreview(page, 1)
    await expect(stage).not.toHaveClass(/is-dragging/)
    await page.mouse.up()
    await expectCutPreview(page, 1)
    await expect(confirm).toBeEnabled()
    expect((await readStoredSession(page))?.cutIndex).toBeNull()
  })
})

/* -------------------------------------------------------------------------- */
/* 全动效：ready → 洗牌 3s → 切牌 → 选牌                                        */
/* -------------------------------------------------------------------------- */

test.describe('全动效开局（1440×900）', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('准备阶段 11 张叠牌；洗牌约 3 秒后进入切牌，确认切牌后 78 张牌带展开', async ({ page }) => {
    const readySession = createReadySession()
    await openReading(page, readySession, '准备开始')
    const deckRoot = page.getByTestId('tarot-deck')
    await expect(deckRoot).toHaveClass(/mode-full/)
    await expect(deckRoot).toHaveClass(/phase-ready/)

    const shuffleCards = page.locator('.shuffle-card')
    await expect(shuffleCards).toHaveCount(11)
    await expect(page.getByTestId('shuffle-stage')).toBeVisible()
    await expect(page.getByTestId('shuffle-stage')).toHaveAttribute('aria-label', '准备开始')
    const shuffleSizes = await shuffleCards.evaluateAll((nodes) =>
      nodes.map((node) => {
        const rect = node.getBoundingClientRect()
        return { width: rect.width, height: rect.height }
      }),
    )
    expect(shuffleSizes).toHaveLength(11)
    for (const size of shuffleSizes) {
      expect(size.width).toBeGreaterThan(10)
      expect(size.height).toBeGreaterThan(10)
    }
    await expect(page.getByTestId('cut-stage')).toHaveCount(0)
    await expect(page.getByTestId('deck-scroll')).toHaveCount(0)

    const startedAt = Date.now()
    await page.getByTestId('start-shuffle').click()
    await waitForReadingPhase(page, '洗牌中')
    await expect(deckRoot).toHaveClass(/phase-shuffling/)
    await expect(page.getByTestId('shuffle-stage')).toHaveAttribute('aria-label', '洗牌中')
    await expect(shuffleCards).toHaveCount(11)
    await expect(page.getByTestId('start-shuffle')).toHaveCount(0)
    const storedWhileShuffling = await readStoredSession(page)
    expect(storedWhileShuffling?.phase).toBe('shuffling')
    expect(storedWhileShuffling?.cutIndex).toBeNull()

    // 洗牌不是瞬时的：约 0.6 秒时仍需停留在洗牌中
    await page.waitForTimeout(600)
    await expect(page.getByTestId('reading-phase')).toContainText('洗牌中')

    await waitForReadingPhase(page, '切牌中')
    const shuffleElapsed = Date.now() - startedAt
    expect(shuffleElapsed).toBeGreaterThanOrEqual(2_500)
    await expect(deckRoot).toHaveClass(/phase-cutting/)
    await expect(page.getByTestId('shuffle-stage')).toHaveCount(0)
    const storedAfterShuffle = await readStoredSession(page)
    expect(storedAfterShuffle?.phase).toBe('cutting')
    expect(storedAfterShuffle?.cutIndex).toBeNull()
    expect(storedAfterShuffle?.deckOrder).not.toEqual(readySession.deckOrder)
    const shuffledDeckOrder = storedAfterShuffle?.deckOrder ?? []

    // 默认切点 39；确认后铺牌（约 800ms）再展开 78 张牌带
    await expectCutPreview(page, DEFAULT_CUT)
    const confirm = page.getByTestId('cut-confirm')
    await confirm.click()
    await waitForReadingPhase(page, '铺牌中')
    await expect(deckRoot).toHaveClass(/phase-spreading/)
    await waitForReadingPhase(page, '选牌中')
    await expect(deckRoot).toHaveClass(/phase-selecting/)
    await expect(page.getByTestId('deck-scroll')).toBeVisible()
    await expect(page.locator('[data-testid^="deck-card-"]')).toHaveCount(DECK_TOTAL)
    await expect(page.locator('.deck-browser button:not(.deck-item)')).toHaveCount(0)

    const storedAfterCut = await readStoredSession(page)
    expect(storedAfterCut?.phase).toBe('selecting')
    expect(storedAfterCut?.cutIndex).toBe(DEFAULT_CUT)
    expect(storedAfterCut?.deckOrder).toEqual([
      ...shuffledDeckOrder.slice(DEFAULT_CUT),
      ...shuffledDeckOrder.slice(0, DEFAULT_CUT),
    ])
  })
})

/* -------------------------------------------------------------------------- */
/* 桌面选牌牌带（1440×900，全动效）                                              */
/* -------------------------------------------------------------------------- */

test.describe('选牌牌带与落位（1440×900，全动效）', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('26 列 3 行 78 张全部可见且无滚动；悬停与键盘聚焦抬牌；点击后 pending 锁定并原位落位', async ({
    page,
  }) => {
    await openReading(page, createSelectingSession(0), '选牌中')
    const deckRoot = page.getByTestId('tarot-deck')
    const deckScroll = page.getByTestId('deck-scroll')
    await expect(deckRoot).toHaveClass(/mode-full/)
    await expect(deckRoot).toHaveClass(/phase-selecting/)
    await expect(page.locator('.spread-slot .position-name')).toHaveText(['现状', '阻碍', '建议'])

    // 不再有翻页控件：`.deck-browser` 里的按钮就是 78 张牌本身
    await expect(page.locator('[data-testid^="deck-card-"]')).toHaveCount(DECK_TOTAL)
    await expect(page.locator('.deck-browser button')).toHaveCount(DECK_TOTAL)
    await expect(page.locator('.deck-browser button:not(.deck-item)')).toHaveCount(0)
    await expect(deckScroll).toHaveAttribute('aria-label', '共 78 张可选牌')
    await expect(page.getByTestId('deck-browser-hint')).toHaveText(
      '方向键移动 · 上下键跨行 · 回车或空格抽牌',
    )
    await expect(page.locator('.control-count')).toHaveText('已选择 0/3 张')

    // 布局：26 列 × 3 行；78 张全部位于滚动容器可视矩形内，容器不产生纵向或横向滚动
    await expect
      .poll(async () => {
        const report = await readDeckLayoutReport(page)
        return { columns: report.columns, rows: report.rows, itemCount: report.itemCount }
      })
      .toEqual({ columns: 26, rows: 3, itemCount: DECK_TOTAL })
    await expect.poll(async () => (await readDeckLayoutReport(page)).outside).toEqual([])
    const layoutReport = await readDeckLayoutReport(page)
    expect(layoutReport.scrollHeight).toBeLessThanOrEqual(layoutReport.clientHeight + 1)
    expect(layoutReport.scrollWidth).toBeLessThanOrEqual(layoutReport.clientWidth + 1)
    expect(layoutReport.minBoxWidth).toBeGreaterThanOrEqual(28)
    expect(layoutReport.minBoxHeight).toBeGreaterThanOrEqual(28)
    await expect(deckRoot).not.toHaveClass(/deck-can-scroll/)
    expect(await horizontalOverflowPx(page)).toBeLessThanOrEqual(1)

    // 鼠标悬停：牌背抬升（computed transform 的缩放 > 1.2），移开后回落
    const hoverCard = deckCard(page, 5)
    await expect.poll(() => deckCardScale(hoverCard)).toBeLessThan(1.05)
    await hoverCard.hover()
    await expect.poll(() => deckCardScale(hoverCard), { timeout: 3_000 }).toBeGreaterThan(1.2)
    const hoveredScale = await deckCardScale(hoverCard)
    expect(hoveredScale).toBeLessThan(1.26)
    await page.mouse.move(20, 20)
    await expect.poll(() => deckCardScale(hoverCard), { timeout: 3_000 }).toBeLessThan(1.03)

    // 键盘聚焦：用真实 Tab 把焦点移到第一张牌（唯一 tabindex=0），:focus-visible 抬牌
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const activeTestId = await page.evaluate(
        () => document.activeElement?.getAttribute('data-testid') ?? null,
      )
      if (activeTestId === 'deck-card-0') break
      await page.keyboard.press('Tab')
    }
    await expect(deckCard(page, 0)).toBeFocused()
    await expect.poll(() => deckCardScale(deckCard(page, 0)), { timeout: 3_000 }).toBeGreaterThan(1.2)

    // 点击选牌：在 pending 出现的那一帧原子记录锁定、飞入动画与读屏状态
    const firstCard = deckCard(page, 0)
    const pendingSlot = page.getByTestId('slot-situation').locator('.flip-card.pending')
    await watchPendingFlight(page, 'situation')
    const clickedAt = Date.now()
    await firstCard.click()
    const pending = await waitForPendingFlightSnapshot(page)
    expect(pending).toMatchObject({
      animationDuration: '0.52s',
      hasFlightVector: true,
      rootIsSelecting: true,
      ariaBusy: 'true',
      lockedCount: 1,
      lockedDisabled: true,
      lockedAriaLabel: '第 1 张牌，已选中',
      lockedTagText: '已选',
      visualStatus: '正在落位，请稍候…',
      drawnCountInStorage: 0,
    })
    // Vue scoped 样式会给 keyframes 追加作用域后缀，因此只匹配名字前缀
    expect(pending.animationName).toMatch(/^card-inbound(?:-|$)/)
    expect(pending.otherTotal).toBe(DECK_TOTAL - 1)
    expect(pending.otherDisabledCount).toBe(DECK_TOTAL - 1)

    // 约 520ms 后落位：移除 pending、写入 drawnCards，原位保持 locked/disabled 暗槽
    await expect
      .poll(async () => (await readStoredSession(page))?.drawnCards.length ?? 0, {
        timeout: 5_000,
      })
      .toBe(1)
    const placementElapsed = Date.now() - clickedAt
    expect(placementElapsed).toBeGreaterThanOrEqual(350)
    expect(placementElapsed).toBeLessThan(3_000)
    await expect(pendingSlot).toHaveCount(0)
    await expect(deckRoot).not.toHaveClass(/is-selecting/)
    await expect(deckScroll).toHaveAttribute('aria-busy', 'false')
    await expect(page.locator('.control-count')).toHaveText('已选择 1/3 张')

    const afterFirst = await readStoredSession(page)
    expect(afterFirst?.phase).toBe('selecting')
    const firstDrawn = afterFirst?.drawnCards[0]
    expect(firstDrawn).toMatchObject({ deckIndex: 0, drawOrder: 1, positionId: 'situation' })
    expect(['upright', 'reversed']).toContain(firstDrawn?.orientation)
    expect(firstDrawn?.cardId).toBe(afterFirst?.deckOrder[0])
    await expect(page.locator('.deck-item.locked')).toHaveCount(1)
    await expect(firstCard).toBeDisabled()
    await expect(firstCard).toHaveAttribute('tabindex', '-1')
    await expect(deckItem(page, 0).locator('.deck-lock')).toHaveText('已选')
    await expect(page.getByTestId('slot-situation').locator('.slot-status')).toHaveText('牌背')
    await expect(page.getByTestId('slot-obstacle').locator('.slot-status')).toHaveText('等待抽牌')
    await expect(page.getByTestId('slot-advice').locator('.slot-status')).toHaveText('等待抽牌')

    // 暗槽外观：locked 牌背缩小并降低不透明度（过渡 220ms，轮询等待稳定）
    await expect
      .poll(async () => {
        const style = await deckItem(page, 0)
          .locator('.deck-card')
          .evaluate((node) => {
            const computed = getComputedStyle(node)
            const raw = computed.transform
            const values =
              raw && raw !== 'none'
                ? raw
                    .slice(raw.indexOf('(') + 1, -1)
                    .split(',')
                    .map(Number)
                : [1, 0]
            return {
              scale: Math.hypot(values[0] ?? 1, values[1] ?? 0),
              opacity: Number(computed.opacity),
            }
          })
        return style.scale < 0.93 && style.opacity < 0.7
      })
      .toBe(true)
  })

  test('键盘 Enter/Space 选牌并交接焦点、跳过已选与上下跨行；第三张落位后放大牌位、收起牌带并翻牌到结果页', async ({
    page,
  }) => {
    const session = createSelectingSession(0)
    await openReading(page, session, '选牌中')
    const deckRoot = page.getByTestId('tarot-deck')
    const deckScroll = page.getByTestId('deck-scroll')
    await expect(deckScroll).toHaveAttribute('data-columns', '26')
    await expect(deckScroll).toHaveAttribute('data-rows', '3')

    const firstCard = deckCard(page, 0)
    await firstCard.focus()
    await expect(firstCard).toBeFocused()
    await expect(firstCard).toHaveAttribute('tabindex', '0')
    await expect(deckCard(page, 1)).toHaveAttribute('tabindex', '-1')
    const slotWidthsBefore = await slotWidths(page)
    expect(slotWidthsBefore).toHaveLength(3)

    // 1) Enter 选中 deck-card-0：pending 时锁定所有未选牌，落位后焦点移到下一张未选牌 1
    await watchPendingFlight(page, 'situation')
    await page.keyboard.press('Enter')
    const firstPending = await waitForPendingFlightSnapshot(page)
    expect(firstPending).toMatchObject({
      animationDuration: '0.52s',
      rootIsSelecting: true,
      ariaBusy: 'true',
      lockedCount: 1,
      otherTotal: DECK_TOTAL - 1,
      otherDisabledCount: DECK_TOTAL - 1,
      drawnCountInStorage: 0,
    })
    expect(firstPending.animationName).toMatch(/^card-inbound(?:-|$)/)
    await expect
      .poll(async () => (await readStoredSession(page))?.drawnCards.length ?? 0, {
        timeout: 5_000,
      })
      .toBe(1)
    await expect(page.getByTestId('slot-situation').locator('.flip-card.pending')).toHaveCount(0)
    await expect(deckCard(page, 1)).toBeFocused()
    await expect(page.locator('.deck-item.locked')).toHaveCount(1)
    await expect(deckCard(page, 0)).toBeDisabled()
    await expect(deckCard(page, 0)).toHaveAttribute('tabindex', '-1')
    await expect(page.locator('.control-count')).toHaveText('已选择 1/3 张')
    const afterFirst = await readStoredSession(page)
    expect(afterFirst?.drawnCards.map((card) => card.deckIndex)).toEqual([0])
    expect(afterFirst?.drawnCards[0]).toMatchObject({ positionId: 'situation', drawOrder: 1 })

    // End → 77；Home → 第一张未选牌 1（已选的 0 不可聚焦）；左边界不顺延到已选牌
    await page.keyboard.press('End')
    await expect(deckCard(page, 77)).toBeFocused()
    await page.keyboard.press('Home')
    await expect(deckCard(page, 1)).toBeFocused()
    await page.keyboard.press('ArrowLeft')
    await expect(deckCard(page, 1)).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await expect(deckCard(page, 2)).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await expect(deckCard(page, 3)).toBeFocused()

    // 2) Space 选中 deck-card-3：落位后焦点移交下一张未选牌 1（0、3 已选）
    await watchPendingFlight(page, 'obstacle')
    await page.keyboard.press('Space')
    const secondPending = await waitForPendingFlightSnapshot(page)
    expect(secondPending).toMatchObject({
      animationDuration: '0.52s',
      rootIsSelecting: true,
      ariaBusy: 'true',
      lockedCount: 2,
      otherTotal: DECK_TOTAL - 2,
      otherDisabledCount: DECK_TOTAL - 2,
      drawnCountInStorage: 1,
    })
    expect(secondPending.animationName).toMatch(/^card-inbound(?:-|$)/)
    await expect
      .poll(async () => (await readStoredSession(page))?.drawnCards.length ?? 0, {
        timeout: 5_000,
      })
      .toBe(2)
    await expect(page.getByTestId('slot-obstacle').locator('.flip-card.pending')).toHaveCount(0)
    await expect(deckCard(page, 1)).toBeFocused()
    const afterSecond = await readStoredSession(page)
    expect(afterSecond?.drawnCards.map((card) => card.deckIndex)).toEqual([0, 3])
    expect(afterSecond?.drawnCards.map((card) => card.positionId)).toEqual(['situation', 'obstacle'])
    expect(afterSecond?.drawnCards.map((card) => card.drawOrder)).toEqual([1, 2])

    // 右箭头从 2 跳到 4（跳过已选 3）；左箭头从 4 跳回 2；Home/End 也只落在未选牌上
    await page.keyboard.press('ArrowRight')
    await expect(deckCard(page, 2)).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await expect(deckCard(page, 4)).toBeFocused()
    await page.keyboard.press('ArrowLeft')
    await expect(deckCard(page, 2)).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await expect(deckCard(page, 4)).toBeFocused()

    // 上下箭头跨行：26 列 3 行时，从 4 向下到下一排同列（4 + 26 = 30），向上回 4
    await page.keyboard.press('ArrowDown')
    await expect(deckCard(page, 4 + 26)).toBeFocused()
    await page.keyboard.press('ArrowUp')
    await expect(deckCard(page, 4)).toBeFocused()

    await page.keyboard.press('End')
    await expect(deckCard(page, 77)).toBeFocused()
    await page.keyboard.press('Home')
    await expect(deckCard(page, 1)).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await expect(deckCard(page, 2)).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await expect(deckCard(page, 4)).toBeFocused()

    // 3) 第三张（deck-card-4）：pending 时余下 75 张全部禁点；落位后直接进入翻牌
    await watchPendingFlight(page, 'advice')
    await page.keyboard.press('Enter')
    const thirdPending = await waitForPendingFlightSnapshot(page)
    expect(thirdPending).toMatchObject({
      animationDuration: '0.52s',
      rootIsSelecting: true,
      ariaBusy: 'true',
      lockedCount: 3,
      otherTotal: DECK_TOTAL - 3,
      otherDisabledCount: DECK_TOTAL - 3,
      drawnCountInStorage: 2,
      visualStatus: '正在落位，请稍候…',
    })
    expect(thirdPending.animationName).toMatch(/^card-inbound(?:-|$)/)
    await expect
      .poll(async () => (await readStoredSession(page))?.drawnCards.length ?? 0, {
        timeout: 5_000,
      })
      .toBe(3)
    await waitForReadingPhase(page, '翻牌中')
    await expect(deckRoot).toHaveClass(/phase-revealing/)

    // 牌带收起、不再有牌带焦点；三张牌按抽牌顺序落入 situation/obstacle/advice
    await expect(page.locator('[data-testid^="deck-card-"]')).toHaveCount(0)
    await expect(deckScroll).toHaveCount(0)
    await expect(deckRoot.locator('.deck-browser')).toHaveCount(0)
    const activeTestId = await page.evaluate(
      () => document.activeElement?.getAttribute('data-testid') ?? null,
    )
    expect(String(activeTestId)).not.toMatch(/^deck-card-/)
    const placed = await readStoredSession(page)
    expect(placed?.phase).toBe('revealing')
    expect(placed?.drawnCards.map((card) => card.deckIndex)).toEqual([0, 3, 4])
    expect(placed?.drawnCards.map((card) => card.positionId)).toEqual(READING_POSITIONS)
    expect(placed?.drawnCards.map((card) => card.drawOrder)).toEqual([1, 2, 3])
    expect(placed?.revealedPositionIds).toEqual([])
    for (const positionId of READING_POSITIONS) {
      await expect(page.getByTestId(`slot-${positionId}`).locator('.slot-status')).toHaveText('牌背')
    }
    await expect(page.locator('.reveal-panel')).toContainText('现状')

    // 三牌位从 216px 级（≤236）放大到 260px 级（≥236 且至少 +15%），且无横向溢出
    await expect
      .poll(
        async () => {
          const widths = await slotWidths(page)
          return widths.every((width, index) => {
            const before = slotWidthsBefore[index] ?? Number.POSITIVE_INFINITY
            return width >= before * 1.15 && width >= 236
          })
        },
        { timeout: 5_000 },
      )
      .toBe(true)
    const slotWidthsAfter = await slotWidths(page)
    for (const [index, before] of slotWidthsBefore.entries()) {
      const after = slotWidthsAfter[index]
      expect(after).toBeDefined()
      if (after === undefined) continue
      expect(before).toBeLessThanOrEqual(236)
      expect(after).toBeGreaterThanOrEqual(236)
      expect(after).toBeLessThanOrEqual(320)
      expect(after).toBeGreaterThan(before * 1.15)
    }
    await expectSlotsFitViewport(page, 80)
    expect(await horizontalOverflowPx(page)).toBeLessThanOrEqual(1)
    const stageOverflow = await deckRoot.evaluate((node) => node.scrollWidth - node.clientWidth)
    expect(stageOverflow).toBeLessThanOrEqual(1)

    // 翻牌顺序约束：未轮到 advice 时点击无效，也不出现 flipping
    await page.getByTestId('slot-advice').click()
    await expect(page.getByTestId('slot-advice')).not.toHaveClass(/is-revealed/)
    await expect(page.locator('.flip-card.flipping')).toHaveCount(0)
    await expect(page.getByTestId('slot-advice').locator('.slot-status')).toHaveText('牌背')

    await revealSlot(page, 'situation')
    await expect(page.getByTestId('slot-situation').locator('.slot-status')).toHaveText('已翻开')
    await revealSlot(page, 'obstacle')
    await expect(page.getByTestId('slot-obstacle').locator('.slot-status')).toHaveText('已翻开')

    // 第三张翻完跳转结果页，既有解读流程不受影响
    await page.getByTestId('slot-advice').click()
    await expect(page).toHaveURL(/\/result$/)
    await expect(page.getByTestId('reading-result')).toBeVisible()
    await expect(page.getByTestId('result-question')).toContainText(session.question.text)
    for (const positionId of READING_POSITIONS) {
      await expect(page.getByTestId(`result-card-${positionId}`)).toBeVisible()
    }
    const completed = await readStoredSession(page)
    expect(completed?.phase).toBe('completed')
    expect(completed?.drawnCards.map((card) => card.deckIndex)).toEqual([0, 3, 4])
    expect(completed?.revealedPositionIds).toEqual(READING_POSITIONS)
    expect(completed?.result).toBeTruthy()
  })
})

/* -------------------------------------------------------------------------- */
/* 触控端：390×844 与 320×568                                                   */
/* -------------------------------------------------------------------------- */

test.describe('触控 390×844', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('6 列 13 行、触控目标≥44px、仅纵向滚动；滑到底轻点末张并完成整局', async ({ page }) => {
    const session = createSelectingSession(0)
    await openReading(page, session, '选牌中', true)
    const deckRoot = page.getByTestId('tarot-deck')
    const deckScroll = page.getByTestId('deck-scroll')
    await expect(deckRoot).toHaveClass(/mode-reduced/)
    await expect(deckRoot).toHaveClass(/phase-selecting/)
    await expect(page.locator('[data-testid^="deck-card-"]')).toHaveCount(DECK_TOTAL)
    await expect(page.locator('.deck-browser button')).toHaveCount(DECK_TOTAL)
    await expect(page.locator('.deck-browser button:not(.deck-item)')).toHaveCount(0)
    await expect(deckScroll).toHaveAttribute('aria-label', '共 78 张可选牌')
    await expect(page.getByTestId('deck-browser-hint')).toHaveText('上下滑动浏览 · 轻点牌背抽牌')

    await expect
      .poll(async () => {
        const report = await readDeckLayoutReport(page)
        return { columns: report.columns, rows: report.rows }
      })
      .toEqual({ columns: 6, rows: 13 })
    const report = await readDeckLayoutReport(page)
    expect(report.itemCount).toBe(DECK_TOTAL)
    // 触控目标：每张牌按钮的 getBoundingClientRect 宽高都 ≥ 44px
    expect(report.minBoxWidth).toBeGreaterThanOrEqual(44)
    expect(report.minBoxHeight).toBeGreaterThanOrEqual(44)
    // 仅纵向滚动：内容高度超出容器、宽度不超出；起始位置显示“还可下滑”的渐隐提示
    expect(report.scrollHeight).toBeGreaterThan(report.clientHeight)
    expect(report.scrollWidth).toBeLessThanOrEqual(report.clientWidth + 1)
    expect(report.scrollTop).toBe(0)
    await expect(deckRoot).toHaveClass(/deck-can-scroll/)
    expect(await horizontalOverflowPx(page)).toBeLessThanOrEqual(1)
    await expectSlotsFitViewport(page, 80)

    // 直接设置 scrollTop 滚动到底（等价于用户滑到底），避免触控手势 API 的不确定性
    await deckScroll.evaluate((node) => {
      node.scrollTop = node.scrollHeight
    })
    await expect
      .poll(async () => {
        const metrics = await deckScroll.evaluate((node) => ({
          top: node.scrollTop,
          clientHeight: node.clientHeight,
          scrollHeight: node.scrollHeight,
        }))
        return metrics.top + metrics.clientHeight >= metrics.scrollHeight - 4
      })
      .toBe(true)
    const lastCard = deckCard(page, 77)
    await expect(lastCard).toBeInViewport()
    const lastCardVisible = await deckScroll.evaluate((scroll) => {
      const card = scroll.querySelector<HTMLElement>('[data-testid="deck-card-77"]')
      if (!card) return false
      const viewport = scroll.getBoundingClientRect()
      const rect = card.getBoundingClientRect()
      return (
        rect.width >= 44 &&
        rect.height >= 44 &&
        rect.top >= viewport.top - 1 &&
        rect.bottom <= viewport.bottom + 1 &&
        rect.left >= viewport.left - 1 &&
        rect.right <= viewport.right + 1
      )
    })
    expect(lastCardVisible).toBe(true)
    // 已滚到底：不再显示渐隐提示类；横向仍不可滚动
    await expect(deckRoot).not.toHaveClass(/deck-can-scroll/)
    const atEndReport = await readDeckLayoutReport(page)
    expect(atEndReport.scrollWidth).toBeLessThanOrEqual(atEndReport.clientWidth + 1)

    // 回顶后渐隐提示恢复，首张牌可见
    await deckScroll.evaluate((node) => {
      node.scrollTop = 0
    })
    await expect(deckRoot).toHaveClass(/deck-can-scroll/)
    await expect(deckCard(page, 0)).toBeInViewport()

    // 轻点抽牌：0 → 1 →（滑到底）77，第三张落位后自动进入翻牌
    await deckCard(page, 0).tap()
    await expect
      .poll(async () => (await readStoredSession(page))?.drawnCards.length ?? 0, {
        timeout: 5_000,
      })
      .toBe(1)
    await expect(page.getByTestId('slot-situation').locator('.flip-card.pending')).toHaveCount(0)
    await expect(deckItem(page, 0)).toHaveClass(/locked/)
    await expect(deckCard(page, 0)).toBeDisabled()

    await deckCard(page, 1).tap()
    await expect
      .poll(async () => (await readStoredSession(page))?.drawnCards.length ?? 0, {
        timeout: 5_000,
      })
      .toBe(2)
    await expect(page.getByTestId('slot-obstacle').locator('.flip-card.pending')).toHaveCount(0)
    await expect(deckItem(page, 1)).toHaveClass(/locked/)

    await deckScroll.evaluate((node) => {
      node.scrollTop = node.scrollHeight
    })
    await expect(lastCard).toBeInViewport()
    await expect(deckRoot).not.toHaveClass(/deck-can-scroll/)
    await lastCard.tap()
    await expect
      .poll(async () => (await readStoredSession(page))?.drawnCards.length ?? 0, {
        timeout: 5_000,
      })
      .toBe(3)
    await waitForReadingPhase(page, '翻牌中')
    await expect(deckRoot).toHaveClass(/phase-revealing/)
    await expect(page.locator('[data-testid^="deck-card-"]')).toHaveCount(0)
    await expect(deckScroll).toHaveCount(0)
    await expectSlotsFitViewport(page, 80)
    expect(await horizontalOverflowPx(page)).toBeLessThanOrEqual(1)

    await revealSlot(page, 'situation')
    await revealSlot(page, 'obstacle')
    await page.getByTestId('slot-advice').tap()
    await expect(page).toHaveURL(/\/result$/)
    await expect(page.getByTestId('reading-result')).toBeVisible()
    await expect(page.getByTestId('result-question')).toContainText(session.question.text)
    for (const positionId of READING_POSITIONS) {
      await expect(page.getByTestId(`result-card-${positionId}`)).toBeVisible()
    }
    const stored = await readStoredSession(page)
    expect(stored?.phase).toBe('completed')
    expect(stored?.drawnCards.map((card) => card.deckIndex)).toEqual([0, 1, 77])
    expect(stored?.drawnCards.map((card) => card.positionId)).toEqual(READING_POSITIONS)
  })
})

test.describe('触控 320×568', () => {
  test.use({ viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true })

  test('5 列 16 行牌带仅纵向滚动；触控目标≥44px；滑到底轻点末张完成第三张并放大牌位', async ({
    page,
  }) => {
    await openReading(page, createSelectingSession(2), '选牌中', true)
    const deckRoot = page.getByTestId('tarot-deck')
    const deckScroll = page.getByTestId('deck-scroll')
    await expect(deckRoot).toHaveClass(/mode-reduced/)
    await expect(page.locator('[data-testid^="deck-card-"]')).toHaveCount(DECK_TOTAL)
    await expect(page.locator('.deck-browser button')).toHaveCount(DECK_TOTAL)
    await expect(page.locator('.deck-browser button:not(.deck-item)')).toHaveCount(0)
    await expect(deckItem(page, 0)).toHaveClass(/locked/)
    await expect(deckItem(page, 1)).toHaveClass(/locked/)
    await expect(deckItem(page, 2)).not.toHaveClass(/locked/)
    await expect(deckScroll).toHaveAttribute('aria-label', '共 78 张可选牌')

    await expect
      .poll(async () => {
        const report = await readDeckLayoutReport(page)
        return { columns: report.columns, rows: report.rows }
      })
      .toEqual({ columns: 5, rows: 16 })
    const report = await readDeckLayoutReport(page)
    expect(report.itemCount).toBe(DECK_TOTAL)
    expect(report.minBoxWidth).toBeGreaterThanOrEqual(44)
    expect(report.minBoxHeight).toBeGreaterThanOrEqual(44)
    expect(report.scrollHeight).toBeGreaterThan(report.clientHeight)
    expect(report.scrollWidth).toBeLessThanOrEqual(report.clientWidth + 1)
    await expect(deckRoot).toHaveClass(/deck-can-scroll/)
    expect(await horizontalOverflowPx(page)).toBeLessThanOrEqual(1)
    await expectSlotsFitViewport(page, 80)

    await deckScroll.evaluate((node) => {
      node.scrollTop = node.scrollHeight
    })
    const lastCard = deckCard(page, 77)
    await expect(lastCard).toBeInViewport()
    await expect(deckRoot).not.toHaveClass(/deck-can-scroll/)
    await lastCard.tap()
    await expect
      .poll(async () => (await readStoredSession(page))?.drawnCards.length ?? 0, {
        timeout: 5_000,
      })
      .toBe(3)
    await waitForReadingPhase(page, '翻牌中')
    await expect(deckRoot).toHaveClass(/phase-revealing/)
    await expect(page.locator('[data-testid^="deck-card-"]')).toHaveCount(0)
    await expect(deckScroll).toHaveCount(0)
    await expectSlotsFitViewport(page, 80)
    expect(await horizontalOverflowPx(page)).toBeLessThanOrEqual(1)
    await expect(page.getByTestId('slot-advice').locator('.slot-status')).toHaveText('牌背')

    const placed = await readStoredSession(page)
    expect(placed?.phase).toBe('revealing')
    expect(placed?.drawnCards.map((card) => card.deckIndex)).toEqual([0, 1, 77])
    expect(placed?.drawnCards.map((card) => card.positionId)).toEqual(READING_POSITIONS)
  })
})

/* -------------------------------------------------------------------------- */
/* 桌面布局矩阵：1920 与 1024                                                   */
/* -------------------------------------------------------------------------- */

const desktopLayouts = [
  { width: 1920, height: 1080, columns: 26, rows: 3 },
  { width: 1024, height: 768, columns: 20, rows: 4 },
] as const

for (const layout of desktopLayouts) {
  test.describe(`桌面布局 ${layout.width}×${layout.height}`, () => {
    test.use({ viewport: { width: layout.width, height: layout.height } })

    test(`选牌牌带为 ${layout.columns} 列 ${layout.rows} 行，78 张全部位于可视范围且无需滚动`, async ({
      page,
    }) => {
      await openReading(page, createSelectingSession(0), '选牌中', true)
      const deckRoot = page.getByTestId('tarot-deck')
      const deckScroll = page.getByTestId('deck-scroll')
      await expect(page.locator('[data-testid^="deck-card-"]')).toHaveCount(DECK_TOTAL)
      await expect(page.locator('.deck-browser button')).toHaveCount(DECK_TOTAL)
      await expect(page.locator('.deck-browser button:not(.deck-item)')).toHaveCount(0)
      await expect(page.getByTestId('deck-browser-hint')).toHaveText(
        '方向键移动 · 上下键跨行 · 回车或空格抽牌',
      )
      await expect(deckScroll).toHaveAttribute('aria-label', '共 78 张可选牌')

      await expect
        .poll(async () => {
          const report = await readDeckLayoutReport(page)
          return { columns: report.columns, rows: report.rows }
        })
        .toEqual({ columns: layout.columns, rows: layout.rows })
      await expect.poll(async () => (await readDeckLayoutReport(page)).outside).toEqual([])
      const report = await readDeckLayoutReport(page)
      expect(report.itemCount).toBe(DECK_TOTAL)
      expect(report.minBoxWidth).toBeGreaterThanOrEqual(28)
      expect(report.minBoxHeight).toBeGreaterThanOrEqual(28)
      expect(report.scrollHeight).toBeLessThanOrEqual(report.clientHeight + 1)
      expect(report.scrollWidth).toBeLessThanOrEqual(report.clientWidth + 1)
      await expect(deckRoot).not.toHaveClass(/deck-can-scroll/)
      expect(await horizontalOverflowPx(page)).toBeLessThanOrEqual(1)
    })
  })
}

/* -------------------------------------------------------------------------- */
/* 减少动态（prefers-reduced-motion）                                           */
/* -------------------------------------------------------------------------- */

test.describe('减少动态（prefers-reduced-motion）', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('root 标记 mode-reduced，洗牌约 180ms、落位约 120ms，仍可完成整局', async ({ page }) => {
    const pageErrors: string[] = []
    page.on('pageerror', (error) => pageErrors.push(error.message))
    const readySession = createReadySession()
    await openReading(page, readySession, '准备开始', true)
    const deckRoot = page.getByTestId('tarot-deck')
    await expect(deckRoot).toHaveClass(/mode-reduced/)
    await expect(deckRoot).toHaveClass(/phase-ready/)
    await expect(page.locator('.shuffle-card')).toHaveCount(11)

    // 洗牌开始的那一帧记录牌片 computed 动画时长（仅 180ms，避免事后读取时组件已切走）
    await page.evaluate(() => {
      const state = window as Window & { __reducedShuffleStyle?: { duration: string; name: string } }
      state.__reducedShuffleStyle = undefined
      const root = document.querySelector('[data-testid="tarot-deck"]')
      if (!root) throw new Error('tarot-deck 不存在')
      const observer = new MutationObserver(() => {
        if (state.__reducedShuffleStyle) return
        const card = document.querySelector<HTMLElement>('.phase-shuffling .shuffle-card')
        if (!card) return
        const computed = getComputedStyle(card)
        state.__reducedShuffleStyle = {
          duration: computed.animationDuration,
          name: computed.animationName,
        }
        observer.disconnect()
      })
      observer.observe(root, { subtree: true, attributes: true, attributeFilter: ['class'] })
    })
    const shuffleStartedAt = Date.now()
    await page.getByTestId('start-shuffle').click()
    await waitForReadingPhase(page, '洗牌中')
    await expect(deckRoot).toHaveClass(/phase-shuffling/)
    const reducedShuffleStyle = await page.evaluate(
      () =>
        (window as Window & { __reducedShuffleStyle?: { duration: string; name: string } })
          .__reducedShuffleStyle ?? null,
    )
    expect(reducedShuffleStyle).not.toBeNull()
    expect(reducedShuffleStyle?.duration).toBe('0.18s')
    expect(reducedShuffleStyle?.name).toMatch(/^shuffle-quick(?:-|$)/)

    await waitForReadingPhase(page, '切牌中')
    const reducedShuffleElapsed = Date.now() - shuffleStartedAt
    expect(reducedShuffleElapsed).toBeGreaterThanOrEqual(100)
    expect(reducedShuffleElapsed).toBeLessThan(2_000)

    // 切牌没有动画；确认后铺牌动画缩短为 140ms，很快进入选牌
    await expectCutPreview(page, DEFAULT_CUT)
    await page.getByTestId('cut-confirm').click()
    await waitForReadingPhase(page, '选牌中')
    await expect(page.getByTestId('deck-scroll')).toBeVisible()

    // 落位 pending：在出现的那一帧记录 computed 动画时长（120ms fade，而非 520ms 飞入）
    await page.evaluate(() => {
      const state = window as Window & { __reducedPendingStyle?: { duration: string; name: string } }
      state.__reducedPendingStyle = undefined
      const slot = document.querySelector('[data-testid="slot-situation"]')
      if (!slot) throw new Error('slot-situation 不存在')
      const observer = new MutationObserver(() => {
        if (state.__reducedPendingStyle) return
        const pending = slot.querySelector<HTMLElement>('.flip-card.pending')
        if (!pending) return
        const computed = getComputedStyle(pending)
        state.__reducedPendingStyle = {
          duration: computed.animationDuration,
          name: computed.animationName,
        }
        observer.disconnect()
      })
      observer.observe(slot, { subtree: true, attributes: true, attributeFilter: ['class'] })
    })
    const clickStartedAt = Date.now()
    await deckCard(page, 0).click()
    await expect
      .poll(async () => (await readStoredSession(page))?.drawnCards.length ?? 0, {
        timeout: 5_000,
      })
      .toBe(1)
    const reducedPendingStyle = await page.evaluate(
      () =>
        (window as Window & { __reducedPendingStyle?: { duration: string; name: string } })
          .__reducedPendingStyle ?? null,
    )
    expect(reducedPendingStyle).not.toBeNull()
    expect(reducedPendingStyle?.duration).toBe('0.12s')
    expect(reducedPendingStyle?.name).toMatch(/^placement-fade(?:-|$)/)
    expect(Date.now() - clickStartedAt).toBeLessThan(2_000)
    await expect(page.getByTestId('slot-situation').locator('.flip-card.pending')).toHaveCount(0)

    await selectDeckCard(page, 1, 'obstacle', 2)
    await selectDeckCard(page, 2, 'advice', 3)
    await waitForReadingPhase(page, '翻牌中')
    await revealSlot(page, 'situation')
    await revealSlot(page, 'obstacle')
    await page.getByTestId('slot-advice').click()
    await expect(page).toHaveURL(/\/result$/)
    await expect(page.getByTestId('reading-result')).toBeVisible()
    await expect(page.getByTestId('result-question')).toContainText(readySession.question.text)
    for (const positionId of READING_POSITIONS) {
      await expect(page.getByTestId(`result-card-${positionId}`)).toBeVisible()
    }
    expect(pageErrors).toEqual([])
  })
})

/* -------------------------------------------------------------------------- */
/* 写入失败重试：切牌提交首次抛错，错误可见且可原地重试                              */
/* -------------------------------------------------------------------------- */

test.describe('切牌提交写入失败与重试', () => {
  test.use({ viewport: { width: 1280, height: 900 } })

  test('首次 localStorage 写入异常：错误可见、确认恢复可用、预览保留，第二次提交成功', async ({
    page,
  }) => {
    const cuttingSession = createCuttingSession()
    const originalDeckOrder = [...cuttingSession.deckOrder]
    await seedSession(page, cuttingSession)
    // 种子脚本先写入合法快照；随后包装 Storage.prototype.setItem，只在下一次写活动牌局时抛一次
    await page.addInitScript((key: string) => {
      const originalSetItem = Storage.prototype.setItem
      let failNext = false
      const state = window as Window & { __armTarotSaveFailure?: () => void }
      state.__armTarotSaveFailure = () => {
        failNext = true
      }
      Storage.prototype.setItem = function patchedSetItem(
        this: Storage,
        name: string,
        value: string,
      ): void {
        if (failNext && name === key) {
          failNext = false
          throw new DOMException('模拟本地存储写入失败', 'QuotaExceededError')
        }
        originalSetItem.call(this, name, value)
      }
    }, ACTIVE_SESSION_STORAGE_KEY)

    await page.goto(READING_URL)
    await waitForReadingPhase(page, '切牌中')
    const arena = page.getByTestId('cut-arena')
    const confirm = page.getByTestId('cut-confirm')

    // 把预览调到 24，验证失败后预览不会回退，重试直接沿用该值
    await arena.focus()
    await page.keyboard.press('Home')
    await expectCutPreview(page, 1)
    for (let step = 0; step < 23; step += 1) {
      await page.keyboard.press('ArrowRight')
    }
    const targetCut = 24
    await expectCutPreview(page, targetCut)

    await page.evaluate(() =>
      (window as Window & { __armTarotSaveFailure?: () => void }).__armTarotSaveFailure?.(),
    )
    await confirm.click()

    // 失败：错误文案可见（会话错误 + 恢复提示），确认按钮回到可用且文案复位，仍停留切牌中
    const error = page.getByTestId('session-error')
    const notice = page.getByTestId('recovery-notice')
    await expect(error).toBeVisible()
    await expect(error).toContainText('保存活动牌局失败：模拟本地存储写入失败')
    await expect(notice).toBeVisible()
    await expect(notice).toContainText('保存活动牌局失败：模拟本地存储写入失败')
    await expect(confirm).toBeEnabled()
    await expect(confirm).toHaveText('确认切牌')
    await expectCutPreview(page, targetCut)
    await waitForReadingPhase(page, '切牌中')
    await expect(page.getByTestId('cut-stage')).toBeVisible()
    const failedSnapshot = await readStoredSession(page)
    expect(failedSnapshot?.phase).toBe('cutting')
    expect(failedSnapshot?.cutIndex).toBeNull()
    expect(failedSnapshot?.deckOrder).toEqual(originalDeckOrder)
    expect(failedSnapshot?.drawnCards).toEqual([])

    // 重试：第二次写入成功，进入选牌；错误与恢复提示消失，存储记录目标切点并真实旋转牌序
    await confirm.click()
    await waitForReadingPhase(page, '选牌中')
    await expect(page.getByTestId('tarot-deck')).toBeVisible()
    await expect(error).toHaveCount(0)
    await expect(notice).toHaveCount(0)
    await expect(confirm).toHaveCount(0)
    const stored = await readStoredSession(page)
    expect(stored?.phase).toBe('selecting')
    expect(stored?.cutIndex).toBe(targetCut)
    expect(stored?.deckOrder).toEqual([
      ...originalDeckOrder.slice(targetCut),
      ...originalDeckOrder.slice(0, targetCut),
    ])
    expect(stored?.drawnCards).toEqual([])
  })
})
