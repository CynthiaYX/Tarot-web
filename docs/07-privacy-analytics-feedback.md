# 最小使用统计与站内解读评价

> 状态：代码与测试已落地；代码缺省值关闭（fail-closed）。当前 `wrangler.jsonc` 已开启 `ANALYTICS_ENABLED` 与 `FEEDBACK_ENABLED`，但普通 `npm run build` 仍需显式设置前端 `VITE_*` 才会显示入口。私有运营看板的上线步骤见 [只读运营看板](08-admin-analytics.md)。

## 1. 开关与默认行为

| 层 | 变量 | 默认 | 说明 |
| --- | --- | --- | --- |
| 前端构建 | `VITE_ANALYTICS_ENABLED` | 关闭 | 严格等于 `true` 才注入统计能力、显示同意条与入口 |
| 前端构建 | `VITE_FEEDBACK_ENABLED` | 关闭 | 严格等于 `true` 才在完整 AI 正文展示后显示评价 |
| Worker | `ANALYTICS_ENABLED` | `false` | 关闭时批量接口直接返回 `DISABLED`，不读取 D1 |
| Worker | `FEEDBACK_ENABLED` | `false` | 关闭时反馈接口直接返回 `DISABLED`，不读取 D1 |

开关彼此独立：只开反馈时没有统计同意条，也不发送任何统计；只开统计时没有评价。服务端变量缺失或不是 `"true"` 时对应接口直接拒绝且不读取 D1；正式发布前仍需核对实际 D1、限流命名空间与开关。

## 2. 隐私边界

- **不采集**问题文本、牌面/牌阵、解读正文、邮箱或账号、设备指纹、IP、User-Agent、完整 URL。
- 统计只发送事件名、随机匿名 ID、访问 ID、日期与少量计数（已抽牌数 3 等）与版本字段；`sessionId` 只在浏览器内部作为关联键，不上送。
- 统计首次需要用户在首页或提问页明确选择；未选择/拒绝/撤回时不挂活动监听、不写行为状态、不发请求。页脚「隐私与统计」入口在首页、提问页、牌局页与结果页始终可撤回或重新允许（仅在开关开启时渲染）。
- 评价与统计同意无关：只有结果页完整显示 AI 正文后才出现；安全阻断、加载失败、主动中断、纯本地牌面都不出现。服务端只保存随机评价凭据、三档评价与所选原因，不保存原文。
- 本地状态只存当前牌局的轨迹/草稿与同意选择；清局、换题或撤回同意会清理对应内存/持久状态。
- [仓库配置](../wrangler.jsonc)计划每天北京时间 00:15（UTC 16:15）运行[服务端清理任务](../worker/product.ts)。统计与评价去重凭据超过 48 小时后在下一轮清理，正常每日运行时可能保留约 72 小时；48 小时是清理阈值，不是最长保存时间。每轮清理保留最近 90 个北京时间自然日（含当天）的统计与评价汇总。实际清理取决于生产触发器是否生效及 D1 任务是否成功，延迟或失败会延长保留时间。

## 3. 事件与接口

- 统计批量接口：`POST /api/v1/analytics/batch`（同源）。15 个事件：`visit_started`、`question_opened`、`visit_confirmed_new_session`、`visit_completed_new_session`、`question_confirmed`、`reading_started`、`cards_drawn`、`reading_completed`、`ai_selected`、`ai_result_shown`、`ai_technical_failure`、`first_completed`、`first_return_visit`、`first_return_completed`、`same_day_extra_completed`。同局里程碑与事件凭据幂等去重；`ai_technical_failure` 只统计服务/校验类技术失败，安全验证失败（`FORBIDDEN`）、安全阻断、主动中断、离线与本地存储故障不计入。
- 反馈接口：`POST /api/v1/feedback`。`action: 'rate'` 首次提交三档评价（`helpful` / `partly_helpful` / `not_helpful`）；`action: 'reasons'` 在评价确认后 24 小时内一次提交 1–3 个对应原因，可跳过。请求只带随机 `feedbackId` 与评价字段，不携带问题、牌面或解读。
- 原因分正向/负向标签，按评价档位由共享契约过滤；基础评价失败只允许用同一凭据重试原选择；原因提交失败保留勾选。
- 限流：统计 30 次/分钟、反馈 10 次/分钟（`wrangler.jsonc` 的 `ratelimits`）。

## 4. 上线步骤

1. 创建 D1 数据库并替换 `wrangler.jsonc` 中 `d1_databases[0].database_id` 的占位 UUID：

   ```powershell
   npx wrangler d1 create tarot-web-product
   npx wrangler d1 migrations apply tarot-web-product --remote
   ```

   `database_name` 可按实际账号修改；执行迁移后需确认实际绑定的数据库包含 `metric_counts`、`feedback_counts` 等表，上线前不得保留占位资源。

2. 在 Cloudflare 账号核对或创建两个独立限流命名空间，并确认 `ANALYTICS_RATE_LIMITER`、`FEEDBACK_RATE_LIMITER` 的 `namespace_id` 属于实际账号。

3. 需要启用哪一项，就把 `wrangler.jsonc` 中对应的服务端变量改为 `"true"`。正式发布脚本会从同一份配置推导前端 `VITE_*` 开关；直接执行 `npm run build` 时仍需自行在构建环境设置对应的 `VITE_*` 为 `true`。两者缺一不可：前端关闭时界面与请求都不出现；服务端关闭时接口拒绝。

4. 部署后验收：
   - 关闭态：页面无同意条/评价，`POST` 两个接口返回 `DISABLED`。
   - 统计开启：未选择时无请求与监听；允许后完成一局能在周报 SQL 看到计数；拒绝与撤回后不再发送；换题清掉旧局轨迹。
   - 反馈开启：仅 AI 正文 `ready` 后出现；提交评价与原因成功；拒绝网络后重试不重复计数；24 小时后不能再补原因。

## 5. 相关代码与命令

- 契约与清洗：`src/shared/product/contract.ts`、`src/features/product/`
- 组件：`src/components/product/ProductPrivacy.vue`、`ReadingFeedback.vue`
- Worker：`worker/product.ts`、`worker/d1.ts`、`migrations/0001_product.sql`、只读周报 `scripts/reports/product-weekly.sql`
- 私有只读看板：`worker/admin.ts`、`worker/admin-auth.ts`、`worker/admin-query.ts`、`src/admin/`；部署与 Access 配置见 [只读运营看板](08-admin-analytics.md)
- 测试：`npm run test:unit`、`npm run test:component`、`npm run test:worker`、`npm run type-check`
