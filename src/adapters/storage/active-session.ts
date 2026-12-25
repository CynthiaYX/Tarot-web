import {
  ReadingSessionValidationError,
  migrateReadingSessionSnapshot,
  validateReadingSessionSnapshot,
  type ReadingSession,
  type ReadingSessionValidationContext,
} from '@/domain/tarot'

/**
 * 活动牌局仓储（localStorage 版）。
 *
 * 读取判定矩阵、写入三步、清除语义与错误码全部逐条继承参考实现，
 * 只把小程序的同步存储 API 换成 `localStorage.*`。两处网页端特有的语义差异：
 *
 * 1. `localStorage.getItem` 返回 `string | null`，**缺失即 `null`**，天然归一为空槽；
 *    因此「非字符串」分支只在端口泛型被误用（测试桩塞对象）时才会走到。
 * 2. 隐私模式或配额超限时 `setItem` 抛 `QuotaExceededError` —— 它不是空数据，
 *    必须映射成 `WRITE_FAILED` 而非「保存成功」。所有读写都在 `try/catch` 内，
 *    异常不会穿透到渲染层。
 *
 * 任何失败路径都不会删除已有的合法快照（业务文档 10 章）。
 */
export const ACTIVE_SESSION_STORAGE_KEY = 'tarot.active-session.v1' as const

export interface ActiveSessionRepository {
  load(): ReadingSession | null
  save(session: ReadingSession): void
  clear(): void
}

export interface SyncStoragePort {
  getStorageSync<T = unknown>(key: string): T
  setStorageSync(key: string, value: unknown): void
  removeStorageSync(key: string): void
}

export type ActiveSessionRepositoryErrorCode =
  | 'READ_FAILED'
  | 'WRITE_FAILED'
  | 'CLEAR_FAILED'

export class ActiveSessionRepositoryError extends Error {
  readonly code: ActiveSessionRepositoryErrorCode

  constructor(code: ActiveSessionRepositoryErrorCode, message: string) {
    super(message)
    this.name = 'ActiveSessionRepositoryError'
    this.code = code
  }
}

export class InvalidActiveSessionSnapshotError extends Error {
  readonly reason: ReadingSessionValidationError['reason']

  constructor(
    reason: ReadingSessionValidationError['reason'],
    message: string,
  ) {
    super(message)
    this.name = 'InvalidActiveSessionSnapshotError'
    this.reason = reason
  }
}

function describeError(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback
}

/**
 * 构造 `localStorage` 端口。
 *
 * 全局访问留在方法体内（不在此处读取 `window.localStorage`）：地址本身不可用
 * （隐私模式、被策略禁用的 iframe）时会抛 `ReferenceError` 或 `SecurityError`，
 * 由仓储的 `try/catch` 归类成 `READ_FAILED` / `WRITE_FAILED` / `CLEAR_FAILED`。
 */
export function createLocalStoragePort(): SyncStoragePort {
  return {
    getStorageSync: <T = unknown>(key: string): T =>
      // `getItem` 只会返回 string 或 null，与端口泛型无关；
      // 缺失时的 null 在 load() 里被判为空槽，不会被当成数据。
      localStorage.getItem(key) as T,
    setStorageSync: (key: string, value: unknown): void => {
      localStorage.setItem(key, String(value))
    },
    removeStorageSync: (key: string): void => {
      localStorage.removeItem(key)
    },
  }
}

export class LocalActiveSessionRepository implements ActiveSessionRepository {
  constructor(
    private readonly context: ReadingSessionValidationContext,
    private readonly storage: SyncStoragePort = createLocalStoragePort(),
  ) {}

  load(): ReadingSession | null {
    let raw: unknown
    try {
      raw = this.storage.getStorageSync(ACTIVE_SESSION_STORAGE_KEY)
    } catch (error) {
      throw new ActiveSessionRepositoryError(
        'READ_FAILED',
        `读取活动牌局失败：${describeError(error, '本地存储不可用')}`,
      )
    }

    // 矩阵第 1 行：null / undefined / '' 是空槽，返回 null 且不提示。
    if (raw === null || raw === undefined || raw === '') {
      return null
    }

    // 矩阵第 3 行：非字符串判非法结构（端口泛型被误用时才会出现）。
    if (typeof raw !== 'string') {
      return this.discardInvalidSnapshot(
        'invalid-shape',
        '活动牌局快照必须是 JSON 字符串',
      )
    }

    // 矩阵第 2 行：纯空白字符串 parse 失败，落到下面的 invalid-json。
    let parsed: unknown
    try {
      parsed = JSON.parse(raw) as unknown
    } catch {
      return this.discardInvalidSnapshot(
        'invalid-json',
        '活动牌局快照不是有效的 JSON',
      )
    }

    // 旧规则正文在验证前剥离，有效牌局保留；损坏的事实仍按原矩阵清除。
    try {
      const migrated = migrateReadingSessionSnapshot(parsed)
      const session = validateReadingSessionSnapshot(migrated.value, this.context)
      if (migrated.changed) {
        try {
          this.storage.setStorageSync(ACTIVE_SESSION_STORAGE_KEY, JSON.stringify(session))
        } catch (error) {
          throw new ActiveSessionRepositoryError(
            'WRITE_FAILED',
            `迁移活动牌局失败：${describeError(error, '本地存储不可用')}`,
          )
        }
      }
      return session
    } catch (error) {
      if (error instanceof ReadingSessionValidationError) {
        return this.discardInvalidSnapshot(error.reason, error.message)
      }
      throw error
    }
  }

  save(session: ReadingSession): void {
    // 写第一步：先校验，失败不触碰存储（旧快照原样保留）。
    try {
      validateReadingSessionSnapshot(session, this.context)
    } catch (error) {
      if (error instanceof ReadingSessionValidationError) {
        throw new InvalidActiveSessionSnapshotError(error.reason, error.message)
      }
      throw error
    }

    // 写第二步：序列化成 JSON 字符串（不是对象）。
    let serialized: string
    try {
      serialized = JSON.stringify(session)
    } catch (error) {
      throw new ActiveSessionRepositoryError(
        'WRITE_FAILED',
        `序列化活动牌局失败：${describeError(error, '牌局无法序列化')}`,
      )
    }

    // 写第三步：落盘，`QuotaExceededError` 归为 WRITE_FAILED。
    try {
      this.storage.setStorageSync(ACTIVE_SESSION_STORAGE_KEY, serialized)
    } catch (error) {
      throw new ActiveSessionRepositoryError(
        'WRITE_FAILED',
        `保存活动牌局失败：${describeError(error, '本地存储不可用')}`,
      )
    }
  }

  clear(): void {
    try {
      this.storage.removeStorageSync(ACTIVE_SESSION_STORAGE_KEY)
    } catch (error) {
      throw new ActiveSessionRepositoryError(
        'CLEAR_FAILED',
        `清除活动牌局失败：${describeError(error, '本地存储不可用')}`,
      )
    }
  }

  /**
   * 丢弃损坏快照。
   *
   * 顺序有讲究：只有在 `removeItem` **成功之后**才抛「已清除」的 typed error。
   * 删除失败时抛 `CLEAR_FAILED`，绝不谎称已经清理干净 —— 否则上层会以为槽位空了，
   * 下次启动又会读到同一份坏数据。
   */
  private discardInvalidSnapshot(
    reason: ReadingSessionValidationError['reason'],
    message: string,
  ): never {
    try {
      this.storage.removeStorageSync(ACTIVE_SESSION_STORAGE_KEY)
    } catch (error) {
      throw new ActiveSessionRepositoryError(
        'CLEAR_FAILED',
        `清除损坏活动牌局失败：${describeError(error, '本地存储不可用')}`,
      )
    }
    throw new InvalidActiveSessionSnapshotError(reason, message)
  }
}

export function createDefaultActiveSessionRepository(
  context: ReadingSessionValidationContext,
): ActiveSessionRepository {
  return new LocalActiveSessionRepository(context)
}
