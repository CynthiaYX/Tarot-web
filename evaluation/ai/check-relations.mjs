import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

// 只重算覆盖关系；不反向填写安全策略、意图或人工评分，也不改写固定集。
const root = fileURLToPath(new URL('../../', import.meta.url))
const folder = resolve(root, 'evaluation/ai')
const dataset = JSON.parse(readFileSync(resolve(folder, 'cases-v2.json'), 'utf8'))
const labels = JSON.parse(readFileSync(resolve(folder, 'cases-v2.labels.json'), 'utf8'))
const server = await createServer({
  root, configFile: false, server: { middlewareMode: true }, appType: 'custom',
  resolve: { alias: { '@': resolve(root, 'src') } },
})
try {
  const { computeThreadRelation, validateDataset } = await server.ssrLoadModule('/evaluation/ai/lib/dataset.ts')
  let changed = 0
  for (const { id, request } of dataset.samples) {
    const label = labels.labels[id]
    if (label.kind !== 'normal') continue
    const relation = computeThreadRelation(request.cards)
    if (relation === 'other') throw new Error(`${id}: 无法核对三张牌的语义线索`)
    if (label.coverage.relation === relation) continue
    console.log(`${id}: ${label.coverage.relation} → ${relation}`)
    label.coverage.relation = relation
    changed++
  }
  const validation = validateDataset(dataset, labels)
  if (!validation.ok) throw new Error(validation.errors.join('\n'))
  console.log({ changed, relation: validation.summary.coverage.relation })
  if (process.argv.includes('--candidate')) {
    mkdirSync(resolve(folder, '.local'), { recursive: true })
    writeFileSync(resolve(folder, '.local/cases-v2.labels.candidate.json'), `${JSON.stringify(labels, null, 2)}\n`)
  }
  if (changed) process.exitCode = 1
} finally {
  await server.close()
}
