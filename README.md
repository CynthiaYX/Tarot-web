# 塔罗自我探索 · 网页版

塔罗辅助下的自我探索与行动启发。牌面不是预言机，是一面用于整理思路的镜子——用户的最终产出不是「未来会怎样」，而是「我现在能观察到什么、可以尝试什么」。

## 当前状态

**迁移步骤 7 已完成——结果页与规则解牌渲染已落地。** 步骤 1（`4d0a78e`）移植领域层与内容层：`src/domain/tarot`（10 ts + 3 test）、`src/content/tarot`（7 ts + 2 test）与 `src/features/reading` 的 8 个平台无关模块（仅 `routes.ts` 的路径常量改写为 SPA 路径）。步骤 2（`a2a824f`）重写随机、存储、资源三个适配器：`src/adapters`（9 ts + 3 test），平台零 `uni`/`wx` 引用。步骤 3 移植 `src/stores`（2 ts + 2 test）与 `src/features/reading/app-bootstrap.ts`（1 ts + 1 test），并改写 `src/main.ts` 的启动链路。步骤 4 补齐路由表与全局守卫（判定全部委托 `features/reading/routes.ts`，未知路径静默回落首页）、四个视图骨架（占位文案 + `RecoveryNotice` 恢复提示）、自建 `Toast` / `ConfirmDialog`（Promise 化 API，全站单例），`App.vue` 去掉步骤 0 的顶部导航栏以对齐小程序端的入口约束，并新增 `public/favicon.ico` 消除浏览器隐式请求 `/favicon.ico` 的 404。步骤 5 新增 `src/components/reading/QuestionForm.vue`（原生表单、5 个主题、字符计数、3 条示例、错误区与可点击建议问句），重写 `src/views/QuestionView.vue`（复用 `validateQuestionDraft` / `assessQuestionSafety` / `normalizeQuestionText`，提交时按危机 → 高风险 → 第三方隐私 → 未来预测顺序命中即停，无活动牌局走 `commitSession`、有活动牌局走 `replaceSession(..., { confirmed: true })`，成功后 `router.replace('/reading')`，存储与导航失败按契约文案提示），并补齐组件、页面与领域校验测试。步骤 6 实现占卜页：`TarotDeck`（牌列横向滚动、滑杆改 `<input type="range">`、语义事件排程与切牌/落位语义不变）、`DeckCelestialBackground` 与 `HomeOracleVisual` 标签改写，`ReadingView` 注入 `WebCryptoRandomSource` / `commitSession` / `interpretSession` / 牌面重试 / 完成跳转（→ `/result`），三模式动效与 `prefers-reduced-motion` 默认 `reduced`。步骤 7 新增 `src/components/reading/ReadingResultView.vue`（九区块固定顺序、4/5/6 空列表整块隐藏、牌面降级与单张重试、免责声明与内容状态声明原文、版本号连排）并重写 `src/views/ResultView.vue`（问题文本、可注入 `assetAdapter`、重开 → `/question` 与清除 → `/` 两条出口、清局失败与导航失败兜底、非 completed 直链守卫兜底），补 7 条展示组件用例、7 条页面用例与 3 条规则解牌确定性用例；node/组件单测全绿，`type-check` / `lint` / `test` / `build` 质量门通过。

启动链路已按架构文档 §7.1 定序：`createApp` → `app.use(pinia)` → `bootstrapReadingStore(useReadingStore(pinia))` → `app.use(router)` → `await router.isReady()` → `mount('#app')`。恢复点唯一且同步，**一次冷启动只读一次活动槽**，且早于路由安装——守卫因此总能读到已恢复的 session。

下一步按迁移计划的「步骤 8」做响应式、动效与文案收口：`rpx()` 函数与 331 处 rpx 全量改写、四页面断点重排、文案常量集中，并重写本文件的开发/测试/构建/部署说明；随后进入步骤 9 的全量回归与发布验收。内容仍是 `draft-unreviewed` 草稿，牌义质量与授权不在迁移验收范围内。

## 文档

| 文档 | 作用 | 阅读建议 |
| --- | --- | --- |
| [`docs/00-tarot-business-flow.md`](docs/00-tarot-business-flow.md) | **行为契约**：用户旅程、判定顺序、安全边界、必须逐字保留的文案、概率与顺序约束。不含任何技术选型。 | 先读。标「原文」的文本必须逐字复制。**唯一事实源。** |
| [`docs/00-web-migration-plan.md`](docs/00-web-migration-plan.md) | **迁移计划**：架构确认、业务流程固化、源到目标的迁移矩阵、步骤 0–9 的可执行拆解、发布验收清单、风险与未验证边界。 | 全程对照。冲突时以行为契约为准。 |
| [`docs/01-web-architecture.md`](docs/01-web-architecture.md) | **架构与技术栈定版**：每个依赖的确切版本与选型理由、五层依赖方向、端口契约、数据流、样式与动效方案、工程配置与质量门。 | 步骤 0 之前通读；写代码时查。 |
| [`docs/02-cloudflare-deployment.md`](docs/02-cloudflare-deployment.md) | **Cloudflare 部署定版**：托管形态、`wrangler.jsonc`、SPA 回退语义、缓存头、CI/CD、上线清单、回滚与故障排查。 | 步骤 9 之前通读。 |

## 技术栈（定版，详见架构文档）

| 项 | 值 |
| --- | --- |
| 形态 | 浏览器 SPA，桌面优先的全响应式，**无后端、无服务端接口** |
| 框架 | Vue `3.5.47` + Vite `8.4.2` |
| 语言 | TypeScript `5.9.3`（strict），`vue-tsc` 类型检查 |
| 状态与路由 | Pinia `4.1.0` + Vue Router `5.7.1`（`createWebHistory`） |
| 样式 | SCSS，rpx 全量换算为 `calc(var(--rpx-unit) * N)`，三断点响应式 |
| 测试 | Vitest `5.1.2`（node + happy-dom 双配置）、`@vue/test-utils`、Playwright |
| 运行时 | Node `^22.19.0 \|\| ^24.0.0 \|\| >=26.0.0`（开发机建议 `24`，见 `.nvmrc`；Node 25 被排除，Vitest 5 不支持它） |
| 包管理 | npm（单包，无 workspace） |
| 部署 | **Cloudflare Workers 静态资产**，`not_found_handling: "single-page-application"`，无 Worker 脚本 |

所有版本号逐项钉死、不做 semver 浮动；每个选择的取舍理由写在架构文档第 2 章。

首版范围：首页、问题确认、洗牌/切牌/抽三张、落位翻牌、本地规则解牌、结果页、活动牌局本地持久化与恢复。**不含**登录、账号、AI 解牌、支付、埋点、服务端接口。

## 部署

```bash
npm ci
npm run build          # vue-tsc（三个 tsconfig）+ vite build → dist/
npm run preview:assets # 构建 + wrangler dev @127.0.0.1:8787，本地模拟生产
npm run deploy:dry     # 预演，不真发布
npm run deploy         # wrangler deploy
```

`npm run preview:assets` 是验证 SPA 直链刷新与缓存头的唯一可靠方式（`vite preview` 的回退逻辑与 Cloudflare 不一致）。核响应头时要**逐路径**看：`/`、`/question`、`/reading`、`/result` 都必须带 `Cache-Control: no-cache`，`/assets/*` 才是 `immutable`。

生产地址：**待首次部署后回填**（默认域形如 `https://tarot-web.<account-subdomain>.workers.dev`，建议绑定自有域，理由见部署文档第 12 章）。

## 仓库结构（规划）

```
docs/                 四份文档（本仓库当前唯一实质内容）
src/
  domain/tarot/       领域模型与状态机（零平台依赖纯 TS，从参考实现原样移植）
  content/tarot/      78 张牌定义、牌义、模板、牌阵（同上）
  features/reading/   流程编排、规则解牌、问题安全、路由判定（同上）
  stores/             Pinia：reading / app
  adapters/           平台端口实现：random(WebCrypto) / storage(localStorage) / assets(Image)
  components/         6 个展示组件；ui/ 为全局 Toast / ConfirmDialog / RecoveryNotice
  views/              4 个页面视图
  router/             路由表与守卫胶水
  styles/             设计令牌与全局样式
  test/component/     浏览器桩与测试脚手架
e2e/                  Playwright 三条链路（跑在 wrangler dev 上）
scripts/              产物扫描 audit-web-artifacts.mjs
public/               静态资源（含 _headers、favicon.ico 与占位牌面）
tsconfig.json         应用代码（含 .vue）
tsconfig.node.json    构建配置（vite/vitest）
tsconfig.e2e.json     E2E 用例
wrangler.jsonc        Cloudflare Workers 配置
```

类型检查分三个 project：`src` 看不到 Node 全局，配置文件与 E2E 各自拿到所需 `types`，避免 `process.env` 泄漏进浏览器代码。

依赖方向是硬约束：`views → components → features → domain/content`，`adapters` 只被 `stores`/`features` 的注入点引用，`domain`/`content` 禁止导入 Vue、Pinia、路由或浏览器 API，`features` 禁止运行时导入 `stores`（只允许 `import type`）。由 ESLint `no-restricted-imports`（含 `allowTypeImports`）/ `no-restricted-globals` 强制，规则原文与实测注记见架构文档 §8.5 与 §13.10。

## 参考实现

同机另有微信小程序版实现：`D:\private\Tarot`，分支 `develop`，基线 `5221a29`。该仓库**不并入本仓库**，仅作为迁移计划的输入与对照；小程序专属的 `pages.json`、`manifest.json`、`uni.scss`、`cloudfunctions/`、`packages/contracts/` 均不迁移。

迁移原则：**能原样移植的绝不重写，必须重写的绝不留壳。** `domain`/`content`/`features`/`stores` 四层共 4,568 行纯 TS 原样复制（含测试）；真正新写的只有最外圈的三个适配器、路由、四个视图、样式单位体系与工程配置。

## 内容状态声明

> 当前牌义为原创开发草稿，正式牌面、字体、音效、牌义审核及相关授权尚未完成。

详见行为契约第 1 章「产品定位与表达边界」，其中四类禁止表达（确定预测未来、判断第三方内心、高风险领域决策、逆位妖魔化）为硬约束。

## 隐私

无登录、无账号、无 Cookie、无第三方分析、无运行时密钥。牌局快照只存在浏览器 `localStorage` 的单个键 `tarot.active-session.v1` 中，不含任何身份信息，用户可在结果页「清除本次」自行删除。
