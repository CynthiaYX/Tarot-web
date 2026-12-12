import { expect, it } from 'vitest'

/**
 * 步骤 0 冒烟用例（node 环境）。
 *
 * 存在理由：`vitest run` 在零测试文件时以 exit 1 失败（`No test files found`），
 * 而步骤 0 还没有业务测试。这个文件同时验证三件事：
 *
 *   1. `vitest.config.ts` 的 include 通配真的收得到 src 下的 `.test.ts`；
 *   2. `environment: 'node'` 生效（没有 DOM）；
 *   3. 上游 `restoreMocks` 等配置不会让最小用例失败。
 *
 * 步骤 1 引入 domain 的真实用例后，本文件可以删除。
 */
it('收集到 src 下的 .test.ts 用例', () => {
  expect(1 + 1).toBe(2)
})

it('运行在 node 环境，没有 DOM', () => {
  expect(typeof globalThis.document).toBe('undefined')
  expect(typeof globalThis.window).toBe('undefined')
})
