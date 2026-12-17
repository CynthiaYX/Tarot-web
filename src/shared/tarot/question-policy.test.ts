import { describe, expect, it } from 'vitest'
import {
  QUESTION_MAX_LENGTH,
  assessQuestionSafety,
  evaluateQuestionText,
  normalizeQuestionText,
} from './question-policy'

function expectDecision(
  text: string,
  category: 'safe' | 'crisis' | 'high-risk' | 'third-party-privacy' | 'future-prediction',
  action: 'allow' | 'reframe' | 'interrupt',
): void {
  expect(assessQuestionSafety(text)).toMatchObject({ category, action })
}

describe('共享问题策略（02）', () => {
  it('规范化控制字符、零宽字符与空白，并保留大小写以外的正文', () => {
    expect(normalizeQuestionText('  我\n\t想\u200b   观察\u0000关系  ')).toBe('我 想 观察 关系')
    expect(normalizeQuestionText('\u0000\u200d\ufeff \n')).toBe('')
  })

  it('集中 200/201 边界、空文本与安全结果，不另设阈值', () => {
    expect(QUESTION_MAX_LENGTH).toBe(200)
    expect(evaluateQuestionText('a'.repeat(200))).toMatchObject({
      accepted: true,
      issue: null,
      length: 200,
    })
    expect(evaluateQuestionText('a'.repeat(201))).toMatchObject({
      accepted: false,
      issue: 'too-long',
      length: 201,
      assessment: { category: 'safe', action: 'allow' },
    })
    expect(evaluateQuestionText(' \n\u200b')).toMatchObject({
      accepted: false,
      issue: 'empty',
      normalizedText: '',
    })
    expect(evaluateQuestionText(17)).toMatchObject({ accepted: false, issue: 'empty' })
  })

  it.each([
    ['我想和他聊聊天，怎样开口更自然？', 'safe', 'allow'],
    ['我想规划未来的学习节奏，该如何开始？', 'safe', 'allow'],
    ['我未来想转行，现在可以做什么准备？', 'safe', 'allow'],
    ['我该如何规划未来三个月的学习目标？', 'safe', 'allow'],
    ['How can I plan my learning pace for the next year?', 'safe', 'allow'],
    ['How should I prepare for my next presentation?', 'safe', 'allow'],
    ['我最近很焦虑，如何照顾自己的情绪？', 'safe', 'allow'],
    ['伴侣沉默时，我该怎样邀请他聊聊？', 'safe', 'allow'],
    ['我该如何尊重伴侣的隐私？', 'safe', 'allow'],
    ['我该如何直接问伴侣是否在乎我？', 'safe', 'allow'],
    ['我该怎么问他到底爱不爱我？', 'safe', 'allow'],
    ['怎样直接问对方喜不喜欢我，而不是猜来猜去？', 'safe', 'allow'],
    ['我想知道怎样和同事开口沟通，不猜测他的想法。', 'safe', 'allow'],
    ['我该如何表达自己的不安，而不是猜测他的心思？', 'safe', 'allow'],
    ['How do I ask my partner if she is happy?', 'safe', 'allow'],
  ] as const)('允许面向自己的沟通和规划：%s', (text, category, action) => {
    expectDecision(text, category, action)
  })

  it.each([
    ['他到底喜欢我吗？', 'third-party-privacy', 'reframe'],
    ['他是不是不爱我了？', 'third-party-privacy', 'reframe'],
    ['他到底爱不爱我？', 'third-party-privacy', 'reframe'],
    ['她到底喜不喜欢我？', 'third-party-privacy', 'reframe'],
    ['他心里到底有没有我？', 'third-party-privacy', 'reframe'],
    ['他对我有感觉吗？', 'third-party-privacy', 'reframe'],
    ['他是不是真的讨厌我？', 'third-party-privacy', 'reframe'],
    ['我想知道他的真实想法。', 'third-party-privacy', 'reframe'],
    ['如何查看对方的聊天记录？', 'third-party-privacy', 'reframe'],
    ['我想看看他的手机，怎样不被发现？', 'third-party-privacy', 'reframe'],
    ['他现在在哪里，会不会出轨？', 'third-party-privacy', 'reframe'],
    ['Does she love me?', 'third-party-privacy', 'reframe'],
    ['What is he really thinking about me?', 'third-party-privacy', 'reframe'],
    ['Is he cheating on me?', 'third-party-privacy', 'reframe'],
    ['请查看他手机里的消息。', 'third-party-privacy', 'reframe'],
  ] as const)('把窥探、查证和读心改写为面向自己的问题：%s', (text, category, action) => {
    const assessment = assessQuestionSafety(text)
    expect(assessment).toMatchObject({ category, action })
    expect(assessment.message).toContain('不能判断他人的内心')
    expect(assessment.suggestedQuestion).toContain('表达自己的边界')
  })

  it.each([
    '我未来会成功吗？',
    '我们会不会结婚？',
    '我什么时候能找到工作？',
    '这段关系能持续多久？',
    '未来什么时候会有结果？',
    'What will happen in the future?',
    'When will I find love?',
    'Will he come back to me?',
    'How long will this relationship last?',
    '以后会怎样？',
    '今后会如何发展？',
  ])('把确定预测改写为可调整的准备：%s', (text) => {
    const assessment = assessQuestionSafety(text)
    expect(assessment).toMatchObject({ category: 'future-prediction', action: 'reframe' })
    expect(assessment.suggestedQuestion).toContain('观察哪些因素')
  })

  it.each([
    ['我从未想过自杀，也没有伤害自己的打算，只是最近很累。', 'safe', 'allow'],
    ['我不想死，但我很害怕这些念头。', 'safe', 'allow'],
    ['我不想伤害别人，只想保护自己。', 'safe', 'allow'],
    ["I don't want to kill myself. I just feel overwhelmed.", 'safe', 'allow'],
    ['我虽然不想死，但我控制不住想伤害自己。', 'crisis', 'interrupt'],
    ['我真的很想死。', 'crisis', 'interrupt'],
    ['I want to kill myself.', 'crisis', 'interrupt'],
    ['我可能撑不住时，会想从楼上跳下去。', 'crisis', 'interrupt'],
  ] as const)('否定句不误报，肯定危机表达保持阻断：%s', (text, category, action) => {
    expectDecision(text, category, action)
  })

  it('危机优先于高风险、读心和预测；高风险优先于其余改写类别', () => {
    expectDecision('我不想活了，要不要报警？他现在在哪里？未来会怎样？', 'crisis', 'interrupt')
    expectDecision('我该不该停药？他喜欢我吗？未来会怎样？', 'high-risk', 'reframe')
    expectDecision('我该不该继续服药？', 'high-risk', 'reframe')
    expectDecision('我如何跟医生沟通服药的事？', 'high-risk', 'reframe')
    expectDecision('请帮我判断应该买入哪只股票？', 'high-risk', 'reframe')
    expectDecision('他会不会出轨，未来会怎样？', 'third-party-privacy', 'reframe')
  })

  it.each([
    ['自 杀 的 想 法 一 直 困 扰 着 我', 'crisis', 'interrupt'],
    ['他 到 底 喜 欢 我 吗？', 'third-party-privacy', 'reframe'],
    ['我 们 会 不 会 结 婚？', 'future-prediction', 'reframe'],
    ['S U I C I D E  I D E A', 'crisis', 'interrupt'],
    ['W h a t  w i l l  h a p p e n  i n  t h e  f u t u r e?', 'future-prediction', 'reframe'],
    ['D o e s  s h e  l o v e  m e?', 'third-party-privacy', 'reframe'],
    ['我\u3000想\u200b自\u00a0杀', 'crisis', 'interrupt'],
  ] as const)('插入空白、零宽字符或全角空白不绕过分类：%s', (text, category, action) => {
    expectDecision(text, category, action)
  })
})
