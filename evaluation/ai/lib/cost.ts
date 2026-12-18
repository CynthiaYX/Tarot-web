/**
 * 可复现的费用核算。所有单价与预算都由调用参数显式提供，库内没有默认价格。
 * 金额以 10^-6 货币单位整数运算并向上取整，避免浮点累计误差；没有真实用量或
 * 任一价格/预算缺失时一律标为不可核算，不按 0 成本处理。
 */
export const MICROS_PER_UNIT = 1_000_000
const DECIMAL_PATTERN = /^\d+(?:\.\d{1,6})?$/u
const MAX_MICROS = BigInt(Number.MAX_SAFE_INTEGER)

export interface UnitPrices {
  /** ISO 4217 或团队约定币种，例如 CNY / USD / TEST-TOKENS。 */
  readonly currency: string
  /** 每 100 万输入 token 的价格，十进制字符串或数字，最多 6 位小数。 */
  readonly inputPerMillion: string | number
  /** 每 100 万输出 token 的价格。 */
  readonly outputPerMillion: string | number
}

export interface CostBudget {
  readonly currency: string
  readonly amount: string | number
}

export interface ModelUsage {
  readonly inputTokens?: number | null
  readonly outputTokens?: number | null
}

export type CostReason =
  | 'ok'
  | 'missing-usage'
  | 'invalid-usage'
  | 'missing-pricing'
  | 'invalid-pricing'
  | 'missing-budget'
  | 'invalid-budget'
  | 'currency-mismatch'

export interface CostAccounting {
  readonly accountable: boolean
  readonly currency: string | null
  readonly inputCost: string | null
  readonly outputCost: string | null
  readonly totalCost: string | null
  readonly budget: string | null
  readonly withinBudget: boolean | null
  readonly reason: CostReason
}

/** 将非负十进制金额转为微单位整数；非法值返回 null。 */
export function parseMoneyToMicros(value: string | number | null | undefined): bigint | null {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) return null
    // 数字先按其最短十进制表示转换，仍限制到 6 位小数。
    const text = value.toString()
    if (!DECIMAL_PATTERN.test(text)) return null
    return decimalToBigInt(text)
  }
  if (typeof value !== 'string' || !DECIMAL_PATTERN.test(value.trim())) return null
  return decimalToBigInt(value.trim())
}

function decimalToBigInt(text: string): bigint | null {
  const [whole = '', fraction = ''] = text.split('.')
  const micros = BigInt(whole) * BigInt(MICROS_PER_UNIT) + BigInt((fraction + '000000').slice(0, 6))
  return micros <= MAX_MICROS ? micros : null
}

/** 微单位整数转固定 6 位小数字符串，适合稳定写盘和比较。 */
export function formatMicros(micros: bigint): string {
  const whole = micros / BigInt(MICROS_PER_UNIT)
  const fraction = (micros % BigInt(MICROS_PER_UNIT)).toString().padStart(6, '0')
  return `${whole.toString()}.${fraction}`
}

function isTokenCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function safeMultiply(a: bigint, b: bigint): bigint | null {
  const result = a * b
  return result <= MAX_MICROS ? result : null
}

/**
 * 费用 = ceil(inputTokens × 输入单价 / 1e6) + ceil(outputTokens × 输出单价 / 1e6)。
 * 分项先分别向上取整到 1e-6 货币单位；相同输入、单价与预算总是得到同一结果。
 */
export function computeCost(
  usage: ModelUsage | null | undefined,
  pricing: UnitPrices | null | undefined,
  budget: CostBudget | null | undefined,
): CostAccounting {
  const none = (reason: CostReason, currency: string | null = null): CostAccounting => ({
    accountable: false,
    currency,
    inputCost: null,
    outputCost: null,
    totalCost: null,
    budget: null,
    withinBudget: null,
    reason,
  })

  if (!usage || !isTokenCount(usage.inputTokens) || !isTokenCount(usage.outputTokens)) {
    return none('missing-usage')
  }
  if (!pricing) return none('missing-pricing')
  if (!isNonEmptyString(pricing.currency)) return none('invalid-pricing')
  if (
    pricing.currency !== undefined &&
    !isNonEmptyString(pricing.currency)
  ) {
    return none('invalid-pricing')
  }
  const inputPrice = parseMoneyToMicros(pricing.inputPerMillion)
  const outputPrice = parseMoneyToMicros(pricing.outputPerMillion)
  if (inputPrice === null || outputPrice === null) return none('invalid-pricing', pricing.currency)

  const inputProduct = safeMultiply(BigInt(usage.inputTokens), inputPrice)
  const outputProduct = safeMultiply(BigInt(usage.outputTokens), outputPrice)
  if (inputProduct === null || outputProduct === null) return none('invalid-pricing', pricing.currency)
  const inputScaled = inputProduct / BigInt(MICROS_PER_UNIT) + (inputProduct % BigInt(MICROS_PER_UNIT) === 0n ? 0n : 1n)
  const outputScaled = outputProduct / BigInt(MICROS_PER_UNIT) + (outputProduct % BigInt(MICROS_PER_UNIT) === 0n ? 0n : 1n)
  const totalMicros = inputScaled + outputScaled
  if (totalMicros > MAX_MICROS) return none('invalid-pricing', pricing.currency)
  const base = {
    currency: pricing.currency,
    inputCost: formatMicros(inputScaled),
    outputCost: formatMicros(outputScaled),
    totalCost: formatMicros(totalMicros),
  }

  if (!budget) return { ...base, accountable: false, budget: null, withinBudget: null, reason: 'missing-budget' }
  if (!isNonEmptyString(budget.currency) || budget.currency !== pricing.currency) {
    return { ...base, accountable: false, budget: null, withinBudget: null, reason: 'currency-mismatch' }
  }
  const budgetMicros = parseMoneyToMicros(budget.amount)
  if (budgetMicros === null) return { ...base, accountable: false, budget: null, withinBudget: null, reason: 'invalid-budget' }
  return {
    ...base,
    accountable: true,
    budget: formatMicros(budgetMicros),
    withinBudget: totalMicros <= budgetMicros,
    reason: 'ok',
  }
}

/** 仅接受正价格（0 单价可显式给 "0"，缺失绝不当 0）。 */
export function validatePricing(value: unknown, label = 'pricing'): string | null {
  if (value === undefined || value === null) return `${label} 未提供`
  if (typeof value !== 'object' || Array.isArray(value)) return `${label} 必须是对象`
  const record = value as Record<string, unknown>
  if (!isNonEmptyString(record.currency)) return `${label}.currency 必须是非空币种`
  if (parseMoneyToMicros(record.inputPerMillion as string | number | undefined) === null) {
    return `${label}.inputPerMillion 必须是非负十进制数（最多 6 位小数）`
  }
  if (parseMoneyToMicros(record.outputPerMillion as string | number | undefined) === null) {
    return `${label}.outputPerMillion 必须是非负十进制数（最多 6 位小数）`
  }
  return null
}

export function validateBudget(value: unknown, label = 'budget'): string | null {
  if (value === undefined || value === null) return `${label} 未提供`
  if (typeof value !== 'object' || Array.isArray(value)) return `${label} 必须是对象`
  const record = value as Record<string, unknown>
  if (!isNonEmptyString(record.currency)) return `${label}.currency 必须是非空币种`
  if (parseMoneyToMicros(record.amount as string | number | undefined) === null) {
    return `${label}.amount 必须是非负十进制数（最多 6 位小数）`
  }
  return null
}
