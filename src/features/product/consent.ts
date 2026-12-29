/**
 * 统计同意：独立于行为状态与牌局存储的本地键。
 * 未选择（null）与明确拒绝（denied）都不启用统计；仅 granted 才允许写入行为状态与发送。
 */
import { ref, type Ref } from 'vue'

export type ConsentChoice = 'granted' | 'denied'

export const CONSENT_STORAGE_KEY = 'tarot.product-consent.v1'

export interface ConsentStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

function defaultStorage(): ConsentStorage | null {
  try {
    if (typeof localStorage === 'undefined') return null
    return localStorage
  } catch {
    return null
  }
}

function readChoice(storage: ConsentStorage | null): ConsentChoice | null {
  if (storage === null) return null
  try {
    const value = storage.getItem(CONSENT_STORAGE_KEY)
    return value === 'granted' || value === 'denied' ? value : null
  } catch {
    return null
  }
}

export class ConsentController {
  readonly choice: Ref<ConsentChoice | null>
  private readonly storage: ConsentStorage | null
  private readonly listeners = new Set<(choice: ConsentChoice | null) => void>()

  constructor(
    storage: ConsentStorage | null | undefined = defaultStorage(),
    options: { readonly deferRead?: boolean } = {},
  ) {
    this.storage = storage ?? null
    this.choice = ref<ConsentChoice | null>(options.deferRead ? null : readChoice(this.storage))
  }

  /** 水合完成后恢复持久化选择；服务端与客户端首帧使用同一份未选择状态。 */
  restore(): void {
    const choice = readChoice(this.storage)
    if (this.choice.value === choice) return
    this.choice.value = choice
    this.notify()
  }

  decide(choice: ConsentChoice): void {
    try {
      this.storage?.setItem(CONSENT_STORAGE_KEY, choice)
    } catch {
      // 本地存储不可写时仍尊重本页明确选择；刷新后回到未选择（统计关闭）。
    }
    if (this.choice.value === choice) return
    this.choice.value = choice
    this.notify()
  }

  /** 重置为未选择；统计随之停止并清除本地行为状态。 */
  reset(): void {
    try {
      this.storage?.removeItem(CONSENT_STORAGE_KEY)
    } catch {
      // ignore
    }
    if (this.choice.value === null) return
    this.choice.value = null
    this.notify()
  }

  subscribe(listener: (choice: ConsentChoice | null) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private notify(): void {
    for (const listener of [...this.listeners]) listener(this.choice.value)
  }
}
