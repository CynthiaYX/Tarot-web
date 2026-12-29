# 皮球的塔罗悄悄话 · 网页版

塔罗辅助下的自我探索与行动启发。牌面不是预言机，是一面用于整理思路的镜子——用户的最终产出不是「未来会怎样」，而是「我现在能观察到什么、可以尝试什么」。

## 当前状态

当前迭代为 **P1.5**：[本地审查与验收](docs/13-p15-review.md)区分代码完成、自动化证据和站长待办。首页由构建时预渲染，公开图鉴和教程是静态页面，抽牌仍是 SPA。关于和 FAQ 仅供本地预览。生产版本、通知回执与搜索收录需分别验证。

**已在 [Cloudflare](https://pi-tarot.link) 公开试运行 DeepSeek 解牌。** 生产发布与回退见下方「部署」；现行解牌链路、离线评测边界与未验证项见 [AI 解牌验收说明](docs/04-ai-release-readiness.md)。

### AI 解牌（模型自主综合，生产逐局选择，默认构建关闭）

- 提问页默认勾选 AI 自动解读并允许本局取消；仅保持勾选的本局写入 `aiDisclosureVersion: 4`，完成翻牌进入结果页后自动发起同源 `POST /api/v1/interpretations`；取消勾选、无版本和版本 1/2/3 均不自动发送。解牌由模型基于问题、三牌事实与当前牌义的语义元数据自主综合；本地只展示牌面与固定牌义，无规则解牌、无自动回退。技术失败只显示固定 AI 不可用与手动重试，安全阻断只显示固定安全引导。成功结果写入含请求事实及提示词版本指纹的 `tarot.ai-reading-cache.v5`，同局同事实刷新复用；清局/离页中止前端等待，不保证撤销在途费用。
- Worker 默认 `AI_ENABLED=false`；启用前必须配置限流 binding、模型端点/ID/密钥和供应商侧硬预算声明，否则 fail-closed。真实供应商、提示词、上下文白名单、错误映射与运维步骤见 [worker/README.md](worker/README.md)。
- 本地预览：`npm run preview:assets`（默认关闭）或 `npm run preview:ai`（仅 `127.0.0.1` 的假供应商）；预览每次使用独立临时状态，避免旧限流桶影响验收。`npm run test:worker` 与 `npm run test` 覆盖契约、Worker 和前端交互。**假供应商验收不等于真实模型质量或线上可用性。**
- 本人手动真实调试：`npm run dev:ai:live` 只在本机 `127.0.0.1` 启动，使用固定 DeepSeek 官方端点、默认 `deepseek-flash`、非思考非流式 JSON 输出。Key 和可选模型填入已忽略的 `.dev.vars.live.local`。勾选并完成翻牌后可能计费，不部署、不自动重试。
- 真实 HTTP 浏览器验收：`npm run test:e2e:ai` 使用独立 `ai-test` 构建、端口 `8791`、`reuseExistingServer:false` 和独立日志；其余假场景各起隔离端口的同源 Worker，验证确认前/关闭零上游、慢响应可读、重复点击、取消/清局迟到、坏响应、安全阻断、限流及关闭后回滚。测试不拦截浏览器网络。仅使用合成问题，Worker 日志只有聚合指标，不记正文；测试日志在已忽略的 `test-results/`。
- 质量评测：`evaluation/ai/` 保存人工合成数据集、独立标签、离线自动评测与匿名双评/第三人复核工具；只评审 AI 回答，没有规则基准对照，只使用绝对质量、结构有效率、严重错误、延迟与成本等门槛。`npm run eval:ai` 只做离线假供应商自检，不代表真实模型成绩；真实供应商评测必须另行获得负责人授权并遵守入口条件，本交付没有真实模型评测分数、费用或人工评审结论。详见 [方案与门槛](docs/03-ai-interpretation-plan.md) 与 [评测说明](evaluation/ai/README.md)。
- 限流按边缘节点、客户端 IP 实施（3 次/60 秒），不是全站消费上限。供应商硬预算由负责人确认；配置和守卫见 [Worker 运维说明](worker/README.md)。

### 迁移步骤 9 发布记录（历史）

- 全量门禁：`lint`、`type-check`、`test`（单测 + 组件）、`test:e2e`、`build`、`audit:artifacts` 全部通过；`deploy:dry` 通过。
- E2E：新增 `e2e/full-reading.spec.ts`（首页到结果页一条链）、`e2e/reload-restore.spec.ts`（切牌真实刷新、shuffling/spreading 快照恢复）、`e2e/route-guards.spec.ts`（六条直链守卫），与步骤 8 的 `e2e/responsive.spec.ts` 一起跑在 `wrangler dev` 上。
- 本地生产模拟：`preview:assets` 下 `/`、`/question`、`/reading`、`/result` 均为 `200 text/html` + `Cache-Control: no-cache` + `nosniff`；`/assets/*` 为 `public, max-age=31536000, immutable`；`/static/tarot/*` 为 `max-age=3600`；`/index.html` 为 `307 → /`。
- 交互坑已固化进用例：选牌后必须等落位提交，pending 期间再点下一张会被 `BUSY` 静默拒绝；最后一张翻完直接跳结果页，不能等该槽位 `is-revealed`。
- 线上发布：`npm run deploy` 于 `2026-12-13T15:10:35Z` 发布版本 `e5c9276e-1bfd-4772-9b35-67bfd79fe1d1`，上传 23 个静态资产，无 Worker 脚本，100% 流量；生产响应头与境外多节点 HTTP 检查见下方「部署」。
- 已知限制：中国大陆直连 `*.workers.dev` 会被干扰（本机 DNS 污染、访问超时），与部署文档 §12 一致；如需大陆可用，应先绑定自有域并单独验证。

步骤 8 的响应式与样式收口保持不变：

- 样式单位：新增 `src/styles/rpx.scss` 暴露 `rpx()` 与全局唯一的 `--rpx-unit`（`min(100vw / 750, 0.64px)`），`mixins.scss` 只做转发；四个页面、牌组件、结果组件里的裸 `rpx` 全部改写为 `rpx()`，`tokens.scss` 的间距、圆角、阴影改为 `rpx()`，并新增 `--radius-pill` / `--page-gutter`。全局 `box-sizing`、`touch-action: manipulation`、`-webkit-tap-highlight-color`、焦点可见性与安全区变量在 `main.scss` 收口。
- 响应式：`<768px` 单列（内容随视口缩放，480px 后 rpx 封顶）；`768–1023px` 单列居中（首页/结果/读牌 max 720px，问题页 max 560px）；`≥1024px` 首页双栏、问题页表单/指引双栏、读牌 1040px 外层与 960px 舞台（约 14 张牌）、结果页 1.1fr/0.9fr 双栏且右栏 sticky 内部滚动。参考实现唯一的 `@media (max-height: 700px)` 保留在首页，矮屏优先露出「开始探索」。桌面布局以 00 §3.10 为准；01 §10.3 的舞台 960px/结果页左右对调描述与之冲突，按 00 执行。
- 动效：`full` / `reduced` / `off` 三模式沿用步骤 6 的 `use-animation-mode` 与 `animation.ts`；`prefers-reduced-motion` 的浏览器绑定在 `main.ts` 仍为默认 `reduced`，三模式均有组件/动画单测。
- 文案：新增 `src/content/copy.ts` 作为业务文档 §11 用户可见固定文案的唯一来源（`COPY.common/home/question/reading/result/cardAsset/deck/phases/errors/safety`），免责声明继续从 `metadata.ts` re-export；页面、牌组件、错误提示与三个服务（Toast/Confirm/路由守卫）不再散落中文常量。开发环境的“随机源不可用”统一为刷新页面或更换浏览器。
- 验收：新增 `e2e/responsive.spec.ts`，在 390×844、768×1024、1280×800、1920×1080 四视口检查首页/问题/读牌/结果四页 `scrollWidth <= clientWidth + 1`，断言桌面双栏方位，并输出 `test-results/step8/*.png`；`PLAYWRIGHT_CHANNEL` 可透传本机 Edge/Chrome（无 Playwright 自带 Chromium 时用 `PLAYWRIGHT_CHANNEL=msedge`）。

步骤 1–7 的迁移基础保持不变：领域/内容层原样移植，三个适配器零平台引用，启动链路仍是一次冷启动只读一次活动槽；详见各提交与 `docs/`。

启动链路已按架构文档 §7.1 定序：`createApp` → `app.use(pinia)` → `bootstrapReadingStore(useReadingStore(pinia))` → `app.use(router)` → `await router.isReady()` → `mount('#app')`。恢复点唯一且同步，**一次冷启动只读一次活动槽**，且早于路由安装——守卫因此总能读到已恢复的 session。

下一步：按部署文档 §12 决定是否绑定自有域并做大陆可达性验证。

源码采用 `tarot-content-v0.4`、`tarot-engine-v3`，尚未部署本次改动。78 张牌各有正逆两组基础语义，仍为 `editorial-draft`，人工审核和授权未完成。用户可以直接提问，筛选示例不参与解牌。新增示例无需改动牌库、协议或提示词。旧局进度迁移不自动发送。详见[解牌契约](docs/03-ai-interpretation-plan.md)。

牌面已接入：78 张公有领域 RWS 牌面（1910 年扫描件，绘者 Pamela Colman Smith）经 `npm run assets:build` 转成 640×1024 WebP，落在 `public/static/tarot/tarot-content-v0.1-draft/sha256-2a52f43067d8f8d0/`，合计 12,079,402 B。默认运行时直接指向这里（未设置 `VITE_TAROT_ASSET_BASE_URL` 即自托管）；把它设成**空串**才会退回骨架占位。原图约 300 MB 只留在 gitignored 的 `output/tarot-sources/`，不入库。

## 开发与验证

```bash
npm ci                    # Node 22.19+/24/26；Node 25 被排除
npm run dev               # Vite @ http://127.0.0.1:5173
npm run type-check        # 应用 + 构建配置 + E2E + Worker
npm run lint              # ESLint（依赖方向与全局限制规则）
npm run test              # 单测 + happy-dom 组件 + 站点与通知测试
npm run test:worker       # Worker、供应商适配器、限流/预算与日志契约
npm run test:e2e          # 主流程 Playwright；首次需 npx playwright install chromium
npm run test:e2e:ai       # 独立构建 + 真 HTTP 假供应商 AI 全链路（含失败/取消/关闭回滚）
npm run eval:ai -- --help # 离线自动评测、自动扫描与匿名双评/复核工具入口
PLAYWRIGHT_CHANNEL=msedge npm run test:e2e   # 无自带 Chromium 时的 Edge 回退，验收以自带 Chromium 为准
npm run build             # 类型检查 + vite build → dist/
npm run audit:artifacts   # 扫描产物中的实验标记、密钥与调试残留
npm run audit:public      # 正式内容、站点地图与通知清单
npm run build:preview     # 独立审核产物，禁止公开部署
npm run audit:preview     # 预览页不得索引或生成正式通知输入
npm run deploy:dry        # 部署预演，不真发布
```

牌面素材（只在换素材或重新生成清单时才需要，产物已入库）：

```bash
npm run assets:fetch      # 抓 78 张原图到 output/tarot-sources/（gitignored，可续传）
npm run assets:build      # 转码 640×1024 WebP → public/static/tarot/ 并生成 asset-release.ts
npm run assets:overview   # 出 13×6 总览图到 output/，供人工核对错牌/混版
npm run assets:all        # fetch + build + overview
```

既有 E2E 的 `webServer` 会执行 `npm run preview:assets`（构建后 `wrangler dev` @127.0.0.1:8787），因此它同时验证 SPA 直链回退与生产构建；它忽略 `e2e/ai/**`，不会误连 AI 的测试构建。AI E2E 在 `playwright.ai.config.ts` 中用独立构建 `dist-ai-e2e/` 和端口，不修改生产构建。响应式截图落在 `test-results/step8/`，断言分别见 `e2e/responsive.spec.ts`、`e2e/full-reading.spec.ts`、`e2e/reload-restore.spec.ts`、`e2e/route-guards.spec.ts`、`e2e/tarot-assets.spec.ts`、`e2e/page-transitions.spec.ts` 与 `e2e/ai/interpretation.spec.ts`（后者验证页面、Worker、假上游边界、SPA/API 分流与静态/API 缓存头）。

## 文档

| 文档 | 作用 | 阅读建议 |
| --- | --- | --- |
| [`docs/00-tarot-business-flow.md`](docs/00-tarot-business-flow.md) | **行为契约**：用户旅程、判定顺序、安全边界、必须逐字保留的文案、概率与顺序约束。不含任何技术选型。 | 先读。标「原文」的文本必须逐字复制。**唯一事实源。** |
| [`docs/00-web-migration-plan.md`](docs/00-web-migration-plan.md) | **迁移计划**：架构确认、业务流程固化、源到目标的迁移矩阵、步骤 0–9 的可执行拆解、发布验收清单、风险与未验证边界。 | 全程对照。冲突时以行为契约为准。 |
| [`docs/01-web-architecture.md`](docs/01-web-architecture.md) | **架构与技术栈定版**：每个依赖的确切版本与选型理由、五层依赖方向、端口契约、数据流、样式与动效方案、工程配置与质量门。 | 步骤 0 之前通读；写代码时查。 |
| [`docs/02-cloudflare-deployment.md`](docs/02-cloudflare-deployment.md) | **Cloudflare 部署定版**：托管形态、`wrangler.jsonc`、SPA 回退语义、缓存头、CI/CD、上线清单、回滚与故障排查。 | 步骤 9 之前通读。 |
| [`worker/README.md`](worker/README.md) | **AI Worker 运行与真供应商接入**：请求链路、严格契约、假供应商、变量/Secret、限流/预算边界与日志字段。 | 启用 AI 或排查 API 前读。 |
| [`docs/03-ai-interpretation-plan.md`](docs/03-ai-interpretation-plan.md) | **现行 AI 解牌方案**：模型自主综合、固定牌义元数据、v4 授权与自动请求、缓存、失败语义、绝对质量门槛与未验证边界。 | 了解或改动 AI 解牌前先读。 |
| [`docs/04-ai-release-readiness.md`](docs/04-ai-release-readiness.md) | **验收、发布就绪边界与回滚**：现行链路自检范围、绝对质量门槛、真实启用前检查与已执行的离线自检记录。 | 上线评审前读；没有真实评测的结论不要写成已完成。 |
| [`docs/07-privacy-analytics-feedback.md`](docs/07-privacy-analytics-feedback.md) | **最小使用统计与站内解读评价**：默认关闭、隐私边界、事件与接口、D1/限流配置、上线与验收步骤。 | 启用统计或反馈前读。 |
| [`docs/08-admin-analytics.md`](docs/08-admin-analytics.md) | **私有只读运营看板**：Cloudflare Access 配置、只读 API、统计口径、部署与验收。 | 配置管理员访问或核对指标时读。 |
| [`docs/09-seo-i18n-roadmap.md`](docs/09-seo-i18n-roadmap.md) | **SEO 与国际化增长路线图**：分阶段任务、前置依赖、交付物、验收与异常处理；含 URL／语言矩阵、检查命令、教程选题和复盘模板。 | 规划自然搜索流量与多语言扩展时读，按任务分批实施。 |
| [`docs/10-seo-p0-implementation.md`](docs/10-seo-p0-implementation.md) | **SEO P0 实施记录**：页面与卡牌配置、统一元数据、抓取文件、索引边界、自动化测试和未完成外部范围。 | 维护 SEO 配置、扩展语言或验收改动时读。 |
| [P1 中文静态站](docs/11-p1-site-implementation.md) | 内容审核、发布与撤回，正式与预览模式。 | 先读复核快照，勿沿用历史空清单。 |
| [P1.5 内容发现](docs/12-p1-5-site-discovery.md) | 首页与结果页入口、IndexNow 操作及恢复。 | 发布复核与站长交接。 |
| [P1.5 本地审查](docs/13-p15-review.md) | 架构偏差与验收矩阵。 | 判断迭代是否完成。 |
| [`docs/seo-p0-operations-record.md`](docs/seo-p0-operations-record.md) | **SEO P0 运营记录与站长交接**：生产部署后核对、七资源基线、Bing／Google 站长步骤与空白数据模板。 | 站点所有者上线验收和复盘时填写，勿把本地结果当线上证据。 |

## 技术栈（定版，详见架构文档）

| 项 | 值 |
| --- | --- |
| 形态 | 浏览器 SPA，桌面优先的全响应式；可选 AI 同源 Worker |
| 框架 | Vue `3.5.47` + Vite `8.4.2` |
| 语言 | TypeScript `5.9.3`（strict），`vue-tsc` 类型检查 |
| 状态与路由 | Pinia `4.1.0` + Vue Router `5.7.1`（`createWebHistory`） |
| 样式 | SCSS，rpx 全量换算为 `calc(var(--rpx-unit) * N)`，三断点响应式 |
| 测试 | Vitest `5.1.2`（node + happy-dom 双配置）、`@vue/test-utils`、Playwright |
| 运行时 | Node `^22.19.0 \|\| ^24.0.0 \|\| >=26.0.0`（开发机建议 `24`，见 `.nvmrc`；Node 25 被排除，Vitest 5 不支持它） |
| 包管理 | npm（单包，无 workspace） |
| 部署 | Cloudflare 静态资产 + Worker（`/api`、`/admin` 与私有页面 SEO 响应头；其余公开页面仍走静态资产） |

所有版本号逐项钉死、不做 semver 浮动；每个选择的取舍理由写在架构文档第 2 章。

首版范围（历史迁移基线，现行 AI 解牌见 [`docs/03`](docs/03-ai-interpretation-plan.md)）：首页、问题确认、洗牌/切牌/抽三张、落位翻牌、结果页、活动牌局本地持久化与恢复。**不含**登录、账号、支付。可选的最小匿名统计与站内解读评价默认关闭，见 [`docs/07`](docs/07-privacy-analytics-feedback.md)。首版本地规则解牌形态已退役；现行解牌由模型自主综合，无规则基准，AI 失败只提示不可用并手动重试。

## 部署

部署验证成功后，流水线另行处理 IndexNow 增量通知；首次初始化需站长确认。手动运行工作流只处理通知，不部署。详见 [P1.5-07](docs/12-p1-5-site-discovery.md#p15-07indexnow-首次提交与部署后自动增量通知)。

推送到 `main` 后，[GitHub Actions 流水线](.github/workflows/deploy.yml) 自动执行 `lint`、单元/组件测试与 Worker 测试，通过后以开启 AI 的配置构建并发布到 Cloudflare Worker `tarot-web`，随后验收 <https://pi-tarot.link>。仅 `main` 的 push 会触发，PR 与其他分支不发布。生产发布串行，过时提交会跳过；测试失败不发布，发布后验收连续失败 3 次会将任务标红，不会自动回滚或重复发布。

一次性配置：在 GitHub 仓库 **Settings → Secrets and variables → Actions → Secrets** 添加 `CLOUDFLARE_ACCOUNT_ID` 和 `CLOUDFLARE_API_TOKEN`。令牌只授予目标账户的 **Workers Scripts: Edit** 权限，两个值仅在发布步骤注入。流水线固定传 `--ai-budget-confirmed`，保持 AI 解牌开启；这表示已确认供应商硬预算，每次成功发布都可能产生费用。`MODEL_API_KEY`、Turnstile 私钥等仍只保存在 Cloudflare，不进入 GitHub Secrets 或前端构建。若 Cloudflare 中已为该项目开启 Workers Builds，请先停用或断开 Git 自动构建，避免两套流程重复发布。完整配置、排查与回退见[部署文档 §8](docs/02-cloudflare-deployment.md)。

本地预检与手动应急：

```bash
npm ci
npm run build          # 类型检查 + Vite 构建 → dist/
npm run preview:assets # 构建 + wrangler dev @127.0.0.1:8787，本地模拟生产
npm run deploy:dry -- --ai-budget-confirmed # 开启版：重建、审计并预演，不发布
npm run deploy -- --ai-budget-confirmed     # 手动发布开启版
node scripts/check-deployment.mjs on  # 与本次 dist 比对，不发有效牌局

# 紧急关闭 AI：先在 GitHub Actions 暂停 Deploy production 并确认没有排队中的发布，
# 再手动发布关闭版并验收；否则下一次推送会重新开启 AI。
npm run deploy
node scripts/check-deployment.mjs off
```

`npm run preview:assets` 是验证 SPA 直链刷新与缓存头的唯一可靠方式（`vite preview` 的回退逻辑与 Cloudflare 不一致）。核响应头时要**逐路径**看：`/`、`/question`、`/reading`、`/result` 都必须带 `Cache-Control: no-cache`；`/assets/*` 与版本化牌面目录 `/static/tarot/<内容版本>/<内容哈希>/*` 是 `public, max-age=31536000, immutable`；`/static/tarot/` 根部的占位图（`card-back.png` 等，无哈希）只有 `max-age=3600`。

2026-12-18 22:49（北京时间）公开版本 `09e9e9cb-41ec-4164-ab3b-0b9c9858be02`，流量 100%。已验证四页、牌图、前端配置与缓存；关闭版返回 503，公开版无效请求分别返回 405/400/403，未知 API 返回 404。均未提交有效牌局。回退到保留 Secret 的关闭版：`npx wrangler rollback 68d5f5b7-e677-4f35-a8e8-a6880bed2576`。原静态版本 `e5c9276e-1bfd-4772-9b35-67bfd79fe1d1` 仅作历史参考。

2026-12-25 11:04（北京时间）以开启 AI 的配置发布版本 `634bb80f-5feb-416b-baf8-3207a909f976`。已核对线上 `TURNSTILE_EXPECTED_HOSTNAME=pi-tarot.link`、`AI_ENABLED=true`、`AI_PROVIDER_HARD_BUDGET_CONFIGURED=true`，密钥与限流绑定保留；`node scripts/check-deployment.mjs on` 对新域名的四页、静态资产及 API 拒绝路径通过，未提交有效牌局。上一生产版本为 `1d68157b-af01-4c09-9573-30b47ba33e78`（会恢复旧域名的 Turnstile 校验）。

生产地址：**https://pi-tarot.link**（绑定在 `tarot-web` Worker 上的自定义域，HTTPS 已生效）。Turnstile 的允许主机名与 Worker 的 `TURNSTILE_EXPECTED_HOSTNAME` 必须同时包含 `pi-tarot.link`；修改后需以开启 AI 的配置重新发布。旧地址 `https://tarot-web.447019859.workers.dev` 仅作历史部署记录，不再作为 AI 验收入口。

生产验收：因本机大陆网络无法直连默认域，使用境外节点（api.hackertarget.com / check-host.net）远程核验——`/`、`/question`、`/reading`、`/result` 均 `200 text/html` + `Cache-Control: no-cache` + 安全头；`/assets/index-*.js` 为 `public, max-age=31536000, immutable`；`/static/tarot/card-back.png` 为 `max-age=3600`；`/index.html` 为 `307 → /`；`/assets/does-not-exist.js` 命中 SPA 回退返回 `200 text/html`（`_headers` 通配规则使回退也带 immutable，已知语义）。check-host 伊朗、乌克兰等至少 3 个节点返回 `200`。

上述是**上一版（23 个静态资产，无牌面）**的生产记录。牌面接入后的缓存头结论以本地 `wrangler dev` 实测为准：版本化牌面目录为 `public, max-age=31536000, immutable`，根部占位图为 `public, max-age=3600`，页面仍为 `no-cache`；由 `e2e/tarot-assets.spec.ts` 的「缓存头按路径分清」用例持续守住。重新发布后应按同样方法补一次生产核验。

回滚：先在 GitHub Actions 暂停 `Deploy production` 并确认没有排队中的发布，再用 `npx wrangler deployments list` 查看版本、`npx wrangler rollback <version-id>` 回滚（回滚也会恢复旧版本的 Worker 配置；详见部署文档 §8）。

## 仓库结构

```
docs/                 契约、架构、迭代与运营记录；evidence/ 保存精选验收截图
content/site/         审核、发布与撤回记录；不是稿件源，禁止自动生成批准
admin/                私有后台 HTML 入口
migrations/           产品统计与评价的 D1 迁移
.github/workflows/    主分支部署验证、IndexNow 自动与手动通知
src/
  admin/              私有只读看板前端
  content/site/       公开稿件、目录与构建时审批校验
  seo/                路径、元数据与索引规则
  site/               静态页渲染、可用链接与通知摘要
  ssr/                首页预渲染入口
  shared/             浏览器与 Worker 共享契约
  features/product/   同意、统计与评价协调
  domain/tarot/       领域模型与状态机（零平台依赖纯 TS，从参考实现原样移植）
  content/tarot/      78 张牌定义、156 组基础牌义、牌阵与解读文案（无旧模板与运行时扩写）
  features/reading/   流程编排、AI 请求/缓存状态、问题安全、路由判定（同上）
  stores/             Pinia：reading / app
  adapters/           平台端口实现：random(WebCrypto) / storage(localStorage) / assets(Image)
  content/copy.ts     用户可见固定文案唯一来源（业务文档 §11）
  components/         展示组件；ui/ 为全局 Toast / ConfirmDialog / RecoveryNotice
  views/              4 个页面视图
  router/             路由表与守卫胶水
  styles/             rpx.scss / tokens.scss / mixins.scss / main.scss
  test/component/     浏览器桩与测试脚手架
e2e/                  Playwright：主流程回归（旧配置）与 `ai/` 真 HTTP AI 链路（独立配置）
worker/               私人路由、AI、统计与反馈、后台鉴权及定时清理处理器
evaluation/ai/        固定合成数据集、独立标签、自动扫描/成本/绝对门槛与匿名双评/第三人复核工具
scripts/              产物扫描、预览、牌面资产与离线评测入口
public/               静态资源（_headers、Google 验证文件 200 代理 _redirects、验证文件、favicon.ico、78 张版本化牌面与 4 个占位图）
tsconfig.json         应用代码（含 .vue）
tsconfig.node.json    构建配置（vite/vitest）
tsconfig.e2e.json     E2E 用例
wrangler.jsonc        Cloudflare Workers 配置
```

类型检查分应用、构建配置、E2E 和 Worker 四个项目。`dist*` 是各构建目标，`test-results/` 为测试输出；`output/` 含原图和本机素材，不能作为缓存整体清空。

目标依赖方向为 `views → components → features → domain/content`，适配器由 `stores`/`features` 注入。ESLint 已限制领域、内容和功能层的部分依赖，但未禁止视图直接引用适配器，详见[审查记录](docs/13-p15-review.md)。

## 参考实现

同机另有微信小程序版实现：`D:\private\Tarot`，分支 `develop`，基线 `5221a29`。该仓库**不并入本仓库**，仅作为迁移计划的输入与对照；小程序专属的 `pages.json`、`manifest.json`、`uni.scss`、`cloudfunctions/`、`packages/contracts/` 均不迁移。

迁移原则：**能原样移植的绝不重写，必须重写的绝不留壳。** `domain`/`content`/`features`/`stores` 四层共 4,568 行纯 TS 原样复制（含测试）；真正新写的只有最外圈的三个适配器、路由、四个视图、样式单位体系与工程配置。

## 内容状态声明

> 当前牌义为原创开发草稿，字体、音效、牌义审核及相关授权尚未完成。

详见行为契约第 1 章「产品定位与表达边界」，其中四类禁止表达（确定预测未来、判断第三方内心、高风险领域决策、逆位妖魔化）为硬约束。

## 隐私

浏览器 `localStorage` 的 `tarot.active-session.v2` 保存牌局事实与问题；`tarot.ai-reading-cache.v5` 保存本局 AI 状态及成功结果，缓存指纹包含请求事实与提示词版本。清局或重开时删除本局缓存，不代表删除服务商记录。在提问页显式勾选版本 4 并进入结果页后，经 Cloudflare Worker 向 DeepSeek 发送规范化问题、三张牌的牌位/牌名/方向及实际方向下的固定牌义元数据（核心含义、可能表现、失衡方式、辨析与语义线索）与版本；不发送整个快照、牌堆顺序、历史或密钥。参见 [DeepSeek 开放平台隐私政策](https://cdn.deepseek.com/policies/zh-CN/deepseek-open-platform-privacy-policy.html)第六、七、九章。启用 AI 解读后，离开提问页时会在后台使用 Cloudflare Turnstile 的 Invisible Widget 做安全验证；Cloudflare 处理浏览器与网络等技术信息，不读取问题、牌面或解读内容。参见 [Cloudflare Turnstile 隐私附录](https://www.cloudflare.com/turnstile-privacy-policy/)。`MODEL_API_KEY` 仅为服务端 Secret，不入前端构建。

普通本地构建默认关闭统计和评价，仓库的发布配置则启用两项功能。前端只有在统计功能开启且用户明确允许后才发送统计事件；产品统计表不保存问题、牌面、解读正文、邮箱、设备指纹、IP、User-Agent 或完整 URL。站内解读评价独立于统计同意，需评价开关开启且完整 AI 正文已显示。用户可在「隐私与统计」入口拒绝或撤回统计同意。详见[统计说明](docs/07-privacy-analytics-feedback.md)。
