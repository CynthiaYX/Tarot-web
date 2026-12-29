# P1 中文静态站实施与验收记录

## 复核快照

2026-12-29（Asia/Shanghai），对照提交 `b35c3b5` 与生产公开响应：

- [审核记录](../content/site/reviews.json)和[发布记录](../content/site/publications.json)各 27 条：图鉴与教程两个索引、22 张牌、3 篇教程。记录存在不代表本次复核代替了人工审校。
- 生产首页已有预渲染正文；`/robots.txt` 为文本，[地图](https://pi-tarot.link/sitemap.xml)为 XML，共 28 个 URL（上述 27 项与首页）。实测 `/cards/`、`/cards/the-fool/`、`/guides/` 为 200，`/about/`、`/faq/` 为 404。未逐一验证全部详情页，也未从部署后台确认版本 ID。
- 510 × 864 视口下，导航始于 y=864，链接始于 y≈881；入口虽已上线但首屏不可见。结果页延伸阅读不计入原 P1 已验收能力。后续见 [P1.5 计划与验收表](12-p1-5-site-discovery.md)。真实 IndexNow 通知、站长平台收录及流量仍待核实。

---

**以下 §1–5 是 2026-12-29 上午首次本地验收的历史快照。** 当时尚无提交、部署或人工批准声明；“空清单、正式页面 1 个”仅适用于该批次，不是当前发布状态。

## 1. 九项任务的交付状态

| 任务 | 实际交付 | 状态与边界 |
|---|---|---|
| P1-01 首页静态预渲染 | 构建时把首页正文写入 `index.html`，同时保留客户端挂载点与流程入口 | 本地完成；正式构建的首页可直接读取正文 |
| P1-02 可扩展图鉴架构 | 稳定页面 ID、卡牌实体 ID、规范路径与页面类型；图鉴／教程索引、单牌页、教程页与关于／FAQ 共用目录和渲染器 | 本地完成；中文路径可扩展语言注册，不批量生成其他语言空页 |
| P1-03 内容审核与发布状态 | `draft → reviewed → published → withdrawn`；正文和元数据分别绑定哈希，旧审核／发布记录会失效 | 本地完成；内容审批仍需真实人工证据 |
| P1-04 22 张中文大牌 | 愚者至世界共 22 张新牌义稿，含正位、逆位、三个牌阵位置提示、情境问题和相关牌；复用既有固定牌义 | 草稿与预览完成；`reviews.json`、`publications.json` 均为空，**尚未批准发布** |
| P1-05 首批教程 | 3 篇新撰写教程：如何提问、三张牌连读、正逆位；均有分节、牌义互链和抽牌入口 | 草稿与预览完成；**尚未批准发布** |
| P1-06 内部链接 | 首页到四个内容入口；图鉴／教程索引到详情；单牌页到相关牌与教程；教程到对应牌义与抽牌；结果页延伸阅读按已发布内容解析 | 生成和预览审计通过；正式公开效果随内容批准与发布生效 |
| P1-07 IndexNow | 密钥与清单校验、规范 HTTPS URL 检查、变更摘要、失败重试与成功后才落状态；默认只预演 | 工具与预演完成；**未部署、未真实提交**；撤回项只报告，不伪装成通知 |
| P1-08 多语言构建与 SEO 自动化 | 类型化页面元数据、canonical／hreflang 约束、唯一标题摘要、结构化数据、地图、robots、发布与预览两套产物审计 | 本地完成；发布模式仅允许已批准且当前有效的页面 |
| P1-09 关于与 FAQ | 关于站长、抽牌流程、固定牌义与可选 AI 边界、反馈／统计／隐私；FAQ 覆盖收费、登录、AI 开关、数据与内容说明 | 草稿与预览完成；上线前仍需人工核对实际产品口径与隐私表述 |

## 2. 数据流和发布门

### 2.1 单一内容目录

- 权威目录位于 `src/content/site/catalog.ts`，页面 ID 不依赖中文标题或句子哈希。牌义使用已有实体 `cardId` 和稳定 slug；教程使用稳定 slug。
- 新牌义稿位于 `src/content/site/cards.ts`，教程稿位于 `src/content/site/guides.ts`，关于与 FAQ 稿位于 `src/content/site/about-faq.ts`。
- 正式内容共 29 个候选页：22 张牌、1 个牌义索引、3 篇教程、1 个教程索引、关于、FAQ。加上首页，本地预览显示 30 个页面。
- 固定牌义直接读取现有塔罗内容版本，不另写一份可能矛盾的牌义库。

### 2.2 审核、发布和撤回

`src/content/site/publication.ts` 对每个候选项分别计算正文与元数据指纹。`content/site/reviews.json` 记录人工审核，`content/site/publications.json` 记录发布与撤回：

1. 审核记录必须绑定当前正文哈希、元数据哈希，包含审核日期、审核角色和可追溯证据；哈希不匹配即视为草稿。
2. 发布记录同样绑定当前两个哈希；发布页还必须满足当前审核有效，且晚于最近一次撤回。
3. 正文或任一公开元数据修改后，旧审核和旧发布记录不再放行，需要重新审核。
4. 发布牌义前必须先有已发布的牌义索引；发布教程前必须先有已发布的教程索引。
5. `release` 只选择 `published`；`preview` 选择所有未撤回候选页，但强制 `noindex, nofollow, noarchive`、显示预览横幅、不写发布清单、不生成 IndexNow 正式输入。
6. 撤回记录进入状态和通知工具；IndexNow 不把撤回 URL 当作新增提交。

**首次本地验收数据：** `reviews: []`、`publications: []`、`withdrawals: []`。当时 29 个候选页全部是草稿。

### 2.3 静态输出和路由

- `scripts/build-public-pages.mjs` 在 Vite 构建后生成首页 SSR 内容、正式公开内容页、独立应用壳 `app.html` 与 `404.html`。静态内容页不注入运行时脚本，不调用 AI 或统计接口。
- 内容路径采用 `/cards/`、`/cards/<slug>/`、`/guides/`、`/guides/<slug>/`、`/about/`、`/faq/`，全部以 `/` 结尾。
- Worker 对 `/app`、`/app.html` 及提问、抽牌、结果等私人路由返回应用壳，保持 200 且带 `noindex, nofollow, noarchive`；未知公开路径返回真实 HTTP 404 页面，不回落首页，也不进入地图。
- 正式公开页面输出唯一 title、description、canonical 与适用的 JSON-LD；首页结构化数据仅陈述站点与页面，不捏造评分或评论。

### 2.4 IndexNow

- 入口为 `scripts/indexnow.mjs`。默认预演零网络、零通知、零状态写入。
- 只有显式提交并确认才访问官方 IndexNow 端点；仅接受本站规范 HTTPS URL，并在线验证 200、HTML、可索引、canonical 与内容摘要一致。
- 单批最多 30 个 URL、每日最多 100 个、429／5xx 最多重试 2 次；失败项不写入成功状态。任何撤回单列报告。
- 正式发布清单、地图与通知输入共用已验证的页面与摘要；预览不产生正式通知清单。

## 3. 操作命令

```powershell
# 正式产物：以当前有效发布清单为准，首次验收时只有首页
npm run build
npm run audit:artifacts
npm run audit:public

# 审核预览：所有未撤回候选页 + noindex 首页，不生成发布清单
npm run build:preview
npm run audit:preview
$env:PREVIEW_PORT = '8791'
npm run preview:review
# 打开 http://127.0.0.1:8791/ ，仅本机访问

# 自动化
npm test
npm run test:worker
npm run test:e2e
npm run lint

# 发布预演：只构建、审计并执行本地 Wrangler dry-run
npm run deploy:dry
```

### 人工批准后的记录方式

只能由有权批准内容的人在完成实际校订后写入审核记录。对每个稳定页面 ID：

1. 按当前正文与元数据取得 `fingerprintEntry` 的两个哈希；
2. 在 `content/site/reviews.json` 写入 `pageId`、两个哈希、`reviewedAt`、`reviewerRole` 和非空 `evidence`；
3. 明确批准发布后，才在 `content/site/publications.json` 写入同页当前两个哈希及 `publishedAt`；
4. 重建、审计并检查最终 diff。索引父页必须先发布，不能只写单牌或单篇教程的发布记录。

本仓库没有自动生成或自动填写审核记录的命令，也不能用脚本批量宣称人工已审。

## 4. 验收证据

最终检查时间：2026-12-29 11:34–11:37（Asia/Shanghai）。

| 检查 | 最终结果 |
|---|---|
| `npm run build` | 通过；类型检查后构建 181 个模块；正式页面 1 个，未发布内容不进入 HTML 或地图 |
| `npm run build:preview` | 通过；29 个候选内容页与 1 个 noindex 首页 |
| `npm run audit:artifacts` | 通过；入口挂载点允许 SSR 附加属性，并新增正反测试；无调试、密钥或私有配置泄漏 |
| `npm run audit:public` | 通过；pages 1、indexablePages 1、links 29、indexNowEntries 1、issues 0 |
| `npm run audit:preview` | 通过；pages 30、staticPages 29、indexablePages 0、links 516、indexNowEntries 0、issues 0 |
| `npm test` | 通过；单元 50 文件 705 项，组件 29 文件 252 项，站点／IndexNow 门禁 72 项 |
| `npm run test:worker` | 通过；12 文件 196 项，含真实路由 noindex 与静态资源规则 |
| `npm run test:e2e` | 通过；Chromium 52 项（55.6 秒），含完整抽牌、刷新恢复、响应式、减少动效、真实 404、私人直链与索引头 |
| `npm run lint` | 0 错误；仅既有 `ReadingResultView.vue:24` 的 prop 默认值警告 |
| `npm run deploy:dry` | 通过；重建、产物审计、公开审计与 Wrangler dry-run；无部署 |

### 本地浏览器人工抽查

使用最新 `dist-preview` 在 `http://127.0.0.1:8791` 打开真实页面，而非只读源码：

- 首页显示“本地内容预览 · 尚未获得发布批准 · 禁止索引”，有“写下我的问题”入口，以及牌义图鉴、教程、关于、常见问题四个可达入口。
- `/cards/` 显示 22 张大牌清单；`/cards/the-fool/` 显示愚者正文、正位、逆位、三张牌位置提示、相关牌和抽牌入口。
- `/guides/three-card-spread-situations-obstacles-advice/` 显示 7 个正文分节，链到月亮、恶魔、节制牌义及 `/question`；页面无横向溢出。
- `/about/` 显示固定牌义与可选 AI、反馈统计及隐私边界；`/faq/` 正常显示问答页且无横向溢出。两页均是预览状态，不代表产品口径已获人工确认。
- `/this-page-does-not-exist/` 显示站点自己的 404 文案“页面没有找到”，带 `noindex, nofollow`；自动化测试同时确认 HTTP 404。
- 预览页面检查时均无 canonical，带预览横幅和 `noindex, nofollow, noarchive`；这不等于正式发布内容。

## 5. 仍待人工或外部完成

- **内容批准：** 人工逐页校订 22 张牌、3 篇教程、牌义／教程索引、关于与 FAQ，核对产品实际能力、收费／登录口径和隐私表述；之后才填写审核与发布记录。未批准前正式构建保持只有首页。
- **生产发布：** 由站点所有者审查并部署本次工作区变更。此次没有提交、推送、部署或修改生产状态。
- **真实 IndexNow：** 生产发布并确认公开页可访问后再显式提交；当前没有发送请求、没有生成成功状态。
- **外部搜索验收：** 未登录搜索平台，未验证收录、展现、排名或站点地图提交状态。
- **已知非阻断警告：** Vite 8 对现有内容模块无扩展名导入给出未来默认加载器警告；本次未改动原内容导入结构。ESLint 仅保留原组件的 1 条警告。

相关文档：[P0 实施说明](10-seo-p0-implementation.md)、[SEO 运营与交接记录](seo-p0-operations-record.md)、[路线图](09-seo-i18n-roadmap.md)、[既有牌义审核稿](06-card-meaning-review.md)。
