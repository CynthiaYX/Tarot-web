import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import process from 'node:process'
import { auditWebArtifacts } from './audit-web-artifacts.mjs'
import { auditPublicSite } from './audit-public-site.mjs'

// 同一个开关控制页面披露和 Worker；默认构建、发布均为关闭版。
const [action, ...flags] = process.argv.slice(2)
const enabled = flags.length === 1 && flags[0] === '--ai-budget-confirmed'
if (!['dry', 'publish'].includes(action) || (flags.length && !enabled)) {
  throw new Error('Usage: npm run deploy[:dry] [-- --ai-budget-confirmed]')
}

function run(args, env) {
  const result = spawnSync(process.execPath, args, { stdio: 'inherit', env })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}

const { vars } = JSON.parse(
  readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8'),
)
const buildEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !/^(?:VITE_|CLOUDFLARE_|CF_|MODEL_|AI_|TURNSTILE_)/i.test(key),
))
run([process.env.npm_execpath, 'run', 'build'], {
  ...buildEnv,
  VITE_ANALYTICS_ENABLED: String(vars?.ANALYTICS_ENABLED === 'true'),
  VITE_FEEDBACK_ENABLED: String(vars?.FEEDBACK_ENABLED === 'true'),
  VITE_BASE_PATH: '/',
  VITE_AI_ENABLED: String(enabled),
  VITE_TURNSTILE_SITE_KEY: enabled ? '0x4AAAAAAG3OmIm2FgfgbFdf' : '',
  VITE_AI_PROVIDER_NAME: enabled ? 'DeepSeek 开放平台（杭州深度求索人工智能基础技术研究有限公司）' : '',
  VITE_AI_PROVIDER_RETENTION: enabled
    ? '本站通过 Cloudflare Worker 转交请求。DeepSeek 未公布固定的输入输出保存天数；除另有书面约定外，输入和输出经加密、去标识化后可能用于模型训练与改进。清除本局只删除浏览器中的记录。'
    : '',
})
const audit = await auditWebArtifacts()
if (!audit.ok) throw new Error(`静态产物审计失败：${audit.issues.map(i => i.rule).join(', ')}`)
process.stdout.write('Web artifact audit passed.\n')
const publicAudit = await auditPublicSite()
if (!publicAudit.ok) {
  throw new Error(`公开站点审计失败：${publicAudit.issues.map(i => i.rule).join(', ')}`)
}
process.stdout.write('Public site audit passed.\n')

const args = ['node_modules/wrangler/bin/wrangler.js', 'deploy', '--config', 'wrangler.jsonc',
  '--var', `AI_ENABLED:${enabled}`, '--var', `AI_PROVIDER_HARD_BUDGET_CONFIGURED:${enabled}`]
if (action === 'dry') args.push('--dry-run', '--outdir=.wrangler/dry-run')
else args.push('--message', enabled ? 'Public opt-in DeepSeek trial' : 'Rules only; AI disabled')
run(args, { ...process.env, WRANGLER_SEND_METRICS: 'false' })
