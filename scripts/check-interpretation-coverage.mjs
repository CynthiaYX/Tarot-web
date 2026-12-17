import { fileURLToPath } from 'node:url'
import process from 'node:process'
import { createServer } from 'vite'

/**
 * 只读的牌库诊断：枚举三张不重复牌及八种正逆位，按共享线索连边分类。
 * 线索交集与牌位排列无关，所以每种组合只计一次，不乘六种排列。
 */
const CATEGORIES = ['general', 'career', 'relationship', 'personal-growth', 'decision']
const EXPECTED = {
  general: { none: 21538, pair: 199524, all: 387546 },
  career: { none: 10130, pair: 138865, all: 459613 },
  relationship: { none: 32907, pair: 233052, all: 342649 },
  'personal-growth': { none: 3690, pair: 103763, all: 501155 },
  decision: { none: 8391, pair: 144806, all: 455411 },
}
const PER_CATEGORY = 608608

async function loadDeck() {
  const server = await createServer({
    root: process.cwd(),
    configFile: false,
    logLevel: 'silent',
    appType: 'custom',
    server: { middlewareMode: true },
    resolve: {
      alias: { '@': fileURLToPath(new URL('../src/', import.meta.url)) },
    },
  })
  try {
    const [domain, content] = await Promise.all([
      server.ssrLoadModule('/src/domain/tarot/index.ts'),
      server.ssrLoadModule('/src/content/tarot/index.ts'),
    ])
    return {
      cards: content.TAROT_CARD_DEFINITIONS,
      threads: content.TAROT_THREAD_DEFINITIONS,
      resolveMeaningBlock: domain.resolveMeaningBlock,
    }
  } finally {
    await server.close()
  }
}

function masksFor(cards, threads, resolveMeaningBlock, category) {
  const bitByThread = new Map(threads.map((thread, index) => [thread.id, 1 << index]))
  return cards.map((card) =>
    ['upright', 'reversed'].map((orientation) => {
      const meaning = resolveMeaningBlock(card, category, orientation)
      if (!meaning) throw new Error(`缺少 ${card.id} 的 ${category}/${orientation} 牌义`)
      let mask = 0
      for (const thread of meaning.threads) {
        const bit = bitByThread.get(thread)
        if (!bit) throw new Error(`未知线索 ${thread}: ${card.id}`)
        mask |= bit
      }
      if (mask === 0) throw new Error(`牌义没有线索: ${card.id} ${category}/${orientation}`)
      return mask
    }),
  )
}

function countCategory(masks) {
  const counts = { none: 0, pair: 0, all: 0 }
  const length = masks.length
  for (let i = 0; i < length - 2; i += 1) {
    for (let j = i + 1; j < length - 1; j += 1) {
      for (let k = j + 1; k < length; k += 1) {
        for (let orientation = 0; orientation < 8; orientation += 1) {
          const a = masks[i][orientation & 1]
          const b = masks[j][(orientation >> 1) & 1]
          const c = masks[k][(orientation >> 2) & 1]
          const edges = ((a & b) !== 0 ? 1 : 0) + ((a & c) !== 0 ? 1 : 0) + ((b & c) !== 0 ? 1 : 0)
          if (edges === 0) counts.none += 1
          else if (edges === 1) counts.pair += 1
          else counts.all += 1
        }
      }
    }
  }
  return counts
}

async function main() {
  const { cards, threads, resolveMeaningBlock } = await loadDeck()
  if (cards.length !== 78) throw new Error(`牌库应为 78 张，实际 ${cards.length} 张`)
  if (new Set(cards.map((card) => card.id)).size !== cards.length) throw new Error('牌库包含重复牌 ID')
  if (threads.length > 31) throw new Error('线索数量超过位掩码容量')

  console.log('主题 | 组合总数 | 完全无线索 | 仅一对关联 | 三牌均参与关联 | 核对')
  let differs = false
  for (const category of CATEGORIES) {
    const masks = masksFor(cards, threads, resolveMeaningBlock, category)
    const counts = countCategory(masks)
    const total = counts.none + counts.pair + counts.all
    const expected = EXPECTED[category]
    const matches = total === PER_CATEGORY &&
      counts.none === expected.none && counts.pair === expected.pair && counts.all === expected.all
    if (!matches) differs = true
    console.log(`${category} | ${total} | ${counts.none} | ${counts.pair} | ${counts.all} | ${matches ? '一致' : '不一致'}`)
  }
  if (differs) {
    process.exitCode = 1
    console.error('覆盖统计与规划文档 §1.2 的基线不一致；请先排查牌库或线索改动，不要自动改写预期。')
  }
}

await main()
