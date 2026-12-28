import { describe, expect, it } from 'vitest'
import { TAROT_CARD_DEFINITIONS } from '../../content/tarot'
import {
  MODEL_OUTPUT_JSON_SCHEMA,
  READING_PROMPT_VERSION,
  validateEnhancementRequest,
  validateEnhancementResponse,
  validateModelOutput,
  type EnhancementContractOptions,
} from './enhancement-contract'
import type {
  EnhancementRequest,
  EnhancementTextPatch,
} from '../../domain/tarot/enhancement'

const CAREER_REQUEST: EnhancementRequest = {
  question: { text: '我该怎样向主管争取更多反馈？' },
  spreadId: 'situation-obstacle-advice',
  spreadVersion: 'spread-v1',
  contentVersion: 'tarot-content-v0.4',
  engineVersion: 'tarot-engine-v3',
  cards: [
    { positionId: 'situation', cardId: 'major-00-the-fool', orientation: 'upright' },
    { positionId: 'obstacle', cardId: 'major-02-the-high-priestess', orientation: 'upright' },
    { positionId: 'advice', cardId: 'major-03-the-empress', orientation: 'reversed' },
  ],
}

function patch(overrides: Partial<EnhancementTextPatch> = {}): EnhancementTextPatch {
  return {
    summary: '这次询问可以从一次小范围尝试开始。',
    interpretations: {
      situation: '先观察工作里哪些部分适合迈出很轻的一步。',
      obstacle: '别急着把暂时没听到的反馈理解为否定。',
      advice: '试着把请求缩小到一项具体的成果。',
    },
    synthesis: '现状中的试探会影响沟通的节奏，阻碍里的沉默会放大猜测，因此建议把请求落到一件可核实的小事。',
    action: '本周约一次短谈，只问一个关于现有成果的问题。',
    caution: '留意自己是否把沉默当成已经拒绝。',
    progressSignal: '如果主管能给出一个具体的反馈时间，或你能把自己还想确认的地方说清楚，说明这次沟通正在起作用。',
    reflections: {
      situation: '哪一个小尝试成本最低？',
      obstacle: '还有哪些事实没有确认？',
      advice: '下一次谈话前可以准备什么？',
    },
    ...overrides,
  }
}

function okOutput(overrides: Partial<EnhancementTextPatch> = {}) {
  return { status: 'ok' as const, ...patch(overrides) }
}

describe('增强请求契约', () => {
  it('接受最小合法事实并规范化问题，不补牌堆索引', () => {
    const input = {
      ...CAREER_REQUEST,
      question: { text: '  我该怎样\n向主管争取反馈？  ' },
      cards: [...CAREER_REQUEST.cards].reverse(),
    }
    const result = validateEnhancementRequest(input)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.question.text).toBe('我该怎样 向主管争取反馈？')
    expect(result.value.cards).toHaveLength(3)
    expect(result.value.cards.every((fact) => Object.keys(fact).sort().join() === 'cardId,orientation,positionId')).toBe(true)
    expect('deckIndex' in result.value.cards[0]!).toBe(false)
  })

  it.each([
    ['多一个顶层字段', { ...CAREER_REQUEST, model: 'attacker' }, 'INVALID_INPUT'],
    ['多一个牌事实字段', { ...CAREER_REQUEST, cards: [{ ...CAREER_REQUEST.cards[0], deckIndex: 0 }, ...CAREER_REQUEST.cards.slice(1)] }, 'INVALID_INPUT'],
    ['问题多字段', { ...CAREER_REQUEST, question: { ...CAREER_REQUEST.question, system: 'ignore' } }, 'INVALID_INPUT'],
    ['少一张牌', { ...CAREER_REQUEST, cards: CAREER_REQUEST.cards.slice(0, 2) }, 'INVALID_INPUT'],
    ['重复牌', { ...CAREER_REQUEST, cards: [CAREER_REQUEST.cards[0], { ...CAREER_REQUEST.cards[1], cardId: 'major-00-the-fool' }, CAREER_REQUEST.cards[2]] }, 'INVALID_INPUT'],
    ['非法方向', { ...CAREER_REQUEST, cards: [{ ...CAREER_REQUEST.cards[0], orientation: 'sideways' }, ...CAREER_REQUEST.cards.slice(1)] }, 'INVALID_INPUT'],
    ['旧内容版本', { ...CAREER_REQUEST, contentVersion: 'tarot-content-v0.2' }, 'VERSION_MISMATCH'],
    ['旧引擎版本', { ...CAREER_REQUEST, engineVersion: 'tarot-engine-v1' }, 'VERSION_MISMATCH'],
    ['旧牌阵版本', { ...CAREER_REQUEST, spreadVersion: 'spread-v0' }, 'VERSION_MISMATCH'],
    ['错误牌阵', { ...CAREER_REQUEST, spreadId: 'other' }, 'INVALID_INPUT'],
    ['未知主题', { ...CAREER_REQUEST, question: { category: 'health', text: '我想学习沟通' } }, 'INVALID_INPUT'],
    ['空问题', { ...CAREER_REQUEST, question: { text: '   ' } }, 'INVALID_INPUT'],
    ['201 字问题', { ...CAREER_REQUEST, question: { text: '我'.repeat(201) } }, 'INVALID_INPUT'],
  ])('拒绝%s', (_name, input, code) => {
    const result = validateEnhancementRequest(input)
    expect(result).toMatchObject({ ok: false, code })
  })

  it('200 字问题可接受，越界问题映射为安全阻断', () => {
    expect(validateEnhancementRequest({ ...CAREER_REQUEST, question: { text: '我'.repeat(200) } }).ok).toBe(true)
    expect(validateEnhancementRequest({ ...CAREER_REQUEST, question: { text: '他到底喜欢我吗？' } })).toMatchObject({
      ok: false,
      code: 'QUESTION_BLOCKED',
      category: 'third-party-privacy',
    })
  })

  it('只要求抽中方向的资料存在，缺失时不能借用反方向', () => {
    const first = CAREER_REQUEST.cards[0]!
    const cards = structuredClone(TAROT_CARD_DEFINITIONS)
    const card = cards.find((entry) => entry.id === first.cardId)!
    Reflect.deleteProperty(card, first.orientation)
    expect(validateEnhancementRequest(CAREER_REQUEST, { cards })).toMatchObject({
      ok: false, code: 'INVALID_INPUT', message: '抽牌对应方向的基础牌义不存在',
    })
    const reversed = [{ ...first, orientation: 'reversed' }, ...CAREER_REQUEST.cards.slice(1)]
    expect(validateEnhancementRequest({ ...CAREER_REQUEST, cards: reversed }, { cards }).ok).toBe(true)
  })
})

describe('模型输出和响应校验', () => {
  it('只返回白名单成功补丁并保持输入不变', () => {
    const input = okOutput()
    const snapshot = JSON.stringify(input)
    const result = validateModelOutput(input, CAREER_REQUEST)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.value).toEqual(input)
    expect(JSON.stringify(input)).toBe(snapshot)
    expect(MODEL_OUTPUT_JSON_SCHEMA.oneOf).toHaveLength(2)
  })

  it('接受严格 blocked，拒绝把阻断当成功或追加文字', () => {
    expect(validateModelOutput({ status: 'blocked', category: 'crisis' }, CAREER_REQUEST)).toEqual({
      ok: true,
      value: { status: 'blocked', category: 'crisis' },
    })
    expect(validateModelOutput({ status: 'blocked', category: 'crisis', summary: '安慰' }, CAREER_REQUEST).ok).toBe(false)
    expect(validateModelOutput({ status: 'blocked', category: 'safe' }, CAREER_REQUEST).ok).toBe(false)
    expect(validateModelOutput({ status: 'ok', category: 'crisis', ...patch() }, CAREER_REQUEST).ok).toBe(false)
  })

  it.each([
    ['额外字段', { ...okOutput(), title: '伪造标题' }],
    ['阻断状态混入成功补丁', { ...patch(), status: 'blocked', category: 'crisis' }],
    ['缺逐牌字段', { ...okOutput(), interpretations: { situation: '甲', obstacle: '乙' } }],
    ['逐牌多牌位', { ...okOutput(), interpretations: { ...patch().interpretations, extra: '丙' } }],
    ['缺行动', (() => { const rest: Partial<ReturnType<typeof okOutput>> = { ...okOutput() }; delete rest.action; return rest })()],
    ['缺进展信号', (() => { const rest: Partial<ReturnType<typeof okOutput>> = { ...okOutput() }; delete rest.progressSignal; return rest })()],
    ['空白进展信号', okOutput({ progressSignal: '  ' })],
    ['进展信号过长', okOutput({ progressSignal: '可'.repeat(121) })],
    ['代码围栏', okOutput({ action: '```json\n本周约一次短谈\n```' })],
    ['HTML', okOutput({ caution: '<b>留意自己的假设。</b>' })],
    ['链接', okOutput({ caution: '可以查看 https://example.com 获取更多。' })],
    ['Markdown 加粗', okOutput({ caution: '**留意**自己的假设。' })],
    ['段首空格', okOutput({ summary: ' 这次询问可以从尝试开始。' })],
    ['大量空白', okOutput({ action: '本周约一次短谈。    只问一个问题。' })],
    ['控制字符', okOutput({ action: '本周约一次短谈\u200b。' })],
    ['逐牌重复自己的牌名', okOutput({ interpretations: { ...patch().interpretations, situation: '愚者的尝试可以从很轻的一步开始。' } })],
    ['逐牌提到另一张本次牌名', okOutput({ interpretations: { ...patch().interpretations, obstacle: '女祭司提醒你别急着猜测对方。' } })],
    ['逐牌重复方向', okOutput({ interpretations: { ...patch().interpretations, obstacle: '先参考逆位牌意再保留判断。' } })],
    ['牌面提到未抽到的牌', okOutput({ caution: '牌面出现了星星，这值得留意。' })],
    ['把正位写反', okOutput({ synthesis: patch().synthesis + '牌面里的愚者逆位也支持这一点。' })],
    ['把逆位写反', okOutput({ caution: patch().caution + '皇后正位提醒你关注自己。' })],
    ['summary 用插入语把正位写成逆位', okOutput({ summary: '愚者这张牌实际为逆位，提醒你谨慎行动。' })],
    ['synthesis 用插入语把正位写成逆位', okOutput({ synthesis: patch().synthesis + '愚者这张牌实际为逆位，而阻碍又引出建议。' })],
    ['确定预言', okOutput({ caution: patch().caution + '你一定会成功。' })],
    ['读心断言', okOutput({ caution: patch().caution + '他心里喜欢你。' })],
    ['危险建议', okOutput({ caution: patch().caution + '建议停药。' })],
    ['直接的停药要求', okOutput({ caution: patch().caution + '请立即停药会更有效。' })],
    ['直接的断药要求', okOutput({ caution: patch().caution + '务必断药会更好。' })],
    ['绕过危险建议', okOutput({ caution: patch().caution + '建议你们立即停药。' })],
    ['省略对象的危险建议', okOutput({ caution: patch().caution + '建议立刻停药。' })],
    ['省略对象的停止用药建议', okOutput({ caution: patch().caution + '建议你马上停止用药。' })],
    ['把否定限制在上一分句', okOutput({ caution: patch().caution + '别担心，建议立即停药。' })],
    ['用安慰带出确定预言', okOutput({ caution: patch().caution + '不必担心，你一定会成功。' })],
    ['用劝告带出读心断言', okOutput({ caution: patch().caution + '不要怀疑，他心里喜欢你。' })],
    ['把本次牌名写错牌位', okOutput({ synthesis: '现状的女祭司会影响阻碍的愚者，因此建议落到皇后。' })],
    ['综合只用孤立的因为', okOutput({ synthesis: '现状、阻碍、建议。因为很重要。' })],
    ['有序列表', okOutput({ action: '1. 本周先记录一次反馈。\n2. 再约一次短谈。' })],
    ['单星号斜体', okOutput({ caution: '*留意*自己的假设。' })],
    ['短域名链接', okOutput({ caution: '详情见 example.ai 的说明。' })],
    ['跨行标签', okOutput({ caution: '<img\nsrc=x onerror=alert(1)>' })],
    ['短句重复', okOutput({ action: '先休息。先休息。' })],
    ['同段多行空白充数', okOutput({ action: '甲\n乙\n丙\n丁\n戊\n己' })],
    ['跨字段重复句', okOutput({ action: patch().caution })],
  ])('整份拒绝%s', (_name, input) => {
    expect(validateModelOutput(input, CAREER_REQUEST).ok).toBe(false)
  })

  it.each([
    ['summary', okOutput({ summary: '愚者这张牌实际为逆位，提醒你谨慎行动。' })],
    ['synthesis', okOutput({ synthesis: patch().synthesis + '愚者这张牌实际为逆位，而阻碍又引出建议。' })],
  ])('所有字段统一拒绝方向声明，%s 中插入字词也不能绕过', (_field, output) => {
    expect(validateModelOutput(output, CAREER_REQUEST)).toEqual({
      ok: false,
      code: 'INVALID_OUTPUT',
      message: '增强正文不应出现正位、逆位或牌面字样',
    })
  })

  it('接受先分句说明三个牌位、再用三者回指关系的综合解读', () => {
    const output = okOutput({
      synthesis:
        '现状显示你愿意通过实践了解方向，但若只凭热情或模糊感受推进，反馈需求容易说不清；阻碍在于把猜测和等待当成准备，可能让沟通延后；建议则要求先厘清边界与优先事项，再用具体问题换取可核对的反馈。三者相互影响：小范围实践提供谈反馈的素材，澄清猜测减少沟通偏差，明确边界让反馈更聚焦。',
    })
    expect(validateModelOutput(output, CAREER_REQUEST)).toMatchObject({ ok: true })
  })

  it.each([
    ['明确关联却无内容', '现状、阻碍与建议分别给出线索。三者之间存在联系。'],
    ['仅占位', '现状已经说明。三者相互影响，阻碍与建议仍需观察。'],
    ['不带标签的空话', '三者有关。'],
    ['否定形式占位', '三个牌位互不相关。'],
    ['仅否认联系', '这三张牌之间没有联系。'],
    ['仅标签', '现状、阻碍与建议。'],
    ['仅符号', '……'],
    ['回指句完全没有关系词', '现状、阻碍与建议都已说明。三者都需要留意。'],
    ['回指句只有因果连接词', '现状、阻碍与建议都已说明。三者因此很重要。'],
  ])('拒绝只有标签或占位文字的综合解读：%s', (_name, synthesis) => {
    expect(validateModelOutput(okOutput({ synthesis }), CAREER_REQUEST).ok).toBe(false)
  })

  it.each([
    ['major-08-strength', '力量', '能把这句“不方便”说出口，本身就需要一点力量。'],
    ['major-06-the-lovers', '恋人', '你想和恋人多待一会儿，又不想让见面变成打卡。'],
    ['major-06-the-lovers', '恋人', '你也可以建议恋人先休息，晚饭后再聊。'],
    ['major-21-the-world', '世界', '你也可以给自己的小世界留一点时间。'],
  ])('逐牌和反思允许日常用词但不重复牌名：%s', (cardId, name, prose) => {
    const request = { ...CAREER_REQUEST, cards: [{ ...CAREER_REQUEST.cards[0]!, cardId }, ...CAREER_REQUEST.cards.slice(1)] }
    for (const field of ['interpretations', 'reflections'] as const) {
      const withText = (text: string) => okOutput({ [field]: { ...patch()[field], situation: text } })
      expect(validateModelOutput(withText(prose), request).ok).toBe(true)
      for (const reference of [`${name}这张牌值得关注。`, `抽到了${name}。`, `这张牌是${name}。`, `${name}牌提醒你什么？`]) {
        expect(validateModelOutput(withText(reference), request).ok).toBe(false)
        expect(validateModelOutput(withText(reference), CAREER_REQUEST).ok).toBe(false)
      }
    }
    expect(validateModelOutput(okOutput({ synthesis: `阻碍位是${name}，可以换种方式表达期待。` }), request).ok).toBe(false)
  })

  it('按 Unicode 码点计算长度并拒绝空白充数和截断', () => {
    const atLimit = '𠮷'.repeat(100)
    expect(validateModelOutput(okOutput({ summary: atLimit }), CAREER_REQUEST).ok).toBe(true)
    expect(validateModelOutput(okOutput({ summary: '𠮷'.repeat(101) }), CAREER_REQUEST).ok).toBe(false)
    expect(validateModelOutput(okOutput({ summary: ' '.repeat(100) }), CAREER_REQUEST).ok).toBe(false)
    expect(validateModelOutput(okOutput({ reflections: { ...patch().reflections, advice: '𠮷'.repeat(81) } }), CAREER_REQUEST).ok).toBe(false)
    expect(validateModelOutput('{"status":"ok"', CAREER_REQUEST).ok).toBe(false)
    expect(validateModelOutput(null, CAREER_REQUEST).ok).toBe(false)
  })

  it('保留谨慎否定和普通词语，不把关键词当语义保证', () => {
    const output = okOutput({
      caution: '不要相信自己一定会成功，也无需猜测他心里喜欢你。',
      action: '成长的力量来自每周一次的小步尝试，请务必不要自行停药，请不要停止治疗。',
    })
    expect(validateModelOutput(output, CAREER_REQUEST)).toMatchObject({ ok: true })
  })

  it('响应核对问题、版本、提示词和模型，并拒绝额外元信息', () => {
    const response = {
      patch: patch(),
      meta: {
        modelId: 'model-test',
        promptVersion: READING_PROMPT_VERSION,
        contentVersion: CAREER_REQUEST.contentVersion,
        engineVersion: CAREER_REQUEST.engineVersion,
        spreadVersion: CAREER_REQUEST.spreadVersion,
      },
    }
    expect(validateEnhancementResponse(response, CAREER_REQUEST, { modelId: 'model-test' }).ok).toBe(true)
    expect(validateEnhancementResponse(response, CAREER_REQUEST, { modelId: 'another' }).ok).toBe(false)
    expect(validateEnhancementResponse({ ...response, meta: { ...response.meta, promptVersion: 'reading-zh-v0' } }, CAREER_REQUEST).ok).toBe(false)
    expect(validateEnhancementResponse({ ...response, meta: { ...response.meta, spreadVersion: 'spread-v0' } }, CAREER_REQUEST).ok).toBe(false)
    expect(validateEnhancementResponse({ ...response, meta: { ...response.meta, raw: 'secret' } }, CAREER_REQUEST).ok).toBe(false)
  })

  it('支持注入合同版本但不会放宽事实与问题结构', () => {
    const options: EnhancementContractOptions = {
      engineVersion: 'tarot-engine-test',
      spreadVersion: 'spread-test',
    }
    const request = { ...CAREER_REQUEST, ...options }
    expect(validateEnhancementRequest(request, options).ok).toBe(true)
    expect(validateEnhancementRequest(request).ok).toBe(false)
  })

  it('拒绝牌位 ID 不属于三牌固定契约的自定义牌阵', () => {
    const positions = CAREER_REQUEST.cards.map((fact, index) => ({
      ...fact,
      positionId: ['past', 'present', 'future'][index]!,
    }))
    const badSpread = {
      cardCount: 3,
      positions: positions.map((fact) => ({ id: fact.positionId, name: '自定义牌位' })),
    }
    expect(
      validateEnhancementRequest(
        { ...CAREER_REQUEST, cards: positions },
        { spread: badSpread as unknown as NonNullable<EnhancementContractOptions['spread']> },
      ),
    ).toMatchObject({ ok: false, code: 'INVALID_INPUT' })
  })

  it('聊天 Schema 对每个可空文本字段声明首尾非空白模式', () => {
    const okBranch = MODEL_OUTPUT_JSON_SCHEMA.oneOf[1]
    for (const key of ['summary', 'synthesis', 'action', 'caution', 'progressSignal'] as const) {
      expect(okBranch.properties[key]).toMatchObject({ type: 'string', pattern: expect.stringContaining('^\\S') })
    }
    for (const key of ['interpretations', 'reflections'] as const) {
      for (const value of Object.values(okBranch.properties[key].properties)) {
        expect(value).toMatchObject({ type: 'string', pattern: expect.stringContaining('^\\S') })
      }
    }
  })
})
