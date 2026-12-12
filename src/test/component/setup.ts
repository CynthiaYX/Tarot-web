/**
 * 组件测试全局 setup（`vitest.component.config.ts` 的 `setupFiles`）。
 *
 * 原仓库在这里 `vi.mock('@dcloudio/uni-app')` 并全局注入 `uni` / `wx`。
 * 网页端没有这层运行时，改动两件事：
 *
 *   1. 不再 mock 任何模块 —— 网页端没有需要整体替换的平台 SDK；
 *   2. 换成安装五个浏览器桩（`./browser-stubs`），它们对应的是业务代码真正会碰到的
 *      不可控 API：`matchMedia` / `crypto.getRandomValues` / `localStorage` / `Image` /
 *      `Element.animate`。
 *
 * 安装放 `beforeEach` 而非模块顶层：每个用例都拿到干净的桩，用例之间的
 * 队列、配额失败计数、解码结果互不污染。
 */
import { afterEach, beforeEach, vi } from 'vitest'
import { installBrowserStubs, uninstallBrowserStubs } from './browser-stubs'

beforeEach(() => {
  installBrowserStubs()
})

afterEach(() => {
  // 顺序有讲究：先还原原型与全局，再 restoreAllMocks。
  // 反过来的话 `vi.restoreAllMocks()` 会把桩内部的 `vi.fn()` 一起还原，
  // 让 unstub 阶段读到的 descriptor 与安装时不一致。
  uninstallBrowserStubs()
  vi.restoreAllMocks()
})
