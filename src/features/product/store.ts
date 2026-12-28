/**
 * 产品本地状态的最小键值事务表面：
 * - 统计同意只存在独立的 localStorage 键中，不写入这里。
 * - 统计队列/访问状态与反馈草稿使用独立键，不共享可关联的长期 ID。
 */
export interface ProductKeyValueTransaction {
  get<T = unknown>(key: string): Promise<T | undefined>
  set(key: string, value: unknown): Promise<void>
  delete(key: string): Promise<void>
}

export interface ProductKeyValueStore {
  transact<T>(work: (tx: ProductKeyValueTransaction) => Promise<T>): Promise<T>
}

export const PRODUCT_DB_NAME = 'tarot-product'
export const PRODUCT_DB_VERSION = 1
const OBJECT_STORE = 'kv'

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('indexeddb-request-failed'))
  })
}

/** 浏览器 IndexedDB 适配；不支持或被禁用时 open 失败，由调用方决定降级。 */
export function createIndexedDbProductStore(
  dbName: string = PRODUCT_DB_NAME,
): ProductKeyValueStore {
  let dbPromise: Promise<IDBDatabase> | null = null

  function openDb(): Promise<IDBDatabase> {
    if (typeof indexedDB === 'undefined') {
      return Promise.reject(new Error('indexeddb-unavailable'))
    }
    if (dbPromise === null) {
      dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(dbName, PRODUCT_DB_VERSION)
        request.onupgradeneeded = () => {
          const db = request.result
          if (!db.objectStoreNames.contains(OBJECT_STORE)) {
            db.createObjectStore(OBJECT_STORE)
          }
        }
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error ?? new Error('indexeddb-open-failed'))
        request.onblocked = () => reject(new Error('indexeddb-blocked'))
      }).catch((error: unknown) => {
        dbPromise = null
        throw error
      })
    }
    return dbPromise
  }

  return {
    async transact<T>(work: (tx: ProductKeyValueTransaction) => Promise<T>): Promise<T> {
      const db = await openDb()
      return new Promise<T>((resolve, reject) => {
        let settled = false
        let result: T
        let transaction: IDBTransaction
        try {
          transaction = db.transaction(OBJECT_STORE, 'readwrite')
        } catch (error) {
          reject(error)
          return
        }
        const objectStore = transaction.objectStore(OBJECT_STORE)

        transaction.oncomplete = () => {
          if (settled) return
          settled = true
          resolve(result)
        }
        const fail = () => {
          if (settled) return
          settled = true
          reject(transaction.error ?? new Error('indexeddb-transaction-failed'))
        }
        transaction.onerror = fail
        transaction.onabort = fail

        const tx: ProductKeyValueTransaction = {
          async get<V>(key: string): Promise<V | undefined> {
            const value = await requestResult(objectStore.get(key))
            return value === undefined ? undefined : (value as V)
          },
          async set(key: string, value: unknown): Promise<void> {
            await requestResult(objectStore.put(value, key))
          },
          async delete(key: string): Promise<void> {
            await requestResult(objectStore.delete(key))
          },
        }

        work(tx).then(
          (value) => {
            result = value
          },
          (error: unknown) => {
            if (!settled) {
              settled = true
              reject(error)
            }
            try {
              transaction.abort()
            } catch {
              // 已结束的事务无法中止时忽略。
            }
          },
        )
      })
    },
  }
}
