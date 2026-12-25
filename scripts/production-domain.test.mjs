import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'

describe('生产域名配置', () => {
  it('Worker 的 Turnstile 预期主机名与线上验收入口一致', async () => {
    const [wranglerText, checkText] = await Promise.all([
      readFile('wrangler.jsonc', 'utf8'),
      readFile('scripts/check-deployment.mjs', 'utf8'),
    ])
    const config = JSON.parse(wranglerText)
    const origin = checkText.match(/const origin = '([^']+)'/)?.[1]
    expect(origin).toBe('https://pi-tarot.link')
    expect(config.vars.TURNSTILE_EXPECTED_HOSTNAME).toBe(new URL(origin).hostname)
  })
})
