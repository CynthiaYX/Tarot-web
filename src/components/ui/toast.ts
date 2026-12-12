/**
 * 全局提示服务（对应原实现的 `uni.showToast`）。
 *
 * 设计要点：
 *
 *   1. **单例**：不按组件树位置生成多个提示条，全站只有一个 `Toast` 实例读这里的状态
 *      （01 §8.4 的约束）。后到的消息覆盖先到的消息，并重置计时器，不做队列堆叠。
 *   2. **不抢焦点**：这里只有文本与语气，没有任何焦点操作；`Toast.vue` 也不给
 *      `tabindex`。确认框打开时提示条出现，不会把焦点从对话框里拽走。
 *   3. **纯逻辑**：不碰 `document`，node 环境可直接 import。计时器用
 *      `ReturnType<typeof setTimeout>`，两种环境都对。
 *   4. 默认 2200ms，与参考实现 `uni.showToast({ duration: 2200 })` 一致。
 */
import { readonly, shallowRef, type Ref } from 'vue'

/** 默认展示时长（毫秒），与参考实现的 `duration: 2200` 对齐。 */
export const TOAST_DURATION_MS = 2200

export type ToastTone = 'info' | 'warn'

export interface ToastMessage {
  readonly id: number
  readonly text: string
  readonly tone: ToastTone
  readonly duration: number
}

export interface ToastOptions {
  readonly tone?: ToastTone
  /** 0 表示不自动消失（只能由下一次 `show` / `dismiss` 清除）。 */
  readonly duration?: number
}

const message = shallowRef<ToastMessage | null>(null)
let sequence = 0
let timer: ReturnType<typeof setTimeout> | null = null

function clearTimer(): void {
  if (timer !== null) {
    clearTimeout(timer)
    timer = null
  }
}

/** 立即清除当前提示（含未执行的计时器）。 */
export function dismissToast(): void {
  clearTimer()
  message.value = null
}

/**
 * 显示一条提示。空白文本视为「清除当前提示」，不渲染空提示条。
 * 新消息会覆盖旧消息并重置计时器。
 */
export function showToast(text: string, options: ToastOptions = {}): void {
  const trimmed = text.trim()
  if (!trimmed) {
    dismissToast()
    return
  }

  const duration = options.duration ?? TOAST_DURATION_MS

  clearTimer()
  sequence += 1
  message.value = {
    id: sequence,
    text: trimmed,
    tone: options.tone ?? 'info',
    duration,
  }

  if (duration > 0) {
    timer = setTimeout(() => {
      // 只清除自己这一条：期间若有新消息，计时器已被替换，旧闭包不会误删新提示。
      if (message.value?.id === sequence) dismissToast()
    }, duration)
  }
}

/** 警示语气的提示（路由守卫的拦截文案走这里）。 */
export function warnToast(text: string, options: ToastOptions = {}): void {
  showToast(text, { ...options, tone: 'warn' })
}

export interface ToastHandle {
  readonly message: Readonly<Ref<ToastMessage | null>>
  show: typeof showToast
  warn: typeof warnToast
  dismiss: typeof dismissToast
}

/** 组件与测试共用的读取入口：`message` 为只读 ref，写只走三个函数。 */
export function useToast(): ToastHandle {
  return {
    message: readonly(message),
    show: showToast,
    warn: warnToast,
    dismiss: dismissToast,
  }
}
