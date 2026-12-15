# 塔罗自我探索 · 网页版迁移计划

> 文档状态：迁移计划（可执行，v1.1）
> 适用仓库：`D:\private\Tarot-web`（网页端新建仓库）
> 参考实现：`D:\private\Tarot`，分支 `develop`，基线 `5221a29609827fc1264f74ec209da603aa50aaac`
> 业务契约：[`00-tarot-business-flow.md`](00-tarot-business-flow.md)（下称「业务文档」）
> 交付物：本文档 + 架构文档 + 部署文档，共三份 Markdown。**不含业务代码。**
> 架构与技术栈定版：[`01-web-architecture.md`](01-web-architecture.md)（下称「架构文档」）
> Cloudflare 部署定版：[`02-cloudflare-deployment.md`](02-cloudflare-deployment.md)（下称「部署文档」）

## 0. 元信息与阅读方式

三份文档的分工：

| 文档 | 回答什么问题 | 什么时候读 |
| --- | --- | --- |
| 本文（`00`） | 迁移的**行为契约**与**执行顺序**：哪些原样搬、哪些改写、按什么步骤做、每步的完成门槛 | 全程 |
| `01-web-architecture.md` | 技术**栈与架构**：每个依赖的确切版本与选型理由、分层依赖方向、端口契约、数据流、样式与动效、工程配置与质量门 | 步骤 0 之前通读；写代码时查 |
| `02-cloudflare-deployment.md` | **部署**：Cloudflare 上的托管形态、`wrangler` 配置、SPA 回退语义、缓存头、CI/CD、上线与回滚 | 步骤 9 之前通读 |

本文档回答两个问题，且只回答这两个：

- **A. 技术架构确认**：把参考实现（uni-app 编译到微信小程序）的每一处平台依赖，替换为浏览器端明确、可评审、不留待定的方案（第 3 章）。
- **B. 业务流程确认**：把业务文档里的行为契约固化为网页端必须遵守的判定表、事实表和验收点，并写明哪些地方网页端**不改**（第 4 章）。

第 5 章是源到目标的迁移矩阵，第 6 章是步骤 0–9 的可执行拆解，第 7 章是发布验收清单，第 8 章是风险与未验证边界，第 9 章是假设与待确认。

阅读顺序建议：先读第 2 章的约束（决定后面所有取舍），再读第 3、4 章的结论表，最后按第 6 章逐步实施。**具体版本号与配置原文不在本文重复，见架构文档与部署文档。**

## 1. 文档目的与迁移目标

### 1.1 一句话目标

在浏览器中复刻一条与小程序**行为等价**的端到端塔罗业务闭环：

```
首页 → 问题确认 → 洗牌 → 切牌 → 铺牌抽三张 → 落位翻牌 → 本地规则解牌 → 结果页
```

并且做到：刷新不丢牌局、直链守规则、牌面缺失不影响文字解读、关闭动效后流程完全正常。

### 1.2 迁移不等于重写

参考实现的领域层与内容层是**零平台依赖的纯 TypeScript**，可原样移植；真正需要新写的只有最外圈的适配器、路由、页面与样式单位体系。这一判断有 grep 证据支撑（见 2.2），不是估计。

因此本文档的默认策略是：**能原样移植的绝不重写，必须重写的绝不留壳**。

### 1.3 四条工作流规则

1. 每一步开始前运行 `git status --short`，确认工作区状态；用户已有的未提交内容一律视为用户工作。
2. 每步只做该步规定的事，不顺手重构无关代码、不顺手格式化。
3. 每步必须「实现 → 聚焦测试 → 通过 → 检查 scoped diff」，未达完成门槛不得进入下一步。
4. 无法验证的项（真机手感、正式素材、跨端一致性）必须**明确记为未验证边界**，不得含糊带过。

### 1.4 首版范围

包含：首页、问题确认、单个沉浸式占卜页、结果页、本地规则解牌、活动牌局本地持久化与恢复、安全边界、结构化结果展示。

不包含：登录、账号、AI 解牌、支付/权益、埋点与行为采集、历史牌局列表、牌局服务端同步、任何云服务或后端接口。

## 2. 输入与约束

### 2.1 目标仓库现状（本轮实测）

| 项 | 实测结果 |
| --- | --- |
| 工作目录 | `D:\private\Tarot-web` |
| 分支 | `main`，1 commit（`ce1b46c chore(repo): 初始化仓库，加入业务契约与网页端迁移计划`） |
| 已跟踪文件 | `README.md`、`.editorconfig`、`.gitattributes`、`.gitignore`、`docs/00-tarot-business-flow.md`、`docs/00-web-migration-plan.md` |
| 本轮新增（未提交） | `docs/01-web-architecture.md`、`docs/02-cloudflare-deployment.md`，以及 `00` 与 `README.md` 的回填 |
| 不存在 | `package.json`、`src/`、`public/`、`node_modules/`、`dist/`、`wrangler.jsonc` |

结论：目标仓库已有文档基线，**业务代码尚未开始**；本轮的产出是架构与部署两份定版文档，工程初始化仍按第 6 章「步骤 0」执行。

### 2.2 参考实现事实清单

> **读法提醒**：本节记录的是**原小程序（参考实现）**的实测结果，用于判断迁移成本，不代表目标工程的技术栈。目标工程的版本定版见 `01-web-architecture.md` 第 2 章。

技术栈（原仓库 `package.json` 实测）：

| 项 | 版本 |
| --- | --- |
| Node | `>=20.19.0`（本机 v24.19.0，npm 11.17.0，pnpm 9.9.0） |
| Vue | `3.5.41` |
| TypeScript | `4.9.5`（`strict: true`、`noEmit: true`） |
| Vite | `5.2.8`（固定，与 DCloud 模板同批次） |
| Pinia | `2.3.1` |
| vue-tsc | `1.0.24` |
| Vitest | `3.2.6`（node 环境 + happy-dom 组件测试双配置） |
| Sass | `1.103.1` |
| 编译器 | `@dcloudio/vite-plugin-uni` `3.0.0-5020420260813003` |
| 工作区 | npm workspaces：`packages/*`、`cloudfunctions/*` |
| 端 | 仅 `mp-weixin` |

代码规模（`find`/`wc -l` 实测，含测试）：

| 层 | 行数 | 说明 |
| --- | --- | --- |
| `src/domain/tarot` | 2,275 | 纯 TS 领域层，10 个文件 + 3 个测试 |
| `src/content/tarot` | 1,220 | 纯 TS 内容层，7 个文件 + 2 个测试 |
| `src/features/reading` | 2,766 | 流程编排、路由、安全、解牌、资源状态（含测试） |
| `src/adapters` | 1,561 | 随机 / 存储 / 资源适配器 |
| `src/components` | 2,961 | 首页视觉、问题表单、结果视图、牌桌渲染器 |
| `src/pages` | 2,562 | 4 个页面 |
| `src/stores` | 668 | app + reading 两个 Pinia Store |
| 合计 | 81 个 `.ts`/`.vue` 文件 | 28 个测试文件 |

**平台耦合边界（迁移范围的硬事实）** —— 只有以下 15 个文件接触 `uni` / `wx` / `@dcloudio`：

| 文件 | 触碰方式 |
| --- | --- |
| `src/App.vue` | `onLaunch` |
| `src/adapters/assets/runtime.ts` | `uni.getImageInfo` |
| `src/adapters/random/runtime.ts` | `wx.getRandomValues` |
| `src/adapters/storage/active-session.ts` | `uni.get/set/removeStorageSync` |
| `src/pages/index/index.vue` | `onShow`、`uni.navigateTo`、`uni.showModal` |
| `src/pages/reading/question.vue` | `onShow`、`uni.redirectTo` |
| `src/pages/reading/session.vue` | `onShow`、`onHide`、`uni.redirectTo`、`uni.showToast` |
| `src/pages/reading/result.vue` | `onShow`、`uni.redirectTo`、`uni.showModal` |
| 4 个页面测试 `*.component.spec.ts` | 依赖 `uni` 桩 |
| `src/features/reading/app-bootstrap.test.ts` | 依赖 `uni` 存储桩 |
| `src/test/component/setup.ts` | 全局注入 `uni` / `wx` 桩 |
| `src/test/component/uni-mock.ts` | 提供 `uni` / `wx` 桩（`vi.mock('@dcloudio/uni-app')`） |

经 `grep -rlE "uni\.|@dcloudio|declare const wx"` 验证：`src/domain/tarot`、`src/content/tarot`、`src/features/reading`（除 `app-bootstrap.test.ts`）、`src/stores` 中**没有任何**平台引用。这是「原样移植」的可行性依据。

### 2.3 业务文档提供的行为契约

`00-tarot-business-flow.md` 共 14 章，网页端必须对齐的部分：

| 章 | 内容 | 网页端用途 |
| --- | --- | --- |
| 1 | 产品定位、四类禁止表达、语气、内容状态声明 | 文案底线 |
| 2 | 参与者、4 个页面、占卜页不跳页、首页「开始一次新探索」 | 页面结构 |
| 3 | 主流程、十阶段状态机、三个回退口、并发幂等 | 状态机 |
| 4 | 十个阶段的分阶段详述 | 页面交互 |
| 5 | 抽牌映射、牌阵、78 张牌组、正逆位、洗牌公平性、单一活动牌局 | 领域规则 |
| 6 | 主题、四类安全拦截、问题规范化 | 合规核心 |
| 7 | 规则解牌（人工牌义、主题完整覆盖、显式共享线索对照、自检） | 解牌引擎 |
| 8 | 结果页信息架构（9 个区块顺序固定） | 结果页 |
| 9 | 快照稳定性、恢复策略、非法快照、阶段事实合法性表、路由守卫 | 恢复与守卫 |
| 10 | 异常与降级总表 | 验收点 |
| 11 | 固定文案清单 | 文案归属 |
| 12 | 业务数据契约字段语义 | 类型对齐 |
| 13 | 边界与演进（明确不做 + 未来可加） | 范围控制 |
| 14 | 术语表、版本号当前值、实现优先级建议 | 术语与版本 |

### 2.4 用户已确认的三项决策（不再重开）

| # | 决策 | 落地方式 |
| --- | --- | --- |
| 1 | **网页形态：全响应式适配桌面** | 不做「手机框居中」；建立断点表与桌面重排（见 3.10） |
| 2 | **两处可定业务行为：都不做，完全保持小程序现有行为** | 首页「开始一次新探索」不加覆盖确认框；`selecting → ready` 的「重来一次」不放出入口（见 4.3） |
| 3 | **交付位置：`docs/00-web-migration-plan.md`（单文件）** | 本文档 |

### 2.5 版本契约（当前值；牌义版本已升级至 v0.3，引擎为 v2）

| 项 | 当前值 | 来源 |
| --- | --- | --- |
| 数据契约版本 | `tarot-schema-v1` | `src/content/tarot/metadata.ts` |
| 牌义内容版本 | `tarot-content-v0.3` | 同上 |
| 内容审核状态 | `editorial-draft` | 同上 |
| 牌阵版本 | `spread-v1` | 同上 |
| 解牌引擎版本 | `tarot-engine-v2` | `src/domain/tarot/versions.ts` |
| 文案模板版本 | 已退役（无需匹配此版本；固定引导文案在 `src/content/tarot/reading-copy.ts`） | 业务文档 14.2 |
| 资源清单版本 | `tarot-assets-v0.1-draft` | `src/content/tarot/asset-manifest.ts` |
| 牌面素材发布版本 | `tarot-content-v0.1-draft`（与牌义版本独立） | `src/content/tarot/metadata.ts`、`asset-release.ts` |
| 本地存储键 | `tarot.active-session.v1` | `src/adapters/storage/active-session.ts:8` |

网页端可以定义自己的版本号体系，但**必须同样具备「版本不匹配即不兼容」的判定**，否则旧牌局会用新牌义重算出用户没见过的解读。当前旧快照不自动迁移：清除并提示「解读内容或规则已更新，旧版牌局不能沿用，已清除，请重新开始。」。牌面 URL 的目录版本升级不影响 78 张牌的 `cardId`；不要改动已发布素材路径。

## 3. 技术架构确认（A 部分）

### 3.1 架构结论总表

每一行都是**决定**，不是候选。依据列写明为什么这样选、为什么不选备选。

| 维度 | 决策 | 依据 |
| --- | --- | --- |
| 目标端 | 浏览器 SPA（桌面优先的全响应式），无后端 | 用户决策 1；业务文档 13.1 明确本期不做服务端 |
| 框架 | **Vue 3.5.47 + Vite 8.4.2 + TypeScript 5.9.3（严格）+ Pinia 4.1.0 + Vue Router 5.7.1 + SCSS** | `domain`/`content`/`features`/`stores` 四层非测试代码共 4,568 行（1,666 + 1,038 + 1,583 + 281），零平台依赖纯 TS，可原样移植；换框架等于重写已验证逻辑，无收益。版本定版与取舍见 `01-web-architecture.md` §2 |
| 渲染层 | 普通 DOM + CSS，不引 Three.js / Canvas / WebGL | 参考实现是 `view`/`image` + CSS 合成动画；业务文档要求关闭动效后流程完全正常 |
| 分层 | 领域/内容/功能/Store 原样；适配器、页面、路由、样式重写 | 只有最外圈接触平台（2.2 的 15 个文件） |
| 随机 | `WebCryptoRandomSource`（`crypto.getRandomValues`）+ 分块缓冲 + `MathRandomSource` 降级 | 拒绝采样算法 `randomInt()` 已在领域层且与平台无关，网页端只换熵来源 |
| 存储 | `localStorage`，键名与校验矩阵完全沿用 | 业务文档 9.3 的「非法即清除，不做迁移」策略必须继承 |
| 资源 | `Image()` + `decode()` 加载，超时与错误分类沿用 | `uni.getImageInfo` 语义可 1:1 映射 |
| 路由 | Vue Router 5 `createWebHistory`，守卫直接复用三个纯函数 | 业务文档 9.5 要求直链守规则；判断逻辑已与平台解耦 |
| 启动恢复 | `main.ts` 中 `mount` 之前调用一次 `bootstrapReadingStore` | 保持「一次冷启动只读一次活动槽」 |
| 样式单位 | rpx 全量换算为 `calc(var(--rpx-unit) * N)` | 参考实现无响应式断点，桌面适配必须重建单位体系 |
| 桌面布局 | 三断点：`<768` 单列 / `768–1023` 居中 / `≥1024` 真桌面重排 | 用户决策 1 |
| 动效 | CSS transform + Web Animations API，保留三模式与时长表 | 时长表属于行为契约 |
| 标签映射 | `view→div`、`text→span`、`image→img` 等 7 条映射 | 实测标签用量见 3.9 |
| 工具链 | Node ≥22.19、npm（无 workspace）、ESLint flat、`vue-tsc`、Vitest 双配置、wrangler | 复用参考质量范式，去掉微信专属项；Node 下限由 `wrangler@4.173.1` 的 `engines` 定 |
| E2E | Playwright，覆盖三条链路 | 业务文档第 9 章是「网页端最容易漏」的一章 |
| 明确不做 | 登录、AI、支付、埋点、历史列表、服务端同步、后端、`packages/contracts` | 业务文档 13.1 |

### 3.2 目录结构

```text
src/
├─ domain/tarot/          # 原样移植：类型、状态机、随机、校验、结果契约
├─ content/tarot/         # 78 张牌、三牌阵、五主题人工牌义、受控线索目录、元数据、资源清单
├─ features/reading/      # 原样移植：流程编排、路由判定、安全、解牌、资源状态、断点窗口
├─ stores/                # 原样移植：app、reading（仅替换依赖注入类型）
├─ adapters/
│  ├─ random/web-crypto.ts    # 重写：Web Crypto 随机源
│  ├─ storage/local-session.ts# 重写：localStorage 仓储
│  └─ assets/image-loader.ts  # 重写：Image/decode 加载器
├─ components/            # Vue 视图组件：home / reading / tarot-deck
├─ views/                 # 重写：HomeView / QuestionView / ReadingView / ResultView
├─ router/                # 重写：路由表与守卫胶水
├─ styles/                # 重写：令牌、rpx 函数、断点
└─ main.ts                # 重写：创建应用、装 Pinia、装路由、启动恢复
```

依赖方向严格单向：`views → components → features → domain/content`，`adapters` 只被 `stores`/`features` 的注入点引用。`domain` 与 `content` **禁止**导入 Vue、Pinia、路由、浏览器 API。`features` **禁止运行时导入 `stores`**，只允许 `import type`（参考实现里就两条，全是类型引用）；这条由 ESLint `no-restricted-imports` + `allowTypeImports` 拦，见 `01-web-architecture.md` §8.5。

> 上面只列 `src/`。仓库级完整目录树（含 `index.html`、三个 `tsconfig`、`public/_headers`、`e2e/`、`scripts/`）见 `01-web-architecture.md` §4；每项工程配置的原文见该文 §13。

### 3.3 随机适配器

接口（领域层已定义，不改）：

```ts
interface RandomSource {
  nextUint32(): number
  nextBoolean(): boolean
}
```

网页端实现：

```ts
// adapters/random/web-crypto.ts
const BYTES_PER_UINT32 = 4
const MAX_RANDOM_BYTES_PER_REQUEST = 1024 * 1024   // 与参考实现同值

class WebCryptoBufferedRandomSource {
  prepare(count: number): Promise<void> // 预取到缓冲，单次请求不超过 1 MiB
  nextUint32(): number                  // 缓冲耗尽抛 BUFFER_EXHAUSTED
  nextBoolean(): boolean                // (nextUint32() & 1) === 1
}
```

规则：

1. 熵来源只允许 `globalThis.crypto.getRandomValues`。
2. `crypto` 不可用或抛错时，降级到 `MathRandomSource`（领域层已有），并把运行模式标记为 `pseudo-random` 上报到 UI 状态；**不得**静默降级而不告知。
3. 错误码沿用：`UNAVAILABLE / PROVIDER_FAILED / BUFFER_EXHAUSTED / INVALID_DATA`。
4. 洗牌入口 `ReadingFlow.startShuffle()` 在推进阶段前先 `prepare(256)`（与参考一致），保证洗牌 + 三次正逆位判定有足够熵。
5. **禁止**用 `Math.floor(Math.random() * 78)` 或 `% 78` 取下标；必须走领域层 `randomInt(maxExclusive, source)` 的拒绝采样。

### 3.4 存储适配器

接口（`ActiveSessionRepository`，不改）：

```ts
interface ActiveSessionRepository {
  load(): ReadingSession | null
  save(session: ReadingSession): void
  clear(): void
}
```

网页端 `LocalActiveSessionRepository` 的读取判定矩阵（**逐条继承**，不得放宽）：

| 读到的原始值 | 处理 | 是否提示损坏 |
| --- | --- | --- |
| `null` / `undefined` / 空字符串 | 返回 `null`（空槽） | 否 |
| 仅含空白的字符串 | 判定非法 JSON | 是 |
| 非字符串（对象、数字等） | 判定非法结构，安全清除 | 是 |
| 非合法 JSON 字符串 | 判定非法 JSON，安全清除 | 是 |
| 结构不通过 `validateReadingSessionSnapshot` | 按 `error.reason` 安全清除 | 是 |
| 版本字段任一不匹配 | 判定不兼容，安全清除，不做迁移 | 是 |

写入：先校验会话（失败抛 `InvalidActiveSessionSnapshotError`），再 `JSON.stringify`（失败抛 `WRITE_FAILED`），最后 `localStorage.setItem`（失败抛保存失败）。清除：`localStorage.removeItem`，失败抛清除失败并保留内存事实。

额外要求：

- `localStorage` 可能因隐私模式或配额抛错；所有读写都包 `try/catch`，不得让异常穿透到渲染层。
- 键名固定 `tarot.active-session.v1`，不做多键分片。
- **绝不**为腾空间删除牌局快照（业务文档 10 章）；牌面缓存走内存 `Map`，刷新即失效，不占持久化配额。

### 3.5 资源适配器

接口（`CardAssetLoader`，不改）：

```ts
interface CardAssetLoader {
  load(entry: CardAssetManifestEntry, options: { timeoutMs: number }): Promise<CardAssetLoadResult>
}
```

网页端 `ImageCardAssetLoader`：

```ts
load(entry, { timeoutMs = 8000 }) {
  const image = new Image()
  image.src = entry.url
  // 超时 → CardAssetLoadError('TIMEOUT')
  // image.naturalWidth 可用后 decode() 成功 → { path: entry.url, width, height }
  // 失败按 classifyImageError 归类为 OFFLINE / NOT_FOUND / UNKNOWN
}
```

规则：

- 错误分类沿用四类：`TIMEOUT / OFFLINE / NOT_FOUND / UNKNOWN`，文案与占位资源不变。
- 资源地址仍由 `createCardAssetManifest(VITE_TAROT_ASSET_BASE_URL)` 生成；`baseUrl` 为空时 `url` 为空字符串，`CardAssetAdapter` 走 `unconfigured` → 骨架占位，页面显示「开发占位牌面」。
- 缓存键仍为 `` `${contentVersion}:${hash}:${cardId}` ``，缓存只在内存。
- 牌面失败**不影响**文字解读（业务文档 8 章），重试失败提示「牌面重试暂时失败，但文字解读仍然可用。」
- 需要 `crossOrigin = 'anonymous'` 仅在启用 CDN 且需要读像素时才设置；默认不设置，避免无谓的 CORS 失败。

### 3.6 路由与守卫

路由表：

| 路径 | 视图 | 对应原页面 |
| --- | --- | --- |
| `/` | `HomeView` | `pages/index/index` |
| `/question` | `QuestionView` | `pages/reading/question` |
| `/reading` | `ReadingView` | `pages/reading/session` |
| `/result` | `ResultView` | `pages/reading/result` |

守卫实现原则：**判断逻辑全部来自 `features/reading/routes.ts` 的三个纯函数**，路由守卫只做「取判定 → 执行跳转 → 传递文案」。

| 纯函数 | 用途 |
| --- | --- |
| `routeForContinue(session)` | 「继续上次」的目标路径 |
| `guardSessionRoute(session)` | 进入 `/reading` 前的准入 |
| `guardResultRoute(session)` | 进入 `/result` 前的准入 |

守卫行为（对应业务文档 9.5）：

| 访问 | 条件 | 不满足时 |
| --- | --- | --- |
| `/reading` | 有活动牌局且阶段不是 `question`/`completed` | 无牌局 → `/` + 「当前没有可以恢复的活动牌局。」；`question` → `/question`；`completed` → `/result` |
| `/result` | 阶段 `completed` 且有结果 | → `/` + 「当前还不能查看结果，请先完成一次牌局。」 |
| 未知路径 | — | → `/` |

补充要求：

- 使用 `createWebHistory`，SPA fallback **已定型**：由 Cloudflare Workers 静态资产的 `assets.not_found_handling: "single-page-application"` 提供（见 3.12 与 `02-cloudflare-deployment.md` §4）。因此**不采用 hash 模式，也不写 `404.html` 重定向方案**。
- 守卫必须在**恢复完成之后**执行，否则冷启动直链会先被判成「无牌局」。
- 页面内跳转统一走 `router.push/replace`，不再有「页面栈」概念；原 `redirectTo` → `router.replace`，原 `navigateTo` → `router.push`。
- 弹窗与提示：`uni.showModal` → 本项目自建 `ConfirmDialog` 组件（Promise 化），`uni.showToast` → 自建 `Toast` 组件。**不引入第三方 UI 库**，避免样式与设计令牌冲突。

### 3.7 启动与生命周期

原实现：`App.vue` 的 `onLaunch` 是唯一恢复点；页面 `onShow` 只做路由准入与 UI 刷新。

网页端：

```ts
// main.ts
const app = createApp(App)
const pinia = createPinia()
app.use(pinia)
app.use(router)
bootstrapReadingStore(readReadingStore())   // mount 之前，唯一一次
app.mount('#app')
```

- 恢复只发生一次；`router.isReady()` 之后再执行首次导航，保证守卫看到的是恢复后的 Store。
- 原 `onHide`（页面隐藏）在网页端对应 `visibilitychange` / `pagehide`；但由于快照只在稳定事实写入，隐藏时**不需要**额外落盘，仅用于丢弃 `pendingDrawnCard` 等瞬时态。
- 刷新等价于一次新的冷启动：必须能从快照恢复到对应阶段，且 `shuffling` / `spreading` 走「跳过」而不是「重播」。

### 3.8 状态管理

| Store | 内容 | 与参考实现的差异 |
| --- | --- | --- |
| `app` | 应用名、运行状态 | 仅把 `architectureSummary` 文案改为网页技术栈 |
| `reading` | 活动牌局、恢复状态、资源可用性 | 依赖注入类型不变；`now` 仍可注入；仓储默认实现换成 `LocalActiveSessionRepository` |

约束：

- Pinia 只放**可序列化的稳定业务事实**。动画帧、滑块位置、滚动偏移、`pendingDrawnCard` 一律放组件内部。
- `replaceSession(next, { confirmed: true })` 的授权检查保留在 Store 层，是最后防线；`confirmed` 缺失或非 `true` 必须抛 `ReadingSessionReplacementError`。

### 3.9 组件与标签映射

实测标签用量（`grep -o` 计数）：

| 标签 | 次数 | 网页端映射 |
| --- | --- | --- |
| `<view` | 120 | `<div` |
| `<text` | 69 | `<span`（块级语义处用 `<p`） |
| `<button` | 15 | `<button type="button"`（需显式重置默认样式） |
| `<image` | 11 | `<img`（`mode="aspectFit"` → `object-fit: contain`） |
| `<scroll-view scroll-x` | 5 | `<div class="scroll-x">` + `overflow-x: auto` |
| `<textarea` | 1 | `<textarea>`（保留 200 字上限语义） |
| `<slider` | 1 | `<input type="range" min="1" max="77" step="1">` |

事件映射：

| 原写法 | 网页端 |
| --- | --- |
| `@tap` | `@click` |
| `@input` 读 `event.detail.value` | `@input` 读 `event.target.value`；表单可用 `v-model` 但必须保留长度截断 |
| `@scroll` 读 `event.detail.scrollLeft` | `@scroll` 读 `event.currentTarget.scrollLeft` |
| `:value` + `@change`（slider） | `v-model.number` 或 `:value` + `@input` |

组件清单（原样语义，仅换标签）：

| 组件 | 职责 | 注意 |
| --- | --- | --- |
| `HomeOracleVisual` | 首页星象视觉（轨道、月相、牌扇） | 纯装饰，`aria-hidden` |
| `DeckCelestialBackground` | 占卜页星象背景 | 同上 |
| `QuestionForm` | 主题选择、问题输入、示例、提交 | 保留 `#heading`/`#guidance`/`#notices` 插槽 |
| `ReadingResultView` | 9 区块结果渲染 | 4/5/6 区块空列表整块隐藏 |
| `CardAssetView` | 单张牌面 + 正逆位 + 降级占位 | 保留 `asset-*` / `orientation-*` 类名以便测试 |
| `TarotDeck` | 洗牌 / 切牌 / 铺牌 / 选牌 / 落位 / 翻牌 | 内部时间调度逻辑原样保留，只换标签与滚动取值 |

`TarotDeck` 的关键内部逻辑（迁移时**不得**改动语义）：

- `scheduleSemanticEvent(kind, cb)` 依据 `animationDuration(mode, kind)` 定时发事件；`off` 模式下时长为 0。
- `updateDeckCenter` 用 `scrollLeft / 92` 反推中心下标（仅视觉窗口提示），事件仍用真实 `deckIndex`。
- `selectCard` 只在 `selecting` 阶段且未锁定时发 `CARD_SELECTED`。
- `handleSlotTap` 区分「待落位 → 触发落位动画」与「翻牌阶段 → 只能点下一个牌位」。
- `retryAnimationEvent()` 供页面在动画事件丢失时重发。

### 3.10 样式与响应式

**单位体系**：参考实现 11 个文件共 **331 处** `rpx`（按出现次数：`HomeOracleVisual` 99、`TarotDeck` 50、`index.vue` 49、`DeckCelestialBackground` 38、`QuestionForm` 24、`ReadingResultView` 18、`session.vue` 17、`CardAssetView` 10、`result.vue` 9、`question.vue` 9、`tokens.scss` 8）。

方案：

```scss
// styles/rpx.scss
@function rpx($value) {
  @return calc(var(--rpx-unit) * #{$value});
}
```

```css
:root {
  /* 750 设计宽 → 视口宽；桌面封顶 480px，避免元素被无限放大 */
  --rpx-unit: min(calc(100vw / 750), 0.64px);
}
```

换算规则：

- `48rpx` → `calc(var(--rpx-unit) * 48)`，用 `rpx()` 函数书写。
- `tokens.scss` 的 7 个含长度令牌（`$space-xs/sm/md/lg/xl`、`$radius-md`、`$shadow-card`，共 8 处 rpx）一并改写。
- 颜色令牌原样保留：`#120d18` 背景、`#21162c` 表面、`#604a75` 边框、`#f6f0fb` 文字、`#c7b8d4` 次要文字、`#d8b36a` 强调色。
- `env(safe-area-inset-bottom)` 保留（移动浏览器仍有刘海屏）；`constant()` 前缀可删除。
- 现有唯一的媒体查询 `@media (max-height: 700px)` 保留并纳入断点表。

**断点表**：

| 断点 | 布局 |
| --- | --- |
| `< 768px` | 单列，等价小程序原样式的等比缩放；占卜页牌列为横向滚动 |
| `768 – 1023px` | 内容居中，最大宽 720px；表单与结果仍单列 |
| `≥ 1024px` | 真桌面重排（见下） |

**桌面重排（≥1024px）**：

| 页面 | 桌面布局 |
| --- | --- |
| 首页 | 双栏：左文案（眉标/标题/副标题/按钮/会话卡），右星象视觉；视觉区高度不随内容撑开 |
| 问题页 | 双栏：左表单（主题、输入、示例、提交），右指引（安全提示、免责声明）；表单最大宽 560px |
| 占卜页 | 中央舞台加宽至 960px；牌列视口从「一次看 8 张」提升到「一次看 14 张」，`deckTrack` 间距用 `clamp()` 保持卡片比例；三个牌位横向并排且留出翻牌动效空间 |
| 结果页 | 双栏：左「本次问题 + 逐牌解读 ×3」，右「综合解读 / 可以尝试 / 不妨留意 / 留给自己的问题 / 说明 / 版本 / 操作」sticky 跟随 |

**无横向溢出**是每个桌面断点的验收项（`document.documentElement.scrollWidth <= clientWidth + 1`）。

### 3.11 动效

保留三模式与时长（属于行为契约，不可改）：

| 模式 | shuffle | spread | placement | reveal |
| --- | --- | --- | --- | --- |
| `full` | 3000 | 800 | 520 | 620 |
| `reduced` | 180 | 140 | 120 | 160 |
| `off` | 0 | 0 | 0 | 0 |

模式解析：

- 生产环境默认 `full`。
- 开发环境可用 `VITE_TAROT_ANIMATION_MODE=reduced|off` 覆盖。
- **新增**：`prefers-reduced-motion: reduce` 时默认降到 `reduced`（比参考实现更严格，属于可接受的体验增强，因为 `reduced` 仍推进同一组语义事件）。
- `off` 模式下列事件仍必须发出（只是延迟为 0），保证流程可完整走完。

实现方式：CSS `transform` / `opacity` 过渡为主，需要精确时序的落位与翻牌用 `Element.animate()`；不使用 `requestAnimationFrame` 手写补间，避免与语义定时器双重驱动。

### 3.12 工具链与构建

`package.json`（网页端）：

| 项 | 值 |
| --- | --- |
| `type` | `module` |
| `engines.node` | `^22.19.0 \|\| ^24.0.0 \|\| >=26.0.0`（三条 `engines` 取交集，显式排除 Node 23/25；由 `wrangler@4.173.1` 决定下界。详见 `01-web-architecture.md` §2.4） |
| 包管理 | **npm**（参考实现用 npm workspaces；`pnpm` 对 `workspaces` 字段告警，本仓库无需 workspace，用 npm 即可） |
| 依赖 | `vue` `pinia` `vue-router` |
| 开发依赖 | `vite` `@vitejs/plugin-vue` `typescript` `vue-tsc` `vitest` `@vue/test-utils` `happy-dom` `sass` `eslint` `eslint-plugin-vue` `typescript-eslint` `@playwright/test` `wrangler` |

> 每一项的具体版本号、以及为什么是这个版本，全部在 `01-web-architecture.md` 第 2 章定版。本节只留「有哪些」。

脚本：

| 命令 | 内容 |
| --- | --- |
| `dev` | `vite` |
| `build` | `npm run type-check && vite build` |
| `preview` | `vite preview` |
| `lint` | `eslint .` |
| `type-check` | `vue-tsc --noEmit -p tsconfig.json && tsc --noEmit -p tsconfig.node.json && tsc --noEmit -p tsconfig.e2e.json` |
| `test` | `npm run test:unit && npm run test:component` |
| `test:unit` | `vitest run --config vitest.config.ts` |
| `test:component` | `vitest run --config vitest.component.config.ts` |
| `test:e2e` | `playwright test` |
| `preview:assets` | `npm run build && wrangler dev --port 8787 --ip 127.0.0.1` |
| `deploy` | `wrangler deploy` |
| `deploy:dry` | `wrangler deploy --dry-run --outdir=.wrangler/dry-run` |
| `audit:artifacts` | `node scripts/audit-web-artifacts.mjs` |

测试配置：

- `vitest.config.ts`：`environment: 'node'`，`include: ['src/**/*.test.ts']`，别名 `@ → ./src`。
- `vitest.component.config.ts`：`environment: 'happy-dom'`，`include: ['src/**/*.component.spec.ts']`，`setupFiles: ['./src/test/component/setup.ts']`。
- 组件测试的全局桩从 `uni`/`wx` 改为：`matchMedia`、`crypto.getRandomValues`、`localStorage`、`Image`（可控 `decode` 成功/失败/超时）、`Element.animate`。

构建与部署：

- `vite.config.ts` 设置 `base`（默认 `'/'`；若部署到子路径由 `.env` 的 `VITE_BASE_PATH` 提供）。
- 产物扫描脚本 `scripts/audit-web-artifacts.mjs` 等价改写参考的 `audit-production-artifacts.mjs`：扫描 `dist/` 下所有文本产物，禁止出现开发实验标记、绝对路径（`C:\Users\`、`/Users/`）、`import.meta.env` 泄漏、私钥头、常见访问密钥格式。参考脚本的 `devtools-route`、`devtools-marker`、`browser-random-runtime` 等微信专属规则改为网页等价项。
- **SPA fallback 已定型**：部署到 Cloudflare Workers 静态资产，由 `wrangler.jsonc` 的 `assets.not_found_handling: "single-page-application"` 提供回退，未命中路径返回 `dist/index.html` 内容 + `200`。因此**保留 `createWebHistory`，不改 hash 模式**。完整配置与验证步骤见 `02-cloudflare-deployment.md` 第 4 章与第 9 章。

> 迁移到 Cloudflare 后有一处必须知道的语义变化：SPA 回退会让**缺失的静态资源也返回 `200`（内容其实是 HTML）**。所以牌面加载器绝不能靠 HTTP 状态码判断「文件不存在」，必须靠 `Image.onerror` / `img.decode()` 失败。这一条已在 `01-web-architecture.md` §6.3 与 `02-cloudflare-deployment.md` §5.1 定稿。

### 3.13 技术选型的备选与放弃理由

| 备选 | 放弃理由 |
| --- | --- |
| React 19 + Vite | 需重写 4,568 行已验证的领域/内容/功能层；Vue 生态下可原样移植，风险低一个数量级 |
| Next.js（SSR） | 无后端、无 SEO 需求、无首屏数据依赖；SSR 只会引入水合不一致与额外部署复杂度 |
| Nuxt 3 | 同上，且与「纯静态 SPA + 本地存储」的模型不符 |
| Three.js / Canvas 渲染牌桌 | 参考实现从未使用；引入会重做全部视觉与测试，且移动端性能未必更好 |
| 状态管理换 Zustand/Jotai | Pinia 已在参考实现验证；换库等于重写 668 行 Store 与全部注入测试 |
| CSS 框架（Tailwind） | 设计令牌已存在且视觉精细（星象、辉光、渐变）；工具类会与令牌体系冲突 |
| 组件库（Element Plus 等） | 只有按钮、输入、弹窗三类控件，自建更可控且不破坏令牌 |

## 4. 业务流程确认（B 部分）

本章只写「网页端需要确认并落地」的部分。凡标注「见业务文档 §X」的细节，**以文档为准**，本文不复制，避免一份契约两处维护。

### 4.1 页面结构（见业务文档 §2.2、§2.3）

| 页面 | 路径 | 进入条件 | 离开 |
| --- | --- | --- | --- |
| 首页 | `/` | 总是可进 | 「开始一次新探索」→ `/question`；「继续上次」→ 按 `routeForContinue` |
| 问题确认 | `/question` | 从首页进入，或阶段为 `question` | 提交合法问题后建局 → `/reading` |
| 占卜页 | `/reading` | 有活动牌局且阶段落在此页覆盖范围 | 三张翻完 → `/result` |
| 结果页 | `/result` | 阶段 `completed` 且有结果 | 「重新开始」→ `/question`（清局）；「清除本次」→ 清局后回 `/` |

首页和问题页分离；**洗牌、切牌、铺牌、抽牌、落位、翻牌全部在同一个占卜页内**，不得拆成多个路由（业务文档 §2.3）。网页端可以换一种表达（同路由内切换视图或用全屏遮罩），但**不得让用户在中途感到「页面跳转」**。

### 4.2 十阶段状态机（见业务文档 §3.2）

严格单向推进，只有三个回退口：

```
question → ready → shuffling → cutting → spreading → selecting → placed → revealing → interpreting → completed
```

| 回退 | 源阶段 | 是否清局 | 网页端是否放出 |
| --- | --- | --- | --- |
| 重新洗牌 | `cutting` | 否（回 `ready`） | **放出** |
| 返回问题页 | `ready` | 否（牌局仍停在 `ready`） | **放出** |
| 重来一次 | `selecting` | 否（回 `ready`） | **不放出**（用户决策 2） |

`placed` 是瞬时阶段：第三张牌落位完成即自动进入 `revealing`。它的存在意义是「三张牌已齐但一张未翻」的稳定快照。网页端必须保留该阶段与对应快照，不得合并进 `selecting` 或 `revealing`。

除此之外任何回退都不允许：进入 `spreading` 后不能再洗牌；进入 `placed` 后不能换牌；已翻开的牌不能盖回。

### 4.3 本轮维持现状的两项（用户决策 2 的落地）

| 项 | 小程序现状 | 网页端决策 | 代价（写入验收说明） |
| --- | --- | --- | --- |
| 首页「开始一次新探索」 | 直接清除并新建，无确认框 | **不加确认框**，保持原行为 | 用户刷新后点该按钮会直接覆盖上一局；缓解手段是首页的「继续上次」入口与牌局卡片 |
| `selecting → ready`「重来一次」 | 域能力存在，UI 未暴露 | **不暴露入口** | 选错牌只能靠 `cutting` 阶段的「重新洗牌」（已过切牌则无法重来）；这是已知取舍，不是遗漏 |

这两项**不是待定项**，评审时不需要再讨论。若未来要改，属于新需求，需另开文档。

### 4.4 阶段事实合法性表（见业务文档 §9.4，整表落地）

这张表同时是**快照校验规则**与**测试用例骨架**的唯一来源：

| 阶段 | 78 张牌序 | 切点 | 已抽牌数 | 已翻牌位数 | 结果 |
| --- | --- | --- | --- | --- | --- |
| `question` | 否 | 否 | 0 | 0 | 否 |
| `ready` | 否 | 否 | 0 | 0 | 否 |
| `shuffling` | **是** | 否 | 0 | 0 | 否 |
| `cutting` | **是** | 否 | 0 | 0 | 否 |
| `spreading` | **是** | **是** | 0 | 0 | 否 |
| `selecting` | **是** | **是** | 0–2 | 0 | 否 |
| `placed` | **是** | **是** | 3 | 0 | 否 |
| `revealing` | **是** | **是** | 3 | 1–2 | 否 |
| `interpreting` | **是** | **是** | 3 | 3 | 否 |
| `completed` | **是** | **是** | 3 | 3 | **是** |

网页端要求：为每一行构造一份快照，验证「合法快照能恢复」「非法快照被清除并提示」。这条用例矩阵在步骤 2 与步骤 3 各跑一次。

### 4.5 快照写入时机（见业务文档 §9.1）

| 动作 | 是否写快照 | 网页端实现要点 |
| --- | --- | --- |
| 创建牌局 | 是 | 提交合法问题时 |
| 开始洗牌（生成牌序） | 是 | 牌序一旦确定即事实 |
| 洗牌表现结束 | 是 | 阶段推进 |
| 确认切牌 | 是 | 切点 + 旋转后的牌序 |
| 铺牌表现结束 | 是 | 阶段推进 |
| **点选一张牌** | **否** | 只更新 `workingSession` 与 `pendingDrawnCard` |
| **落位完成** | **是** | 此刻才成为事实 |
| 开始翻牌 | 是 | — |
| 翻完一张 | 是 | 已翻牌位推进 |
| 解牌完成 | 是 | 结果入盘 |

**关键不变量**：`pendingDrawnCard` 是纯展示态，绝不进 Store、绝不进快照。快照永远不会出现「半个牌位」。

### 4.6 单一活动牌局与替换授权（见业务文档 §5.6）

- 设备上同时只有一场活动牌局，没有历史列表。
- 替换必须带 `{ confirmed: true }`；缺失或非 `true` 时 Store 抛 `ReadingSessionReplacementError`，文案「替换活动牌局需要明确确认」。
- 两处替换入口：首页「开始一次新探索」、问题页提交时的替换。本轮两处都**不弹确认框**（用户决策 2），但**代码路径必须仍走 `confirmed: true`**，即由调用方显式声明意图，而不是绕过检查。
- 待落位动画期间不得提交（`assertNoPendingPlacement`），避免「半张牌」被写成事实。

### 4.7 抽牌映射与牌组（见业务文档 §5.1–§5.3）

| 抽牌序号 | 牌位 ID | 牌位名 |
| --- | --- | --- |
| 1 | `situation` | 现状 |
| 2 | `obstacle` | 阻碍 |
| 3 | `advice` | 建议 |

硬规则：

- 牌位由**抽牌序号**决定，不由用户选择、不由牌面决定。
- 后续任何环节必须通过 `positionId` 取语义，**禁止**用 `drawnCards[0]` 这类数组下标猜语义。
- 牌阵唯一：`situation-obstacle-advice`，3 张，横向一排，翻牌顺序 `situation → obstacle → advice`。
- 牌标识沿用：大牌 `major-两位序号-slug`，小牌 `minor-花色-点数`；牌面资源标识 `tarot/major/序号-slug`、`tarot/minor/花色/点数`。

### 4.8 正逆位与洗牌公平性（见业务文档 §5.4、§5.5）

- 正逆位在**抽中该牌时**独立判定，等概率；与牌序、牌位、问题无关。
- 选中后正逆位不再变化。
- 78 张牌全排列等概率；切牌是确定性循环移位，不引入随机。
- 网页端必须用拒绝采样（`randomInt`），**不得**取模。
- 任何性能优化、缓存、预生成都不得改变概率分布。

### 4.9 问题输入与安全边界（见业务文档 §6）

判定顺序（命中即停）：

1. 危机 / 高风险（自我伤害、暴力等）→ `interrupt`，不建局。
2. 第三方隐私（询问他人隐私）→ `reframe`，给建议改写。
3. 未来确定预测（「我什么时候会…」）→ `reframe`。
4. 通过 → `allow`。

网页端要求：

- 实时校验（边写边提示）与提交校验（严格顺序、命中即停）**分离实现**，不得合并成一个函数。
- `QUESTION_MAX_LENGTH = 200`；`normalizeQuestionText` 先规范化再计数。
- 类型枚举保留 5 个主题：`relationship / career / personal-growth / decision / general`，但问题页**只显示、只接受已完整覆盖的主题**（当前 `general` / `career`），默认 `general`；未开放主题即使直接提交也失败，不回退通用牌义。主题只影响牌义读取、结果标题/开场与示例排序，**不影响**牌序与正逆位。
- 拦截文案与建议改写句以业务文档 §6、§11 为准。

### 4.10 规则解牌契约（见业务文档 §7）

输出结构 `ReadingResult` 必须包含：标题、摘要、三张逐牌解读（牌位名 → 牌面 → 关键词 → 解读文字）、综合解读、可以尝试、不妨留意、留给自己的问题、说明、版本信息。

生成流程：输入与牌位校验 → 问题安全边界 → 主题完整覆盖门控 → 读取当前主题、当前方向的人工牌义 → 依据作者显式标注、被至少两张牌当前方向共享的 `threads` 生成综合对照（没有就明确不建立联系）→ 取建议牌位 `practice`、阻碍牌位 `imbalance` 与逐牌 `reflectionQuestion` → 严格结果自检。

硬要求：

- 表达边界按业务文档第 1 章执行；牌义逐条人工撰写，不按花色/等级套模板，不运行时改写、扩写或回退通用牌义。问题按纯文本字面展示。
- 综合解读只使用显式 `threads`，不得凭关键词、花色、正则或大牌数推断支持、冲突、因果。旧组合信号、四套模板、`support/tension/major-focus/base`、`template-v1` 与固定回退套话全部退役。
- 自检失败 → 视为解牌失败 → 保留牌局、提示「本地规则解读暂时无法完成：{原因}」并提供重试。
- 解牌确定性：同一快照重算必须得到相同结果（保证 `interpreting` 阶段恢复时重算无副作用）。
- 端口 `ReadingEngine` 保留，为未来 AI 增强留口；**本期只实现 `RuleInterpretationProvider`**，不接任何模型。

### 4.11 结果页信息架构（见业务文档 §8）

9 个区块顺序固定，不得重排：

```
眉标 YOUR READING → 本次问题 → 标题+摘要 → 逐牌解读 ×3 → 综合解读
→ 可以尝试 → 不妨留意 → 留给自己的问题 → 说明 → 版本信息 → 操作
```

- 第 4、5、6 块（可以尝试 / 不妨留意 / 留给自己的问题）在列表为空时**整块不显示**，不显示空标题。
- 第 1、2、3、7 块始终显示。
- 牌面失败只影响图片，提供重试；文字解读独立生成。
- 操作区：主按钮「重新开始」、文字按钮「清除本次」。

### 4.12 恢复与路由守卫（见业务文档 §9.2、§9.5）

| 快照阶段 | 恢复行为 |
| --- | --- |
| `question` | 进入问题页 |
| `ready` | 停在准备开始 |
| `shuffling` | **直接进入切牌中**，沿用已存牌序（不重播） |
| `cutting` | 停在切牌中，滑块回到上次位置 |
| `spreading` | **直接进入选牌中** |
| `selecting` | 停在选牌中，已落位牌位保持牌背 |
| `placed` | 停在牌已落位，并尝试自动进入翻牌 |
| `revealing` | 停在翻牌中，已翻开保持翻开，高亮下一个 |
| `interpreting` | **自动重跑规则解牌**，成功直达结果页；失败保留阶段并提示「活动牌局等待本地规则引擎重新生成解读。」 |
| `completed` | 进入结果页 |

网页端额外要求：

- 刷新（F5）等价冷启动，必须落回上表对应行为。
- 浏览器前进/后退不得导致「重新洗牌」或「重复抽牌」；`popstate` 仍走守卫。
- 直链 `/reading`、`/result` 必须守规则，不得出现空白页。

### 4.13 异常与降级（见业务文档 §10，整表落地为验收点）

| 场景 | 网页端动作 | 是否重来 |
| --- | --- | --- |
| 洗牌表现被打断 | 恢复进切牌，不重随机 | 否 |
| 铺牌表现被打断 | 恢复进选牌 | 否 |
| 落位表现被打断 | 该牌未入盘，恢复后需重新点选 | 部分 |
| 翻牌表现被打断 | 已翻的已存，从下一张继续 | 否 |
| 解牌失败 | 牌局完整保留，显示错误 + 重试 | 否 |
| 重复点击同一操作 | 第二次被忽略 | 否 |
| 超过 3 张仍点选 | 拒绝 | 否 |
| 点已翻开的牌 | 忽略 | 否 |
| 牌面超时/404 | 错误占位 + 重试；文字解读正常 | 否 |
| 缓存空间不足 | 只淘汰图片缓存，**绝不删牌局快照** | 否 |
| 本地快照损坏 | 安全清除 + 提示 | 是 |
| 内容版本升级 | 判定不兼容，安全清除 + 提示 | 是 |
| 问题高风险/越界 | 提示 + 建议改写，不建局 | 否 |
| 随机能力不可用 | 提示，停在 `ready` | 否 |
| 页面打不开但牌局已保存 | 提示从首页继续 | 否 |

网页端特有补充（本轮新增，必须实现）：

| 场景 | 动作 |
| --- | --- |
| 隐私模式 / `localStorage` 被禁用 | 读取视为空槽；写入失败提示「本地存储暂时不可用，请稍后重试。」，内存中的牌局仍可继续（不丢当前会话） |
| 多标签页同时打开 | 不做实时同步；后写入者覆盖。需在页面卸载前不额外落盘，避免跨标签互相覆盖稳定快照（详见第 8 章风险） |
| 浏览器不支持 `crypto.getRandomValues` | 降级伪随机并提示，`ready` 阶段可重试 |

### 4.14 文案归属（见业务文档 §11）

**不复制全文**。规则：

- 业务文档 §11 的 30+ 条固定文案是唯一来源，网页端以常量模块集中声明，测试断言直接引用常量。
- 网页端仅两处差异：随机不可用文案由「重启微信」改为浏览器/设备提示；内容状态声明保留原文（`TAROT_CONTENT_NOTICE`）。
- 免责声明全文原样保留（`TAROT_DISCLAIMER`），不得改写。

## 5. 迁移矩阵

| 源路径（参考实现） | 目标路径（网页端） | 处理方式 | 说明 |
| --- | --- | --- | --- |
| `src/domain/tarot/*.ts`（10 文件） | `src/domain/tarot/*.ts` | **原样复制** | 零平台依赖 |
| `src/domain/tarot/*.test.ts`（3 文件） | 同路径 | 原样复制 | 直接可跑 |
| `src/content/tarot/*.ts`（7 文件） | `src/content/tarot/*.ts` | **原样复制** | 零平台依赖 |
| `src/content/tarot/*.test.ts`（2 文件） | 同路径 | 原样复制 | 直接可跑 |
| `src/features/reading/*.ts`（11 文件，非平台） | `src/features/reading/*.ts` | **原样复制** | 含 `reading-flow`、`routes`、`question-safety`、`rule-interpretation` 等 |
| `src/features/reading/*.test.ts`（8 文件） | 同路径 | 原样复制 | 直接可跑 |
| `src/stores/app.ts`、`src/stores/reading.ts` | 同路径 | **原样复制 + 改默认仓储引用** | 仅换 `createDefaultActiveSessionRepository` 的实现来源 |
| `src/stores/*.test.ts` | 同路径 | 原样复制 | 直接可跑 |
| `src/adapters/random/secure.ts` | `src/adapters/random/secure.ts` | **重写** | `wx.getRandomValues` → `crypto.getRandomValues` |
| `src/adapters/random/runtime.ts` | `src/adapters/random/runtime.ts` | **重写** | 工厂函数跟随新实现 |
| `src/adapters/storage/active-session.ts` | `src/adapters/storage/active-session.ts` | **重写** | `uni.*StorageSync` → `localStorage` |
| `src/adapters/assets/card-assets.ts` | 同路径 | **原样复制** | 纯逻辑，无平台 |
| `src/adapters/assets/runtime.ts` | 同路径 | **重写** | `uni.getImageInfo` → `Image`/`decode` |
| `src/components/home/HomeOracleVisual.vue` | 同路径 | **标签改写** | 99 处 rpx 换算 |
| `src/components/reading/QuestionForm.vue` | 同路径 | **标签改写** | textarea/button 语义保持 |
| `src/components/reading/ReadingResultView.vue` | 同路径 | **标签改写** | 区块显隐逻辑不变 |
| `src/components/reading/CardAssetView.vue` | 同路径 | **标签改写** | image → img |
| `src/components/tarot-deck/TarotDeck.vue` | 同路径 | **标签改写 + 滚动取值改写** | scroll-view / slider 替换 |
| `src/components/tarot-deck/DeckCelestialBackground.vue` | 同路径 | **标签改写** | 纯装饰 |
| 各组 `*.component.spec.ts` | 同路径 | **改写桩** | `uni-mock` → 浏览器桩 |
| `src/pages/*/*.vue`（4 个） | `src/views/*.vue` | **重写** | 页面生命周期 → 路由钩子 |
| `src/features/reading/routes.ts` | 同路径 | 原样复制，**路径常量改为网页路由** | 三个守卫函数逻辑不变 |
| `src/App.vue` | 删除，职责并入 `App.vue` + `main.ts` | **重写** | `onLaunch` → mount 前调用 |
| `src/main.ts` | `src/main.ts` | **重写** | 加 `vue-router` |
| `src/pages.json` / `manifest.json` / `uni.scss` | 删除 | **删除** | 微信专属 |
| `src/env.d.ts` | `src/env.d.ts` | **改写** | 去掉 `@dcloudio/types` |
| `src/test/component/uni-mock.ts` | `src/test/component/browser-stubs.ts` | **重写** | `matchMedia`/`localStorage`/`Image`/`animate` |
| `src/styles/tokens.scss` | `src/styles/tokens.scss` | **改写单位** | 8 处 rpx → `rpx()` |
| `vite.config.ts` | `vite.config.ts` | **重写** | 去 uni 插件，加 `@vitejs/plugin-vue` |
| `vitest.config.ts` / `vitest.component.config.ts` | 同名 | **改写 include/setup** | 去 `packages/**`、`cloudfunctions/**` |
| `eslint.config.js` | 同路径 | **改写**：去 workspace 条目、加 `globals` / `public/**` 排除 / 两条分层约束 | 完整形态见 01 §13.10；分层规则与实测注记见 01 §8.5 |
| `tsconfig.json` | 同路径 | **改写** | 去 `@dcloudio/types`，加 `vite/client`；`include` 只留 `src/**` |
| （无） | `tsconfig.json` 之外的 `tsconfig.node.json` + `tsconfig.e2e.json` | **新增** | 三个 project 各管 types，见 01 §13.2–13.4 |
| `scripts/audit-production-artifacts.mjs` | `scripts/audit-web-artifacts.mjs` | **重写规则** | 见 3.12 |
| `packages/contracts/`、`cloudfunctions/` | 不迁移 | **删除** | 业务文档 13.1 |
| `README.md` | `README.md` | **重写** | 网页端开发/测试/构建说明 |

合计（按实测文件数，不含新增文件）：**原样复制 47 个** —— domain 13（10 源 + 3 测试）、content 9（7 + 2）、features 19（11 + 8）、stores 4（2 + 2）、`adapters/assets/card-assets.ts` 及其测试 2；**标签改写 11 个** —— 6 个组件 `.vue` + 5 个组件测试；**重写** —— 3 个平台适配器、`adapters/random/index.ts` 的导出、4 个视图与 4 个页面测试、`App.vue` 与 `App.component.spec.ts`、`main.ts`、`router/`、`styles/tokens.scss`、`test/component/{setup,browser-stubs}.ts`、`vite.config.ts`、`tsconfig.json`、两个 vitest 配置、`env.d.ts`、`eslint.config.js`、`README.md`、`scripts/audit-web-artifacts.mjs`；**删除 5 项** —— `src/pages.json`、`src/manifest.json`、`src/uni.scss`、`packages/contracts/`、`cloudfunctions/`。

## 6. 可执行步骤 0–9

每一步的固定格式：**目标 / 实施内容 / 测试与验证 / 完成门槛 / 未验证边界**。每一步开始前先 `git status --short`。

### 步骤 0：工程基线与开发边界

**目标**：在干净、可重复的基线上开始，五绿（lint / type-check / test / build / `deploy:dry`）先跑通，之后所有改动都可归因。

**实施内容**：

- 确认 `D:\private\Tarot-web` 的 `main` 分支状态（当前 1 commit `ce1b46c`）；确认 Node ≥ 22.19（`.nvmrc` 写 `24`）。
- 创建 `package.json`（**依赖版本按架构文档 §13.1 逐项钉死**）、`tsconfig.json` + `tsconfig.node.json` + `tsconfig.e2e.json`（三个 project，见 01 §13.2–13.4）、`vite.config.ts`、`playwright.config.ts`、`eslint.config.js`、`vitest.config.ts`、`vitest.component.config.ts`、`.gitignore`（Node + 构建产物 + 编辑器，不含微信条目；补 `.wrangler/`、`.dev.vars`、`playwright-report/`、`test-results/`、`blob-report/`，见 01 §13.14）、`.env.example`（`VITE_APP_NAME`、`VITE_TAROT_ASSET_BASE_URL`、`VITE_TAROT_ANIMATION_MODE`、`VITE_BASE_PATH`）、`wrangler.jsonc`、`public/_headers`、`.nvmrc`（写 `24`）。
- 创建目录骨架与占位入口（`index.html`、`src/main.ts`、`src/App.vue`、空路由）。
- `npm install`；跑 `npm run lint && npm run type-check && npm test && npm run build && npm run deploy:dry`。
- 记录每条命令的退出状态与关键输出；区分既有告警与本次新增错误。
- 本步只验证基线，不写业务代码。

**测试与验证**：上述命令全绿；`git status --short` 只含预期新增文件。

**完成门槛**：五绿（lint / type-check / test / build / deploy:dry）；目录结构与 3.2 一致；无遗留 uni-app / 微信依赖。

**未验证边界**：真实浏览器的首次渲染（留给步骤 4）。

> **步骤 0 的两个「空集」陷阱（已实测）**：本步还没有业务测试，两条命令会以非零退出，看起来像配置写错了。
>
> 1. `vitest run` 在**零测试文件**时 `exit 1`（输出 `No test files found`）。`vitest.config.ts` 与 `vitest.component.config.ts` 各自的 `include` 都为空 → `npm test` 失败。解决：分别放一个最小冒烟用例（`src/domain/tarot/smoke.test.ts`、`src/components/smoke.component.spec.ts`），它们同时充当 `setupFiles` 与浏览器桩的载入验证；不要用 `--passWithNoTests`，那会把「测试没被收集到」这类真实故障一起吞掉。
> 2. `tsc --noEmit -p tsconfig.e2e.json` 在 `e2e/**` 与 `playwright.config.ts` **都**不存在时报 `TS18003: No inputs were found`（`exit 2`）。本步会创建 `playwright.config.ts`，所以只要该文件先落地就不会踩到；若把 E2E 配置整体推迟到步骤 9，则必须同时把 `tsconfig.e2e.json` 也推迟，否则 `type-check` 必然失败。

### 步骤 1：领域层与内容层原样移植

**目标**：先把与平台无关的业务语言、78 张牌内容、牌阵与快照校验搬过来，并让测试立刻可跑。

**实施内容**：

- 复制 `src/domain/tarot/` 全部 9 个 `.ts` 与 3 个测试文件。
- 复制 `src/content/tarot/` 全部 7 个 `.ts` 与 2 个测试文件。
- 复制 `src/features/reading/{animation,deck-window,question-form,question-safety,rule-interpretation,interpret-session,session-factory,routes}.ts` 及其测试（`reading-flow` 与 `app-bootstrap` 在步骤 3/6 处理）。
- 修正 `routes.ts`：`READING_ROUTES` 常量值从 `/pages/...` 改为 `/`、`/question`、`/reading`、`/result`；三个守卫函数体不动。
- 校验所有 `import` 路径别名 `@` 可用；`tsconfig` 的 `paths` 指向 `./src/*`。

**测试与验证**：

- 78 张牌唯一、大牌 22、小牌 56、每花色 14；三牌阵 3 个唯一牌位且 `revealOrder` 完整覆盖。
- 固定种子洗牌可复现；拒绝采样边界（`randomInt(78)` 不越界、分布无取模偏差的单测）。
- `validateReadingSessionSnapshot` 对 4.4 的十行各给一份合法快照与若干非法快照。
- `npm run type-check`、`npm run lint` 通过；`npm test`（node 环境）全绿。

**完成门槛**：领域/内容层零 Vue/Pinia/路由/浏览器引用（`grep` 校验）；上述测试全绿。

**历史未验证边界（当时）**：迁移首版内容为未审核草稿；当前已改为 `editorial-draft` 的离线原创编辑稿，牌义审核与授权仍待完成。

### 步骤 2：适配器重写（随机 / 存储 / 资源）

**目标**：把三个平台适配器换成浏览器实现，且**行为矩阵逐条对齐**。

**实施内容**：

- `adapters/random/secure.ts`：`WebCryptoBufferedRandomSource`，保留 `MAX_RANDOM_BYTES_PER_REQUEST = 1024 * 1024`、`BYTES_PER_UINT32 = 4`、四个错误码；`WebCryptoFallbackRandomSource` 在 `crypto` 不可用时降级 `MathRandomSource` 并上报 `pseudo-random`。
- `adapters/storage/active-session.ts`：`LocalActiveSessionRepository`，完整实现 3.4 的读取判定矩阵、写入三步、清除语义、`try/catch` 包裹。
- `adapters/assets/card-assets.ts`：原样复制。
- `adapters/assets/runtime.ts`：`ImageCardAssetLoader`，默认超时 8000ms，四类错误分类。
- 三组测试：随机（缓冲、耗尽、降级、拒绝采样）、存储（3.4 的六行 + 读写失败）、资源（成功/超时/404/离线/未知）。

**测试与验证**：

- 存储：无键、`''`、`null`、`undefined`、纯空白字符串、非法 JSON、非法结构、版本不兼容、合法快照，九种情形逐一断言「返回 `null` / 抛错 / 清除并提示」。
- 随机：`prepare(256)` 后连续取 256 个值不重复耗尽；缓冲耗尽抛 `BUFFER_EXHAUSTED`；`crypto` 缺失时降级并标记。
- 资源：`decode()` 成功返回 `{url, width, height}`；超时触发 `TIMEOUT`；`error` 事件按信息归类。
- `npm test`、`npm run type-check`、`npm run lint` 全绿。

**完成门槛**：三个适配器无 `uni`/`wx` 引用；4.4 的快照矩阵在这一层可被完整复现；牌局快照在任何失败路径下都不被删除。

**未验证边界**：真实浏览器隐私模式下的配额行为（需人工验证，见第 8 章）。

### 步骤 3：Pinia Store 与启动恢复

**目标**：建立唯一恢复点，保证一次冷启动只读一次活动槽。

**实施内容**：

- 复制 `src/stores/app.ts`、`src/stores/reading.ts` 与两个测试；把默认仓储工厂指向 `LocalActiveSessionRepository`。
- 复制 `src/features/reading/app-bootstrap.ts` 与测试；`bootstrapReadingStore` 不变。
- `main.ts`：创建 app → 装 Pinia → 装 Router → `bootstrapReadingStore` → `router.isReady()` → `mount`。
- 删除原 `App.vue` 的 `onLaunch` 恢复逻辑（职责已上移）。

**测试与验证**：

- 一次冷启动只调用一次 `load()`（用计数桩断言）。
- 恢复五种结果：`empty`、`restored`、`invalid-cleared`、`interpretation-pending`、`storage-failed` 各自映射到正确的 `recoveryStatus` 与提示文案。
- `replaceSession` 缺 `confirmed` 抛 `ReadingSessionReplacementError`，且旧内存事实与旧快照不变。
- `commitSession` 写入失败时进入 `storage-failed` 且抛出原错误。

**完成门槛**：恢复调用次数断言通过；替换授权防线生效；`npm test` 全绿。

**未验证边界**：多标签页并发（第 8 章风险项）。

### 步骤 4：路由、守卫与四页骨架

**目标**：让直链守规则，让「继续上次」走对目标，并跑通首次浏览器渲染。

**实施内容**：

- `src/router/index.ts`：四条路由 + 全局 `beforeEach`，内部调用 `guardSessionRoute` / `guardResultRoute`。
- 四个视图骨架：`HomeView`、`QuestionView`、`ReadingView`、`ResultView`，先只渲染占位文案与恢复提示。
- 自建 `ConfirmDialog`、`Toast` 组件（Promise 化 API）。
- `index.html`、`App.vue` 容器（无导航栏，与小程序一致）。

**测试与验证**：

- 直链 `/reading`：无牌局 → `/` + 「当前没有可以恢复的活动牌局。」；`question` → `/question`；`completed` → `/result`；其余 → 停留。
- 直链 `/result`：非 `completed` → `/` + 「当前还不能查看结果，请先完成一次牌局。」
- 未知路径 → `/`。
- 恢复完成后守卫才执行（时序断言）。
- `npm run dev` 在真实浏览器打开，四个路径都能给出预期页面或跳转。

**完成门槛**：上述 5 条路由断言（`/reading` 三种 + `/result` 一种 + 未知路径一种）+ 1 条时序断言全绿；浏览器无控制台错误。

**未验证边界**：生产构建下的 SPA fallback（步骤 9）。

### 步骤 5：问题页与安全边界

**目标**：把合规核心先做完。

**实施内容**：

- `QuestionView`：主题选择、问题输入、示例、提交；接 `validateQuestionDraft`、`assessQuestionSafety`、`normalizeQuestionText`。
- 实时校验与提交校验分离：输入时只做长度与空值提示；提交时按四类顺序判定，命中即停。
- 提交成功：`hasActiveSession ? replaceSession(next, {confirmed:true}) : commitSession(next)` → `router.replace('/reading')`。
- 失败文案按业务文档 §11 常量模块取值。

**测试与验证**：

- 四类拦截各一条用例，验证「命中即停」顺序（危机优先于隐私，隐私优先于未来预测）。
- 未选主题、空问题、超 200 字三条提示文案精确匹配。
- 提交失败（存储不可用）时提示「本地存储暂时不可用，请稍后重试。」且不上报建局成功。
- 替换路径带 `confirmed: true`（断言语义）。

**完成门槛**：四类拦截 + 三条校验 + 一条存储失败全绿；浏览器手工走一遍输入到跳转。

**未验证边界**：拦截词表的覆盖率（属于内容安全范畴，需产品评审）。

### 步骤 6：占卜页流程编排与渲染器

**目标**：本步是本项目的核心，必须做到「关闭动效仍可完整走完」。

**实施内容**：

- `ReadingView`：创建 `ReadingFlow`，注入 `WebCryptoRandomSource`、`commitSession`、`interpretSession`、`onAssetRetry`、`onCompleted`（→ `router.replace('/result')`）。
- `TarotDeck`：标签改写 + `scroll-view → overflow-x` + `slider → input[type=range]`；内部 `scheduleSemanticEvent`、`updateDeckCenter`、`selectCard`、`handleSlotTap`、`retryAnimationEvent` 语义不变。
- `DeckCelestialBackground`、`HomeOracleVisual`：标签改写。
- 三模式动效接入；`prefers-reduced-motion` 默认 `reduced`。
- 页面卸载/隐藏时丢弃 `pendingDrawnCard`，从最后稳定 Store 重建。

**测试与验证**：

- 幂等：重复 `SHUFFLE_ANIMATION_FINISHED`、`SPREAD_ANIMATION_FINISHED` 不重复推进。
- 超选：3 张后再选被拒；点已翻开牌被忽略。
- 落位：`CARD_SELECTED` 不写快照；`CARD_PLACEMENT_FINISHED` 恰好写一次；落位失败保留 pending 可重试。
- 切牌：非法切点被拒；`cutting → ready` 重新洗牌后牌序作废。
- `off` 模式：全流程（ready → completed）可在 0 延迟下走完。
- 恢复：`shuffling` 直接进切牌、`spreading` 直接进选牌，不重播、不重随机。

**完成门槛**：上述 6 组断言全绿；`off` 模式端到端跑通；浏览器手工走一遍完整牌局。

**未验证边界**：微信真机的滚动惯性与渲染性能无法在网页端等价复现。

### 步骤 7：结果页与规则解牌渲染

**目标**：结果页信息架构与降级路径正确。

**实施内容**：

- `ResultView` + `ReadingResultView`、`CardAssetView`。
- 9 区块顺序固定渲染；4/5/6 空列表整块隐藏。
- 「重新开始」：清局 → `router.replace('/question')`；「清除本次」：清局 → `router.replace('/')`。
- 牌面降级与重试：失败显示占位、可重试、重试失败提示「牌面重试暂时失败，但文字解读仍然可用。」

**测试与验证**：

- 九区块顺序断言（DOM 顺序）。
- 空列表三块整块不渲染（无标题残留）。
- 牌面失败时文字解读完整存在。
- 清局失败保留牌局并给出对应文案；清局成功但跳转失败给出「旧牌局已清除，但页面暂时无法打开，请返回首页后重试。」
- `interpreting` 恢复重算与首次计算结果完全一致（确定性断言）。

**完成门槛**：上述 5 组断言全绿；免责声明与内容状态声明原文渲染。

**未验证边界**：正式牌面到位后的视觉验收（素材缺失，见第 8 章）——**已在步骤 9 之后补齐**：78 张 RWS 牌面入库并经 `e2e/tarot-assets.spec.ts` 验收，总览图人工逐张核对。

### 步骤 8：响应式、动效与文案收口

**目标**：把「全响应式桌面」这个新增工作量一次做完。

**实施内容**：

- `styles/rpx.scss` 的 `rpx()` 函数 + `:root --rpx-unit`；把 331 处 rpx 全量改写。
- 断点表与桌面重排（3.10 的四个页面布局）。
- 动效三模式 + `prefers-reduced-motion`。
- 文案常量模块集中；随机不可用文案改为浏览器表述。
- `README.md` 重写（开发、测试、构建、部署、目录说明）。

**测试与验证**：

- 三个断点下四个页面均无横向溢出（`scrollWidth <= clientWidth + 1`）。
- `390×844`、`768×1024`、`1280×800`、`1920×1080` 四组视口手工截图核对。
- `off` 与 `reduced` 模式下流程与文案均正常。
- 331 处 rpx 替换后视觉与改写前逐页比对（人工核对，记录差异清单）。

**完成门槛**：无横向溢出；四组视口核对通过；无遗留 `rpx` 裸值（`grep -c 'rpx'` 仅命中 `rpx.scss` 与注释）。

**未验证边界**：Safari / Firefox 的跨浏览器差异（本轮以 Chromium 为准，其余记为待验）。

### 步骤 9：全量回归与发布验收

**目标**：一次性跑完所有质量门，并固定部署形态。

**实施内容**：

- 补 Playwright 三条链路：全新开局到结果页、刷新恢复、直链守卫。用例跑在 `npm run preview:assets`（= `build` + `wrangler dev --port 8787`）起的真实 Workers 静态资产服务上，由 `playwright.config.ts` 的 `webServer` 自动拉起；首次需 `npx playwright install chromium`。
- 运行 `npm run lint && npm run type-check && npm test && npm run test:e2e && npm run build && npm run audit:artifacts`。
- 部署形态**已定型**：根路径 + Cloudflare Workers 静态资产 + `createWebHistory`。落地内容 = 新增 `wrangler.jsonc`、`public/_headers`、`.nvmrc`，以及 `deploy` / `deploy:dry` / `preview:assets` 脚本；配置原文与验证步骤见 `02-cloudflare-deployment.md`。
- 本地用 `npm run preview:assets`（或复用 `dist/` 的 `npx wrangler dev`）验证直链刷新与响应头（**不要用 `vite preview` 验收 SPA 回退**，两者回退逻辑不一致）。响应头必须**逐路径**核：`/`、`/question`、`/reading`、`/result` 四条都要 `Cache-Control: no-cache`（只核 `/` 会漏掉 02 §6.3 陷阱 2）。
- 产物扫描：无实验标记、无绝对路径、无 `import.meta.env` 泄漏、无密钥。

**测试与验证**：

- 6 条命令全绿：`lint`、`type-check`、`test`（含 unit + component 两套）、`test:e2e`、`build`、`audit:artifacts`。
- 产物扫描零命中。
- 生产构建下三条 E2E 链路通过。
- `npm run deploy:dry` 通过；`npm run preview:assets` 下 `/reading`、`/result` 直链刷新返回渲染后的视图（不是 404），且四个页面路径的 `Cache-Control` 都是 `no-cache`。
- 生产 `curl -I` 验证：`/` 与 `/reading` 均为 `200` + `text/html`；`/assets/*` 带 `immutable`。

**完成门槛**：全绿 + 零命中；README 已写入生产地址与部署命令。

**未验证边界**：移动端真实触屏（牌列横向滑动的手感）需真机人工验收。

## 7. 发布验收清单

| # | 验收项 | 判定 |
| --- | --- | --- |
| 1 | 四页可访问，直链守规则，无空白页 | 必过 |
| 2 | 完整牌局可走完（洗牌 → 切牌 → 铺牌 → 选 3 张 → 落位 → 翻牌 → 结果） | 必过 |
| 3 | 刷新恢复到正确阶段，`shuffling`/`spreading` 不重播 | 必过 |
| 4 | 快照损坏被安全清除并提示，且 **不删牌局快照以外的东西** | 必过 |
| 5 | 单一活动牌局；未带 `confirmed` 的替换被拒 | 必过 |
| 6 | 四类安全拦截顺序正确，命中即停 | 必过 |
| 7 | 牌面缺失只降级图片，文字解读完整 | 必过 |
| 8 | `off` / `reduced` 模式流程完整 | 必过 |
| 9 | 三个断点无横向溢出 | 必过 |
| 10 | 免责声明与内容状态声明原文呈现 | 必过 |
| 11 | 产物无实验标记、绝对路径、密钥、环境变量泄漏 | 必过 |
| 12 | 未知路径回落到首页 | 必过 |
| 13 | 牌面接入与授权 | **牌面已完成**（78 张公有领域 RWS 1910 扫描件，640×1024 WebP，12.08 MB，经 `e2e/tarot-assets.spec.ts` 验收）；**牌义审核与字体/音效授权仍待** |
| 14 | Safari / Firefox 一致性 | 待验 |
| 15 | 真机触屏手感 | 待验 |
| 16 | 生产域下 `/question`、`/reading`、`/result` 直链刷新均渲染正确视图（非 404、非空白） | 必过 |
| 17 | 生产域下 `/assets/*` 与版本化牌面目录 `/static/tarot/<版本>/<哈希>/*` 均含 `immutable`；`/`、`/question`、`/reading`、`/result` 四条页面路径均含 `no-cache` | 必过 |
| 18 | 生产域下缺失牌面地址返回占位而非报错页；文字解读不受影响（牌面已真实加载，此条为兜底回归） | 必过 |
| 19 | 回滚演练：能列出并切回上一版本，HTML 与 assets 一同回退 | 建议 |

> 16–19 的验证命令见 `02-cloudflare-deployment.md` 第 9 章与第 14 章。

## 8. 风险与未验证边界

| # | 风险 / 边界 | 影响 | 处理 |
| --- | --- | --- | --- |
| 1 | **牌面已接入，剩余是体积与授权** | 78 张 WebP 共 12,079,402 B 随 `dist` 上传（102 个文件 / 15.76 MB），首屏不加载但整站体积上升 | 已按方案 A 落地：`public/static/tarot/<内容版本>/<内容哈希>/`（路径含内容哈希 → `immutable`，替换素材自动换 URL）；根部 4 个占位资源保留为降级路径。`output/tarot-sources/` 约 300 MB 原图仍 gitignored，不入库 |
| 2 | **内容 `editorial-draft`** | 牌义为离线原创编辑稿，持续校订；审核与授权未定 | 免责声明与内容状态声明继续展示（「当前牌义为离线原创中文编辑稿，供自我反思参考，不是确定预测；牌义仍在持续校订。」）；不得在 UI 中暗示已审核。综合、事业、关系、个人成长、选择五个主题均已完整覆盖并开放，其余主题不可选、不可提交、不回退通用牌义。 |
| 3 | **`session-725a28d1-dfc2-4a60-bd64-d519979cb67d` 不可读** | 该会话可能含额外决策 | `session_trace` / `session_search` 均返回 outside caller workspace；本文以参考仓库 + 业务文档为唯一事实源。若用户补充该会话内容，需回看第 3、4 章 |
| 4 | 微信真机体验无法等价复现 | 滚动惯性、图片解码尺寸语义 | 明确列为未验证边界；以 Chromium 桌面/移动模拟为准 |
| 5 | 全响应式桌面是**新增工作量** | 参考实现零断点，331 处 rpx 需全量改写 | 单列为步骤 8，估算占比约 20–25%，不混入「1:1 迁移」 |
| 6 | 多标签页并发 | 两标签同时写快照会互相覆盖 | 本期不做实时同步；写入即覆盖，最后写者胜。若用户在两标签交替操作，可能丢失其中一方的进度。缓解：不在 `pagehide` 额外落盘 |
| 7 | `localStorage` 配额与隐私模式 | 写入失败 | 已在 4.13 补充降级路径；内存中的牌局仍可继续，但刷新即丢 |
| 8 | **SPA fallback 语义**（已定型，但有一处反直觉后果） | 缺失资源返回 `200` 而非 `404` | 已配置 Workers `not_found_handling: "single-page-application"`；因此牌面加载器禁用 `fetch().ok` 判断，改用 `Image.onerror` / `decode()` 失败（见 `02-cloudflare-deployment.md` §5.1） |
| 9 | 参考仓库 `README.md` 有未提交改动 | 可能影响基线判断 | 视为用户工作，只读不写；本文档不依赖该改动 |
| 10 | **部署后版本偏斜** | 传播窗口内旧 HTML 会请求新版本里不存在的 hash 资产，表现为白屏一瞬 | 静态 SPA 的通用现象；HTML 设 `no-cache`，资产带内容哈希；刷新即恢复。见 `02-cloudflare-deployment.md` §11.3 |
| 11 | **`*.workers.dev` 在大陆访问不稳定** | 用户可能打不开 | 生产需绑自有域；大陆加速需企业资质，首版不做。见 `02-cloudflare-deployment.md` §12 |
| 12 | **Worker 名上线后不可改** | 改名等于新建 Worker，域名与历史版本全部重来 | `wrangler.jsonc` 的 `name` 在首次部署前确定，之后不动 |

## 9. 假设与待确认

### 9.1 假设

| # | 假设 | 理由 |
| --- | --- | --- |
| 1 | 「可执行文档」= 带编号步骤、每步含完成门槛、可被另一位工程师按序实施的 Markdown 计划，而非代码 | 用户要求「输出为可执行文档」 |
| 2 | 目标仓库现有 1 个初始化 commit（`ce1b46c`），业务代码尚未开始 | 实测跟踪文件仅 6 个文档/配置；本轮的架构与部署文档为新增，不自行提交 |
| 3 | 首版保持单牌阵、单活动牌局、无后端 | 业务文档 §13.1 明确本期不做 |
| 4 | 桌面适配以 Chromium 为基准，其余浏览器记为待验 | 无多浏览器测试预算声明 |
| 5 | 牌面资源即使缺位，也可通过占位把业务流程完整验收 | 参考实现已具备 `unconfigured` 降级分支；实际已接入 78 张公有领域牌面，该降级路径作为兜底保留 |
| 6 | 托管方固定为 Cloudflare（用户明确要求） | 部署形态不再是开放问题，`02-cloudflare-deployment.md` 已定版 |

### 9.2 待确认

**原第 1、2 项已闭合**：部署形态 = Cloudflare Workers 静态资产 + 根路径 + `createWebHistory`（见 `02-cloudflare-deployment.md`）；Playwright 按「允许」实施。

仍开放：

1. 是否绑自有域、用哪个域？（影响大陆可达性与 README 里的地址）
2. 是否启用 Workers Builds 的分支预览（preview builds）？
3. 参考会话 `session-725a28d1` 是否需要补充其结论？
4. ~~78 张正式牌面进 `dist/` 还是走 R2 自定义域？~~ **已定：进 `dist/` 自托管**（本版落地，实测 12.08 MB / 102 个文件）；迁 R2 只需改 `VITE_TAROT_ASSET_BASE_URL`，见 `02-cloudflare-deployment.md` §7.1。

---

**文档结束。** 本文档是网页端迁移的唯一执行依据；第 3、4 章是评审时需要逐条确认的部分，第 6 章是实施时的操作顺序。
