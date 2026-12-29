# Tarot Worker — AI 解读步骤 06

Cloudflare Worker 模块入口（`worker/index.ts`）承载唯一 AI API：

```
POST /api/v1/interpretations
Content-Type: application/json
```

其余 `/api/*` 返回 JSON `404 NOT_FOUND`；公开页面交给 `ASSETS` binding 的 SPA
静态资源处理。`wrangler.jsonc` 的 `run_worker_first` 还包含精确的 `/api`、`/admin`
和 `/question`、`/reading`、`/result` 及其子路径：精确 `/api` 才能在真实边缘返回 JSON 404；
私有页面需要 Worker 在静态响应上附加 `X-Robots-Tag: noindex, nofollow, noarchive`。
Cloudflare Access 在 Worker 之前直接返回的未登录重定向不在此响应包装范围内，访问控制仍由
原机制负责。Worker 不提供通配路由去吞其他公开静态页面。

## 请求处理顺序（fail-closed）

1. **`AI_ENABLED !== "true"` → `503 DISABLED`**。这是第一个判断：即使请求方法/来源/
   正文非法也先返回 503，并且此分支只读取 `env.AI_ENABLED`，不读密钥、不构造上下文、
   不调用上游。
2. 仅允许 `POST`，其余方法 `405 METHOD_NOT_ALLOWED`（带 `Allow: POST`）。
3. `resolveRuntimeConfig(env)`：模型/端点/密钥/限流/预算保护任一缺失或不合法 →
   `503 NOT_CONFIGURED`，零上游。
4. 同源检查：`Origin` 存在时必须等于请求自身 origin；`Sec-Fetch-Site` 存在时必须为
   `same-origin`；两者都缺失时放行（非浏览器客户端/运维探针）。这只是降低跨站滥用的
   一道门槛，**不是认证**；Worker 不返回任何 CORS 许可头。
5. `Content-Type` 必须为 `application/json`（可选 `charset=utf-8`/`utf8`）。
6. 正文上限 **8192 字节**：声明的 `Content-Length` 非法 → 400；声明超限 → 立即 413
   且不读流；未声明或声明偏小都按实际流逐块计数，超限即取消读取并 413。
7. `validateEnhancementRequest`（`src/shared/tarot/enhancement-contract.ts`）做严格
   字段白名单、规范化问题、问题安全策略、版本和牌位事实校验；本 Worker 不复制规则。
   - 版本过期（包括仍发送旧 `question.category` 的旧版本客户端）→ `409 VERSION_MISMATCH`，刷新前端后再试
   - 当前版本 `question` 必须严格为 `{ "text": "..." }`；包含 `category`、`topic`、示例 ID 或牌义均拒绝。每张牌只接收 `positionId`、`cardId`、`orientation`；其他顶层字段为 `spreadId`、`spreadVersion`、`contentVersion`、`engineVersion`
   - 问题安全阻断 → `422 QUESTION_BLOCKED` + `category`
   - 其他输入非法 → `400 INVALID_INPUT`
8. `buildModelContext` 只构造白名单上下文：完整规范化问题、三张牌的牌位说明、牌名、方向、
   按牌 ID 和实际方向选出的三份基础牌义（`core/expressions/imbalance/tension/threads`，线索用中文）。
   版本仅供服务端核验与追踪。**不进行问题分类，不生成规则基准或跨牌结论**，不包含反方向牌义、
   提问灵感、预设场景、整副牌库或任何密钥。三张牌如何综合完全交给模型。
9. 限流守卫 `RateLimitGuard.check` → 拒绝 `429 RATE_LIMITED`（可带 `Retry-After`）。
10. 非模拟供应商须通过服务端 Turnstile 验证，失败返回 `403 FORBIDDEN`。
11. 预算守卫 `BudgetGuard.reserve` → 拒绝 `429 BUDGET_EXCEEDED`。
12. 供应商调用（15 秒 `AbortController` 超时，非流式）。系统提示词
    `READING_ZH_V5_SYSTEM_PROMPT` 是固定常量；用户问题只出现在独立 `user` 消息的 JSON
    数据中，绝不拼进系统指令。即使模型被注入，也走共享校验。
13. `JSON.parse` → `validateModelOutput` → 组装完整 AI 正文载荷 `patch/meta`（字段名暂时兼容） →
    `validateEnhancementResponse`（同时校验版本与 `modelId/promptVersion`）。任何失败
    都是 `502 INVALID_OUTPUT`（上游协议/网络失败是 `502 UPSTREAM_ERROR`，超时是
    `504 TIMEOUT`）。

所有 API 响应都带 `Cache-Control: no-store`、`X-Content-Type-Options: nosniff` 和
`Content-Type: application/json; charset=utf-8`。错误体只含 `code`（仅
`QUESTION_BLOCKED` 追加 `category`），绝不回显上游正文、堆栈、密钥或完整问题。

## 成功响应

```json
{
  "patch": { "summary": "...", "interpretations": { "...": "..." }, "synthesis": "...", "action": "...", "caution": "...", "progressSignal": "...", "reflections": { "...": "..." } },
  "meta": { "modelId": "...", "promptVersion": "reading-zh-v5", "contentVersion": "tarot-content-v0.4", "engineVersion": "tarot-engine-v3", "spreadVersion": "spread-v1" }
}
```

`patch` 是完整的 AI 生成文本，并非相对规则解读的差分；字段名暂时保留以兼容部署。
严格字段、长度与文本规则由共享 `validateEnhancementResponse` 决定。浏览器使用
`assembleAiReading` 组装本地牌名、关键词与免责声明；`engineVersion` 仅是沿用的牌局
数据版本，不参与任何规则解读。失败时浏览器显示可重试错误，不会回退到本地规则解牌。

## 错误码与 HTTP 状态

| HTTP | code | 场景 |
| --- | --- | --- |
| 400 | `INVALID_INPUT` | 非法 Content-Type/JSON/声明长度、结构/字段/问题/牌位事实非法、跨源之外的输入问题 |
| 403 | `FORBIDDEN` | `Origin` 或 `Sec-Fetch-Site` 不同源；或 Turnstile 令牌缺失、请求主机名与 `TURNSTILE_EXPECTED_HOSTNAME` 不符、Siteverify 验证失败 |
| 404 | `NOT_FOUND` | 未知 `/api/*` |
| 405 | `METHOD_NOT_ALLOWED` | 非 POST（带 `Allow: POST`） |
| 409 | `VERSION_MISMATCH` | 引擎/内容/牌阵版本过期 |
| 413 | `PAYLOAD_TOO_LARGE` | 声明或实际正文超过 8192 字节 |
| 422 | `QUESTION_BLOCKED` | 输入问题被共享策略阻断（附 `category`），或模型返回合法 `blocked`（附 `category`） |
| 429 | `RATE_LIMITED` / `BUDGET_EXCEEDED` | 匿名限流或预算保护拒绝 |
| 502 | `UPSTREAM_ERROR` / `INVALID_OUTPUT` | 上游网络/协议失败；模型 JSON/补丁/版本校验失败 |
| 503 | `DISABLED` / `NOT_CONFIGURED` | 功能关闭；模型/密钥/限流/预算保护缺失或不合法 |
| 504 | `TIMEOUT` | 默认 15 秒超时（即使供应商忽略 abort 或超时后才返回） |
| 500 | `INTERNAL_ERROR` | 其它未预期内部错误；只返回稳定码 |

## 环境变量/绑定

`wrangler.jsonc` 的 `vars` 只放非敏感默认值：`APP_ENV=production`、
`AI_ENABLED=false`、`AI_PROVIDER=deepseek`、`AI_MODEL_ID=deepseek-flash`。**默认关闭 AI**，公开发布命令同时覆盖开关和预算声明。

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `AI_ENABLED` | 未设置/false | 必须是字符串 `"true"` 才启用；其它任何值均 `503 DISABLED` |
| `AI_PROVIDER` | deepseek | 生产仅允许 `deepseek`；`fake` 与 `chat-completions` 仅允许 `APP_ENV=test` |
| `AI_MODEL_ID` | deepseek-flash | 生产必须显式指定 `deepseek-flash`；本地 test 调试还允许 `deepseek-v4-pro` |
| `AI_MODEL_ENDPOINT` | — | chat-completions 的 HTTPS 端点，不允许内嵌用户名/密码/hash；fake 与 deepseek 不读取 |
| `MODEL_API_KEY` | — | **仅** Cloudflare Secret（`wrangler secret put MODEL_API_KEY`），只放在 Authorization 头；不进 wrangler vars、`VITE_*`、响应或日志。fake 不读取 |
| `AI_PROVIDER_HARD_BUDGET_CONFIGURED` | — | 必须是 `"true"`（运营者声明已在供应商侧设置硬预算）。**代码无法核验平台预算是否真实生效，不能把该声明当成已实配** |
| `AI_RATE_LIMITER` | 绑定 | Cloudflare Rate Limiting binding `{ limit({ key }): Promise<{ success: boolean }> }`；`key` 为 `CF-Connecting-IP`（缺失时 `anonymous`），不写日志 |
| `AI_FAKE_SCENARIO` | `ok` | **仅 test+fake**：`ok` / `blocked` / `invalid-json` / `extra-field` / `truncated` / `upstream-error` / `disconnect` / `timeout` / `raw`。普通 HTTP 参数/请求头/body 不能切换场景 |
| `AI_FAKE_RESPONSE_JSON` | — | 仅 test+fake 的受控测试注入；`ok` 时作为模型正文，也用于 `raw`；仍走共享校验 |
| `AI_FAKE_DELAY_MS` | `0` | 仅 test+fake；0–120000；`timeout` 场景至少等待 60 秒直到 abort |

### 上线前必须完成（生产 fail-closed 的真实保护）

代码默认 fail-closed：`AI_ENABLED=true` 时若缺少 `AI_MODEL_ID`、
`MODEL_API_KEY`、`AI_PROVIDER_HARD_BUDGET_CONFIGURED="true"`、
或 `AI_RATE_LIMITER` binding，都会 `503 NOT_CONFIGURED` 且零上游。但以下三项是**部署
动作**，代码只能要求/声明，不能替运维完成：

1. **限流**：`wrangler.jsonc` 为该站指定 `namespace_id="826714395"`，不要与其他应用共享。
   边缘节点本地限流不是跨地区精确计费上限。
   阈值唯一事实来源是该文件的 `ratelimits[0].simple.limit`（3）与 `simple.period`（60），
   即每 IP **3 次 / 60 秒**；要调整阈值，修改该 binding 配置并重新部署。
   **没有 `AI_RATE_LIMIT_PER_MINUTE` 环境变量旋钮**，旧部署里遗留的同名变量不会控制限流。
   本 Worker 通过每个请求调用 binding 的 `limit({ key })` 来执行，不使用进程内计数器
   （不跨实例、也不持久）。
2. **供应商硬预算**：在模型供应商控制台配置真正的项目级/账户级硬性支出上限（计划
   目标：每次 1600 max_tokens、单次调用；月度硬预算按上线运营值设置），确认后再设置
   `AI_PROVIDER_HARD_BUDGET_CONFIGURED="true"`。`BudgetGuard` 默认为该显式声明的可替换
   守卫，不是计费/原子配额系统；预算上限的真实性由供应商侧保证。
3. 用 `wrangler secret put MODEL_API_KEY` 注入密钥；不要把密钥写入任何 `vars` 或
   `.env` 文件，不要改 `.dev.vars`。

> 测试中的内存限流器只存在于 `worker/testing/fixtures.ts`，仅在显式注入测试的
> `WorkerEnv.AI_RATE_LIMITER` 时使用，不代表生产保护；生产不使用它。

## 提示词版本

`worker/prompts/reading-zh-v5.ts` 的 `READING_ZH_V5_SYSTEM_PROMPT` 是
独立系统提示词（`READING_PROMPT_VERSION = "reading-zh-v5"`）。它定义角色、原则、
问题数据边界、三牌位与输出 JSON 契约，允许模型基于固定牌义自主综合三张牌，不包含
预设综合结论、具体问题或规则基准。上下文由
`worker/context.ts` 单独构造。

## 通用适配器（仅 test 环境）

`worker/providers/chat-completions.ts` 使用可注入 `fetchImpl`（测试不联网）：

- `POST AI_MODEL_ENDPOINT`，`Authorization: Bearer $MODEL_API_KEY`，`redirect: "manual"`
- body：`model`、`messages: [{role:"system", content:系统常量}, {role:"user", content:白名单JSON}]`、
  `response_format: {type:"json_schema", json_schema:{name:"tarot_reading_zh_v5", strict:true, schema: MODEL_OUTPUT_JSON_SCHEMA}}`、
  `temperature: 0.3`、`max_tokens: 1600`、`stream: false`；无 `tools`/`functions`
- `AbortSignal` 由 Worker 的 15 秒计时器驱动；非 2xx/重定向/协议错误 → `UPSTREAM_ERROR`；
  `finish_reason === "length"` → `INVALID_OUTPUT`
- 适配器只解析并返回模型文本与 token 用量，**不在适配器内修补/改写模型输出**

## DeepSeek 官方适配器（生产及本机真实调试）

`npm run dev:ai:live` 使用独立启动器；它先要求你填写 `.dev.vars.live.local`，再构建
公开披露完整的 `dist-ai-live/` 并启动 `APP_ENV=test` / `AI_PROVIDER=deepseek`。详见
[本地 DeepSeek 调试说明](../docs/05-ai-local-live-debug.md)。生产仅在显式启用后调用，`preview:ai` 始终使用模拟供应商。

- `worker/providers/deepseek.ts` 只 POST 固定 `https://api.deepseek.com/chat/completions`；
  端点不接受环境变量覆写。环境或模型不符合上表时配置失败、
  零上游调用。
- 使用 OpenAI 风格 `messages`（固定系统提示词 + 独立 user 白名单 JSON），但输出格式为
  `response_format: {type:"json_object"}`，并显式 `thinking:{type:"disabled"}`、非流式、
  无工具、`max_tokens=1600`。系统消息包含唯一一组 ok/blocked 示例；适配器不再追加示例。
  正常示例先输出同级文本，再输出逐牌和反思对象。显示顺序不依赖 JSON 键顺序。
- 只解析 `choices[0].message.content` 与 usage；`finish_reason=length` 视为
  `INVALID_OUTPUT`。不修补代码围栏、空白或额外字段；任何非法输出整份拒绝且不重试。
- 非 2xx 不读取正文，先取消响应流；只映射为原 `UPSTREAM_ERROR`，并在本机聚合日志附
  `upstreamStatus` 与安全枚举 `upstreamReason`（`AUTH` / `BALANCE` / `RATE_LIMIT` /
  `REQUEST_REJECTED` / `SERVER_UNAVAILABLE` / `REDIRECT` / `NETWORK` / `PROTOCOL`）。
  浏览器仍收到固定通用错误；绝不记录或返回上游正文、密钥、问题或回答，不自动重试。
- 本机 Key 只在临时 `--env-file` 中交给 Wrangler；命令行只带非密钥 `--var`，构建进程
  只接收公开 `VITE_AI_*`。启动器扫描产物无 Key 后审计，并脱敏转发子进程输出。

## 日志

`InterpretationMetric` 只允许：`event`、`status`、`code`、`durationMs`、`modelId`、
`promptVersion`、`inputTokens`、`outputTokens`、`totalTokens`、`upstreamStatus`、
`upstreamReason`。后两项仅在 DeepSeek 上游失败时给出安全状态码/分类。不包含请求/响应
正文、问题、IP、密钥、完整上游错误或堆栈。日志 sink 抛错会被吞掉，不影响响应。

## 假供应商（仅本地/测试）

仅当 `APP_ENV === "test"` 且 `AI_PROVIDER === "fake"` 时可选；生产或其他环境选 fake
直接 `503 NOT_CONFIGURED`，绝不回退真实供应商。fake 不联网、不读取 `MODEL_API_KEY`
或 `AI_MODEL_ENDPOINT`，场景只来自 env（测试注入或本地预览脚本）。

## 本地预览与命令

```bash
npm run test:worker          # worker 单测/集成测试（Node 环境）
npm run type-check           # 含 tsc --noEmit -p tsconfig.worker.json
npm run lint
npm run build
npm run audit:artifacts      # 静态产物扫描，含 Worker 私有配置/系统提示词泄漏规则

npm run preview:assets       # build 后启动 disabled 模式：production + AI_ENABLED=false
npm run preview:ai           # build 后启动 test+fake 模式（仅本地，不联网/不用密钥）
npm run dev:ai:live          # 本人手动真实调试：先完成 .dev.vars.live.local，仅本机，可能计费
```

预览脚本 `scripts/preview-local.mjs` 只监听 `127.0.0.1:8787`（可用 `PREVIEW_PORT`），用
空的临时 `--env-file` 使 wrangler **不读取** `.dev.vars`，配置全部来自脚本白名单的
`--var`；子进程环境会移除 `MODEL_API_KEY` 与 Cloudflare 凭据。fake 模式可通过
`PREVIEW_AI_FAKE_SCENARIO`、`PREVIEW_AI_FAKE_RESPONSE_JSON`、`PREVIEW_AI_FAKE_DELAY_MS`、
`PREVIEW_AI_MODEL_ID` 控制假响应，仅供本地手工验证。`wrangler dev` 的本地限流 binding
（`ratelimits`）在单实例内有效；按当前 `wrangler.jsonc` 的 3 次 / 60 秒配置，同一 IP
第 4 次请求应为 `429 RATE_LIMITED`。

本地手动验证示例（先 `npm run preview:ai`）：

```bash
curl -i -X POST http://127.0.0.1:8787/api/v1/interpretations \
  -H "Origin: http://127.0.0.1:8787" -H "Content-Type: application/json" \
  --data-binary @valid-request.json
```

生产命令与回滚见[发布说明](../README.md#部署)。自动测试不使用真实模型；生产站为公开接口，不能用浏览器勾选代替服务端费用保护。
