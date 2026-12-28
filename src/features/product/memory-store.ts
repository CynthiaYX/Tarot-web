import type { ProductKeyValueStore, ProductKeyValueTransaction } from './store'

interface StagedEntry {
  readonly deleted: boolean
  readonly value?: unknown
}

function clone<T>(value: T): T {
  return value === undefined ? value : (structuredClone(value) as T)
}

/**
 * 事务串行化的内存键值实现：用于测试，以及 IndexedDB 不可用时的反馈草稿降级。
 * 写入只在事务回调成功后整体提交；回调抛错则丢弃暂存区。
 */
export class MemoryProductStore implements ProductKeyValueStore {
  private readonly data = new Map<string, unknown>()
  private chain: Promise<void> = Promise.resolve()

  transact<T>(work: (tx: ProductKeyValueTransaction) => Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      const staged = new Map<string, StagedEntry>()
      const tx: ProductKeyValueTransaction = {
        get: async <V>(key: string): Promise<V | undefined> => {
          const pending = staged.get(key)
          if (pending !== undefined) {
            return pending.deleted ? undefined : (clone(pending.value) as V)
          }
          if (!this.data.has(key)) return undefined
          return clone(this.data.get(key)) as V
        },
        set: async (key: string, value: unknown): Promise<void> => {
          staged.set(key, { deleted: false, value: clone(value) })
        },
        delete: async (key: string): Promise<void> => {
          staged.set(key, { deleted: true })
        },
      }
      const result = await work(tx)
      for (const [key, entry] of staged) {
        if (entry.deleted) this.data.delete(key)
        else this.data.set(key, entry.value)
      }
      return result
    }
    const result = this.chain.then(run, run)
    this.chain = result.then(
      () => undefined,
      () => undefined,
    )
    return result
  }
}
