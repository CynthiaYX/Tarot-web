import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { mountWebComponent } from '@/test/component/harness'
import Toast from '@/components/ui/Toast.vue'
import {
  TOAST_DURATION_MS,
  dismissToast,
  showToast,
  useToast,
  warnToast,
} from '@/components/ui/toast'

/**
 * 提示条用例（步骤 4，01 §8.4）：
 *
 *   - 默认 2200ms 自动消失；
 *   - 后到的消息覆盖先到的消息；
 *   - 空白文本等于清除，不渲染空条；
 *   - `warn` 语气加上对应 class。
 */
afterEach(() => {
  dismissToast()
  vi.useRealTimers()
})

describe('Toast', () => {
  it('显示文案，并在默认时长后自动消失', async () => {
    vi.useFakeTimers()
    const { wrapper } = await mountWebComponent(Toast, { initialRoute: '/' })

    showToast('页面暂时无法打开，请稍后重试。')
    await nextTick()

    expect(wrapper.get('[data-testid="app-toast"]').text()).toContain('页面暂时无法打开')

    vi.advanceTimersByTime(TOAST_DURATION_MS - 1)
    await nextTick()
    expect(wrapper.find('[data-testid="app-toast"]').exists()).toBe(true)

    vi.advanceTimersByTime(1)
    await nextTick()
    expect(wrapper.find('[data-testid="app-toast"]').exists()).toBe(false)
  })

  it('后到的消息覆盖先到的消息并重置计时器', async () => {
    vi.useFakeTimers()
    const { wrapper } = await mountWebComponent(Toast, { initialRoute: '/' })

    showToast('第一条')
    await nextTick()
    vi.advanceTimersByTime(TOAST_DURATION_MS - 100)

    showToast('第二条')
    await nextTick()
    expect(wrapper.get('[data-testid="app-toast"]').text()).toContain('第二条')

    // 第一条的计时器本应在 100ms 后到点，但已被清除 —— 提示仍在。
    vi.advanceTimersByTime(200)
    await nextTick()
    expect(wrapper.find('[data-testid="app-toast"]').exists()).toBe(true)

    vi.advanceTimersByTime(TOAST_DURATION_MS)
    await nextTick()
    expect(wrapper.find('[data-testid="app-toast"]').exists()).toBe(false)
  })

  it('空白文本视为清除，不渲染空提示', async () => {
    const { wrapper } = await mountWebComponent(Toast, { initialRoute: '/' })

    showToast('有内容')
    await nextTick()
    expect(wrapper.find('[data-testid="app-toast"]').exists()).toBe(true)

    showToast('   ')
    await nextTick()
    expect(wrapper.find('[data-testid="app-toast"]').exists()).toBe(false)
  })

  it('warn 语气带上警示 class', async () => {
    const { wrapper } = await mountWebComponent(Toast, { initialRoute: '/' })

    warnToast('当前没有可以恢复的活动牌局。')
    await nextTick()

    expect(wrapper.get('[data-testid="app-toast"]').classes()).toContain('app-toast--warn')
    expect(useToast().message.value?.tone).toBe('warn')
  })
})
