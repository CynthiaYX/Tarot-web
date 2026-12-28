import type { FakeProviderEnv } from '../config'
import type {
  ModelInvocation,
  ModelInvocationResult,
  ModelProvider,
} from './types'

/**
 * 固定合成回复仅用于离线验证结构、校验与展示流程，不随问题和牌组变化。
 * 不用它评估问题贴合、语言自然度、牌义忠实度或模型实际表现。
 */
export const FAKE_OK_CONTENT = JSON.stringify({
  status: 'ok',
  summary: '这份解读邀请你把争取反馈练成一次具体的沟通，而不是把它当成对能力的裁决。',
  interpretations: {
    situation: '你正处在愿意学习也愿意承担的时期，先弄清自己需要哪类反馈，会让下一步更稳。',
    obstacle: '你可能把开口提问当成一场考验，于是一直等待对方主动；先写下真实困惑，能减少无谓猜测。',
    advice: '把请求聚焦在一件近期工作或一次沟通方式上，先提出具体问题，再约定简短的交流时间。',
  },
  synthesis:
    '现状显示你愿意主动调整，阻碍在于把反馈误解成评判，建议先提出具体问题并约定时间。这样能把担忧转化为可验证的小步，从而缓解阻碍，也让现状中的意愿真正落地。',
  action: '本周选一个具体场景，向可信任的人提出一个明确问题，并商量固定的反馈时间。',
  caution: '如果提问让你明显不安，可以先降低频率，避免在没有准备时勉强展开艰难对话。',
  progressSignal: '如果对方开始给出具体建议，而你也能把问题说得更清楚，说明这次尝试正在起作用；若仍然只能猜测对方的态度，可以先回到事实，再调整提问方式。',
  reflections: {
    situation: '我目前最希望弄清的具体问题是什么？',
    obstacle: '我担心的评价，有没有更可靠的证据？',
    advice: '下一步最小、可撤回的尝试是什么？',
  },
})

function waitForDelay(ms: number, signal: AbortSignal): Promise<'elapsed' | 'aborted'> {
  if (signal.aborted) return Promise.resolve('aborted')
  return new Promise((resolve) => {
    const onAbort = (): void => {
      clearTimeout(timer)
      resolve('aborted')
    }
    const timer: ReturnType<typeof setTimeout> = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve('elapsed')
    }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * 完全离线的假供应商：不发起任何网络请求，只根据服务端 env 配置的场景
 * 返回固定输出。普通 HTTP 请求体、查询参数或请求头都不能切换场景。
 */
export function createFakeProvider(
  modelId: string,
  fake: FakeProviderEnv,
): ModelProvider {
  return {
    modelId,
    async invoke(invocation: ModelInvocation): Promise<ModelInvocationResult> {
      const { scenario, responseJson, delayMs } = fake
      const effectiveDelay = scenario === 'timeout' ? Math.max(delayMs, 60_000) : delayMs
      if (effectiveDelay > 0) {
        const outcome = await waitForDelay(effectiveDelay, invocation.signal)
        if (outcome === 'aborted' || invocation.signal.aborted) {
          return { ok: false, error: 'TIMEOUT' }
        }
      }

      switch (scenario) {
        case 'ok':
          return { ok: true, content: responseJson.trim() !== '' ? responseJson : FAKE_OK_CONTENT }
        case 'blocked':
          return { ok: true, content: JSON.stringify({ status: 'blocked', category: 'future-prediction' }) }
        case 'invalid-json':
          return { ok: true, content: '{"status":"ok","summary":' }
        case 'extra-field':
          return {
            ok: true,
            content: JSON.stringify({
              ...(JSON.parse(FAKE_OK_CONTENT) as Record<string, unknown>),
              source: 'fake',
            }),
          }
        case 'truncated':
          return { ok: true, content: FAKE_OK_CONTENT.slice(0, Math.floor(FAKE_OK_CONTENT.length / 2)) }
        case 'raw':
          return { ok: true, content: responseJson }
        case 'upstream-error':
          return { ok: false, error: 'UPSTREAM_ERROR' }
        case 'disconnect':
          throw new Error('fake provider disconnected')
        case 'timeout':
          return { ok: false, error: 'TIMEOUT' }
      }
    },
  }
}
