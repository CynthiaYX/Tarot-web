import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'

it('生产 Worker 每天北京时间 00:15 仅调度一次清理，并绑定正确的产品库', async () => {
  const config = JSON.parse(await readFile('wrangler.jsonc', 'utf8'))
  expect(config.name).toBe('tarot-web')
  expect(config.triggers?.crons).toEqual(['15 16 * * *'])
  const databases = config.d1_databases.filter(db => db.binding === 'PRODUCT_DB')
  expect(databases).toHaveLength(1)
  expect(databases[0]).toMatchObject({
    database_name: 'tarot-web-product',
    database_id: '93bf2418-2e9c-4bba-892c-590a3561a153',
  })
})
