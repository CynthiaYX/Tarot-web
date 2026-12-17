import { vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import type {
  EnhancementRequest,
  EnhancementResponse,
} from '@/domain/tarot/enhancement'
import type {
  EnhancerFetch,
  EnhancerTimer,
  ReadingEnhancer,
} from '@/adapters/ai/interpretation-api'
import type { EnhancementEntryConfig } from './enhancement-config'

/** 仅组件测试使用：公开披露完整、开关开启的注入配置。 */
export const AI_TEST_CONFIG: EnhancementEntryConfig = Object.freeze({
  enabled: true,
  providerName: '星云解读服务',
  providerRetention: '服务商仅处理本次请求，不用于训练；留存说明以服务商政策为准。',
})

export interface ControlledEnhancementCall {
  readonly request: EnhancementRequest
  readonly signal: AbortSignal
  readonly resolve: (response: EnhancementResponse) => void
  readonly reject: (error: unknown) => void
}

/** 可控延迟的 ReadingEnhancer 替身：不访问网络，由测试决定成功/失败/时序。 */
export function createControlledEnhancer(): {
  enhancer: ReadingEnhancer
  enhance: ReturnType<typeof vi.fn<ReadingEnhancer['enhance']>>
  calls: ControlledEnhancementCall[]
  latest: () => ControlledEnhancementCall
} {
  const calls: ControlledEnhancementCall[] = []
  const enhance = vi.fn<ReadingEnhancer['enhance']>((request, options) => {
    return new Promise<EnhancementResponse>((resolve, reject) => {
      calls.push({
        request,
        signal: options.signal,
        resolve,
        reject,
      })
    })
  })
  return {
    enhancer: { enhance },
    enhance,
    calls,
    latest(): ControlledEnhancementCall {
      const call = calls[calls.length - 1]
      if (!call) throw new Error('expected a pending enhancement call')
      return call
    },
  }
}

/** 让组件完成 Vue 更新与已决 Promise 的后续处理；不使用真实计时器。 */
export async function flushView(): Promise<void> {
  await flushPromises()
  await flushPromises()
}

export interface ManualTimer {
  readonly timer: EnhancerTimer
  readonly fire: () => void
  readonly pending: () => number
  readonly delays: () => number[]
}

/** 注入的假计时器：只记录/手动触发，不产生真实等待。 */
export function createManualTimer(): ManualTimer {
  let nextId = 1
  const callbacks = new Map<
    number,
    { callback: () => void; delayMs: number }
  >()
  return {
    timer: {
      setTimeout: (callback, delayMs) => {
        const id = nextId
        nextId += 1
        callbacks.set(id, { callback, delayMs })
        return id
      },
      clearTimeout: (handle) => {
        callbacks.delete(handle as number)
      },
    },
    fire: () => {
      const entries = [...callbacks.entries()]
      callbacks.clear()
      for (const [, entry] of entries) entry.callback()
    },
    pending: () => callbacks.size,
    delays: () => [...callbacks.values()].map((entry) => entry.delayMs),
  }
}

export function fakeResponse(status: number, text: string): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    text: async () => text,
  } as Response
}

export function fakeJsonResponse(status: number, body: unknown): Response {
  return fakeResponse(status, JSON.stringify(body))
}

export type { EnhancerFetch }
