# P1.5｜让首页与抽牌结果连接公开内容

计划日期：2026-12-29（Asia/Shanghai）。关联[路线图](09-seo-i18n-roadmap.md)、[P1 生产复核](11-p1-site-implementation.md#复核快照)。本计划不代表内容获批或生产部署授权。

**目标：** 首次访问无需下滑即可读图鉴或教程；完成抽牌后，可按牌阵顺序阅读对应的已发布牌义，返回不丢牌局。主操作仍是抽牌，保留皮球、星空、动画和品牌文案，不引入文章流、新语言、新统计事件或新接口。

**改造前：** `b35c3b5` 的两份清单各有 27 条记录。线上地图含 28 个 URL；在 510 × 864 视口，导航顶边为 864 px，两个链接顶边约 881 px。仅检查 HTML 中存在链接，不能证明用户在首屏能看到它们。

## P1.5-01｜共用一份可访问的链接表

1. [站点构建](../scripts/build-public-pages.mjs)继续使用 `resolveSite → assertResolvedSite → selectSiteEntries`，从所选条目派生图鉴、教程、关于、FAQ 四个可选路径和 `cardId → canonicalPath` 映射。不要由卡名猜测路径，也不要在浏览器重新计算审核状态。
2. 同一份只读数据交给首页预渲染和客户端；首页与私人应用壳使用安全转义的 `data-site-links`，Vue 挂载前解析并注入。开发服务器提供同格式数据。只暴露必要 ID 和相对路径，不携带稿件、审核证据、牌局或开关配置。
3. 正式版只取有效发布项；本地审核预览可显示未撤回稿件，但仍禁止索引和正式通知。非法路径、重复 ID、清单矛盾导致构建失败；客户端数据异常则隐藏受影响链接，不影响抽牌。无 API、数据库、发布记录格式或本地存储变更。

## P1.5-02｜让首页导航进入首屏

- [首页](../src/views/HomeView.vue)内只渲染一组「牌义图鉴」「塔罗入门教程」真实锚链接，目标缺失则不展示。横屏宽度 ≥1024 px 放在内容区右上，常规移动端放在主按钮下；短屏、已有牌局或旧版 AI 提示时移到标题区域上方。用 CSS 调整位置，不根据客户端宽度渲染两套 DOM。
- 触控区至少 44 px 高，键盘焦点清晰。先收紧装饰和留白，保留完整提示、隐私操作、滚动和弹窗焦点管理。关于与 FAQ 仅获批发布后出现在次级页脚。
- 移除应用容器外旧导航与全局样式；首页摘要基于含导航的预渲染内容。离开首页不残留导航，从私人应用壳返回不重复；关闭 JavaScript 仍能打开两页。

## P1.5-03｜从结果页阅读对应牌义

[结果页](../src/views/ResultView.vue)在固定牌义后展示一组「延伸阅读」。用本地牌名和稳定 ID 生成「查看愚者牌义」等链接，按牌阵顺序去重；未发布的牌不显示，无匹配时整组消失。AI 关闭、加载、成功或失败都不重复生成。沿用公开页现有抽牌入口。

使用同标签页、规范路径和 `referrerpolicy="no-referrer"`。目标 URL 不带查询参数、片段、问题、位置、牌局 ID 或 AI 正文。返回时保留牌局，不因跳转额外发起 AI 请求。

## P1.5-04｜关于和 FAQ 逐页核对（独立审批）

核对对象：[关于与 FAQ 草稿](../src/content/site/about-faq.ts)。以下是代码核查和修改建议，不是已修改文案或发布许可。

| 主题 | 证据与判断 | 审核前处理 |
|---|---|---|
| 登录、收费、署名 | [用户路由](../src/router/index.ts)的普通抽牌流程没有登录、付款步骤；不能据此证明运营收费政策、服务商成本由谁承担或编辑身份。 | 站长确认基础功能和 AI 分别是否收费、编辑署名及更新责任；不要把模型调用成本写成必然向用户扣费。 |
| AI 默认值 | [发布脚本](../scripts/release.mjs)无参数默认关闭，但 [CI](../.github/workflows/deploy.yml)显式传 `--ai-budget-confirmed`，并按开启版验证；[提问页](../src/views/QuestionView.vue)配置可用时默认勾选。 | **两页均需修正**：区分抽牌不依赖 AI、当前部署是否开启、每局默认勾选三件事。FAQ 不应直接答「不是」。核实实际生产页面、提供方、保留说明与取消勾选后的行为，不发真实模型请求。 |
| 本地保存与清除 | [活动牌局](../src/adapters/storage/active-session.ts)使用当前浏览器的本地存储；[结果页](../src/views/ResultView.vue)提供清局，提问页提交替换有确认逻辑。 | **FAQ 必改**：打开无痕窗口不会删除普通窗口的数据。区分从首页打开空白草稿、确认替换、从结果页重新开始与清除站点数据。清局不能撤回已发给服务商的请求。 |
| 统计与评价 | [部署变量](../wrangler.jsonc)中两个开关均为 `true`，不等于用户已同意统计；[同意管理](../src/features/product/consent.ts)与评价分开。 | 将“统计默认关闭”表述为“未同意前不发送统计事件”；评价还要求反馈开关启用和完整 AI 正文。核对拒绝、重置、跳过评价流程；限定“不记录 IP/UA”所指的数据表，不替托管平台承诺日志政策。 |
| 保留期限 | [共享契约](../src/shared/product/contract.ts)和 [Worker](../worker/product.ts)的清理阈值为凭据超过 48 小时、汇总保留 90 个北京时间自然日；[定时处理](../worker/index.ts)依赖触发器与 D1。[统计说明](07-privacy-analytics-feedback.md)已修正原 8 天的过时描述。 | 关于页不要承诺整点删除；站长核对实际定时触发配置和清理执行证据，未核实不写成生产保证。 |
| 使用边界 | 草稿区分固定牌义和解读，不承诺预测未来；抽牌中的 78 张固定牌义不同于已发布的 22 张图鉴。 | 确认三张位置、固定牌义范围和专业意见提示；不要把 78 张都写成公开详情页。 |

**本机审阅：** 依次执行 `npm run build:preview`、`npm run audit:preview`，在 PowerShell 中设置 `$env:PREVIEW_PORT = '8791'` 后运行 `npm run preview:review`。仅在本机打开 [关于](http://127.0.0.1:8791/about/) 和 [FAQ](http://127.0.0.1:8791/faq/)，确认预览横幅、禁止索引和手机可读性。预览产物不得部署到公网。

- [ ] `about`：核对产品流程、编辑署名、AI 与统计说明、保留期限；记录审校角色、日期、修订版本和证据，单独决定是否发布。
- [ ] `faq`：逐问确认登录收费、AI 默认值与退出、清局、隐私、评价和适用边界；独立留存审校与发布决定。

逐页遵循 [P1 人工批准流程](11-p1-site-implementation.md#人工批准后的记录方式)，修订后重新核对正文和元数据哈希。未获两类证据的页面保持 404、无导航、无地图条目。每单独发布一页，其他内容不变时地图增加一项；不阻塞 01–03。

## P1.5-05｜验收矩阵

先完成 01，再并行完成 02、03，04 单独审阅。依次执行 `npm run lint`、`npm test`、`npm run build`、`npm run audit:artifacts`、`npm run audit:public`、`npm run build:preview`、`npm run audit:preview`、`npm run test:e2e`。以正式产物检查首页，不用开发服务器代替。

| 场景 | 通过标准 |
|---|---|
| 首屏 | 360×640、390×844、510×864、1366×768、1440×900，分别测试首次访问及恢复牌局；正常字号且无阻挡弹窗时，两链接边界完整位于视口内，中心点命中。保留 510×864 和桌面截图。 |
| 水合、路由、无障碍 | 源码及禁用 JS 时有真实链接；启用后无重复、无水合警告；私人流程不残留，返回恢复。验证键盘焦点、字号放大、统计允许与拒绝、旧版提示。 |
| 发布边界 | 全部、部分、无匹配，撤回、哈希失效和错误数据均有测试。私人页面保持 `noindex`，预览不混入正式站。未增发内容时正式地图 28 项。 |
| 主流程 | 开始、继续、完成、清局不回归；公开页能进入抽牌；结果页到牌义再返回不丢牌局、不泄露私人信息、不重复调用 AI。 |

## P1.5-06｜交付和生产复查

| 阶段 | P1.5 记录（不能沿用 P1 的结果） |
|---|---|
| 开发 | 2026-12-29：01–03 已本地实现，首页预渲染与客户端共用应用外壳及样式标识；04 已列审校问题，未批准发布。 |
| 本地测试 | 2026-12-29：[本轮复核与未验项](13-p15-review.md)。原始对照截图：510 [前](evidence/p15/before-510.png)／[后](evidence/p15/after-510.png)，1366 [前](evidence/p15/before-1366.png)／[后](evidence/p15/after-1366.png)。 |
| Git 提交 | `5e1d33a` 首页与结果页、`17b46e9` 通知流程、`c14acb9` 测试分流；不代表部署证明。 |
| 生产部署 | 站长另行决定，记录部署时间、版本 ID 和回滚版本 |
| 线上核验 | 待对照上述矩阵复查首屏、静态内容、地图、私人索引头与返回流程 |
| 收录与展示 | Bing、Google 分别记录日期和平台证据；IndexNow 回执另列，均待核实 |

审计失败或核心流程回归时停止发布。站长部署后用无缓存请求核对首页静态链接、地图与实际状态码，实机确认可见性和隐私交互；若首屏、抽牌或隐私流程回归，回滚至已记录的稳定版本并复查。以上 01–06 的交付不代表自动部署或已发送 IndexNow 通知；通知由下节的 P1.5-07 单独管理，仍不执行 P2。

## P1.5-07｜IndexNow 首次提交与部署后自动增量通知

计划日期：2026-12-29。站长已确认 Cloudflare Crawler Hints 关闭，采用项目自建通知脚本作为唯一通知来源。**本地已有提交；首次真实提交和自动增量回执仍待站长提供证据。**

### 实现与数据流

1. [生产工作流](../.github/workflows/deploy.yml)保留 `main` 最新提交检查、`production-deploy` 并发组、`cancel-in-progress: false` 和原有 Cloudflare 部署步骤。只有 `published=true` 且 `verified=true` 时上传本次 `dist/indexnow-manifest.json` 并运行通知作业；通知作业不重新构建、不读取 Cloudflare 凭据。
2. [通知脚本](../scripts/indexnow-ci.mjs)复用现有[IndexNow 核心](../scripts/indexnow.mjs)的校验、差异规划、批量提交、每日额度和重试。自动通知前比对部署产物与[生产清单](https://pi-tarot.link/indexnow-manifest.json)，传播延迟最多检查 3 次、间隔 20 秒；仍不一致则停发。每次通知前验证验证密钥文件和[生产 Sitemap](https://pi-tarot.link/sitemap.xml)的 URL 集合与清单一致；逐页校验仍在 `runIndexNow` 内完成。
3. 通知指纹由[独立规范化模块](../src/site/notification-digest.ts)生成，覆盖公开正文、可见导航链接、标题、描述、Canonical、结构化数据及页面实际内容；排除构建时间、资源文件名哈希、注释、样式表链接和 `pi-content-digest` 字段本身。静态页和首页清单都使用该指纹；人工审核使用的 `contentHash`／`metadataHash` 与发布记录保持原样，不用通知字段代替审批绑定。
4. 状态与意图保存为 GitHub Actions Artifact：`indexnow-state-<runId>-<attempt>` 含 `state.json`、`meta.json`、`result.json`；`indexnow-intent-<runId>-<attempt>` 含 `intent.json`。只恢复同仓库、`.github/workflows/deploy.yml`、`main` 分支、`push` 或 `workflow_dispatch` 的最近快照，并核对 origin、仓库、运行编号与状态摘要。按 `runId`、`attempt` 排序；保留期 90 天。无变化成功运行也刷新状态快照。
5. 提交模式先由 `prepare` 写意图并上传 Artifact，再由 `execute` 真实发送。`prepare` 与 `execute` 都会复核清单摘要；`execute` 失败或中止时，只要基础状态存在就写回状态快照与失败报告并解除意图。每次最多 30 个 URL、每日最多 100 个，429/5xx 最多重试 2 次；成功部分先保存，下次只补发未成功项。
6. 自动流程不会以空状态全量重发：未初始化、状态缺失/损坏/过期、存在未完成意图时均停发并给出原因。手动 `bootstrap` 只允许在没有有效状态/意图快照时运行；已有部分成功状态必须用 `retry`。
7. 以最新可信状态计算增量，另查最近意图同一 `runId` 和 `attempt` 的完成快照及清单摘要；无变化刷新本身不是完成证明。人工确认的 `retry` 没有变化时，状态元数据以可选的 `acknowledgedIntent` 保存被确认的意图名，后续无变化刷新继续保留。旧快照无需迁移。

### GitHub Actions 操作步骤

1. 提交并推送本批改动后，等待 `main` 的部署工作流完成。首次自动通知因尚无状态快照而跳过，属预期。
2. 打开 GitHub **Actions → Deploy production → Run workflow**，分支选 `main`：
   - `mode` 选 `dry-run`，其余留空；
   - 运行完成后查看该次 run 的 Summary：应显示清单摘要、候选 URL 数量与明细、生产密钥与 Sitemap 校验结果、状态为「尚未初始化」。当前生产清单预计为 28 个 URL；以实际预演为准。
3. 确认 `INDEXNOW_PAUSED` 未开启、Cloudflare Crawler Hints 仍关闭。复制上一步 Summary 中的 `sha256:...` 清单摘要。
4. 再次 **Run workflow**：
   - `mode` 选 `bootstrap`；
   - `confirm` 填 `SUBMIT_INITIAL`；
   - `manifest_digest` 填上一步的清单摘要；
   - `acknowledge_pending` 不勾选。
   该运行只执行 `notify` 作业，不重新部署。成功后应看到 `indexnow-intent-*` 与 `indexnow-state-*` Artifacts、提交计数和 HTTP 200/202 回执。
5. 再运行一次 `dry-run`：正常应为 `candidates=0`、`unchanged` 等于已发送数量。`202 Accepted` 只表示已接收待验证，不等于已收录。
6. 此后每次 `main` push 部署成功并完成生产验证后自动运行增量；相同内容再次运行应为 0 条发送，仅刷新状态快照。

### 失败处理、恢复与暂停

- **部分失败或 429/5xx**：先看 Summary 的「成功／失败／延后」和对应 `indexnow-state-*` Artifact；已成功项不会自动重发。再次运行 `workflow_dispatch` 选 `retry` 补发，不会重新部署网站。
- **状态缺失或过期**：自动流程停发。先检查网络/GitHub API 与 Artifacts；如历史快照已过期，由站长明确决定是否重建基线：重新 `dry-run` 并确认当前清单，再按首次流程执行 `bootstrap`（会再次发送全部当前 URL，可能重复通知）。不要删除或伪造状态来绕过检查。
- **存在未完成意图（`PENDING_INTENT_REVIEW`）**：说明上次已上传意图但缺少对应状态快照，无法确认哪些 URL 已被接收。先核对 IndexNow 回执与实际线上内容；确认后手动运行 `workflow_dispatch`，选择 `bootstrap`（无有效状态时，需 `confirm=SUBMIT_INITIAL` 与最新摘要）或 `retry`（已有状态时），并勾选 `acknowledge_pending`。该勾选只影响手动 `bootstrap`/`retry`，自动流程始终不会解除。无法确认时可等待旧意图/状态过期后再明确决定重建基线，或先从可信备份恢复。
- **紧急停发**：在仓库 **Settings → Variables → Actions** 设置 `INDEXNOW_PAUSED=true`；部署与 `dry-run` 仍可运行，自动通知与手动 `bootstrap`/`retry` 被跳过或拒绝。排查后删除或设为 `false` 恢复。
- **部署失败或生产验证失败**：`notify` 作业不会运行，无需手动处理 IndexNow；修复部署后重新 push。通知失败不会回滚已成功部署的网站。
- **执行中断**：若 `execute` 步骤异常退出，`Save notification state` 以 `always()` 运行；成功写出状态后意图解除。若连状态快照也未能上传，下次运行会以未完成意图暂停，按上条人工核对。

### 本地验证与待办（初次实施快照，后续复核见[审查记录](13-p15-review.md)）

| 项目 | 2026-12-29 工作区记录 |
|---|---|
| 新增通知指纹单测 | `src/site/notification-digest.test.ts` 4/4 通过；重复正式构建清单哈希一致 |
| CI 脚本离线测试 | `scripts/indexnow-ci.test.mjs` 19/19 通过：首次确认、重复初始化、无变化刷新、增量更新、撤回后再发布、配额、部分失败补发、未完成意图阻断与人工解除、过期/损坏/不可信 Artifact、传播延迟重试、暂停、执行前清单变化中止、429/202 重试、按 runId/attempt 恢复、GitHub Artifact 重定向匿名下载且不转发令牌 |
| 站点测试 | `npm run test:site` 93/93 通过（含原有 74 项与新增 19 项） |
| Worker 测试 | `npm run test:worker` 12 个文件、196 项通过；`vitest.worker.config.ts` 已排除仅适配 `node --test` 的 `scripts/indexnow-ci.test.mjs` |
| 真实生产只读预演 | 使用真实生产清单与密钥/Sitemap 校验通过；当前状态未初始化、28 个候选 URL（首页、2 个索引、22 张牌、3 篇教程）；未发送任何 IndexNow 请求、未写生产状态 |
| 工作流 YAML | 已用本地 YAML 解析核对触发条件与作业；未在 GitHub 实际执行 |
| 本地 lint / 类型检查 / 测试 | ESLint 0 错误（1 条既有警告）；`npm run type-check`、`npm test` 通过 |
| 待生产验收 | 推送并确认 Actions 部署后，由站长执行首次 `dry-run`、`bootstrap`、再次 `dry-run`；记录回执与 Artifacts 证据；随后在真实部署中验证无变化不发送、有变化只发对应页面 |

### 站长回执记录模板

| 日期（Asia/Shanghai） | GitHub Run／模式 | 提交 SHA | 清单摘要 | 候选／实际通知 | HTTP 回执与失败项 | 额度使用 | 状态 Artifact／结论 |
|---|---|---|---|---|---|---|---|
| 待填 | 待填 | 待填 | 待填 | 待填 | 待填 | 待填 | 待填 |

记录不包含验证密钥、令牌、用户问题或解读正文。Bing／Google 收录、IndexNow 实际回执与排名流量分别记录，不把接收回执写成已收录。
