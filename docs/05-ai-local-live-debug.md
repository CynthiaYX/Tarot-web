# 本地 DeepSeek 官方 API 调试说明

> 仅用于你在本机手动验证真实调用。启动与构建不会部署，也不会自动发起真实请求；启动前只需要 DeepSeek API Key（可选填写模型）。
> 本仓库的自动化验证只使用假供应商或注入 fetch；**真实调用与可能产生的费用由保留提问页默认勾选的版本 4 授权并完成抽牌、进入结果页后触发；取消勾选则仅查看本地牌义**。

## 1. 准备本机配置

前置：已运行 `npm install`，Node 与项目版本要求一致。仓库默认配置和 `dist/` 不会被改成真实供应商；本入口使用独立的 `dist-ai-live/`，已忽略提交。

PowerShell：

```powershell
Copy-Item .dev.vars.live.example .dev.vars.live.local
```

只编辑 `.dev.vars.live.local`，它已被 `.gitignore` 忽略。不要把它改名成 `.env`、放入 `VITE_*`、粘进聊天或提交；不要提交含密钥的截图或日志。填写：

| 键 | 要求 |
| --- | --- |
| `MODEL_API_KEY` | 你的 DeepSeek 平台真实 API Key。不要沿用模板；不要发到网页前端或公开变量。 |
| `AI_MODEL_ID` | 可不改，默认 `deepseek-flash`；另一个允许值是 `deepseek-v4-pro`。 |

配置只支持单行 `KEY=VALUE`；整行 `#` 是注释，不支持变量展开、转义或多行值。不需要填写供应商留存、训练政策、费用确认或责任声明。旧模板遗留的 `TAROT_LIVE_RETENTION_NOTE`、`TAROT_LIVE_POLICY_CONFIRMED`、`AI_PROVIDER_HARD_BUDGET_CONFIGURED` 会被忽略，可以直接删除。

## 2. 启动与你自己点击

```powershell
npm run dev:ai:live
```

可选 `TAROT_LIVE_PORT=8788`；默认只绑定 `http://127.0.0.1:8787`。命令会先校验配置、用公开披露构建前端、确认静态产物不含 Key 并通过产物审计，然后启动本地 Wrangler。任何预检失败都会停止，不启动服务。

打开打印的本机地址，按正常流程填写问题并核对提问页的 AI 披露：

1. 取消默认勾选的 AI 自动解读，或牌局只有历史版本 1/2/3/无版本时，完成抽牌进入结果页也不应有模型请求；页面只展示牌面、三张牌位与固定牌义资料。
2. 在**提问页**核对“本局启用 AI 自动解读”保持默认勾选（版本 4）；该选项可以手动取消。核对披露显示 **DeepSeek 官方 API（调用可能产生费用）**、固定数据发送说明与牌面范围。这里的发送说明仅表示进入结果页后会自动向官方 API 发送规范化问题、三张牌事实与固定牌义元数据，不是对供应商留存期限或训练用途的承诺。提交后本次勾选复位，授权只随本局状态保存。
3. **保持勾选并完成抽牌、进入结果页后，浏览器自动请求同源 Worker**，无需再点“发送”；Worker 才向固定 `https://api.deepseek.com/chat/completions` 发起一次非流式、非思考的请求。按量计费可能发生，具体价格看你的 DeepSeek 账户/官方页面。命令不会代你操作页面。
4. 解牌由模型自主综合三张牌与固定牌义元数据，本地没有规则解读基准。成功结果写入含提示词版本指纹的 `tarot.ai-reading-cache.v5`，同局同事实刷新直接复用、不重发。技术失败只显示固定 AI 不可用提示与手动重试；每次重试可能另计费，没有自动重试。安全阻断只显示固定安全引导，不显示正常解读或任何替代规则版。超时是 15 秒。取消或离开不保证撤回供应商已经产生的处理/费用。

按 `Ctrl+C` 停止；临时状态与临时密钥副本会清理。你自己的 `.dev.vars.live.local` 会保留；下次运行会重新构建。`TAROT_LIVE_PORT` 冲突时先停旧进程或换端口。

## 3. 安全边界与失败排查

- 仅 `APP_ENV=test` + `AI_PROVIDER=deepseek` 可构造该适配器，生产配置仍默认关闭。端点硬编码固定为 DeepSeek 官方，`AI_MODEL_ENDPOINT` 不参与且不能改向代理；模型只允许上面两个官方值。本入口只适合本人本机调试，不是公网部署方案。
- 本地启动器仅为这次 `test` Worker 启用既有的限流与预算守卫字段；它不代表已在 DeepSeek 控制台设置真实硬性支出上限，也不是费用承诺。上线前仍需单独处理真实预算保护与正式 UI 声明。
- Key 不进入 Vite 构建环境或 Wrangler 命令行参数；只写入临时、独立的环境文件供本机 Wrangler 读取。子进程环境不含模型 Key/Cloudflare 凭据，命令输出会脱敏；产物先做原文字节扫描和既有审计。
- 请求复用固定 `reading-zh-v5` 提示词和其中的 JSON 示例；独立 user 数据只含规范化问题、三张牌位/牌名/方向与实际方向下的固定牌义（`core/expressions/imbalance/tension/threads`），不生成规则基准或跨牌结论。使用 `response_format:{type:"json_object"}`、`thinking:{type:"disabled"}`、无工具。模型输出仍必须原样通过严格 JSON/安全/事实/长度检查；代码围栏、额外字段、截断、空内容等整份拒绝，不修补，也不回退到本地规则。
- 浏览器失败文案不细分供应商状态；本机终端聚合日志才带 `upstreamStatus` 与 `upstreamReason`，不带上游响应正文、问题、回答或 Key：

| 本机日志 | 可检查什么 |
| --- | --- |
| `502 UPSTREAM_ERROR` + `AUTH` (401/403) | Key 是否有效、是否属于预期账户/项目；是否误用了别的 Key。 |
| `502 UPSTREAM_ERROR` + `BALANCE` (402) | DeepSeek 余额/账单是否可用；不要盲目重试。 |
| `502 UPSTREAM_ERROR` + `RATE_LIMIT` (429) | 供应商限流/配额；这是远端状态，不是本地 3 次/分钟的 `RATE_LIMITED`。 |
| `502 UPSTREAM_ERROR` + `REQUEST_REJECTED` (如 400/422) | 模型 ID/请求是否被官方拒绝；先核对配置与官方文档。 |
| `502 UPSTREAM_ERROR` + `SERVER_UNAVAILABLE` / `NETWORK` / `PROTOCOL` / `REDIRECT` | 官方服务/网络/响应协议异常；重定向不应出现，出现就停查配置。未读取或记录响应正文。 |
| `502 INVALID_OUTPUT` | 官方返回了内容但 JSON/安全阻断/共享契约未通过；不修补不自动重试。 |
| `504 TIMEOUT` | 15 秒内未完成；一次请求，可稍后手动重试（可能另计费）。 |
| `422 QUESTION_BLOCKED` | 输入策略或模型返回合法安全阻断；只显示对应固定安全引导，不显示正常解读，也没有规则版可回退。 |
| `429 RATE_LIMITED` / `503 NOT_CONFIGURED` | 本地每分钟 3 次的限流 binding，或配置未通过（例如手工启动缺失保护）；检查后重启，不绕过保护。 |

应用只记聚合指标：事件、状态/稳定码、耗时、模型/提示词版本、token 用量，以及 DeepSeek 失败的安全状态码/分类。不记录问题正文、完整请求体、模型原文、答案、IP 或 Key。应用不存储不等于 DeepSeek、网络/系统或你浏览器自身不记录；不要分享调试时含个人问题的 HAR/截图。

## 4. 与假供应商和自动化验证的区别

- `npm run preview:ai` / `npm run test:e2e:ai` 始终使用 fake，不读取本配置，不计费，不证明线上可用性或真实解读质量。
- `npm run test:worker` 的 DeepSeek 用例只注入 fetch，检查官方 JSON Object 请求、关闭思考、固定端点、严格输出、安全阻断、失败分类/脱敏、配置 fail-closed 和启动器隔离；它不会联网。
- 真实模型质量与费用必须由你在上述手动流程中单独判断；不要将离线测试或假供应商结果当作真实评测成绩。
