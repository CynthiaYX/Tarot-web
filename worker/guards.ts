import type { RateLimiterBinding } from './config'

export interface RateLimitRequest {
  /** Cloudflare 传入的匿名客户端键；仅用于限流，不写日志。 */
  readonly clientKey: string
}

export interface RateLimitDecision {
  readonly allowed: boolean
  /** 建议客户端等待的秒数（可选）。 */
  readonly retryAfterSeconds?: number
}

export interface RateLimitGuard {
  check(request: RateLimitRequest): Promise<RateLimitDecision> | RateLimitDecision
}

export interface BudgetReservation {
  readonly modelId: string
  /** 本次调用按 max_tokens 计算的最坏输出 token 数。 */
  readonly estimatedMaxOutputTokens: number
}

export interface BudgetDecision {
  readonly allowed: boolean
}

export interface BudgetGuard {
  reserve(reservation: BudgetReservation): Promise<BudgetDecision> | BudgetDecision
}

/**
 * 边缘限流守卫：委托给 Cloudflare Rate Limiting binding，原子计数在平台侧，
 * 不依赖单 isolate 内存。binding 缺失/调用失败由上层 fail-closed 处理。
 */
export function createBindingRateLimitGuard(binding: RateLimiterBinding): RateLimitGuard {
  return {
    async check(request) {
      const result = await binding.limit({ key: request.clientKey })
      return { allowed: result.success === true }
    },
  }
}

/**
 * 供应商硬预算守卫。
 *
 * 这是一个显式声明守卫：操作者必须在模型供应商后台设置了无法超支的硬上限
 * （月度/每日/项目额度或等价的计费保护），并把 AI_PROVIDER_HARD_BUDGET_CONFIGURED
 * 设为 "true"。Worker 无法在本机验证供应商后台状态，因此它只负责“缺少声明就
 * 拒绝启用”；它不是跨实例原子计费。若需要按调用实时扣减预算，请替换此守卫。
 */
export function createProviderHardBudgetDeclarationGuard(
  hardBudgetConfigured: boolean,
): BudgetGuard {
  return {
    reserve() {
      return { allowed: hardBudgetConfigured === true }
    },
  }
}
