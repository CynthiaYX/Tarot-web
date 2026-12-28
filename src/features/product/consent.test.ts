import { describe, expect, it } from 'vitest'
import { CONSENT_STORAGE_KEY, ConsentController, type ConsentStorage } from './consent'

function memoryStorage(initial: Record<string, string> = {}): ConsentStorage {
  const data = new Map(Object.entries(initial))
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value)
    },
    removeItem: (key) => {
      data.delete(key)
    },
  }
}

describe('统计同意控制器', () => {
  it('读取已保存的明确选择；未选择/损坏值均为 null', () => {
    expect(new ConsentController(memoryStorage({ [CONSENT_STORAGE_KEY]: 'granted' })).choice.value).toBe('granted')
    expect(new ConsentController(memoryStorage({ [CONSENT_STORAGE_KEY]: 'denied' })).choice.value).toBe('denied')
    expect(new ConsentController(memoryStorage()).choice.value).toBeNull()
    expect(new ConsentController(memoryStorage({ [CONSENT_STORAGE_KEY]: 'yes' })).choice.value).toBeNull()
    expect(new ConsentController(null).choice.value).toBeNull()
  })

  it('decide 持久化并通知；相同选择不重复通知；reset 回到未选择', () => {
    const storage = memoryStorage()
    const controller = new ConsentController(storage)
    const seen: (string | null)[] = []
    const unsubscribe = controller.subscribe((choice) => seen.push(choice))

    controller.decide('denied')
    expect(controller.choice.value).toBe('denied')
    expect(storage.getItem(CONSENT_STORAGE_KEY)).toBe('denied')
    controller.decide('denied')
    expect(seen).toEqual(['denied'])

    controller.decide('granted')
    expect(seen).toEqual(['denied', 'granted'])
    controller.reset()
    expect(controller.choice.value).toBeNull()
    expect(storage.getItem(CONSENT_STORAGE_KEY)).toBeNull()
    expect(seen).toEqual(['denied', 'granted', null])
    controller.reset()
    expect(seen).toHaveLength(3)

    unsubscribe()
    controller.decide('denied')
    expect(seen).toHaveLength(3)
  })

  it('存储抛错时仍尊重本页选择，不崩溃', () => {
    const broken: ConsentStorage = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
      removeItem: () => {
        throw new Error('blocked')
      },
    }
    const controller = new ConsentController(broken)
    expect(controller.choice.value).toBeNull()
    controller.decide('granted')
    expect(controller.choice.value).toBe('granted')
    controller.reset()
    expect(controller.choice.value).toBeNull()
  })
})
