/**
 * 确认框服务（对应原实现的 `uni.showModal`）。
 *
 * 与原 API 的差异只有一处：原实现要传 `success(res) { res.confirm }`，
 * 这里 Promise 化 —— `await confirmDialog({ title, content })` 直接拿到布尔值。
 *
 * 三条不变量（01 §8.4）：
 *
 *   1. **Promise 只 resolve 一次**：`settled` 标记挡住「先点确定再按 Esc」这类重复结算。
 *   2. **单实例**：同时只允许一个请求在等答复；新请求会把旧请求判为 `false`
 *      （用户没有对旧问题作答，按「取消」处理，绝不默认「确定」）。
 *   3. **不抢 Toast 的位**：这里不管焦点，焦点锁定由 `ConfirmDialog.vue` 自己做。
 */
import { readonly, shallowRef, type Ref } from 'vue'
import { COPY } from '@/content/copy'

export interface ConfirmOptions {
  readonly title: string
  readonly content?: string
  /** 默认「确定」。 */
  readonly confirmText?: string
  /** 默认「取消」。 */
  readonly cancelText?: string
}

export interface ConfirmRequest {
  readonly id: number
  readonly title: string
  readonly content: string | null
  readonly confirmText: string
  readonly cancelText: string
}

const request = shallowRef<ConfirmRequest | null>(null)
let sequence = 0
let pending: { readonly id: number; readonly settle: (value: boolean) => void } | null = null

function settlePending(value: boolean): void {
  const active = pending
  pending = null
  request.value = null
  active?.settle(value)
}

/**
 * 打开确认框，返回用户的选择。
 *
 * 若已有未决请求，旧请求会先以 `false` 结算，再挂新请求 —— 保证同一时刻只有一个
 * 对话框，且没有 Promise 会被永远挂着。
 */
export function confirmDialog(options: ConfirmOptions): Promise<boolean> {
  if (pending) settlePending(false)

  sequence += 1
  const id = sequence

  return new Promise<boolean>((resolve) => {
    let settled = false
    pending = {
      id,
      settle: (value) => {
        if (settled) return
        settled = true
        resolve(value)
      },
    }
    request.value = {
      id,
      title: options.title,
      content: options.content ?? null,
      confirmText: options.confirmText ?? COPY.common.confirm,
      cancelText: options.cancelText ?? COPY.common.cancel,
    }
  })
}

/** 由 `ConfirmDialog.vue` 调用：用户点了确定 / 取消 / 按了 Esc。 */
export function settleConfirm(value: boolean): void {
  if (!pending) return
  settlePending(value)
}

/** 组件卸载时兜底：不留悬挂的 Promise（按取消处理）。 */
export function cancelPendingConfirm(): void {
  settleConfirm(false)
}

export interface ConfirmHandle {
  readonly request: Readonly<Ref<ConfirmRequest | null>>
  confirm: typeof confirmDialog
  settle: typeof settleConfirm
}

export function useConfirm(): ConfirmHandle {
  return {
    request: readonly(request),
    confirm: confirmDialog,
    settle: settleConfirm,
  }
}
