# 私有只读运营看板

> 状态：代码、只读查询与组件测试已落地，Cloudflare Access 与生产配置已填写到 `wrangler.jsonc`。四项管理变量缺失或格式无效时，所有管理页面和接口仍 fail-closed 返回 `503 NOT_CONFIGURED`。

## 1. 访问与隐私边界

- 管理入口是独立的多页构建入口 `/admin/analytics`，不接入公开站点的路由、Pinia 或统计 runtime；没有管理菜单，也不会向公开页面加载管理代码。
- 所有 `/admin`、`/admin/*` 请求先到 Worker。Worker 在分发页面、静态资源或 API 前自行校验 Cloudflare Access JWT；不依赖边缘代拦。拒绝发生在读取 D1 之前，不会回退到公开 SPA。
- 页面和 API 都带 `Cache-Control: private, no-store`、`Referrer-Policy: no-referrer`、`X-Frame-Options: DENY`、严格 CSP 与同源资源策略；页面另有 `noindex`。
- 看板只读两张按日汇总表 `metric_counts`、`feedback_counts`，不查询原始事件凭据、评价凭据、问题、牌面或 AI 正文，也没有写入、导出到服务端或修改数据的接口。CSV 由浏览器根据当前响应在本地生成。

## 2. 配置 Cloudflare Access

1. 在 Cloudflare Zero Trust 为实际管理域名创建 Self-hosted Access application，保护路径 `<管理域名>/admin/*`，它会覆盖看板页面 `/admin/analytics` 与管理 API `/admin/api/v1/analytics`。`/admin` 只是跳转入口，Worker 同样会自行拒绝未授权请求。若同一 Access 应用支持添加多个 destination，可再补充精确路径 `<管理域名>/admin`；不要为两条路径拆成两个 AUD 不同的应用，因为 Worker 只接受一个 `ACCESS_AUD`。建议使用与公开展示站点分离、且只对管理员开放的域名；如共用 `pi-tarot.link`，按路径保护即可。
2. 配置 Allow 策略，只允许管理员邮箱或受控身份组。不要配置 Bypass Everyone；其他管理员身份不得绕过应用策略。Cloudflare 登录页本身由 Access 提供，应用 Worker 只接受已注入的签名断言。
3. 在 `wrangler.jsonc` 的 `vars` 中填写 Worker 配置（部署时以仓库配置为准，不要只改 Dashboard，否则下次发布会被覆盖）：

   | 变量 | 值 |
   | --- | --- |
   | `ADMIN_HOSTNAME` | 管理入口实际主机名，只写主机名，例如 `admin.example.com`，不带协议、路径或端口 |
   | `ACCESS_TEAM_DOMAIN` | Access 团队域名，例如 `your-team.cloudflareaccess.com`；Worker 从 `<团队域名>/cdn-cgi/access/certs` 获取公钥 |
   | `ACCESS_AUD` | Access application 的 Audience (AUD) 标签 |
   | `ACCESS_ALLOWED_EMAILS` | 管理员邮箱白名单，逗号或空白分隔；Worker 另行按 JWT 的小写 `email` 声明核对 |

   `ACCESS_ALLOWED_EMAILS` 含个人邮箱；如不希望明文入库，可删除同名 `vars` 占位并改用 Secret 注入。修改后需重新部署 Worker。

4. Worker 校验请求主机名、`Cf-Access-Jwt-Assertion` 的 RS256 签名、签发者、受众、有效期和邮箱白名单。主机不符或邮箱不在白名单返回 `403`；令牌缺失、无效或过期返回 `401`；配置不完整返回 `503`。生产环境中未登录浏览器的请求通常会先被 Access 重定向到登录页，这属于正常流程。

## 3. 路由与查询契约

| 请求 | 行为 |
| --- | --- |
| `GET` / `HEAD /admin`、`/admin/` | `308` 重定向到 `/admin/analytics`，查询参数不保留 |
| `GET` / `HEAD /admin/analytics`（可带尾斜杠） | 返回独立看板 HTML |
| `GET /admin/api/v1/analytics?from=YYYY-MM-DD&to=YYYY-MM-DD` | 返回当前窗口、紧邻等长上期的聚合数据 |

- `from`、`to` 必须各出现一次，不能有未知参数或重复参数；日期必须是有效的 `YYYY-MM-DD`。
- 日期按北京时间（UTC+8）自然日计算。允许 `from <= to`，且 `from`、`to` 均位于含当天在内的最近 90 个自然日；不允许未来日期。非法参数返回 `400 INVALID_INPUT`。
- 响应版本为 `v1`，包含当前与上期数据（指标行、版本评价行、是否有数据）、上期是否可比、窗口日期、生成时间与保留天数。上期按当前窗口长度向前平移；只有上期完全落在 90 天汇总保留范围内才查询并标记 `comparable: true`，否则上期为 `null` 且不可计算环比。
- 其他管理路径返回 `404`；不支持的方法返回 `405` 与 `Allow`；D1 未绑定返回 `503 NOT_CONFIGURED`，查询失败返回 `503 DATABASE_UNAVAILABLE`，不向浏览器回显数据库错误。

## 4. 指标口径

- **今日、快捷范围与环比**：界面默认“近 7 天”含北京时间今天；可选今天、昨天、近 7 天、近 30 天和自定义范围，最多 90 天。次数环比为相对变化，比例为百分点变化；上期无数据、不可比或基数为零显示 `—`，不把零基期解释为增长。
- **使用与转化**：访问开始、完成牌局按访问开始日归组；访问中确认/完成新牌局描述一次访问内的转化；确认问题、开始占卜、抽牌、完成牌局按新牌局确认日归组。漏斗每一步展示相对第一步的转化比例；AI 选择率为选择 AI ÷ 完成牌局。AI 展示成功只含完整显示的正文；AI 技术失败与安全阻断、主动中断、离线和本地存储故障分开，展示成功与技术失败可发生在同一局，不视为互补。
- **反馈**：评价按评价日归组，有帮助占比 = 有帮助 ÷ 评价总数；评价样本是评价次数，不是独立访客。原因排行按标签次数统计，可选多个原因，“其他”不区分正向或负向。评价与统计同意相互独立。
- **回访与重复使用**：首次完成后回访分布按首次完成日归组，展示 D+1 至 D+30 的首次回访与回访后完成新局；另有首次完成后同一自然日第 2 次及以上完成。这里记录的是“首次回访后完成新局”，不是“回访后确认问题”，不推算精确留存率或独立访客人数。所选范围含首次完成未满 30 天的日期时，界面提示观察期尚未结束。
- **版本对比**：仅按发布版本与提示词版本分组评价次数和分布；样本较少的版本不宜直接下结论。趋势图同时提供可见数值明细表，不仅依赖颜色或悬浮提示。

展示只覆盖允许匿名统计的访问和实际发生的评价；次数不是全站真实访问量。完整统计隐私与事件定义见 [最小使用统计与站内解读评价](07-privacy-analytics-feedback.md)。

## 5. 上线与验收

1. 核对统计接口已启用、D1 迁移已应用且实际存在聚合数据；仅有原始事件表没有聚合计数时，看板会显示空态而非虚构零使用。
2. 填入第 2 节四项管理配置并部署。未配置时不应对 `/admin/analytics` 做任何公开回退；应得到 `503 NOT_CONFIGURED`。
3. 用未登录会话访问管理页面与 API，确认先进入 Access 登录或被拒绝，且不出现看板内容。
4. 用白名单邮箱登录，确认桌面与移动视口可查看指标、趋势、回访、版本与口径；快捷范围、自定义日期、刷新、空态、错误重试和本地 CSV 导出可用。
5. 用不在白名单的邮箱验证被拒绝；在浏览器网络面板确认 API 只读 `GET` 且响应为 `private, no-store`；普通站点的公开路由不受影响。
6. 自动门禁：`npm run type-check`、`npm run lint`、`npm run test`、`npm run test:worker`、`npm run build`、`npm run audit:artifacts`。产物审计还会检查管理入口存在、挂载点与 `noindex` 完整，并禁止管理配置名进入公开构建产物。

## 6. 相关实现

- 共享契约与纯展示模型：`src/shared/admin/analytics.ts`、`src/admin/analytics-model.ts`
- 独立入口与组件：`admin/index.html`、`src/admin/main.ts`、`src/admin/AdminAnalytics.vue`、`src/admin/components/`
- Worker：`worker/admin-auth.ts`、`worker/admin.ts`、`worker/admin-query.ts`、`worker/app.ts`
- 构建与门禁：`vite.config.ts`、`scripts/audit-web-artifacts.mjs`
- 测试：`src/admin/analytics-model.test.ts`、`src/admin/AdminAnalytics.component.spec.ts`、`worker/admin.test.ts`
