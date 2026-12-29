# 塔罗自我探索 · 网页版架构与技术栈定版

> **P1.5 更新（2026-12-29）**：下文的纯 SPA、统一回退、启动顺序和目录树是迁移基线。现在公开首页预渲染，水合挂载后恢复同意与牌局；私人路由使用独立应用壳，安装路由前同步恢复。公开文章为静态 HTML，未知路径返回 404，后台和 API 由 Worker 分流。参见[现行目录](../README.md#仓库结构)和[架构偏差与验收](13-p15-review.md)。§3 的依赖规则仍是目标，不表示 ESLint 已完整强制执行。

> **现行架构口径（2026-12-25）**：本文是首版纯前端 SPA 的架构决策记录，仍适用于目录、依赖方向、资源、存储、可访问性与构建约束。**解牌相关部分已改变**：模型基于问题、三牌事实与固定牌义语义元数据自主综合；没有本地规则解牌、规则补丁、`hybrid` 结果或自动回退。仅提问页显式勾选版本 4 且服务启用时，进入结果页自动请求同源 Worker；成功完整 AI 回答只作为 AI 结果展示，并可用含请求事实与提示词版本指纹的 `tarot.ai-reading-cache.v5` 恢复。未授权/关闭/失败时只保留牌面与固定牌义资料，技术失败仅固定不可用与手动重试，安全阻断仅固定引导。下文涉及规则提供方、规则优先、增强补丁或“未部署”的陈述均属首版历史，以 [`docs/03-ai-interpretation-plan.md`](03-ai-interpretation-plan.md)、[`worker/README.md`](../worker/README.md) 和当前源码为准。

## 0. 元信息与阅读方式

| 项 | 值 |
| --- | --- |
| 文档性质 | **定版（decision record）**，不是候选清单。文中每个版本号、每个目录、每个配置项都是已经做出的决定。 |
| 上游输入 | `docs/00-tarot-business-flow.md`（行为契约）、`docs/00-web-migration-plan.md`（迁移计划）、参考实现 `D:\private\Tarot` 分支 `develop` 基线 `5221a29` |
| 下游文档 | `docs/02-cloudflare-deployment.md`（首版静态部署定版，现行云部署见根 README） |
| 适用范围 | 首版浏览器 SPA：首页 → 问题确认 → 洗牌 → 切牌 → 铺牌抽三张 → 落位翻牌 → 结果页（首版形态）；现行模型自主解读见顶部现行架构说明 |
| 最后实测时间 | 2026-12-12（版本号均来自 npm registry 实时查询，非记忆值） |

**冲突时的优先级**：首版设计以 `00-tarot-business-flow.md`（行为契约）> 本文 > `00-web-migration-plan.md` 的技术细节；**现行解牌链路以 [`docs/03-ai-interpretation-plan.md`](03-ai-interpretation-plan.md)、[`worker/README.md`](../worker/README.md)、当前源码及实际配置为准**，历史冲突不再要求保留首版行为。

理由：业务文档是唯一的事实源，标「原文」的文案与判定顺序不可改；本文定义「怎么搭」，与迁移计划冲突时以本文为准（迁移计划写于版本定版之前，其 `00` §3.1 / §3.12 的版本号将被本文替换）。

**本文不定义**：解牌方案、模型提示词、接口契约、配置值或验收门槛。这些以现行方案、Worker 说明与源码为准。

---

## 1. 目标与范围

### 1.1 目标

把微信小程序（uni-app / `mp-weixin`）的实现迁移为浏览器端 SPA，**行为等价**：

- 七步主流程一步不少：洗牌 → 切牌 → 铺牌 → 选三张 → 落位 → 翻牌 → 结果。
- 十阶段状态机、三个回退口、阶段事实合法性表、快照写入时机全部照搬。
- 刷新不丢牌局；直链守规则；牌面资源缺失不影响文字解读；关闭动效后流程完全正常。

### 1.2 首版范围

| 在范围内 | 不在范围内 |
| --- | --- |
| 四页：首页 / 问题确认 / 占卜页 / 结果页 | 登录、账号、用户体系 |
| 单一三牌阵（现状 · 阻碍 · 建议） | 多牌阵、自定义牌阵 |
| 单一活动牌局 + 本地持久化与恢复 | 历史牌局列表、云端同步 |
| 首版本地规则解牌（`RuleInterpretationProvider`，已退役，不是现行能力） | 首版不含 AI 解牌、混合解读；现行模型自主综合见顶部说明 |
| 全响应式（移动 / 平板 / 桌面） | 支付、订阅、埋点、A/B |
| 首版：纯静态部署（无后端） | 首版不含服务端接口、数据库、`cloudfunctions/`；现行静态资产 + `/api` Worker 例外见顶部说明 |

依据：行为契约 §13.1「本期不做」。

---

## 2. 技术栈定版

### 2.1 一句话结论

**Vue 3.5 + Vite 8 + TypeScript 5.9（严格）+ Pinia 4 + Vue Router 5 + SCSS；npm 管理依赖，Node ≥ 22.19；构建产物为纯静态目录，部署到 Cloudflare Workers 静态资产。**

为什么是 Vue 而不是别的：参考实现中 `domain`（1,666 行）、`content`（1,038 行）、`features`（1,583 行）、`stores`（281 行）四层共 **4,568 行非测试代码是零平台依赖的纯 TypeScript**，可原样移植。换框架等于重写这些已验证的逻辑，收益为零、风险高一个数量级。

### 2.2 运行时依赖

| 包 | 定版 | 作用 | 关键约束（实测自 npm registry） |
| --- | --- | --- | --- |
| `vue` | `3.5.47` | 视图层 | 与参考实现 `3.5.41` 同 minor，SFC 与测试写法零改动 |
| `vue-router` | `5.7.1` | 路由与守卫 | peer `vue ^3.5.34 \|\| ^3.6.0-0 \|\| ^4.0.0`；`createWebHistory` 等 API 与 v4 完全一致 |
| `pinia` | `4.1.0` | 状态容器 | peer `vue ^3.5.11`；**peer `@vue/devtools-api ^8.2.1` 为必装（`optional: false`）** |

### 2.3 开发依赖

| 包 | 定版 | 作用 | 关键约束 |
| --- | --- | --- | --- |
| `@vue/devtools-api` | `8.2.1` | Pinia 4 的强制 peer | 必须显式列入 `devDependencies`，否则 `npm install` 报 peer 缺失 |
| `vite` | `8.4.2` | 构建 | engines `^20.19.0 \|\| >=22.12.0` |
| `@vitejs/plugin-vue` | `6.1.1` | SFC 编译 | peer `vite ^5\|^6\|^7\|^8`、`vue ^3.2.25 \|\| ^3.6.0-rc.15` |
| `typescript` | `~5.9.3` | 类型系统 | 见 §2.5 |
| `vue-tsc` | `3.4.1` | SFC 类型检查 | peer `typescript >=5.0.0`；内部依赖 `@volar/typescript 2.4.33` |
| `@vue/tsconfig` | `0.9.1` | tsconfig 基线 | peer `typescript >=5.8`、`vue ^3.4.0`；提供 `tsconfig.dom.json` |
| `vitest` | `5.1.2` | 单测 / 组件测试 | engines `^22.12.0 \|\| ^24.0.0 \|\| >=26.0.0`；peer `vite ^6.4.0 \|\| ^7 \|\| ^8` |
| `happy-dom` | `21.0.4` | 组件测试 DOM | engines `>=20.0.0` |
| `@vue/test-utils` | `2.6.0` | 组件挂载 | peer `vue 3.x` |
| `@pinia/testing` | `2.0.2` | `createTestingPinia` | peer **`pinia >=4.1.0`** |
| `sass` | `1.109.0` | 样式预处理 | engines `>=20.19.0`；参考实现 `1.103.1` 同源 |
| `eslint` | `10.16.0` | 静态检查 | engines `^20.19.0 \|\| ^22.13.0 \|\| >=24` |
| `@eslint/js` | `10.0.1` | flat config 基线 | 同上 engines |
| `eslint-plugin-vue` | `10.13.0` | Vue 规则 | peer `eslint ^8.57\|^9\|^10` |
| `vue-eslint-parser` | `10.5.1` | `.vue` 解析 | peer `eslint ^8.57\|^9\|^10` |
| `typescript-eslint` | `8.75.0` | TS 规则 | peer **`typescript >=4.8.4 <6.1.0`**、`eslint ^8.57\|^9\|^10` |
| `globals` | `17.15.0` | flat config 全局表 | `globals.browser` / `globals.node` |
| `@playwright/test` | `1.66.0` | E2E | engines `>=20` |
| `wrangler` | `4.173.1` | Cloudflare 部署 CLI | engines **`>=22.19.0`** ← 决定项目 Node 下界 |
| `@types/node` | `24.19.5` | 构建脚本类型 | 与本机 Node 24 对齐 |

### 2.4 Node 运行时定版

```
engines.node: "^22.19.0 || ^24.0.0 || >=26.0.0"
.nvmrc: 24
```

三条约束交叉推导出这个下界：

| 来源 | 要求 |
| --- | --- |
| `wrangler@4.173.1` | `>=22.19.0`（最高下界，决定性） |
| `vitest@5.1.2` | `^22.12.0 \|\| ^24.0.0 \|\| >=26.0.0` |
| `vite@8.4.2` | `^20.19.0 \|\| >=22.12.0` |

**为什么不是朴素的 `>=22.19.0`**：那个范围会放行 Node 23 / 25（奇数非 LTS），而 Vitest 5 的 `engines` 里没有 `^25` 分支。把三条约束取交集成 `^22.19.0 || ^24.0.0 || >=26.0.0`，`engines` 字段本身就能挡住 Node 25，不需要只靠团队约定。实测该范围：`22.19.0` / `22.23.4` / `24.22.1` / `26.0.0` 通过，`22.18.0` / `23.5.0` / `25.1.0` 被拒。

`engines` 默认只是告警，所以 CI 与本地仍需显式钉 22 LTS 或 24 LTS（`.nvmrc` = `24`）。

### 2.5 TypeScript 为什么是 5.9.3 而不是 7.x

| 事实 | 结果 |
| --- | --- |
| `@volar/typescript@2.4.33`（`vue-tsc@3.4.1` 的必装依赖）peer 声明 `typescript: "<7"` | **TypeScript 7.0.2 直接不可用** |
| `typescript-eslint@8.75.0` peer `typescript >=4.8.4 <6.1.0` | 排除 TS 7，也排除 `6.1+` |
| `@vue/tsconfig@0.9.1` peer `typescript >=5.8` | 下界 5.8 |

交集 = `>=5.8 <6.1`。选 **`~5.9.3`**（5.x 末版，生态覆盖最广）。`6.0.3` 在交集内，但属过渡版本，**列为「可评估升级项」而非默认**；升级前必须重跑一次 `npm ls typescript` 与 `vue-tsc --noEmit`。

### 2.6 被否决的技术选项（明确记录，避免重复讨论）

| 备选 | 否决理由 |
| --- | --- |
| React 19 + Vite | 需重写 4,568 行已验证的领域/内容/功能层；Vue 下可原样移植，风险低一个数量级 |
| Next.js / Nuxt 3（SSR） | 无后端、无 SEO 需求、无首屏数据依赖；SSR 只会引入水合不一致与额外部署复杂度 |
| Cloudflare Vite 插件 + `server/index.ts` | 官方 Vue 指南的 C3 模板默认带一个 Worker 后端入口；本项目无任何服务端逻辑，多一层运行时只会增加故障面与计费面 |
| Cloudflare Pages | 同能力的新形态是 Workers 静态资产，且官方 Vue 指南已切换；两者都支持 SPA 回退，但 Pages 的 `_redirects` 需手写 `/* /index.html 200`，不如 `not_found_handling` 显式 |
| Vue Router `4.6.5` | 兼容回退项，不是默认。仅当 v5 某个工具链出现阻塞时降级；`createWebHistory`/守卫 API 完全一致，降级成本约等于改一行版本号 |
| Pinia `3.0.4` | 同理，回退项。若 `@vue/devtools-api@8` 与其它工具冲突可降级（此时需 `@pinia/testing@1.0.3`） |
| Three.js / Canvas 渲染牌桌 | 参考实现是 `view`/`image` + CSS 合成动画；业务文档要求关闭动效后流程完全正常 |
| Zustand / Jotai | 换库等于重写 281 行 Store 与全部注入测试 |
| Tailwind / 组件库（Element Plus 等） | 设计令牌已存在（星象辉光是精细 CSS），工具类会与令牌冲突；控件只有按钮/输入/弹窗三类，自建更可控 |

---

## 3. 分层架构

### 3.1 五层与职责

| 层 | 目录 | 职责 | 允许依赖 |
| --- | --- | --- | --- |
| 领域层 | `src/domain/tarot` | 类型、状态机事实校验、随机算法、结果契约、错误码 | 仅自身 |
| 内容层 | `src/content/tarot` | 78 张牌定义、三牌阵、156 组基础牌义、受控线索目录、解读固定引导文案、元数据、资源清单 | 领域层 |
| 功能层 | `src/features/reading` | 流程编排、路由判定（纯函数）、安全评估、AI 请求/缓存状态、断点窗口 | 领域层、内容层 |
| 状态层 | `src/stores` | Pinia store：活动牌局、恢复状态、资源可用性；依赖注入装配 | 领域层、功能层、适配器（注入） |
| 适配层 | `src/adapters` | 平台能力的实现：随机、存储、资源加载 | 领域层（仅端口类型） |
| 视图层 | `src/views`、`src/components` | DOM 渲染、动效、交互 | 功能层、状态层、领域层类型 |

### 3.2 依赖方向（硬规则）

```
views → components → features → domain / content
                 ↑
              stores（注入 adapters 到 features/自己）
adapters ← 只被 stores / features 的注入点引用
```

三条不可违反的规则：

1. `domain` 与 `content` **禁止** `import` Vue、Pinia、`vue-router`、任何浏览器 API（`window` / `document` / `localStorage` / `crypto` / `navigator`）。这是 4,568 行可原样移植的前提，也是移植后唯一的「可验证资产」。
2. `adapters` **禁止**被 `views` / `components` 直接引用；只能通过 `stores` 的 `configureDependencies` 注入，或 `features` 内部的工厂函数默认参数注入。
3. `features` **禁止在运行时 `import` `stores`**——只允许 `import type` 取类型（编排逻辑通过参数接收 `ReadingSession`，返回新会话，不读写全局状态）。**实测依据**：参考实现里 `features → stores` 的真实边只有两条，且都是纯类型引用——`src/features/reading/app-bootstrap.ts:10-13` 的 `import type { ReadingStoreDependencies, RestoreActiveSessionOptions } from '@/stores/reading'`（装配目标用本地声明的结构化接口 `ReadingBootstrapTarget` 接住，不 import `useReadingStore`），`src/features/reading/use-card-assets.ts:16` 的 `import type { ResourceAvailabilitySummary }`。所以这条规则不是「放宽以求兼容代码」，而是代码本来就是这么写的：**运行时依赖为零，类型依赖为二**。

**落地方式**：不靠人盯，靠 ESLint 约束（见 §8.5）——`no-restricted-imports` 拦跨层导入（对 `features` 用 `allowTypeImports: true` 精确放行类型引用），`no-restricted-globals` 拦平台 API。

### 3.3 为什么 Store 只放可序列化事实

Pinia 里只放「可以写进快照并且刷新后仍需存在」的东西：活动牌局、恢复状态、资源可用性。

**不放**：动画帧、`pendingDrawnCard`（点选后尚未落位的那张牌）、组件内的临时 `flow` 副本、DOM 引用。

理由来自行为契约 §9.1：`pendingDrawnCard` 绝不进 Store、绝不进快照——它进快照就会产生「落位中途刷新」这种校验表覆盖不到的非法状态。

---

## 4. 目录结构

```
Tarot-web/
├─ index.html
├─ package.json
├─ tsconfig.json              # 应用代码（含 .vue），types: vite/client
├─ tsconfig.node.json         # 构建配置与脚本，types: node
├─ tsconfig.e2e.json          # E2E 用例（含 DOM lib），types: node
├─ vite.config.ts
├─ vitest.config.ts           # environment: node
├─ vitest.component.config.ts # environment: happy-dom
├─ playwright.config.ts
├─ eslint.config.js
├─ wrangler.jsonc             # 部署配置，见 02
├─ .env.example
├─ .nvmrc
├─ public/
│  ├─ _headers               # 缓存与安全头，规则见 02 §6.2
│  └─ static/tarot/           # 78 张牌面 + 4 个占位资源
│     ├─ card-back.png        # 占位资源：无哈希，max-age=3600
│     ├─ card-back.svg
│     ├─ card-skeleton.svg
│     ├─ card-error.svg
│     └─ tarot-content-v0.1-draft/sha256-2a52f43067d8f8d0/
│        └─ tarot/{major,minor/major…}/*.webp   # 78 张 640×1024，路径含内容哈希 → immutable
├─ scripts/
│  ├─ audit-web-artifacts.mjs # 产物扫描
│  ├─ fetch-tarot-assets.mjs  # 抓 78 张原图到 output/（gitignored）
│  ├─ build-tarot-assets.mjs  # 转码 640×1024 WebP + 生成 asset-release.ts
│  ├─ tarot-asset-map.mjs     # 牌标识 → Commons 文件名的唯一映射
│  └─ overview-tarot-assets.mjs # 出 13×6 总览图供人工核对
├─ e2e/
│  ├─ full-reading.spec.ts
│  ├─ reload-restore.spec.ts
│  ├─ route-guards.spec.ts
│  ├─ responsive.spec.ts
│  └─ tarot-assets.spec.ts    # 78 张牌面 + 缓存头验收
└─ src/
   ├─ main.ts
   ├─ App.vue
   ├─ env.d.ts
   ├─ domain/tarot/           # 独立移植（11 ts + 测试）
   │  ├─ types.ts  session.ts  reading.ts  result.ts  random.ts
   │  ├─ interpretation.ts  meaning.ts  errors.ts  versions.ts  index.ts
   │  └─ *.test.ts
   ├─ content/tarot/          # 原创内容与结构校验（非原样移植）
   │  ├─ cards.ts  major-cards-*.ts  minor-*-cards.ts  draft.ts
   │  ├─ threads.ts  reading-copy.ts  validation.ts  spreads.ts
   │  ├─ metadata.ts  asset-manifest.ts  asset-release.ts  index.ts
   │  └─ *.test.ts
   ├─ features/reading/       # 原样移植（11 ts + 8 test）
   │  ├─ reading-flow.ts  rule-interpretation.ts  question-form.ts
   │  ├─ question-safety.ts  routes.ts  use-card-assets.ts
   │  ├─ animation.ts  session-factory.ts  deck-window.ts
   │  ├─ interpret-session.ts  app-bootstrap.ts
   │  └─ *.test.ts
   ├─ stores/                 # 移植并换注入类型（2 ts + 2 test）
   │  ├─ reading.ts  app.ts
   │  └─ *.test.ts
   ├─ adapters/               # 重写（3 文件）
   │  ├─ random/web-crypto.ts
   │  ├─ storage/local-session.ts
   │  └─ assets/image-loader.ts
   ├─ components/             # 标签改写（6 vue + 5 spec）
   │  ├─ home/HomeOracleVisual.vue
   │  ├─ reading/{QuestionForm,ReadingResultView,CardAssetView}.vue
   │  └─ tarot-deck/{TarotDeck,DeckCelestialBackground}.vue
   ├─ views/                  # 重写（4 vue + 4 spec）
   │  ├─ HomeView.vue  QuestionView.vue  ReadingView.vue  ResultView.vue
   ├─ router/
   │  └─ index.ts
   ├─ styles/
   │  ├─ tokens.scss          # 颜色令牌原样；尺寸改 px/rem
   │  ├─ mixins.scss          # rpx() 函数
   │  └─ main.scss            # reset + 全局
   └─ test/
      ├─ fixtures.ts
      ├─ component/setup.ts
      ├─ component/browser-stubs.ts
      └─ component/harness.ts
```

### 4.1 与原仓库的对应关系

| 原路径 | 目标路径 | 处理 |
| --- | --- | --- |
| `src/domain/tarot/**` | 同名 | **原样复制**（13 个文件含测试） |
| `src/content/tarot/**` | 同名 | **原样复制**（9 个） |
| `src/features/reading/**` | 同名 | **原样复制**（19 个），仅 `routes.ts` 的 `READING_ROUTES` 常量值改写 |
| `src/stores/*.ts` | 同名 | **原样复制**（4 个），仅注入的 repository 类型名 |
| `src/adapters/assets/card-assets.ts` | 同名 | **原样复制**（端口 + `CardAssetAdapter` + 测试） |
| `src/adapters/random/runtime.ts` | `adapters/random/web-crypto.ts` | 重写 |
| `src/adapters/random/secure.ts` | 并入 `web-crypto.ts` | 保留 `SecureRandomError` / `MathRandomSource` / `PreparedRandomSource` 语义，`WechatBufferedRandomSource` → `WebCryptoBufferedRandomSource` |
| `src/adapters/storage/active-session.ts` | `adapters/storage/local-session.ts` | 重写存储端口，校验矩阵与错误码不动 |
| `src/adapters/assets/runtime.ts` | `adapters/assets/image-loader.ts` | 重写加载器，`uni.getImageInfo` → `Image()` + `decode()` |
| `src/components/**` | 同名 | **标签改写**（6 vue + 5 spec） |
| `src/pages/**` | `src/views/**` | 重写（4 vue + 4 spec） |
| `src/App.vue`、`src/main.ts` | 同名 | 重写（`onLaunch` 钩子 → `main.ts` 显式调用） |
| `pages.json`、`manifest.json`、`uni.scss`、`packages/contracts/`、`cloudfunctions/` | — | **不迁移** |

数量对齐：**原样复制 47 个文件 / 标签改写 11 个文件 / 重写 15 项（组）/ 删除 5 项**，与迁移计划 §5 的迁移矩阵一一对应。三项口径不同需注意：前两项按**文件**计，后两项按**条目组**计（「3 个平台适配器」算 1 项）。

**关键决定：占位资源放 `public/static/tarot/`**。这样 `card-assets.ts` 里的 `BUNDLED_TAROT_ASSET_PATHS`（`/static/tarot/card-back.png` 等）保持原样，`card-assets.ts` 才能真正「原样复制」——否则它就要为路径改名而被算进「重写项」，破坏迁移矩阵的计数。

---

## 5. 平台耦合边界

### 5.1 全部 15 个接触过平台的源文件

实测依据：在 `src/{domain,content,features,stores}` 与 `adapters/assets/card-assets.ts` 上跑 `grep -rlE "uni\.|@dcloudio|declare const wx|from 'wx"`，**只命中 `features/reading/app-bootstrap.test.ts`**（其 uni 存储桩）。这证明「零平台依赖」判断成立，且耦合面确实只有最外圈。

| # | 文件 | 耦合点 | 网页替代 |
| --- | --- | --- | --- |
| 1 | `src/App.vue` | `onLaunch()` | `main.ts` 里显式 `bootstrapReadingStore()` |
| 2 | `src/adapters/random/runtime.ts` | `declare const wx` | `crypto.getRandomValues` |
| 3 | `src/adapters/storage/active-session.ts` | `uni.*StorageSync` | `localStorage` |
| 4 | `src/adapters/assets/runtime.ts` | `uni.getImageInfo` | `Image()` + `decode()` |
| 5 | `src/pages/index/index.vue` | `uni.navigateTo` | `router.push('/question')` |
| 6 | `src/pages/reading/question.vue` | `uni.navigateTo`、`showToast` | `router.push`、`Toast` 组件 |
| 7 | `src/pages/reading/session.vue` | `onShow`/`onHide`、`showModal` | 生命周期钩子、`ConfirmDialog` |
| 8 | `src/pages/reading/result.vue` | `uni.redirectTo`、`showModal` | `router.replace`、`ConfirmDialog` |
| 9–12 | 4 个 page `.component.spec.ts` | `vi.stubGlobal('uni'/'wx')` | 浏览器桩 |
| 13 | `src/features/reading/app-bootstrap.test.ts` | uni 存储桩 | `localStorage` 桩 |
| 14 | `src/test/component/setup.ts` | `vi.mock('@dcloudio/uni-app')` | `matchMedia`/`crypto`/`localStorage`/`Image`/`Element.animate` 桩 |
| 15 | `src/test/component/uni-mock.ts` | uni/wx mock | **删除**，改 `browser-stubs.ts` |

### 5.2 API 语义映射

| 小程序 | 网页 | 语义差异与处理 |
| --- | --- | --- |
| `uni.navigateTo({url})` | `router.push(path)` | 保留历史，返回键可用 |
| `uni.redirectTo({url})` | `router.replace(path)` | 不保留历史，防「结果页按返回回到进行中的牌局」 |
| `uni.showModal({title, content})` | `ConfirmDialog`（Promise 化） | 自建，不引 UI 库；保留确定/取消双按钮与标题正文结构 |
| `uni.showToast({title, icon})` | `Toast`（自建，定时消失） | 不可用 `alert`（阻塞且样式不可控） |
| `uni.getStorageSync` | `localStorage.getItem` | 返回值语义差异：`localStorage` 返回 `string \| null`，**仓储层必须显式把 `null` 归一为「空槽」**，不能把 `'null'` 字符串当数据 |
| `uni.setStorageSync` | `localStorage.setItem` | 配额溢出抛 `QuotaExceededError`，映射为 `WRITE_FAILED` |
| `uni.getImageInfo` | `Image()` + `await img.decode()` | `getImageInfo` 天然是「加载成功即完整」；`decode()` 语义等价，但**取消/超时需自己实现**（`setTimeout` + `img.src = ''`） |
| `wx.getRandomValues` | `crypto.getRandomValues` | 网页端是同步 API 且无需 permission，但**保留 `prepare()` 分块预取的调用契约**，这样 `startShuffle()` 的调用点一行不改 |
| `onShow`/`onHide` | `visibilitychange`、`pagehide` | 不额外落盘（行为契约 §9.1） |
| `env(safe-area-inset-bottom)` | 同名 CSS 函数 | 需 `index.html` 的 `viewport-fit=cover` 才生效，**不要删** |

---

## 6. 端口契约（逐签名，原样保留）

端口是领域层与平台之间的唯一接缝。以下签名与错误码**必须逐字一致**，因为现有测试按 `error.code` / `error.reason` 断言。

### 6.1 随机源

```ts
// domain/tarot/random.ts（原样）
export interface RandomSource {
  nextUint32(): number
  nextBoolean(): boolean
}
export function randomInt(maxExclusive: number, randomSource: RandomSource): number
export function shuffleDeck(cardIds: readonly CardId[], randomSource: RandomSource): readonly CardId[]
export function rotateDeck(deckOrder: readonly CardId[], cutIndex: number): readonly CardId[]
```

```ts
// adapters/random/web-crypto.ts（重写，保留 PreparedRandomSource 契约）
export type SecureRandomErrorCode = 'UNAVAILABLE' | 'PROVIDER_FAILED' | 'BUFFER_EXHAUSTED' | 'INVALID_DATA'

export interface PreparedRandomSource extends RandomSource {
  prepare(count: number): Promise<void>
}

export type RuntimeRandomMode = 'web-crypto' | 'pseudo-random'

export class WebCryptoBufferedRandomSource implements PreparedRandomSource { /* ... */ }
export class WebCryptoFallbackRandomSource implements PreparedRandomSource { getMode(): RuntimeRandomMode }
export class MathRandomSource implements RandomSource { constructor(random: () => number = Math.random) }

export const BYTES_PER_UINT32 = 4
export const MAX_RANDOM_BYTES_PER_REQUEST = 1024 * 1024
```

**必须保持的不变量**：

1. `prepare(count)` 必须在推进阶段**之前**被 `await`（`startShuffle()` 先 `prepare(256)`），否则 `nextUint32()` 抛 `BUFFER_EXHAUSTED`。
2. 取数一律走 `randomInt(maxExclusive, source)` 的拒绝采样（`limit = floor(2^32 / n) * n`，丢弃 `>= limit`，再取模）。**禁止** `Math.floor(Math.random() * 78)`，**禁止** `% 78` 裸取模——会引入取模偏差，破坏「78 张全排列等概率」。
3. 降级到 `MathRandomSource` 时必须 `getMode()` 返回 `'pseudo-random'` 并在 UI 上报，不能静默降级。

### 6.2 活动牌局仓储

```ts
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

export const ACTIVE_SESSION_STORAGE_KEY = 'tarot.active-session.v2' as const

export type ActiveSessionRepositoryErrorCode = 'READ_FAILED' | 'WRITE_FAILED' | 'CLEAR_FAILED'
export class ActiveSessionRepositoryError extends Error { readonly code: ActiveSessionRepositoryErrorCode }
export class InvalidActiveSessionSnapshotError extends Error { readonly reason: ReadingSessionValidationReason }
```

**读判定矩阵（六行，必须逐行实现）**：

| 存储内容 | 判定 | 行为 |
| --- | --- | --- |
| `null` / `undefined` / `''` | 空槽 | 返回 `null`，**不提示** |
| 仅空白字符串 | 非法 JSON | 清除 + 提示 |
| 非字符串（理论上 `localStorage` 不会出现，但端口泛型可能传对象） | 非法结构 | 清除 |
| 非合法 JSON | `invalid-json` | 清除 + 提示 |
| 结构不通过 `validateReadingSessionSnapshot` | 按 `error.reason` | 清除 + 按原因提示 |
| 任一版本串不匹配 | `invalid-version` | 不兼容清除，**不做迁移** |

**写三步**：① `validateReadingSessionSnapshot` 校验，失败抛 `InvalidActiveSessionSnapshotError`；② `JSON.stringify`，失败抛 `WRITE_FAILED`；③ `localStorage.setItem`，`QuotaExceededError` → `WRITE_FAILED`。

**必须保持**：快照以 **JSON 字符串**写入，不是对象。`load()` 对非字符串直接丢弃。牌面缓存只走内存 `Map`，**绝不写入 localStorage 腾空间**。

### 6.3 牌面资源

```ts
export interface CardAssetLoader {
  load(entry: CardAssetManifestEntry, options: { readonly timeoutMs: number }): Promise<CardAssetLoadResult>
}

export class CardAssetLoadError extends Error {
  readonly code: 'NOT_FOUND' | 'TIMEOUT' | 'OFFLINE' | 'INVALID_CACHE' | 'STORAGE_FAILED' | 'UNKNOWN'
}

export function createCardAssetManifest(baseUrl: string): readonly CardAssetManifestEntry[]
```

默认 `timeoutMs = 8000`；缓存键 `` `${contentVersion}:${hash}:${cardId}` ``（仅内存）。

`VITE_TAROT_ASSET_BASE_URL` 的三种状态必须分清（`resolveCardAssetBaseUrl`，`src/adapters/assets/runtime.ts`）：

| 取值 | manifest 的 `url` | 表现 |
| --- | --- | --- |
| **未定义**（默认） | `${BASE_URL}static/tarot/…`，随 `VITE_BASE_PATH` 变化 | 站点自托管，78 张牌面开箱即用 |
| **空串** `''` | `''` → `unconfigured` | 渲染骨架占位并显示「开发占位牌面」，一张图都不请求 |
| `https://…` / `/x` | 直用该前缀 | CDN 或自定义子路径 |

**错误分类在网页端必须重写**（详见 `02` §6）：Cloudflare 的 SPA 回退会把「不存在的图片路径」也返回 200 + `index.html`，**所以不能靠 HTTP 状态码判 404**。判定顺序：

```
img.onerror / decode() reject
  → navigator.onLine === false        → OFFLINE
  → 否则                               → NOT_FOUND
超时（> timeoutMs）                    → TIMEOUT
其他异常                               → UNKNOWN
```

### 6.4 解牌引擎

**现行架构（2026-12-25）已没有本地 `ReadingEngine`、规则提供方或规则解牌回退。** `reading-flow` 只负责牌局阶段与牌事实，翻出第三张后把牌局标为完成并由结果视图触发可选 AI 流程；共享校验负责请求事实与输出契约，固定牌义只提供问题相关的语义元数据。

- **AI 请求层：** 结果视图通过同源客户端提交规范化请求。只有服务启用且本局 `aiDisclosureVersion === 3` 才在进入结果页时自动发送；`pending`、`ready`、`unavailable` 与 `blocked` 是互斥状态，不能把失败投影成另一份本地答案。
- **成功：** 只展示通过共享响应校验的完整 AI 正文（`source: 'ai'`），没有基础/增强切换、规则补丁合并或 `hybrid` 视图。AI 不是确定性的本地计算，不能用逐字相同的输出做断言；测试校验契约、缓存键与状态，评测检验质量与稳定性。
- **失败：** 技术错误只显示固定不可用与手动重试，不自动重发、不降级到规则版；安全阻断只显示固定引导。
- **恢复：** 成功状态可按 `tarot.ai-reading-cache.v5` 恢复，指纹包含规范化请求事实与提示词版本；在途/失败终态刷新等待手动重试，旧规则快照不生成规则解读。架构边界详见 [`docs/03-ai-interpretation-plan.md`](03-ai-interpretation-plan.md) 与 [验收说明](./04-ai-release-readiness.md)。

---

## 7. 数据流

### 7.1 冷启动与恢复

```
index.html
  → src/main.ts
      createApp(App)
      app.use(createPinia())
      bootstrapReadingStore(useReadingStore(pinia))   ← 同步，只执行一次
          configureDependencies({ repository: createLocalActiveSessionRepository(ctx) })
          restoreActiveSession({ interpret: interpretSession })   ← load() → recover() → commit
      app.use(router)
      await router.isReady()                          ← 守卫此时才执行
      app.mount('#app')
```

**顺序不可调换**：守卫依赖 `session`，`bootstrap` 必须在 `router.isReady()` 之前完成。这也是把 `onLaunch` 钩子从 `App.vue` 搬到 `main.ts` 的唯一理由——网页端没有「应用启动钩子」这种概念，只有 `mount` 前后的显式顺序。

恢复策略（行为契约 §9.2）：`shuffling → cutting`（不重播）、`spreading → selecting`（不重播）、`interpreting → 自动重跑解牌`、其余按当前阶段原样恢复。

### 7.2 洗牌 → 切牌 → 铺牌

```
用户点击「开始洗牌」
  → readingFlow.startShuffle()
      await randomSource.prepare(256)        ← 先备熵
      shuffleDeck(deckOrder, source)         ← Fisher-Yates + 拒绝采样
      session.phase = 'shuffling'
  → 动画 3000ms（full）
  → readingFlow.finishShuffle()  → commitSession + save()
用户点击「切牌」
  → startCutting() → 动画 → finishCutting(cutIndex) → rotateDeck() → save()
用户点击「铺牌」
  → startSpreading() → 动画 800ms → 进入 'selecting' → save()
```

写入时机：**每次 `commitSession` 立即 `save()`**，但 `pendingDrawnCard` 永远不进 store、不进快照。

### 7.3 选牌 → 落位

```
用户点选第 N 张牌
  → 组件内 pendingDrawnCard = { cardId, orientation, deckIndex }
  → 不写 store、不写快照       ← 行为契约 §9.1 硬约束
  → 动画 520ms（placement）
  → 落位完成 → flow.placeCard(pendingDrawnCard) → drawnCards += 1 → save()
```

`placed` 是瞬时阶段：N=1 或 2 时立刻回到 `selecting`，N=3 时进入 `revealing`。**但 `placed` 必须保留稳定快照**，否则「落位动画中途刷新」无法校验。

### 7.4 翻牌 → 结果页 → 可选 AI 解读

```
revealing：按 revealOrder 逐张翻（每张 620ms），revealedPositionIds 递增
  → 三张翻完 → phase = 'completed' → save()
  → router.replace('/result')
  → 仅当 AI 启用且本局版本 4：自动 POST /api/v1/interpretations（loading → ready / unavailable / blocked）
  → 未授权/旧版本/关闭：零请求，只展示牌面与固定牌义资料
```

完成翻牌不调用本地规则引擎。若浏览器在 AI 在途时崩溃/刷新，前端从独立缓存恢复中断/不可用状态，等待用户手动重试，不自动重发也不生成规则结果；迟到响应在离页、清局或状态失效后丢弃。已知安全阻断只恢复固定安全引导。成功仅在本局仍版本 4 且服务启用时按 cache v5 展示；关闭或未授权不能绕过当前有效状态。

### 7.5 快照写入时机总表

| 事件 | 写快照？ | 说明 |
| --- | --- | --- |
| 问题提交通过 | 是 | `phase = 'ready'` |
| 点选一张牌 | **否** | `pendingDrawnCard` 只在组件内 |
| 落位动画完成 | 是 | `drawnCards` +1，`phase` 回到 `selecting` 或进 `revealing` |
| 每张翻牌完成 | 是 | `revealedPositionIds` 前缀递增 |
| 解牌完成 | 是 | `phase = 'completed'` + `result` |
| `visibilitychange` / `pagehide` | **否** | 避免多标签互相覆盖（迁移计划 §8 #6） |
| 「重来一次」「开始新探索」 | 是 | 必须 `confirmed: true` |

---

## 8. 路由与守卫

### 8.1 路由表

| 路径 | 视图 | 名称 | 进入条件 |
| --- | --- | --- | --- |
| `/` | `HomeView` | `home` | 无条件 |
| `/question` | `QuestionView` | `question` | 无条件（可覆盖已有牌局需确认） |
| `/reading` | `ReadingView` | `reading` | 存在非 `question`、非 `completed` 的活动牌局 |
| `/result` | `ResultView` | `result` | 活动牌局 `phase === 'completed'` 且 `result !== null` |
| `/:pathMatch(.*)*` | 重定向 `/` | — | 未知路径 |

### 8.2 守卫（复用三个纯函数，函数体不动）

`features/reading/routes.ts` 只改 `READING_ROUTES` 的常量值：

```ts
export const READING_ROUTES = {
  home: '/',
  question: '/question',
  session: '/reading',
  result: '/result',
} as const
```

三个函数的**函数体一个字不改**：

| 函数 | 返回 | 语义 |
| --- | --- | --- |
| `routeForContinue(session)` | 路径 | 「继续上次」按钮的落点：无会话或 `question` → `/question`；`completed` 且有结果 → `/result`；否则 `/reading` |
| `guardSessionRoute(session)` | `{ allowed, redirect, message }` | 无会话 → `/` + 「当前没有可以恢复的活动牌局。」；`question` → `/question`；`completed` → `/result` |
| `guardResultRoute(session)` | 同上 | 非 `completed` → `/` + 「当前还不能查看结果，请先完成一次牌局。」 |

`router/index.ts` 只做胶水：

```ts
router.beforeEach((to) => {
  const session = useReadingStore().currentSession
  if (to.name === 'reading') {
    const decision = guardSessionRoute(session)
    if (!decision.allowed) {
      if (decision.message) toast.warn(decision.message)
      return decision.redirect!
    }
  }
  if (to.name === 'result') {
    const decision = guardResultRoute(session)
    if (!decision.allowed) {
      if (decision.message) toast.warn(decision.message)
      return decision.redirect!
    }
  }
  return true
})
```

### 8.3 历史模式与回退

`createWebHistory(import.meta.env.BASE_URL)`。`BASE_URL` 来自 `vite.config.ts` 的 `base`。

**SPA 回退由托管端提供**（`02` §4）：Cloudflare Workers 静态资产 `not_found_handling: "single-page-application"` 会返回 200 + `index.html`。**因此不写 `404.html` 重定向方案，也不用 hash 模式。**

### 8.4 弹窗与提示

| 小程序能力 | 网页实现 | 约束 |
| --- | --- | --- |
| `showModal` | `ConfirmDialog.vue`：`Promise<boolean>`，`resolve` 一次 | 必须支持 Esc 关闭、焦点锁定、`aria-modal="true"` |
| `showToast` | `Toast.vue`：单例，默认 2200ms | 不与 `ConfirmDialog` 抢焦点 |

**不引第三方 UI 库**：全站只有这两类控件，自建可精确匹配令牌与断点，且避免引入与 `1240 / 768 / 1024` 断点冲突的样式层。

### 8.5 分层约束落地（ESLint）

```js
// 1) 领域层 / 内容层：零框架、零平台 API
{
  files: ['src/domain/**/*.ts', 'src/content/**/*.ts'],
  rules: {
    'no-restricted-imports': ['error', {
      patterns: [
        { group: ['vue', 'vue-router', 'pinia', '@vue/*'], message: '领域层与内容层必须零框架依赖' },
        { group: ['@/stores/*', '@/components/*', '@/views/*', '@/adapters/*', '@/router/*'], message: '依赖方向只允许 views → components → features → domain/content' },
      ],
    }],
    'no-restricted-globals': ['error', 'window', 'document', 'localStorage', 'sessionStorage', 'crypto', 'navigator'],
  },
}

// 2) 功能层：禁止运行时依赖 stores，放行 import type
{
  files: ['src/features/**/*.ts'],
  languageOptions: { parser: tseslint.parser },   // ← 必需，见下方实测注记
  rules: {
    'no-restricted-imports': ['error', {
      paths: [],
      patterns: [
        { group: ['@/stores/*'], message: 'features 运行时禁止依赖 stores（只允许 import type）', allowTypeImports: true },
        { group: ['@/views/*', '@/components/*'], message: '依赖方向只允许 views → components → features' },
      ],
    }],
  },
}
```

这两条规则把「4,568 行可原样移植」从口头承诺变成 CI 可拦截的事实。

**关于 `allowTypeImports` 的三条实测注记（ESLint 10.16.0 / typescript-eslint 8.75.0）**：

1. **必须配 `languageOptions.parser = tseslint.parser`**。默认解析器（espree）读不了 `import type { X } from '...'`，会直接报 `Parsing error: Unexpected token {`；换成 TS 解析器后同一份文件正常通过。
2. **`allowTypeImports` 只认核心规则 `no-restricted-imports`**。写成 `@typescript-eslint/no-restricted-imports` 时该选项同样生效，但要求在本配置对象里显式 `plugins: { '@typescript-eslint': tseslint.plugin }`，否则报「could not find plugin」。**用核心规则更省事**——统一写 `no-restricted-imports`。
3. **生效验证**（两个探针文件放在同一 `features` 目录）：`import type { X } from '@/stores/reading'` → **0 error**；`import { useReadingStore } from '@/stores/reading'` → **1 error**（`'@/stores/reading' import is restricted from being used by a pattern.`）。这正是参考实现里两条真实边的形状：一条类型引用、零运行时引用。反过来说，如果哪天有人写了 `import { useReadingStore }`，CI 会立刻拦下。

`eslint.config.js` 的完整形态见 §13.10（含 `public/**` 排除与 `ignores`）。

---

## 9. 状态管理

### 9.1 `stores/reading.ts`

| 分类 | 成员 | 说明 |
| --- | --- | --- |
| state | `session: ReadingSession \| null` | `shallowRef`，整对象替换，不做深响应 |
| state | `resourceAvailability` | `{ status: 'unknown' \| 'ready' \| 'degraded', failedCardIds }` |
| state | `recoveryStatus` | `'idle' \| 'empty' \| 'restored' \| 'invalid-cleared' \| 'interpretation-pending' \| 'storage-failed'` |
| state | `recoveryMessage: string \| null` | 面向用户的提示 |
| getters | `currentSession` `currentPhase` `hasActiveSession` `deckOrder` `cutIndex` `drawnCards` `revealedPositionIds` `currentResult` `schemaVersion` `contentVersion` `engineVersion` `isCompleted` | 全部从 `session` 派生 |
| actions | `configureDependencies({ repository })` | 注入仓储；**必须在 `restoreActiveSession` 之前调用** |
| actions | `commitSession(next)` `persistCurrentSession()` | 提交 + 落盘 |
| actions | `restoreActiveSession({ interpret })` | 冷启动恢复，只调用一次 |
| actions | `replaceSession(next, { confirmed })` | **`confirmed !== true` 时抛 `ReadingSessionReplacementError`（「替换活动牌局需要明确确认」）** |
| actions | `clearActiveSession()` `setResourceAvailability(summary)` | — |

**授权检查留在 Store 层**，不在视图层。理由：视图层可以绕过（有人直接调 action），Store 层是唯一收口。

### 9.2 `stores/app.ts`

只放应用名与运行状态，实际只用于 `architectureSummary` 文案。保持最小，不塞业务状态。

### 9.3 错误文案（逐字保留，全角标点不可替换）

| 场景 | 文案 |
| --- | --- |
| 快照损坏 | 「上次活动牌局快照已损坏，已安全清除，请重新开始。」 |
| AI 解读暂不可用 | 固定 AI 不可用文案与手动重试入口；具体逐字文案以现行常量和测试为准，不再提示本地规则引擎重跑 |
| 存储不可用 | 「本地存储暂时不可用，请稍后重试。」 |
| 替换未授权 | 「替换活动牌局需要明确确认」 |
| 牌面重试失败 | 「牌面重试暂时失败，但文字解读仍然可用。」 |

---

## 10. 样式与响应式

### 10.1 单位体系

参考实现零断点、全 `rpx`（331 处）。网页端**保留 rpx 的视觉比例**，但改为以视口宽度换算的 CSS 变量：

```scss
// styles/mixins.scss
@use 'sass:math';

@function rpx($value) {
  @return calc(var(--rpx-unit) * #{$value});
}

// 750rpx = 100vw，但桌面上封顶 480px（0.64px × 750）
:root {
  --rpx-unit: min(calc(100vw / 750), 0.64px);
}
```

**为什么封顶 0.64px**：`0.64px × 750 = 480px`。不封顶时，桌面 1920px 宽会让 `48rpx` 变成 122px，字号与间距全部失控。封顶后，桌面端走断点重排而不是等比放大。

331 处 `rpx` 的分布（按文件）：

| 文件 | 处数 |
| --- | --- |
| `HomeOracleVisual.vue` | 99 |
| `TarotDeck.vue` | 50 |
| `views/HomeView.vue`（原 `index.vue`） | 49 |
| `DeckCelestialBackground.vue` | 38 |
| `QuestionForm.vue` | 24 |
| `ReadingResultView.vue` | 18 |
| `views/ReadingView.vue`（原 `session.vue`） | 17 |
| `CardAssetView.vue` | 10 |
| `views/ResultView.vue`（原 `result.vue`） | 9 |
| `views/QuestionView.vue`（原 `question.vue`） | 9 |
| `tokens.scss` | 8 |

### 10.2 设计令牌

颜色**原样保留**（`tokens.scss` 的 `$color-*`）：

| 令牌 | 值 | 用途 |
| --- | --- | --- |
| `$color-background` | `#120d18` | 页面底色（深紫黑） |
| `$color-surface` | `#21162c` | 卡片 / 面板 |
| `$color-border` | `#604a75` | 描边 |
| `$color-text` | `#f6f0fb` | 主文字 |
| `$color-text-muted` | `#c7b8d4` | 次要文字 |
| `$color-accent` | `#d8b36a` | 金色强调（星象） |

尺寸令牌需要从 `rpx` 改为可读的 px：

| 令牌 | 原值 | 新值 |
| --- | --- | --- |
| `$space-xs` | `8rpx` | `4px` |
| `$space-sm` | `16rpx` | `8px` |
| `$space-md` | `32rpx` | `16px` |
| `$space-lg` | `48rpx` | `24px` |
| `$space-xl` | `72rpx` | `36px` |
| `$radius-md` | `24rpx` | `12px` |
| `$shadow-card` | `0 24rpx 64rpx rgba(0,0,0,0.28)` | `0 12px 32px rgba(0,0,0,0.28)` |

（换算基准：`1rpx ≈ 0.5px`，即 375px 视口下 `750rpx = 375px`。）

### 10.3 三断点

| 断点 | 布局 |
| --- | --- |
| `< 768px` | 单列，垂直流，横向牌列可滑动 |
| `768–1023px` | 单列居中，内容最大宽 `720px` |
| `≥ 1024px` | 真桌面重排：首页双栏（视觉 + 文案）、问题页双栏（最大 `560px`）、占卜页舞台 `960px`（一次可见 14 张）、结果页双栏（左牌组 sticky，右解读滚动） |

**验收判据**：`document.documentElement.scrollWidth <= clientWidth + 1` 在三个断点都成立。这是唯一能自动化的「无横向溢出」判据，写进 E2E。

### 10.4 必须保留的小程序样式语义

| 项 | 处理 |
| --- | --- |
| `env(safe-area-inset-bottom)` | 原样保留；`index.html` 必须 `viewport-fit=cover` |
| `@media (max-height: 700px)` | 原样保留（小屏横屏的紧凑排版） |
| `-webkit-tap-highlight-color: transparent` | 保留（消除移动端点击高亮） |
| `touch-action: manipulation` | 新增（消除 300ms 点击延迟） |
| `overscroll-behavior: contain` | 新增到横向牌列（防止拖动牌列时整页回弹） |

### 10.5 选择器改名

| 小程序 | 网页 |
| --- | --- |
| `page { ... }` | `body { ... }` 或 `#app { ... }` |
| `view, text { box-sizing: border-box }` | `*, *::before, *::after { box-sizing: border-box }` |

---

## 11. 动效

### 11.1 三模式与时长表（行为契约，不可改）

| 模式 | shuffle | spread | placement | reveal |
| --- | --- | --- | --- | --- |
| `full` | 3000ms | 800ms | 520ms | 620ms |
| `reduced` | 180ms | 140ms | 120ms | 160ms |
| `off` | 0 | 0 | 0 | 0 |

`resolveAnimationMode()` 的现有逻辑原样保留：生产环境（`DEV !== true`）恒为 `full`；开发环境才读 `VITE_TAROT_ANIMATION_MODE`。

**新增一条网页专属规则**：`@media (prefers-reduced-motion: reduce)` 命中时，默认降为 `reduced`（用户系统偏好优先于环境变量）。这是网页端才有的可访问性能力，小程序无对应物。

### 11.2 实现手段

| 需要 | 手段 | 禁止 |
| --- | --- | --- |
| 洗牌、切牌、发牌位移 | CSS `transform` + `transition` | 手写 `requestAnimationFrame` 补间 |
| 翻牌（3D） | `transform: rotateY()` + `backface-visibility: hidden` | Canvas / WebGL |
| 语义事件（供测试与流程推进） | `Element.animate()` 的 `finished` Promise，或 `animationend` 事件 | `setTimeout(duration)` 硬等（`off` 模式下时序会错） |
| 背景星象漂移 | CSS `@keyframes` + `will-change: transform` | JS 逐帧 |

**`off` 模式仍必须发语义事件**（延迟 0）。否则流程会卡在 `shuffling` 不动——这是 `off` 模式最容易被漏测的点，写进组件测试。

---

## 12. 组件映射

### 12.1 标签映射（7 条）

实测用量：`<view` 120、`<text` 69、`<button` 15、`<image` 11、`<scroll-view scroll-x` 5、`<textarea` 1、`<slider` 1。

| 小程序标签 | 网页 | 注意 |
| --- | --- | --- |
| `<view>` | `<div>` | 无语义差异；`hover-class` 需改为 `:hover` / `:active` |
| `<text>` | `<span>`（行内）或 `<p>`（块级） | `<text>` 默认行内，不要一律换 `<p>` |
| `<button>` | `<button type="button">` | **必须 `type="button"`**，否则在表单里会触发提交 |
| `<image mode="aspectFill">` | `<img style="object-fit: cover">` | 牌面用 `aspectFit` → `object-fit: contain` |
| `<image mode="aspectFit">` | `<img style="object-fit: contain">` | 全部牌面都是这一类 |
| `<scroll-view scroll-x>` | `<div style="overflow-x: auto">` | 需补 `scroll-snap-type`、隐藏滚动条、`touch-action` |
| `<textarea>` | `<textarea>` | `maxlength` → `maxLength`；`bindinput` → `@input` |
| `<slider>` | `<input type="range" min="1" max="77" step="1">` | `v-model.number`；`bindchange` → `@change`；自定义轨道样式需 `::-webkit-slider-*` |

### 12.2 事件映射

| 小程序 | 网页 |
| --- | --- |
| `@tap` | `@click` |
| `event.detail.value` | `event.target.value`（`input` / `textarea`）或 `event.target.checked` |
| `event.detail.scrollLeft` | `event.currentTarget.scrollLeft` |
| `bindchange`（slider） | `@change` + `v-model.number` |
| `catchtap`（阻止冒泡） | `@click.stop` |

### 12.3 六个组件的改写要点

| 组件 | 行数 | 必须保留的行为 |
| --- | --- | --- |
| `TarotDeck.vue` | 918 | `scheduleSemanticEvent` / `updateDeckCenter`（用 `scrollLeft / 92` 反推中心牌）/ `selectCard` / `handleSlotTap` / `retryAnimationEvent`。`92` 是单张牌的布局宽度（px），改单位后需同步常量 |
| `HomeOracleVisual.vue` | 341 | 首页视觉（星象辉光），纯 CSS，无交互 |
| `DeckCelestialBackground.vue` | 193 | 牌桌背景，纯 CSS 动画 |
| `QuestionForm.vue` | 322 | 保留 `#heading` / `#guidance` / `#notices` 三个具名插槽（视图层依赖插槽结构） |
| `ReadingResultView.vue` | 326 | 9 个区块固定顺序；4/5/6 的空列表整块隐藏 |
| `CardAssetView.vue` | 136 | 保留 `asset-*` 与 `orientation-*` 类名（测试按类名断言），保留骨架/错误/降级三态 |

---

## 13. 工程配置（可直接照抄）

### 13.1 `package.json`

```json
{
  "name": "tarot-web",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "engines": { "node": "^22.19.0 || ^24.0.0 || >=26.0.0" },
  "scripts": {
    "dev": "vite",
    "build": "npm run type-check && vite build",
    "preview": "vite preview",
    "lint": "eslint .",
    "type-check": "vue-tsc --noEmit -p tsconfig.json && tsc --noEmit -p tsconfig.node.json && tsc --noEmit -p tsconfig.e2e.json",
    "test": "npm run test:unit && npm run test:component",
    "test:unit": "vitest run --config vitest.config.ts",
    "test:component": "vitest run --config vitest.component.config.ts",
    "test:e2e": "playwright test",
    "preview:assets": "npm run build && wrangler dev --port 8787 --ip 127.0.0.1",
    "audit:artifacts": "node scripts/audit-web-artifacts.mjs",
    "deploy": "wrangler deploy",
    "deploy:dry": "wrangler deploy --dry-run --outdir=.wrangler/dry-run"
  },
  "dependencies": {
    "pinia": "4.1.0",
    "vue": "3.5.47",
    "vue-router": "5.7.1"
  },
  "devDependencies": {
    "@eslint/js": "10.0.1",
    "@pinia/testing": "2.0.2",
    "@playwright/test": "1.66.0",
    "@types/node": "24.19.5",
    "@vitejs/plugin-vue": "6.1.1",
    "@vue/devtools-api": "8.2.1",
    "@vue/test-utils": "2.6.0",
    "@vue/tsconfig": "0.9.1",
    "eslint": "10.16.0",
    "eslint-plugin-vue": "10.13.0",
    "globals": "17.15.0",
    "happy-dom": "21.0.4",
    "sass": "1.109.0",
    "typescript": "~5.9.3",
    "typescript-eslint": "8.75.0",
    "vite": "8.4.2",
    "vitest": "5.1.2",
    "vue-eslint-parser": "10.5.1",
    "vue-tsc": "3.4.1",
    "wrangler": "4.173.1"
  }
}
```

**版本全部钉死（无 `^`）**，只有 `typescript` 用 `~5.9.3`。理由：这台项目依赖面小、版本冲突史明确（TS 7 / Volar / typescript-eslint 三方互斥），漂移的代价远大于升级收益。升级走「改一处、跑 §14.1 六道门」的显式流程。

### 13.2 `tsconfig.json`（应用代码）

```json
{
  "extends": "@vue/tsconfig/tsconfig.dom.json",
  "compilerOptions": {
    "baseUrl": ".",
    "paths": { "@/*": ["./src/*"] },
    "types": ["vite/client"],
    "noUncheckedIndexedAccess": true
  },
  "include": ["src/**/*.ts", "src/**/*.d.ts", "src/**/*.vue"],
  "exclude": ["dist", "node_modules", ".wrangler"]
}
```

`@vue/tsconfig/tsconfig.dom.json` 已提供 `noEmit`、`moduleResolution: bundler`、`verbatimModuleSyntax`、`strict`、`lib: ES2022 + DOM + DOM.Iterable`、`types: []`。这里只补三件事：路径别名、`vite/client`（`import.meta.env` 的类型）、`noUncheckedIndexedAccess`。

**为什么单独拆 `tsconfig.node.json`**：`vite.config.ts` 需要 `node:url` 与 `process`，而 `src/**` 不应该看到 Node 全局（否则有人会写出 `process.env` 在浏览器里跑）。三个 project 分开，各管各的 `types`。

之所以是**三个**而不是两个：`e2e/**` 与 `playwright.config.ts` 既要 Node 的 `process`/`__dirname`，又要 Playwright 的 DOM 相关类型与 `expect(page)` 里的浏览器侧类型。合进 `src` 会让 `src` 看到 Node 全局，合进 `tsconfig.node.json` 又会丢掉 DOM lib 与路径别名。单独一个 project 才能同时满足，且 `include` 只覆盖 `e2e/**` 与 `playwright.config.ts`。

### 13.3 `tsconfig.node.json`

```json
{
  "extends": "@vue/tsconfig/tsconfig.json",
  "compilerOptions": {
    "types": ["node"],
    "composite": false,
    "lib": ["ES2022"]
  },
  "include": ["vite.config.ts", "vitest.config.ts", "vitest.component.config.ts"]
}
```

### 13.4 `tsconfig.e2e.json`

```json
{
  "extends": "@vue/tsconfig/tsconfig.dom.json",
  "compilerOptions": {
    "types": ["node"],
    "baseUrl": ".",
    "paths": { "@/*": ["./src/*"] },
    "noEmit": true
  },
  "include": ["e2e/**/*.ts", "playwright.config.ts"]
}
```

注意 `extends` 用的是 `tsconfig.dom.json`（不是 `tsconfig.json`）：E2E 里要写 `page.locator('...')` 与 `document` 相关断言，需要 DOM lib；`types: ["node"]` 覆盖基类的 `types: []`，让 `process.env.CI` 可用。

### 13.5 `playwright.config.ts`

```ts
import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:8787', trace: 'on-first-retry' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'npm run preview:assets',
    url: 'http://127.0.0.1:8787',
    reuseExistingServer: !process.env.CI,
  },
})
```

**`baseURL` 指向 `wrangler dev` 而不是 `vite preview`**——这是刻意的（`02` §9 已说明 `vite preview` 的回退逻辑与 Cloudflare 不一致）。`preview:assets` 脚本负责「先构建、再起 `wrangler dev --port 8787 --ip 127.0.0.1`」，Playwright 会等它可访问再跑用例。

### 13.6 `vite.config.ts`

```ts
import { fileURLToPath, URL } from 'node:url'
import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  return {
    base: env.VITE_BASE_PATH || '/',
    plugins: [vue()],
    resolve: {
      alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
    },
    build: {
      target: 'es2022',
      sourcemap: false,
      assetsInlineLimit: 4096,
    },
    server: { port: 5173 },
  }
})
```

`sourcemap: false`：产物扫描规则会禁止 `.map` 文件里出现绝对路径；`wrangler` 的 `upload_source_maps` 本期也不开。

### 13.7 `vitest.config.ts`（node 环境）

```ts
import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    exclude: ['src/**/*.component.spec.ts', 'node_modules/**'],
    restoreMocks: true,
  },
})
```

### 13.8 `vitest.component.config.ts`（happy-dom）

```ts
import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: {
    environment: 'happy-dom',
    include: ['src/**/*.component.spec.ts'],
    setupFiles: ['./src/test/component/setup.ts'],
    restoreMocks: true,
  },
})
```

### 13.9 组件测试桩（`src/test/component/setup.ts`）

从 `uni`/`wx` 桩换成五个浏览器桩：

| 桩 | 替身对象 | 要点 |
| --- | --- | --- |
| `matchMedia` | `window.matchMedia` | 返回可控 `{ matches }`，用于测 `prefers-reduced-motion` |
| `crypto.getRandomValues` | `globalThis.crypto` | 可注入定长 `Uint8Array`，用于测缓冲区耗尽与拒绝采样 |
| `localStorage` | 内存 `Map` 实现 | 需可模拟 `QuotaExceededError` |
| `Image` | 可控 `decode()` 的类 | 三态：成功 / reject / 永不 resolve（测超时） |
| `Element.animate` | 立即 `finished` 的 Promise | 让动效在测试里零延迟；`off` 模式下也必须 resolve |

### 13.10 `eslint.config.js`

```js
import js from '@eslint/js'
import globals from 'globals'
import pluginVue from 'eslint-plugin-vue'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  {
    // public/** 是原样拷贝目录：放图片、_headers 与（将来的）第三方压缩脚本，
    // 不是本项目源码，不参与 lint。若不排除，第三方 js 会带来数百条 error。
    ignores: ['dist/**', 'coverage/**', 'node_modules/**', '.wrangler/**',
      'playwright-report/**', 'test-results/**', 'blob-report/**', 'public/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...pluginVue.configs['flat/recommended'],
  { languageOptions: { globals: { ...globals.browser } } },
  { rules: { '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }] } },
  {
    files: ['**/*.vue'],
    languageOptions: { parserOptions: { parser: tseslint.parser } },
    rules: {
      'vue/multi-word-component-names': 'off',
      'vue/singleline-html-element-content-newline': 'off',
    },
  },
  {
    files: ['src/domain/**/*.ts', 'src/content/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [
          { group: ['vue', 'vue-router', 'pinia', '@vue/*'], message: '领域层与内容层必须零框架依赖' },
          { group: ['@/stores/*', '@/components/*', '@/views/*', '@/adapters/*', '@/router/*'],
            message: '依赖方向只允许 views → components → features → domain/content' },
        ],
      }],
      'no-restricted-globals': ['error', 'window', 'document', 'localStorage', 'sessionStorage', 'crypto', 'navigator'],
    },
  },
  {
    // 功能层：禁止运行时依赖 stores。参考实现里 features→stores 只有两条 import type，
    // 因此 allowTypeImports 放行类型引用、拦住运行时引用。parser 必须显式给成 TS 解析器，
    // 否则 espree 读不了 `import type`（实测 Parsing error: Unexpected token {）。见 §8.5。
    files: ['src/features/**/*.ts'],
    languageOptions: { parser: tseslint.parser },
    rules: {
      'no-restricted-imports': ['error', {
        paths: [],
        patterns: [
          { group: ['@/stores/*'], message: 'features 运行时禁止依赖 stores（只允许 import type）', allowTypeImports: true },
          { group: ['@/views/*', '@/components/*'], message: '依赖方向只允许 views → components → features' },
        ],
      }],
    },
  },
)
```

**实测**：把参考实现的 `src/{domain,content,features,stores}`（45 个 `.ts`，含测试）原样放进一份装了上表依赖的工程，用**这份配置**跑 `npx eslint src` → **exit 0，零 error**。这是「配置可直接使用」的硬证据，也顺带证明了迁移矩阵里「这四层原样复制」在 lint 层面确实成立。

### 13.11 `.env.example`

```dotenv
# 应用名（document.title 与首页标题）
VITE_APP_NAME=塔罗自我探索

# 牌面资源根地址。
#   - 不设置这一行（默认）= 用站点自托管的 /static/tarot（随 VITE_BASE_PATH 变化）
#   - 留空字符串       = 视为未配置，退回骨架占位，一张图都不请求
#   - https://… 或 /x  = 用你指定的 CDN 前缀
# 注意别为了"照抄模板"把它设成空串，那会把已入库的 78 张牌面全部关掉。
# VITE_TAROT_ASSET_BASE_URL=https://cdn.example.com/tarot-assets

# full | reduced | off；仅开发环境生效，生产恒为 full
VITE_TAROT_ANIMATION_MODE=full

# 部署路径前缀；根路径部署保持 /
VITE_BASE_PATH=/
```

### 13.12 `index.html`

```html
<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <meta name="color-scheme" content="dark" />
    <meta name="theme-color" content="#120d18" />
    <title>塔罗自我探索</title>
  </head>
  <body>
    <div id="app"></div>
    <script type="module" src="/src/main.ts"></script>
  </body>
</html>
```

`viewport-fit=cover` 是 `env(safe-area-inset-bottom)` 生效的前提，不能省。

### 13.13 `src/env.d.ts`

```ts
/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_APP_NAME?: string
  readonly VITE_TAROT_ASSET_BASE_URL?: string
  readonly VITE_TAROT_ANIMATION_MODE?: 'full' | 'reduced' | 'off'
  readonly VITE_BASE_PATH?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
```

### 13.14 `.gitignore`（新增项）

现有 `.gitignore` 已有 Node / `dist/` / `coverage/` / 编辑器 / OS 条目。步骤 0 需要补的只有部署与测试产物：

```gitignore
# Cloudflare
.wrangler/
.dev.vars

# Playwright
playwright-report/
test-results/
blob-report/
```

`.nvmrc`、`wrangler.jsonc`、`.env.example`、`public/_headers` 都**要入库**（见 `02-cloudflare-deployment.md` §3）。

### 13.15 `wrangler.jsonc` 与 `public/_headers`

两者是部署配置，唯一依据在 `02-cloudflare-deployment.md` §4 与 §6.2，本文不重复抄写，避免两份文档各自漂移。步骤 0 创建时直接照抄该文。

---

## 14. 质量门

### 14.1 六道门（全绿才可合并）

| 门 | 命令 | 通过标准 |
| --- | --- | --- |
| 静态检查 | `npm run lint` | 0 error（warn 需说明） |
| 类型检查 | `npm run type-check` | 三个 project（`tsconfig.json` / `tsconfig.node.json` / `tsconfig.e2e.json`）都 0 error |
| 单元测试 | `npm run test:unit` | 全绿，覆盖领域/内容/功能/Store |
| 组件测试 | `npm run test:component` | 全绿，覆盖 6 组件 + 4 视图 |
| E2E | `npm run test:e2e` | 5 个 spec 全过（仅 chromium）：全新开局、刷新恢复、直链守卫、四视口响应式、78 张牌面与缓存头 |
| 产物扫描 | `npm run audit:artifacts` | 零命中 |

**E2E 门的前置条件**（只此一条，写下来免得踩）：首次需 `npx playwright install chromium`（浏览器不在 `npm ci` 里）；`npm run test:e2e` 会通过 `webServer.command = npm run preview:assets` 自己构建并起 `wrangler dev`，无需手工先跑 `npm run build`。CI 上浏览器缓存键用 `npx playwright install --with-deps chromium` 的版本号。

### 14.2 测试分层与覆盖点

| 层 | 环境 | 必须覆盖 |
| --- | --- | --- |
| 领域/内容 | node | 78 张唯一、22 大牌 / 56 小牌、每花色 14；固定种子洗牌可复现；拒绝采样边界（`randomInt(78)` 不越界）；十阶段合法性表逐行（每行一份合法 + 若干非法快照）；三版本串任一不匹配即拒 |
| 功能 | node | 抽牌映射 1→situation / 2→obstacle / 3→advice；切牌循环移位；正逆位独立等概率；安全判定四级顺序；解牌确定性（同输入同输出） |
| Store | node | 恢复 10 种策略；`confirmed` 缺失被拒；仓储异常 → 对应 `recoveryStatus` |
| 组件 | happy-dom | `off` 模式仍发语义事件；`CardAssetView` 三态；`QuestionForm` 插槽；`TarotDeck` 中心牌反推 |
| 视图 | happy-dom | 4 页在 4 种 `recoveryStatus` 下的渲染 |
| E2E | chromium | ① 全新开局走完到结果页 ② 中途刷新恢复到正确阶段（`shuffling`/`spreading` 不重播）③ 直链 `/reading`（无牌局）与 `/result`（未完成）被正确重定向 + 提示 ④ 四视口无横向溢出 ⑤ 78 条牌面 URL 均返回 `image/webp`、结果页三张牌 `naturalWidth === 640`、三条路径的 `Cache-Control` 各自正确 |

### 14.3 产物扫描（`scripts/audit-web-artifacts.mjs`）

扫描 `dist/` 下 `.html/.css/.js/.json/.mjs/.txt` 全部文本产物，规则从原脚本等价改写：

| 原规则 | 网页端处理 |
| --- | --- |
| `devtools-route`（`pages/devtools/*`） | 删除（无对应物） |
| `devtools-marker` | 保留（防开发实验标记泄漏） |
| `browser-random-runtime`（禁 `WebCryptoRandomSource` 字样） | **删除**——网页端这是正常实现 |
| `vite-environment-leak`（禁 `import.meta.env`） | 保留 |
| Windows / Unix 绝对路径 | 保留 |
| 私钥头 / `AKIA`/`ASIA` / `sk-` / `credential-assignment` / `Bearer` | 保留 |
| `debug-output`（`console.log` / `debugger`） | 保留 |
| `user-question-fixture` | 保留 |
| `mp-app-json` 系列结构规则 | 删除，改为校验 `dist/index.html` 存在且含 `<div id="app">` |
| `TEXT_EXTENSIONS` 含 `.wxml`/`.wxss` | 改为 `.html`/`.css` |

退出语义不变：`ok = issues.length === 0`，失败 `process.exitCode = 1`。

---

## 15. 与迁移计划的映射（防漂移）

本文定版后，`00-web-migration-plan.md` 的以下段落需要同步（回填清单）：

| 迁移计划位置（`00`） | 本文对应 |
| --- | --- |
| §3.1 架构结论总表 | §2、§3.1 |
| §3.2 目录结构 | §4 |
| `00` §3.6 路由（SPA fallback 段） | §8.3 + `02` §4 |
| `00` §3.12 依赖与脚本 | §2.2–§2.4、§13.1 |
| `00` §3.12 构建与部署段 | `02` 全文 |
| `00` §3.13 备选与放弃 | §2.6 |
| §5 迁移矩阵 | §4.1 |
| 步骤 0 / 步骤 9 | §13、§14 + `02` §11 |

---

## 16. 风险与未决

| # | 风险 | 影响 | 处理 |
| --- | --- | --- | --- |
| 1 | **牌义审核与授权未完成** | 牌义为离线原创中文编辑稿（`editorial-draft`），并非已审核定稿；审核与授权未完成，UI 不得暗示已审核 | 免责声明与内容状态声明原样保留；78 张牌面为公有领域 RWS 1910 扫描件；灵感只提供示例，不限制问题领域；牌义、字体、音效的审核与授权仍属未完成边界 |
| 2 | 内容 `editorial-draft` | 牌义持续校订；156 组基础牌义可能仍有编辑质量问题 | 当前内容版本 `tarot-content-v0.4`、引擎 `tarot-engine-v3`；兼容旧版合法牌局并保留抽牌进度；人工审稿与外部授权不因测试全绿而视为完成 |
| 3 | Node 25 / 23 不受 Vitest 5 支持 | 本地/CI 可能出现莫名失败 | `engines` 写成 `^22.19.0 \|\| ^24.0.0 \|\| >=26.0.0` 直接拒装；`.nvmrc` 钉 24；CI 显式指定 Node 版本 |
| 4 | Pinia 4 的 `@vue/devtools-api` 强制 peer | 漏装则 `npm install` 失败 | 已显式列入 devDependencies |
| 5 | TypeScript 生态漂移（Volar 锁 `<7`） | 误升 TS 7 会直接崩 | 版本钉死 + §2.5 升级前置检查 |
| 6 | 全响应式是**新增工作量**（参考实现零断点） | 331 处 rpx 需逐文件改写 | 单列为一个独立步骤，估算占比 20–25%，不混入「1:1 迁移」 |
| 7 | 多标签页并发 | 两标签同时写快照互相覆盖，最后写者胜 | 本期不做同步；不在 `pagehide` 额外落盘以缩小窗口 |
| 8 | `localStorage` 配额 / 隐私模式 | 写入失败 | `WRITE_FAILED` → `storage-failed` 降级，内存牌局仍可继续，刷新即丢 |
| 9 | 牌面加载的错误分类与 HTTP 语义脱钩 | Cloudflare SPA 回退把缺失资源也返回 200 | 见 §6.3：靠 `decode` 结果 + `navigator.onLine` 判定，不靠状态码 |

### 未决（不阻塞实施）

| # | 事项 | 状态 |
| --- | --- | --- |
| 1 | 参考会话 `session-725a28d1` 不可读，可能含额外决策 | 未决；以参考仓库 + 行为契约为唯一事实源 |
| 2 | Safari / Firefox 一致性 | 未验；本文只保证 Chromium |
| 3 | 真机触屏手感（牌列横向滑动） | 未验；需人工 |
| 4 | TypeScript 6.x 升级 | 可行但暂缓；升级前必须重跑 `npm ls typescript` 与 `vue-tsc --noEmit` |

---

**文档结束。** 本文是架构与技术栈的唯一依据；部署相关的一切以 `docs/02-cloudflare-deployment.md` 为准。
