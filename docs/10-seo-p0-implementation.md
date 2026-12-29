# SEO P0 实施记录：单一配置、抓取入口与验收边界

> 更新：2026-12-29（Asia/Shanghai）。上游需求与验收口径见 [09 路线图](09-seo-i18n-roadmap.md)；线上证据、未完成事项与运营模板见 [P0 运营记录](seo-p0-operations-record.md)。本文只记录本次仓库实现和本地验证，不代表生产已部署、搜索引擎已收录或站长账号已验证。

## 1. 完成口径

**代码侧已完成，P0 十项并未全部完成。** 生产发布和 Bing／Google 站长操作需要站点所有者权限，本工作区没有执行，也没有用本地结果冒充线上结果。

| 任务 | 仓库实现 | 仍需外部完成 |
|---|---|---|
| P0-01 品牌素材与回退核对 | 记录七个资源的真实格式／尺寸／哈希，审计两张分享图尺寸、文件存在和抓取文件正文 | 部署后无缓存重取首页、七资源和两个抓取入口，核对生产版本与开关 |
| P0-02 URL 与默认语言 | 语言表、页面类型与规范路径解析、保留词；文档记录状态与边界 | 无 |
| P0-03 卡牌 ID 与英文短名 | 78 项显式双向映射、格式／保留字／缺项／重复校验与测试 | 无 |
| P0-04 多语言元数据 | 按页面类型＋实体 ID＋语言配置、字段校验、构建期注入、事实型 JSON-LD | 无 |
| P0-05 robots 与地图 | 同一清单生成真实文本／XML 文件，开发与构建可访问，产物审计检查非 HTML 回退和内容一致 | 部署后验证响应类型和正文，提交真实地图 |
| P0-06 Bing Webmaster Tools | 提供无密钥交接步骤与空白记录 | 账号所有者验证域名、提交地图、检查收录与初始查询数据 |
| P0-07 Google Search Console | 提供无密钥交接步骤与空白记录 | 账号所有者验证属性、提交地图、检查索引与初始表现 |
| P0-08 中文首页标题摘要 | 保留首页视觉与 H1，只更新标题、摘要、分享与主题结构化数据；默认口径不承诺 AI | 部署后核对线上源码、生产功能开关与实际搜索展示 |
| P0-09 语言切换与互指标 | canonical 自指、已发布主题互指、x-default、普通链接切换与夹具测试 | 无；真实外语页仍按 P1/P2 发布门决定 |
| P0-10 分语言基线 | 脱敏模板、缺失不写 0、品牌口径、7／28 天复盘节奏 | 平台负责人填真实数据、确认负责人和复盘日期 |

## 2. 单一事实源与数据流

| 模块 | 职责 |
|---|---|
| `src/seo/locales.ts` | 生产源 `https://pi-tarot.link`；内部语言标识、公开目录前缀、HTML `lang`／hreflang、OG locale、品牌名与启用状态 |
| `src/seo/card-slugs.ts` | 显式 78 张 `cardId ↔ slug`，不读取或改写中文显示名；提供正向、反向和校验 API |
| `src/seo/pages.ts` | `SeoPage` 配置；由类型、实体 ID、语言计算规范路径；校验必填、唯一性、发布状态、图片 HTTPS／尺寸声明 |
| `src/seo/metadata.ts` | 为已发布且可索引页面生成唯一标题／摘要／canonical／OG／Twitter／JSON-LD；生成已发布译本的互指与普通语言链接 |
| `src/seo/artifacts.ts` | 从相同页面配置生成 `robots.txt`、`sitemap.xml` 和供审计使用的 `seo-manifest.json` |
| `scripts/seo-vite-plugin.ts` | 开发服务与构建共用；把首页头信息和 `lang` 写入前台模板，产出三个真实文件；后台模板不注入公开元数据 |
| `scripts/audit-web-artifacts.mjs` | 在原有产物扫描中检查文件非 HTML 回退、XML／规则完整、清单路径非私有、图片存在且 PNG 尺寸正确、首页唯一标记和语言 |
| `worker/app.ts`、`wrangler.jsonc` | 对 `/admin`、`/question`、`/reading`、`/result` 及子路径在 Worker 边缘附加 `X-Robots-Tag: noindex, nofollow, noarchive`；访问控制仍由原机制负责 |
| `public/_headers`、`public/_redirects` | `_headers` 管缓存与安全头；`_redirects` 将 Google HTML 验证文件以 200 代理到无扩展名地址，保持原验证 URL 直出且无重定向 |

`src/seo/pages.ts` 的已发布配置先通过校验，再同时驱动首页 `<head>` 和三个构建文件。模板 `index.html` 只保留 `<!-- seo:metadata -->` 占位与 `<div id="app">`，不再硬编码第二套标题、摘要、canonical 或 JSON-LD。构建时缺项、摘要／标题重复、无品牌、路径不符、草稿可索引等都会阻断生成。

当前仅公开一条简体中文首页配置，因此地图只有 `https://pi-tarot.link/`。页面配置类型已覆盖未来首页、图鉴索引、单牌、教程索引、教程、关于、FAQ；这不等于这些网址已存在或已发布。

## 3. URL、语言与索引边界

| 语言 | 目录前缀 | HTML `lang`／hreflang | OG locale | 当前状态 |
|---|---|---|---|---|
| 简体中文 | `/` | `zh-Hans` | `zh_CN` | 已启用；根路径保留 |
| 英文 | `/en/` | `en` | `en_US` | 仅规划；无页面配置 |
| 繁体中文 | `/zh-hant/` | `zh-Hant` | `zh_TW` | 仅规划；无页面配置 |
| 日文、韩文、西班牙文 | `/ja/`、`/ko/`、`/es/` | `ja`、`ko`、`es` | 对应平台格式 | 仅预留；未批准前零公开页面 |

- 默认不按 IP、浏览器语言或 Cookie 强制重定向；语言由独立 URL 表示，查询参数不承载语言。
- 公开规划前缀：中文 `/cards/`、`/cards/<slug>/`、`/guides/`、`/guides/<slug>/`、`/about/`、`/faq/`；其他语言加前缀。当前这些是规划地址，不是已上线页面。
- 现有应用路由：`/` 首页，`/question` 提问，`/reading` 抽牌，`/result` 本地结果，`/admin` 后台。私人流程不进地图、不生成公开 SEO 元数据；响应头 `noindex` 是索引信号，不是访问权限。
- `public/_headers` 按最终命中的静态资产路径匹配；SPA 回退到 `index.html` 后，单写 `/question` 等 URL 不会生效。因此私有路径由 `run_worker_first` 交给 Worker，在返回静态响应或管理响应前附上索引头。Cloudflare Access 在 Worker 之前直接返回的未登录重定向不受 Worker 响应包装控制；需要认证本身已阻止内容访问，不能用索引头替代权限。
- `public/_redirects` 的 200 代理只用于 Google HTML 验证文件：`auto-trailing-slash` 会把 `.html` 请求 307 到无扩展名地址，代理让验证 URL 本身返回 200 和原正文，不改变其他页面或管理入口的路由规则。

### Canonical、hreflang 与切换规则

1. 每个已发布、可索引页面只有自指 canonical，使用本站绝对 HTTPS 地址，统一小写、无查询参数、以 `/` 结尾。
2. 互指键严格为「页面类型＋内部实体 ID」，不是显示名称，也不是全站翻译集合。只聚合 `published` 且 `indexable` 的译本。
3. 同主题至少两个已发布译本时，每个译本输出整组 `rel="alternate" hreflang"`，包含自己和所有已发布译本；`x-default` 指向简体中文译本。只有一个已发布译本时没有 alternate。
4. 草稿、已撤回、不可索引或未启用语言的配置不会渲染公开头信息，不进入地图或互指，也不会借用另一语言文本冒充目标语言。
5. `renderLanguageSwitch` 是服务端字符串生成的普通 `<a href>`，仅列同主题其他已发布译本；无译本返回空，不生成 200 空页。当前首页无其他语言，所以不显示空切换器；已用中英文本夹具验证禁用脚本仍可沿链接互换。

## 4. 卡牌标识决策

- 保留现有内部 `cardId`（如 `major-00-the-fool`、`minor-cups-ace`）及素材关联，公开路由使用独立固定 `slug`。改名、翻译或显示文案不会生成新 slug。
- 22 张大牌保留英文定名，含 `strength`、`judgement` 等既有拼写约定；56 张小牌为 `ace-of-<suit>`、`two-of-<suit>` 至 `ten-of-<suit>`、`page-of-<suit>`、`knight-of-<suit>`、`queen-of-<suit>`、`king-of-<suit>`；四牌组固定为 `wands`、`cups`、`swords`、`pentacles`。
- 所有短名匹配 `^[a-z0-9]+(?:-[a-z0-9]+)*$`，全表 78 项，22＋4×14，`cardId` 与 `slug` 各自唯一，反向解析唯一。
- 保留语言前缀、功能路由、资源目录、`preview`／`private`／`new`／`edit` 等词，禁止被卡牌或教程短名占用。
- 首版没有已发布的旧牌页别名，不虚构重定向。未来若改公开短名，先记录争议／迁移理由并配旧地址重定向与测试，不静默破坏链接。

## 5. 首页搜索文案与结构化数据

- 保留页面现有 H1「皮球的塔罗悄悄话」、主视觉和抽牌布局；搜索标题为「皮球的塔罗悄悄话｜在线塔罗抽牌与牌义解读」。
- 主摘要说明写下问题、抽三张牌，以及从「现状、阻碍与建议」三个角度读牌；同步到 description、OG、Twitter、WebPage 的说明字段。未把 AI、准确率、免费预测或统计数据写成卖点。
- OG／Twitter 分享卡片复用 `https://pi-tarot.link/brand/share-cover.png`（1200×630）；JSON-LD 的 `primaryImageOfPage` 使用无字搜索方图 `https://pi-tarot.link/brand/search-thumbnail.png`（600×600）。
- JSON-LD 只声明真实 `WebSite` 和 `WebPage`、品牌别名 `Pi Tarot`、语言、标题、摘要、站点关系及主图片；不添加评分、评论、价格、FAQ、作者或更新时间。
- 标题、属性与 JSON-LD 字符串转义；测试用注入夹具确认仍只有一个 `<title>` 和一个脚本节点。

## 6. 抓取文件行为与扩展

- `robots.txt`：允许公开内容和 `/assets/` 渲染资源，声明 `Sitemap: https://pi-tarot.link/sitemap.xml`。不写 `Disallow: /` 或屏蔽渲染资源；注释说明 robots 不是访问控制。
- `sitemap.xml`：有效 XML，首版唯一 `<loc>https://pi-tarot.link/</loc>`；没有真实更新时间就不写 `lastmod`，不生成外语空占位地图或链接。
- 多语言扩展：当同主题多个译本都通过发布门时，自动为每个地图条目输出整组 `xhtml:link`，含自身、已发布对应页和指向简体中文的 `x-default`。当前没有已启用外语，不生成 `/en/sitemap.xml` 等空文件；将来若分语言拆地图，只索引真实存在的子地图。
- `seo-manifest.json`：记录 schema 版本、源域、公开页面、图片与预期抓取正文。它是产物审计证据，不提交给搜索引擎。
- 开发服务器与 Vite 构建使用同一插件，预览与正式 Cloudflare 资产应拿到真实文本／XML，而非 SPA 回退 HTML。Cloudflare 回退优先级若改变，必须靠生产响应复核，不能用 200 状态替代正文检查。

## 7. 自动化验收与本地证据

执行时间：2026-12-29 10:02–10:06（Asia/Shanghai）。

| 命令／检查 | 结果 |
|---|---|
| `npm run build` | 通过；包含四组 TypeScript 检查及 Vite 8.4.2 构建，180 个模块，无新增原生配置警告 |
| `npm run audit:artifacts` | `Web artifact audit passed.` |
| `npm test` | 单元测试 50 文件、703 项通过；组件测试 29 文件、252 项通过，共 955 项。含新增 20 项 SEO 测试和 10 项产物审计正反例 |
| `npm run lint` | 0 error；有 1 条既有 `ReadingResultView.vue:24` prop 默认值 warning，本次未改该组件 |
| 开发服务 `127.0.0.1:51999` | `/` 为 HTML，`lang="zh-Hans"`，唯一 title／description／canonical／JSON-LD；`/robots.txt` 为 `text/plain; charset=utf-8`；`/sitemap.xml` 为 `application/xml; charset=utf-8`；`/admin/` 不注入公开 canonical／JSON-LD |
| 预览服务 `127.0.0.1:52000` | `/` 为 HTML，唯一 title／canonical／JSON-LD 与 `zh-Hans`；robots 正文为用户代理规则；sitemap 正文为 XML；后台为独立 HTML |

新增测试覆盖：78 项逐项映射与反向解析；缺项、重复、非法字符、保留词；缺字段、无品牌、重复标题／摘要、错误路径、非法图片与尺寸；草稿禁止可索引；单语言无 alternate；一对中英发布页双向自指与 x-default；普通语言链接；注入转义；仅首页地图与无虚假 lastmod；robots／地图被 SPA 回退、文件缺失、重复标题、语言不符、声明尺寸与 PNG 不符、私有路径混入地图、无效清单等失败用例。

**首次本地测试边界：**当时没有运行真实云端部署、Cloudflare 响应头实测、Bing／Google 验证或搜索展示观察；组件回归通过不证明外部平台状态。

**生产复核与修正（2026-12-29 10:24–10:36）：** 站点所有者上线提交 `0598382` 后，生产首页已是新标题，`robots.txt`、`sitemap.xml`、Bing XML 与七项品牌资源均可读取。实测同时发现两项本地此前无法暴露的问题：Google `.html` 地址被静态资产规则 307 重定向；SPA 回退让私有 URL 的 `_headers` 规则失效。已改为 Worker 边缘响应头与静态 200 代理（见 §2、§3），并在 `127.0.0.1:8790` 的 Workers 本地预览复测通过。修正后 `npm run build`、产物审计、955 项前端测试与 194 项 Worker 测试通过。站点所有者随后部署提交 `072ed71`；10:35 生产复核确认 Google 原 `.html` URL 无重定向、200、54 字节且正文一致，`/question`、`/question/detail`、`/reading`、`/result`、`/result/demo` 均 200 且带 `noindex, nofollow, noarchive`，`/administrator` 不加该头；`/admin` 的 401 JSON 带该头，`/admin/` 由 Cloudflare Access 在 Worker 前返回 302，仍以认证保护且不声称该重定向带头。二次提交未改动品牌资源、首页模板或抓取文件，生产入口仍为新标题。

## 8. 后续接入约定

- 新牌义页先按 `cardId` 建页面配置，不在模板里硬编码语言或路径；内容审核／发布状态仍按 P1 路线图推进，本 P0 的 `published` 门不替代逐牌逐语言审校流程。
- 新语言从 `locales.ts` 显式启用并新增经审校的页面配置，不复制整页组件、不先建空目录；缺译主题不进入地图或互指。
- 新页面必须满足标题／摘要唯一、包含品牌、图片真实、路径符合类型规则；需要新类型时先更新 `expectedCanonicalPath` 和审计白名单／路径约束。
- 修改分享或主题图后更新真实尺寸与替代文字，重新构建并跑审计；审计会读 PNG IHDR 与声明比对。
- 发布后按 [P0 运营记录](seo-p0-operations-record.md) 留证据；未完成的外部任务继续保留待办，不因代码合入自动勾完成。
