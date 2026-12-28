export interface SyncStoragePort {
  getStorageSync<T = unknown>(key: string): T
  setStorageSync(key: string, value: unknown): void
  removeStorageSync(key: string): void
}

/** 延迟访问 localStorage，隐私模式、配额或禁用错误交给仓储分类。 */
export function createLocalStoragePort(): SyncStoragePort {
  return {
    getStorageSync: <T = unknown>(key: string): T => localStorage.getItem(key) as T,
    setStorageSync: (key, value) => localStorage.setItem(key, String(value)),
    removeStorageSync: (key) => localStorage.removeItem(key),
  }
}
