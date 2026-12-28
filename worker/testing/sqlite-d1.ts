/**
 * 测试用 D1 适配：使用 Node 内置 node:sqlite 在内存中执行真实迁移与触发器，
 * 覆盖本地无法启动 Cloudflare D1 的约束语义（ON CONFLICT、触发器、事务回滚）。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import type { D1Database, D1PreparedStatement, D1Result } from '../d1'

class SqliteStatement implements D1PreparedStatement {
  readonly sqlite: DatabaseSync
  readonly query: string
  readonly params: readonly unknown[]

  constructor(sqlite: DatabaseSync, query: string, params: readonly unknown[] = []) {
    this.sqlite = sqlite
    this.query = query
    this.params = params
  }

  bind(...values: unknown[]): D1PreparedStatement {
    return new SqliteStatement(this.sqlite, this.query, values)
  }

  execute<T>(): D1Result<T> {
    const statement = this.sqlite.prepare(this.query)
    const values = this.params as SQLInputValue[]
    if (/^\s*select/iu.test(this.query)) {
      return { results: statement.all(...values) as T[], success: true }
    }
    const result = statement.run(...values)
    return { success: true, meta: { changes: Number(result.changes) } }
  }

  async first<T = Record<string, unknown>>(column?: string): Promise<T | null> {
    const row = this.sqlite.prepare(this.query).get(...(this.params as SQLInputValue[])) as
      | Record<string, unknown>
      | undefined
    if (row === undefined) return null
    if (column !== undefined) return (row[column] ?? null) as T | null
    return row as T
  }

  async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    return this.execute<T>()
  }

  async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    return this.execute<T>()
  }
}

export interface SqliteTestDb {
  readonly db: D1Database
  readonly sqlite: DatabaseSync
}

export function createSqliteTestDb(): SqliteTestDb {
  const sqlite = new DatabaseSync(':memory:')
  const migration = readFileSync(resolve(process.cwd(), 'migrations/0001_product.sql'), 'utf8')
  sqlite.exec(migration)
  const db: D1Database = {
    prepare(query: string): D1PreparedStatement {
      return new SqliteStatement(sqlite, query)
    },
    async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
      const results: D1Result<T>[] = []
      sqlite.exec('BEGIN')
      try {
        for (const statement of statements) {
          if (!(statement instanceof SqliteStatement)) {
            throw new Error('unsupported statement')
          }
          results.push(statement.execute<T>())
        }
        sqlite.exec('COMMIT')
      } catch (error) {
        sqlite.exec('ROLLBACK')
        throw error
      }
      return results
    },
  }
  return { db, sqlite }
}
