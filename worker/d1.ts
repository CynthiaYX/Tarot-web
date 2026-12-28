/** Worker 使用的最小 D1 绑定表面，避免为两个接口引入 Cloudflare 类型包。 */

export interface D1ResultMeta {
  readonly changes?: number
  readonly duration?: number
}

export interface D1Result<T = unknown> {
  readonly results?: T[]
  readonly success?: boolean
  readonly meta?: D1ResultMeta
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement
  first<T = Record<string, unknown>>(column?: string): Promise<T | null>
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>
  run<T = Record<string, unknown>>(): Promise<D1Result<T>>
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement
  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>
}
