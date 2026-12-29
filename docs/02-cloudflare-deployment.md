# 塔罗自我探索 · Cloudflare 部署定版

> **历史基线（2026-12-17 首次发布；2026-12-25 校正口径）**：本文保留首版纯静态 SPA 的部署方案，仍适用于静态资产、缓存头与历史回滚版本的核对。文中「无 `main` / 无 Worker / 无服务端接口 / 无密钥 / 无 Worker 表」及 §1、§13.3 等纯静态结论只描述**首版历史**，不再描述当前工作树或生产形态。
>
> **现行部署入口**：当前形态为「静态资产 + 仅 `/api` 优先进入 Worker」，默认构建 `AI_ENABLED="false"`；开启时由 Worker 调用供应商，只展示完整 AI 回答或固定不可用/安全引导，**没有本地规则解读、增强补丁、`hybrid` 结果或失败回退**。生产域名、实际版本 ID、部署/回滚与已执行的生产核验统一记录在根 [`README.md`](../README.md)「部署」；配置、接口与错误码见 [`worker/README.md`](../worker/README.md)；解牌链路与本地调试见 [`docs/03`](03-ai-interpretation-plan.md)、[`docs/04`](04-ai-release-readiness.md) 与 [`docs/05`](05-ai-local-live-debug.md)。**本文件不维护线上开关或版本状态，也不能证明当前版本已上线、已评测或真实模型质量/成本达标。**

## 0. 元信息

| 项 | 值 |
| --- | --- |
| 文档性质 | **定版**。每个配置项都是已做的决定，不是候选。 |
| 上游 | `docs/01-web-architecture.md`（架构与技术栈）、`docs/00-tarot-business-flow.md`（行为契约） |
| 部署目标 | 首版：Cloudflare **Workers 静态资产（Static Assets）**，纯静态 SPA；现行静态资产 + `/api` Worker 形态见顶部现行部署入口 |
| 事实核实时间 | 2026-12-12（全部来自 developers.cloudflare.com 官方页面，非记忆） |
| 适用地区 | 中国大陆访问 Workers 默认域可能不稳定，见 §12 |

**这份文档只回答一件事：`npm run build` 产出的 `dist/` 怎么可靠地变成一个可访问、可回滚、可直链刷新的网址。**

---

## 1. 结论摘要

| 决策 | 值 |
| --- | --- |
| 托管形态 | Workers 静态资产，**不写 `main`**（无 Worker 脚本） |
| SPA 回退 | `assets.not_found_handling: "single-page-application"` |
| 部署路径 | 根路径 `/`，`vite base = '/'`，`createWebHistory` |
| 配置文件 | `wrangler.jsonc`（不用 `wrangler.toml`） |
| 缓存 | 默认 `Cache-Control: public, max-age=0, must-revalidate` + `ETag`；`_headers` 用一条 `/*` 把全部 HTML（含 SPA 回退产物）改为 `no-cache`，`/assets/*` 与版本化牌面目录 `/static/tarot/:contentVersion/:contentHash/*` 为 immutable，`/static/tarot/*`（根部占位图）为 1 小时 |
| CI/CD | GitHub Actions：推送到 `main` 自动测试、以开启 AI 的配置发布并验收生产站点（§8） |
| Node | `.nvmrc: 24`，CI 通过 `actions/setup-node` 读取；`package.json` 的 engines 为 `^22.19.0 \|\| ^24.0.0 \|\| >=26.0.0` |
| 回滚 | 版本回滚，保留最近 100 个 / 30 天 |
| 成本 | 静态资产请求**免费且不限量**；无 Worker 脚本即无请求计费 |

---

## 2. 为什么是 Workers 静态资产（而不是 Pages 或带后端的 Worker）

| 方案 | 判定 | 理由 |
| --- | --- | --- |
| **Workers 静态资产，无 `main`** | **采用** | 本项目零服务端逻辑。无 `main` 时请求只命中资产或 SPA 回退，不进 Worker，因此**不产生 Worker 请求计费**，也绕开 Free 计划 10 万次/天的限制。 |
| Workers + `main`（即使只是 `env.ASSETS.fetch`） | 否决 | 一旦有 `main`，非导航请求会在未命中资产时进入 Worker 脚本。导航请求（`Sec-Fetch-Mode: navigate`）虽在 `compatibility_date >= 2025-04-01` 时不进 Worker，但 `fetch()` 调用、`<img>` 的图片请求等仍可能命中。多一层运行时只增加故障面与计费面，换不来任何功能。 |
| Cloudflare Pages | 否决 | 同能力的新形态；Pages 需手写 `_redirects` 的 `/* /index.html 200` 才能实现回退，而 Workers 有显式的 `not_found_handling` 枚举值，语义更清楚、更不容易配错。官方 Vue 指南已切到 Workers。 |
| Cloudflare Vite 插件 + `server/index.ts` | 否决 | C3 的 Vue 模板默认带一个 Worker 后端入口。本项目无接口需求，引入后还要处理 `run_worker_first` 与计费边界。 |
| `run_worker_first` | 否决 | 真静态站不需要。官方明确警告：Free 计划下 `run_worker_first` 命中的请求**在额度耗尽后返回 429，而不是回退到静态资产**。这是给静态站自伤的一个开关。 |

---

## 3. 项目内的部署相关文件

| 文件 | 是否入库 | 作用 |
| --- | --- | --- |
| `wrangler.jsonc` | 是 | Worker 名、`compatibility_date`、`assets` 配置 |
| `public/_headers` | 是 | 自定义响应头（构建时被复制到 `dist/_headers`） |
| `.nvmrc` | 是 | 固定 Node 24（GitHub Actions 的 `actions/setup-node` 会读取） |
| `package.json` 的 `deploy` / `deploy:dry` / `preview:assets` 脚本 | 是 | 本地与 CI 共用的部署入口；`preview:assets` = `build` + `wrangler dev --port 8787`，供 E2E 与人工验收 |
| `.dev.vars` | **否**（`.gitignore`） | 本地 `wrangler dev` 变量，本项目用不到 |
| `.wrangler/` | **否**（`.gitignore`） | `wrangler deploy --dry-run` 的输出目录 |

`.gitignore` 需新增：

```gitignore
# Cloudflare
.wrangler/
.dev.vars
```

---

## 4. `wrangler.jsonc`（定版，可直接使用）

```jsonc
{
  "$schema": "./node_modules/wrangler/config-schema.json",
  "name": "tarot-web",
  "compatibility_date": "2026-12-12",
  "assets": {
    "directory": "./dist",
    "not_found_handling": "single-page-application"
  }
}
```

### 4.1 逐字段说明

| 字段 | 值 | 说明 |
| --- | --- | --- |
| `$schema` | `./node_modules/wrangler/config-schema.json` | 编辑器补全与校验。要求 `npm install` 已执行 |
| `name` | `tarot-web` | Worker 名。同时决定默认域 `<name>.<account-subdomain>.workers.dev`。改名等于新建一个 Worker，**上线后不要再改** |
| `compatibility_date` | `2026-12-12` | 必须 `>= 2025-04-01`，否则导航请求会进 Worker（多计费）。这里直接取定版当天 |
| `assets.directory` | `./dist` | Vite 的输出目录 |
| `assets.not_found_handling` | `single-page-application` | 未命中资产时返回 `/index.html` 内容 + `200 OK` |
| `main` | **不写** | 无 Worker 脚本，纯静态 |
| `assets.binding` | **不写** | 无 `main` 时 binding 无用 |
| `assets.html_handling` | **不写**（默认 `auto-trailing-slash`） | 四页路径都不带尾斜杠，默认行为已正确 |
| `assets.run_worker_first` | **不写** | 见 §2 |
| `build.command` | **不写** | 见 §8.2：写了会被 Builds 双执行 |
| `upload_source_maps` | **不写** | 构建不产 sourcemap（产物扫描也禁止 `.map` 泄漏绝对路径） |
| `observability` | **不写** | 无脚本，无日志可观测 |

### 4.2 子路径部署变体（可选，非默认）

若将来需要挂在 `https://example.com/tarot/`：

```jsonc
{
  "assets": {
    "directory": "./dist",
    "not_found_handling": "single-page-application",
    "base_path": "/tarot"
  }
}
```

同时 `.env.production` 设 `VITE_BASE_PATH=/tarot/`，使 Vite 生成的资源 URL 与 `createWebHistory` 的 base 对齐。

**注意**：`assets.base_path` 是 Workers 侧的路径前缀；`vite base` 是产物内的 URL 前缀。**两者必须一致，否则 JS/CSS 会 404**。首版不做子路径，此变体仅作备案。

---

## 5. SPA 回退的实际行为（必须理解，否则会误判 bug）

`not_found_handling: "single-page-application"` 之后：

| 请求 | 响应 |
| --- | --- |
| `GET /` | `200`，`/index.html` |
| `GET /index.html` | **`307` → `Location: /`**（`html_handling` 默认 `auto-trailing-slash` 的规范化）；自定义头无从附加 |
| `GET /question`（浏览器地址栏 / 刷新） | 未命中资产 → `Sec-Fetch-Mode: navigate` → `200`，`index.html` 内容 |
| `GET /reading`（刷新） | 同上，`200` + `index.html` |
| `GET /result`（刷新） | 同上，`200` + `index.html` |
| `GET /assets/index-a1b2c3.js` | 命中 → `200` + 文件 |
| `GET /assets/does-not-exist.js` | 未命中，**非导航请求** → **`200` + `index.html` 内容**（不是 404！） |
| `GET /static/tarot/missing.png` | 同上：**`200` + HTML**，浏览器当作图片解码失败 |

### 5.1 这条行为对牌面加载器的影响（最重要的一条）

小程序里 `uni.getImageInfo` 失败时能区分「文件不存在」；网页端**不能用 HTTP 状态码判断**，因为回退把缺失资源也变成 `200`。

因此 `adapters/assets/image-loader.ts` 的错误分类**必须**基于浏览器侧信号：

```ts
// 判定顺序（不可颠倒）
img.onerror = () => {
  fail(!navigator.onLine ? 'OFFLINE' : 'NOT_FOUND')
}
// 超时（默认 8000ms）→ 'TIMEOUT'
// 其他同步异常 → 'UNKNOWN'
```

`ImageCardAssetLoader` 的实际流程：

```ts
const img = new Image()
const timer = setTimeout(() => { img.src = ''; reject(new CardAssetLoadError('TIMEOUT')) }, timeoutMs)
img.onload = async () => {
  try { await img.decode(); clearTimeout(timer); resolve({ status: 'ready', ... }) }
  catch { clearTimeout(timer); reject(new CardAssetLoadError('NOT_FOUND')) }
}
img.onerror = () => { clearTimeout(timer); reject(new CardAssetLoadError(navigator.onLine ? 'NOT_FOUND' : 'OFFLINE')) }
img.src = url
```

**不得**用 `fetch(url).then(r => r.ok ? ... : ...)` 判断——回退会让 `r.ok` 恒为 `true`。

### 5.2 对 E2E 的影响

E2E 断言「直链刷新不 404」时，判断依据是**页面内容**（能渲染出对应视图），不是 HTTP 状态码。用例：

```
请求 /reading（无活动牌局）
→ 200 + index.html
→ 应用启动 → bootstrapReadingStore 返回 empty
→ 路由守卫 redirect 到 '/'
→ 断言 URL 变为 '/' 且出现提示「当前没有可以恢复的活动牌局。」
```

---

## 6. 缓存与响应头

### 6.1 Workers 静态资产的默认头

| 头 | 默认值 | 说明 |
| --- | --- | --- |
| `Content-Type` | 由扩展名推断 | — |
| `Cache-Control` | `public, max-age=0, must-revalidate` | 浏览器可缓存，但每次使用前必须回源校验（不动 `Authorization` / `Range` 请求时） |
| `ETag` | 文件内容哈希 | 配合 `If-None-Match` 走 `304` |
| `CF-Cache-Status` | `HIT` / `MISS` | 排出是边缘缓存还是回源 |

Cloudflare 会自动在边缘缓存静态资产，并用分层缓存（tiered cache）邻近取回。

### 6.2 `public/_headers`（定版）

Vite 会把 `public/` 下的文件原样复制到 `dist/`，所以 `public/_headers` → `dist/_headers`，Workers 会解析它。

```txt
# 规则自上而下叠加；`! Header` 只移除前面已加的，所以宽规则必须写在前
/*
  Cache-Control: no-cache
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  X-Frame-Options: DENY

# 带内容哈希的构建产物：永久缓存
/assets/*
  ! Cache-Control
  Cache-Control: public, max-age=31536000, immutable

# public/static/tarot 根部的占位资源：无哈希，只能短缓存
/static/tarot/*
  ! Cache-Control
  Cache-Control: public, max-age=3600

# 版本化牌面 <内容版本>/<内容哈希>/…：路径本身含内容哈希，可永久缓存。
# 每条规则只允许一个 `*`，所以前两段用命名占位符（匹配除 / 之外的任意字符），
# 末尾留一个 splat。宽规则必须写在前，窄规则才能用 `! Cache-Control` 覆盖它。
/static/tarot/:contentVersion/:contentHash/*
  ! Cache-Control
  Cache-Control: public, max-age=31536000, immutable
```

**只有 4 条规则**。安全头与 HTML 的 `no-cache` 合并在同一条 `/*` 里，理由见 §6.3 陷阱 2。

### 6.2.1 实测结果（`wrangler dev`，逐路径 `curl -I`）

| 请求 | 状态 | `Cache-Control` |
| --- | --- | --- |
| `/` | `200` | `no-cache` |
| `/question` `/reading` `/result`（SPA 回退） | `200` | `no-cache` |
| `/does-not-exist`（SPA 回退） | `200` | `no-cache` |
| `/index.html` | **`307` → `Location: /`** | `no-cache`（继承自 `/*`） |
| `/assets/index-[hash].js` | `200` | `public, max-age=31536000, immutable` |
| `/assets/does-not-exist.js`（回退成 HTML） | `200` | `public, max-age=31536000, immutable` |
| `/static/tarot/card-back.png`（根部占位图） | `200` | `public, max-age=3600` |
| `/static/tarot/<内容版本>/<内容哈希>/tarot/…/*.webp` | `200` | `public, max-age=31536000, immutable` |
| `/static/tarot/<内容版本>/<内容哈希>/missing.webp`（回退成 HTML） | `200` | `public, max-age=31536000, immutable` |

三条安全头在上述**所有**路径上都命中（含 `/assets/*` 与 `/static/tarot/**`）——因为 `/*` 是叠加而非覆盖，`! Cache-Control` 只 detach 了缓存头，安全头保留。

最后一行的反直觉后果与 `/assets/does-not-exist.js` 完全同构：SPA 回退把不存在的版本化路径也返回 `200 + index.html`，并继承 `immutable`。图片路径写错由 `Image.onerror` / `decode()` 判定（§5.1），不靠状态码，因此不影响正确性，但**不要为了排查缓存问题去请求一个不存在的牌面 URL 并期待 404**。

### 6.3 五个必须知道的 `_headers` 陷阱

1. **覆盖 `Cache-Control` 必须先 detach**。官方明确：同名头重复出现时会被逗号 join 成 `public, max-age=604800, public, max-age=0` 这种冲突指令，按 RFC 9111 缓存会取第一个值或当作过期，**不报错、照样服务**，最难查。所以每条覆盖都要 `! Cache-Control` 在前。
2. **规则按文件顺序应用，`!` 只移除「前面已加的」，且路径匹配是「精确路径」而非前缀**。这两点合起来决定了一个高频错误：

   > 写成 `/` + `! Cache-Control` + `no-cache` 只有 `GET /` 生效。`/question`、`/reading`、`/result` 这些 **SPA 回退产出的 HTML 走的不是 `/` 规则**，会落回默认的 `public, max-age=0, must-revalidate`（实测确认）。

   `must-revalidate` 本身不算灾难（仍会回源校验），但语义不如 `no-cache` 明确，且它与「HTML 永不被缓存」这条版本偏斜防线（§11.3）不是同一个保证。**所以 HTML 的 `no-cache` 必须挂在 `/*` 上**，宽规则写在窄规则前面，窄规则用 `!` detach 覆盖。
3. **`/index.html` 的规则是死规则**。`html_handling` 默认 `auto-trailing-slash`，`GET /index.html` 会先被 **`307` 重定向到 `/`**（实测），自定义头无从附加。想管 HTML 缓存只能写 `/*`，不要为 `/index.html` 单开一段。
4. **每个路径模式里只允许一个 `*`**。`/static/tarot/*/*/*` 这种写法是无效的，也不会报错——要么整条规则被丢弃，要么只按第一段匹配。多段目录必须用命名占位符：`/static/tarot/:contentVersion/:contentHash/*`（占位符匹配除 `/` 外任意字符，每个占位符在同一模式里只能出现一次，且不需要在头值里引用）。这条是给版本化牌面目录加长缓存时踩到的。
5. **上限是 100 条规则，每行 2000 字符**（含空格）。超了不会报错，静默失效。

### 6.4 为什么 `/assets/*` 可以是 immutable

Vite 对入口 chunk 与 CSS 生成 `index-[hash].js` / `index-[hash].css`，文件名即内容指纹。文件变了 → 名字变了 → 旧 URL 永远不会被重新请求。

**`public/` 下同样可以 immutable，只要路径里带内容哈希**。`public/static/tarot/` 因此分成两层：

- `<内容版本>/<内容哈希>/…`（78 张牌面）——路径即内容指纹，与 `/assets/*` 同理，可 `max-age=31536000, immutable`；
- 根部的 `card-back.png` / `card-skeleton.svg` / `card-error.svg` / `card-back.svg`（4 个占位资源）——**不带**哈希，只能短缓存（上面用 1 小时），否则换图后一年内看不到新图。

---

## 7. 构建产物的硬限制

| 限制 | Free | Paid | 本项目预估 |
| --- | --- | --- | --- |
| 每版本静态资产文件数 | **20,000** | 100,000 | 实测 **102**（78 张牌面 + 4 个占位资源 + 17 个 `assets/` chunk + 3 个根文件） |
| 单文件大小 | **25 MiB** | 25 MiB | 最大是 JS 主 chunk，预计 < 300 KB |
| `_headers` 规则数 | 100 | 100 | 4 |
| `_headers` 单行长度 | 2,000 字符 | 2,000 字符 | 远低于 |
| `_redirects` 动态重定向 | 100 | 100 | 0 |
| `_redirects` 总数 | 2,100 | 2,100 | 1（仅 Google 验证文件的静态 200 代理） |
| 版本保留 | 30 天 / 最近 100 个 | 同 | — |
| Worker 数量 | 100 | 500 | 1 |

**78 张牌面已到位，实测**：`dist/` 共 **102 个文件、15,757,434 B**，其中 78 张 WebP 合计 12,079,402 B（单张约 150 KB，最大 < 25 MiB 单文件上限的两个数量级以下）。文件数仍是量级安全（102 ≪ 20,000），但**总体积会显著推高首次加载**——这不是部署限制问题，是体验问题（首屏只按需取当次抽到的 3 张，其余惰性加载）。处理方案见 §7.1。

### 7.1 牌面资源上量后的策略（已采用方案 A）

| 方案 | 做法 | 代价 |
| --- | --- | --- |
| A. 直接进 `dist` | 复制到 `public/static/tarot/` | 最简单；78 张按需加载（`<img>` 惰性），仅首屏几张进关键路径 |
| B. 走 R2 + 自定义域 | `VITE_TAROT_ASSET_BASE_URL` 指向 R2 公开桶 | 需要额外配置；但解耦部署与素材，可独立更新牌面 |
| C. 先转 WebP/AVIF | 构建前压缩 | 体积降 50–70%，画质损失可控 |

**现状（方案 A 已落地）**：78 张 WebP 由 `npm run assets:build` 打进 `public/static/tarot/<内容版本>/<内容哈希>/`，随 `dist` 一起上传，默认运行时直接指向它，无需任何环境变量。

`card-assets.ts` 的 `VITE_TAROT_ASSET_BASE_URL` 设计已经支持 B：值为空串走占位，填 URL 或根相对路径走 CDN/子路径，代码不改。这是该变量必须保留的理由——将来把素材挪到 R2 只需改构建变量，不动代码。

---

## 8. CI/CD（GitHub Actions）

### 8.1 自动发布流程

[`.github/workflows/deploy.yml`](../.github/workflows/deploy.yml) 是生产自动发布的唯一入口。只有推送到 `main` 才触发，其他分支和 PR 不运行、不发布。

1. Ubuntu runner 通过 `actions/checkout@v7` 检出提交，工作流只有只读的 `contents` 权限；`actions/setup-node@v7` 读取 `.nvmrc`（Node 24），启用 npm 缓存并执行 `npm ci`。
2. 任务进入 `production-deploy` 并发组并串行执行（`cancel-in-progress: false`）。开始时用 `git ls-remote` 确认触发提交仍是 `origin/main` 的最新提交；过时任务直接跳过，不运行测试或发布。
3. 依次运行 `npm run lint`、`npm test`（单测与组件测试）、`npm run test:worker`。任一失败就停止，不触碰生产环境。
4. 发布步骤先检查凭据，再确认 `main` 未前进；若期间有新提交推入则跳过这次发布，由后续任务执行。否则运行 `npm run deploy -- --ai-budget-confirmed`：`scripts/release.mjs` 过滤敏感环境变量，以 `VITE_AI_ENABLED=true` 和公开的 Turnstile site key 构建，运行静态产物审计，再用锁定的 Wrangler `4.173.1` 把前端与 Worker 一起发布到 `tarot-web`。脚本同时写入 `AI_ENABLED=true`、`AI_PROVIDER_HARD_BUDGET_CONFIGURED=true`，所以每次成功发布都保持 AI 开启，可能产生供应商费用。
5. 发布成功后，用本次 `dist/` 运行 `node scripts/check-deployment.mjs on`，核对 <https://pi-tarot.link> 的四个页面、静态资源、缓存头和 API 拒绝路径；不发有效牌局，不读取密钥。为边缘同步最多尝试 3 次，每次失败后等 20 秒。三次都失败时任务标红，明确区分“已发布但验收未通过”；不会自动回滚或重复发布。

`--ai-budget-confirmed` 是现有发布脚本的显式确认参数，不是预算控制器，预算仍需在 AI 供应商侧设置。不带它的 `npm run deploy` / `npm run deploy:dry` 仍是关闭 AI 的版本。

### 8.2 GitHub Secrets 与构建变量

在 GitHub 仓库 **Settings → Secrets and variables → Actions → Secrets** 新增：

| Secret | 内容 | 使用范围 |
| --- | --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | 目标 `tarot-web` Worker 所在的 Cloudflare Account ID | 只注入发布步骤 |
| `CLOUDFLARE_API_TOKEN` | 在 Cloudflare 创建、限定到目标账户并授予 **Workers Scripts: Edit** 的自定义 API Token | 只注入发布步骤 |

测试步骤不会得到这些值；缺失时发布步骤输出明确错误并停止，不会用空凭据尝试部署。`MODEL_API_KEY`、Turnstile 私钥、现有域名、限流绑定和 Workers 运行时变量继续由 Cloudflare 持有；无需复制到 GitHub，前端构建也不会读取。GitHub 的普通构建变量不能覆盖发布脚本显式设置的 `VITE_AI_ENABLED`，且脚本未设置 `VITE_TAROT_ASSET_BASE_URL`，因此 78 张牌继续自托管并随构建产物发布。

**Cloudflare Workers Builds 不能与 Actions 同时自动部署。** 若 `tarot-web` 已连接 Git 自动构建，先在 Cloudflare 停用或断开它，再让 Actions 接管；否则两套流程可能互相覆盖，且旧流程直接运行 `npm run build` / `npx wrangler deploy` 会生成关闭 AI 的版本。现有手动发布脚本可保留作应急用途。

### 8.3 排查发布失败

在 GitHub 仓库 **Actions → Deploy production** 查看任务日志和失败步骤：

| 现象 | 含义 | 处理 |
| --- | --- | --- |
| 步骤显示 `Skipping obsolete commit` 或 `Skipping publish` | `main` 已有更新提交 | 无需处理，等待最新提交的任务完成 |
| `Missing Cloudflare credentials` | 对应 GitHub Secret 为空 | 补齐 §8.2 的两个 Secret 后推送新提交或重跑任务 |
| lint / 测试失败 | 发布前门禁未通过，线上未变 | 修复后推送，不在生产上排查 |
| `Build and deploy to Cloudflare` 失败 | 发布未确认成功；若 Wrangler 报错，检查输出中的认证、权限或构建信息 | 不打印密钥；确认凭据范围或构建问题后重跑 |
| `Deployed but production verification failed` | 发布命令已成功，但三次线上核验仍失败 | 从 Cloudflare 版本与 Wrangler 日志定位；确认线上状态后再决定修复、重跑或回滚 |

发布后验收对比的是本次 CI 构建的哈希资源与响应头；只有看到 `Production verification attempt` 成功退出且任务变绿，才表示自动验收完成。

### 8.4 本地验证、紧急关闭与回滚

本地预检不触碰生产：

```bash
npm ci
npm run preview:assets                    # 本地模拟生产，验证 SPA 回退与 _headers
npm run deploy:dry -- --ai-budget-confirmed # 开启版：重建、审计并预演，不发布
```

**`wrangler dev` 是本地验证 SPA 回退的唯一可靠方式**——`vite preview` 有自己的回退逻辑，与 Cloudflare 不完全一致，不能用来验收直链刷新。`wrangler` 已钉进 `devDependencies`（`4.173.1`），`npm ci` 后使用本地这份；首次手动连远端需 `npx wrangler login`（OAuth）或设置 `CLOUDFLARE_API_TOKEN`。

紧急关闭 AI 或手工发布前，**先在 GitHub Actions 停用 `Deploy production` 工作流，并确认没有运行中或排队中的发布**；否则下一次推送到 `main` 会按流水线重新开启 AI。暂停后：

```bash
npm run deploy                         # 关闭 AI 并发布
node scripts/check-deployment.mjs off  # 验证关闭版的页面、缓存头与拒绝路径
```

需要恢复自动发布时，先在 GitHub Actions 重新启用工作流，再推送提交或手动重跑已有任务。

回退同样先停用自动发布，避免下一次推送覆盖回退结果：

```bash
npx wrangler deployments list
npx wrangler rollback <version-id>
node scripts/check-deployment.mjs on   # 回退到的版本若为关闭版，改用 off
```

回滚会恢复旧版本的 Worker 配置与变量，AI 开关状态也会随版本恢复；验收前先确认目标版本的 AI 状态和费用影响。回滚后保持 Actions 停用，直到确认问题解决并准备再次自动发布。

---

## 9. 首次自动上线步骤（清单）

1. 在 Cloudflare 确认目标 Worker 为 `tarot-web`，停用该项目已有的 Workers Builds 自动构建；现有域名、限流、绑定和运行时密钥保持不动。
2. 按 §8.2 在 GitHub 配置 `CLOUDFLARE_ACCOUNT_ID` 和 `CLOUDFLARE_API_TOKEN` 两个 Secrets。
3. 本地预检（不会发布到生产）：

   ```bash
   npm ci
   npm run preview:assets              # 本地模拟生产，验证直链刷新、SPA 回退与 _headers
   npm run deploy:dry -- --ai-budget-confirmed  # 构建、静态产物审计与部署预演
   ```

4. 提交并推送到 `main`。在 GitHub **Actions → Deploy production** 确认 lint、单元/组件测试、Worker 测试、Cloudflare 发布与 `Verify production` 全部成功。
5. 自动验收会用 `node scripts/check-deployment.mjs on` 核对 `https://pi-tarot.link` 的四页、缓存头、静态资源与 API 拒绝路径，不会发有效牌局。需要验证真实验证码与解读时另在无代理环境人工操作，并计入供应商预算。

自动验收是上线门槛，不能省略。需要回退或紧急关闭 AI 时遵循 §8.4，先停用自动发布再操作。

---

## 10. 自定义域与 HTTPS

| 场景 | 做法 |
| --- | --- |
| 用默认域 | 无需操作，`*.workers.dev` 自带 HTTPS |
| 根域（`tarot.example.com`） | Worker → Settings → Domains & Routes → Add custom domain。要求该域已托管在 Cloudflare（NS 指向 Cloudflare），DNS 记录自动创建 |
| 子域（`example.com/tarot`） | 这是**路径子目录**，不是子域。需用 `assets.base_path` + `VITE_BASE_PATH`（见 §4.2） |
| 裸域重定向（`example.com` → `www`） | 用 Cloudflare Redirect Rules，不在本项目内做 |

**绑定自定义域后必须同步修改的配置**：

1. 在 Cloudflare → Turnstile → 对应 Widget 的 Hostname Management 中添加自定义域主机名（不带协议、路径或端口），保留旧主机名便于回退。
   - 同一 Widget 的 Mode 必须设为 **Invisible**。前端显式以 `appearance: 'always'`、`execution: 'render'` 对接该模式，不再提供可见验证控件或可见回退；若控制台仍是 Managed 或 Non-Interactive，即使前端隐藏了宿主也不能视为满足“全程后台”。Invisible 模式不会展示加载提示，Cloudflare 只在浏览器中后台完成验证。
   - 已启用 AI 的首页披露须保留 Cloudflare Turnstile 隐私附录链接。该 Widget 只验证浏览器请求，不接收问题、牌面或解读正文。
2. 将 `wrangler.jsonc` 的 `TURNSTILE_EXPECTED_HOSTNAME` 改为同一主机名（本项目现为 `pi-tarot.link`），并同步 `scripts/check-deployment.mjs` 的验收入口。Turnstile 允许列表不会自动修改 Worker 变量。
3. 以线上实际需要的 AI 开关发布；正常升级推送到 `main`，GitHub Actions 会传 `--ai-budget-confirmed` 保持 AI 开启。紧急手动发布同样用 `npm run deploy -- --ai-budget-confirmed`，但须先按 §8.4 停用自动发布；默认 `npm run deploy` 是关闭版，不能用于正常升级。发布后运行 `node scripts/check-deployment.mjs on`（或 `off`），再在无代理网络验证验证码和真实解读。

若 Worker 预期主机名与访问主机名不一致，前端仍可能取得令牌，但 Worker 会在向 Siteverify 发请求前返回 `403 FORBIDDEN`；此时仅修改 Turnstile 控制台允许列表无效。

**证书**：Workers 自定义域的证书由 Cloudflare 自动签发与续期，不需要 ACME 配置。

---

## 11. 版本、回滚与版本偏斜

### 11.1 版本保留

| 项 | 值 |
| --- | --- |
| 保留期 | 30 天 |
| 永远保留 | 最近 100 个版本 + 当前部署的版本 |
| 可用于部署/回滚 | 最近 100 个 |

### 11.2 回滚

先按 §8.4 停用自动发布并确认没有运行中或排队中的任务，再执行以下命令；回退后保持自动发布停用，直到确认恢复。

```bash
npx wrangler deployments list        # 看历史部署与版本 ID
npx wrangler rollback <version-id>   # 或 dashboard → Deployments → Rollback
```

回滚是**原子**的：HTML 与 assets 一起回退到同一版本。

### 11.3 版本偏斜（deploy 后短暂窗口）

部署需要时间传播到所有边缘节点。在这个窗口内，`index.html` 可能来自旧版本，而它请求的 `assets/*.js` 来自新版本（或反过来）。官方把这种情况称为 version skew。

本项目的三道防线：

| 防线 | 机制 |
| --- | --- |
| 资产指纹 | `assets/*-[hash].js`，名字即内容，永不指向错误内容 |
| HTML 不缓存 | `_headers` 的 `/*` 给全部 HTML（含 SPA 回退产物）设 `no-cache`，浏览器每次校验 |
| 缺失资产按缺失处理 | 旧 HTML 请求新版本里不存在的 hash 文件 → 该版本把它当 missing asset → 触发 SPA 回退 → 返回 `index.html` → 浏览器把它当 JS 解析失败 → 用户刷新一次即恢复 |

**已知缺口**：上面第三条会导致「部署后第一次访问白屏一瞬」。这是静态 SPA + 指纹资产的通用现象，不是本项目缺陷。缓解方式：部署后片刻再通知用户；不要在同一分钟内连推两次。

---

## 12. 中国大陆访问与性能

| 事实 | 影响 | 处理 |
| --- | --- | --- |
| Workers 默认域 `*.workers.dev` 在中国大陆访问不稳定/被干扰 | 用户可能打不开 | **生产务必绑自有域**（`tarot.example.com`）。自定义域走 Cloudflare 全球网络，路径与默认域不同 |
| Cloudflare 中国大陆网络需要企业合作（京东云） | 个人/小项目拿不到 | 首版不追求大陆直连体验；如实记录在风险表 |
| 静态资产请求免费且不限量 | 无成本压力 | 无需做预压缩之外的额外优化 |
| 单页应用首屏 = 一个 HTML + 1 个 JS + 1 个 CSS | 首屏体积是关键指标 | 见 §12.1 |

### 12.1 性能上限（作为验收指标，不做过度优化）

| 指标 | 目标 | 手段 |
| --- | --- | --- |
| 首屏 JS（gzip 后） | < 150 KB | 不引 UI 库、不引动画库、`domain`/`content` 是纯 TS 无依赖 |
| 首屏 CSS | < 40 KB | SCSS 编译后单文件；不引 Tailwind |
| 首屏请求数 | ≤ 6 | 首屏只有 `card-back` 一个占位资源；78 张牌面走 `<img>` 惰性加载，仅当次抽到的 3 张进关键路径 |
| LCP（本地模拟 3G） | < 2.5s | 上述体积即可达成，无需 code splitting |

**明确不做**：路由级动态 `import()`、预加载提示、Service Worker。理由：四页共用同一个 Pinia store 与同一份牌组，拆包只会增加往返；SW 会与「刷新恢复」的语义冲突（缓存旧 HTML 导致用户看到旧版本）。

---

## 13. 安全头与内容安全策略

### 13.1 已配（`_headers`）

挂在 `/*` 上（与 `Cache-Control: no-cache` 同一条规则，见 §6.2）：

```
X-Content-Type-Options: nosniff
Referrer-Policy: strict-origin-when-cross-origin
X-Frame-Options: DENY
```

### 13.2 CSP（可选，首版不启用，但给出定稿供后续开启）

```txt
/*
  Content-Security-Policy: default-src 'self'; img-src 'self' data: blob: https:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'none'
```

需要 `style-src 'unsafe-inline'`，因为 Vue 的 `:style` 绑定会生成内联样式。

**首版不启用的理由**：`VITE_TAROT_ASSET_BASE_URL` 将来可能指向 R2 自定义域，`img-src` 需要同步调整；过早启用 CSP 只会在接素材时制造一次线上故障。**启用时机 = 牌面资源定稿之后**——牌面已于本版定稿并随站点自托管（`img-src 'self'` 即可覆盖，无需 `https:` 白名单），故 CSP 现在可以随时单独启用；是否启用仍属未决项（§16 第 3 条）。

### 13.3 无密钥、无后端（首版历史基线）

本项目**没有任何运行时密钥**：无 API token、无数据库、无 session cookie、无第三方分析。`localStorage` 只存一个本地牌局快照，不含任何身份信息。

这条要在 README 里写明——它是「不需要登录体系」的技术依据，也是隐私面最小的证明。

**现行例外（2026-12-18）**：可选 AI Worker 需要服务端 Secret `MODEL_API_KEY`（真实启用时）、模型端点/ID 与限流绑定；密钥只在 Cloudflare Secret，不进入 `VITE_*`、静态构建、日志或响应。未启用时仍不读取模型密钥。用户主动确认的 AI 请求会把业务契约 §2.1 列出的有限事实传给披露的服务商；牌局快照与增强正文仍只在前端本地/内存，详见 [发布预检与回滚记录](./04-ai-release-readiness.md)。

---

## 14. 故障排查表

| 现象 | 最可能原因 | 处理 |
| --- | --- | --- |
| 直链刷新 404 | `not_found_handling` 拼错或漏配 | 检查 `wrangler.jsonc`；`npx wrangler dev` 本地复现 |
| 部署成功但仍显示旧页面 | HTML 被缓存 | 检查 `_headers` 的 `! Cache-Control` 是否在前；强制刷新确认 |
| 部署后白屏一瞬 | 版本偏斜（§11.3） | 刷新即恢复；避免连续快速部署 |
| JS 全部 404 | `vite base` 与部署路径不一致 | 根路径部署时 `base` 必须是 `/`；子路径时 `base` 与 `assets.base_path` 都要改 |
| 牌面全部显示「开发占位牌面」 | `VITE_TAROT_ASSET_BASE_URL` 被**显式设成空串**（不是未设置） | 先看 `dist/static/tarot/<版本>/<哈希>/` 是否真有 78 个 `.webp`；再确认构建变量里没有空值（未设置才是自托管，空串等于关掉牌面） |
| 牌面全部显示错误占位 | 路径 404 但被 SPA 回退成 200 HTML | 检查 `dist/static/tarot/` 是否真的有文件；确认 loader 不用 `fetch().ok` 判断 |
| `_headers` 不生效 | 文件放在 `src/` 而非 `public/` | 必须在 `public/_headers`，构建后检查 `dist/_headers` 存在 |
| 只有首页 `no-cache`，`/question` `/reading` `/result` 是 `must-revalidate` | 把 HTML 规则写成了精确路径 `/` 而非 `/*` | 见 §6.2 与 §6.3 陷阱 2：HTML 的 `no-cache` 必须挂在 `/*` 上 |
| `_headers` 部分生效 | 规则超过 100 条、行超 2000 字符，或某条路径写了多个 `*` | 精简；超限与非法模式都静默失效，见 §6.3 陷阱 4 |
| 构建报 `EBADENGINE` | Node 版本不符（尤其 Node 25） | `.nvmrc` 改 24；CI 检查 Detect 日志 |
| 429 Too Many Requests | 配了 `run_worker_first` 且 Free 额度耗尽 | 删除 `run_worker_first` |
| `wrangler: command not found` | 未装依赖或未用 npx | `npm ci` 后 `npx wrangler` |
| `assets.bucket is a required field` | Wrangler 太旧 | 本项目钉 4.173.1，不会出现 |

---

## 15. 与文档 00 / 01 的对应关系

| 本文 | 回填到 |
| --- | --- |
| §4 `wrangler.jsonc` | `00` §3.12 构建与部署段（整段替换） |
| §5 SPA 回退语义 | `00` §3.6 路由（「不支持则 hash 模式」→「由 Workers 提供」） |
| §5.1 牌面错误分类 | `01` §6.3；`00` §8 风险表新增一行 |
| §8 CI/CD | `00` 步骤 9（部署形态已定型） |
| §9 上线清单 | `00` 步骤 9 完成门槛 |
| §11 版本偏斜 | `00` §8 风险表 |
| §12 大陆访问 | `00` §8 风险表新增 |

---

## 16. 未决与边界

| # | 事项 | 状态 |
| --- | --- | --- |
| 1 | 是否绑自有域、用什么域 | 未定；默认域可先用，上线前需决定（影响 §12 的大陆可达性） |
| 2 | 是否启用 preview builds（分支预览） | 未定；单人开发可关，多人协作建议开 |
| 3 | CSP 何时启用 | 前置条件已满足（牌面定稿且自托管），启用与否待定（§13.2） |
| 4 | 牌面走 `dist` 还是 R2 | **已选 A：进 `dist` 自托管**（本版落地、实测 12.08 MB）；迁 R2 只需改 `VITE_TAROT_ASSET_BASE_URL`，代码不改 |
| 5 | 大陆访问优化 | 不做；如实记录为已知限制 |
| 6 | Cloudflare Access（访问限制） | 不做；业务文档 §13.1 无用户体系 |

---

**文档结束。** 部署相关的一切以本文为准；架构与依赖版本以 `docs/01-web-architecture.md` 为准。
