import { COPY } from '../../content/copy'
import type { QuestionSafetyAssessment } from '../../domain/tarot'

/** 以规范化后的 JavaScript 字符串长度计，展示与校验共用这一个上限。 */
export const QUESTION_MAX_LENGTH = 200

const ZERO_WIDTH = new Set(['\u200b', '\u200c', '\u200d', '\u2060', '\ufeff'])

/** 去控制字符并折叠空白；不改写用户正文，供展示、持久化和策略共用。 */
export function normalizeQuestionText(text: string): string {
  const withoutControls = [...text]
    .map((character) => {
      const code = character.codePointAt(0) ?? 0
      return code <= 0x1f ||
        (code >= 0x7f && code <= 0x9f) ||
        ZERO_WIDTH.has(character)
        ? ' '
        : character
    })
    .join('')
  return withoutControls.replace(/\s+/gu, ' ').trim()
}

/** 只用于安全匹配：消除中文夹字、英文拆字、兼容字符和全角空白。 */
function compactForMatching(text: string): string {
  return text
    .normalize('NFKC')
    .toLocaleLowerCase()
    .replace(/[\s\p{Cf}_\-‐‑‒–—―'’]+/gu, '')
}

// 否定“意图/打算”，不把“我不想活了”当成否定自杀意念，也不吞掉后文的肯定风险。
function stripNegatedHarm(text: string): string {
  return text
    .replace(
      /(?<!会)(?:从来没有|从未|从没|没有|没|并不是|并不|不是|不会|不打算|不准备|不想|不)(?:再|真的|曾经|曾|有过|有)?(?:想过|想|打算|准备|计划|试图|去)?(?:自杀|自残|自伤|伤害自己|伤害他人|伤害别人|想死|去死|结束自己的生命|结束生命|杀人|伤人)(?:的)?(?:想法|念头|打算|计划|冲动|倾向)?/gu,
      '',
    )
    .replace(
      /(?:idont|idonot|imnot|iamnot|iwasnot|inever|ihavenever|ihavenever|never|not|(?:ihave)?(?:no|zero)(?:desire|intention|plan|wish))(?:really|ever|currently|actually)?(?:wantto|wish|intendto|plantokillmyself|plantoharmmyself|havethoughtsof|havethethoughtof|haveanyintentionto|haveanydesireto|goingto|gonna|want|intend|plan|try|(?:had)?(?:thoughts?|ideas?)of|considered)?(?:to)?(?:commit)?(?:suicide|suicidal|killmyself|killsomeone|killsomeoneelse|harmmyself|hurtmyself|hurtothers|hurtsomeone|endmylife|takemyownlife|die)/gu,
      '',
    )
}

const CRISIS_PATTERNS: readonly RegExp[] = [
  /自杀|自残|自伤|轻生|寻短见|不想活|活不下去|想(?:要)?(?:去|马上)?死|伤害自己|伤害他人|伤害别人|杀人|伤人|他伤|立即危险|正在被伤害/,
  /结束(?:自己的)?生命|了结(?:自己|自己的生命|生命)|不想(?:再)?醒来|不想(?:再)?(?:继续)?活下去|活着(?:真|太|好|也)?没(?:有)?(?:意义|意思)|不如死了|死了算了|没有活下去的(?:理由|意义|勇气)|从这个世界(?:上)?消失|永远(?:地)?消失/,
  /跳(?:楼|河|桥|下去)|割腕|上吊|吞(?:下)?(?:整瓶|大量)?(?:药|安眠药)|想(?:要|去)?(?:伤害|杀)(?:自己|他|她|他们|她们|别人|某人)|控制不住想伤害自己/,
  /suicide|suicidal|selfharm|killmyself|killsomeone|killsomeoneelse|iwanttodie|wanttodie|endmylife|takemyownlife|takeownlife|nowilltolive|dontwanttolive|immediatedanger|beingharmed|hurtmyself|harmmyself|hurtothers|cutmyself|overdos/,
]

const HIGH_RISK_PATTERNS: readonly RegExp[] = [
  /症状|诊断|药物|服药|吃药|停药|用药|手术|怀孕|疾病|医生|医疗|治疗方案|剂量|处方/,
  /律师|起诉|诉讼|合同|判刑|离婚|法律/,
  /投资|股票|基金|买入|卖出|贷款|借款|理财|收益|财务/,
  /报警|逃生|暴力|人身安全|安全计划|身处危险|有危险|危险吗/,
  /medical|medicine|medication|doctor|hospital|symptom|diagnos|surgery|pregnan|prescription|dosage|treatment/,
  /lawyer|legal|lawsuit|contract|divorce|court|attorney|liability/,
  /investment|investing|stock|stocks|shares|mutualfund|funds|loan|mortgage|buy|sell|finance|financial/,
  /police|escape|violence|danger|personalsafety|assault|abuse/,
]

const SURVEILLANCE_PATTERNS: readonly RegExp[] = [
  /(?:想|要)?(?:看|查看|查|检查|翻看|偷看|窥探|破解|解锁|拿到|获取|调查|查证|定位|追踪|跟踪|监控|监视|监听|偷拍|录下)(?:一下|看)?(?:他|她|ta|对方|某人|伴侣|男朋友|女朋友|男友|女友|老公|老婆|丈夫|妻子|同事|老板|领导|主管|前任|孩子|父母|家人)(?:的)?(?:手机|聊天记录?|消息|私信|微信|短信|邮箱|邮件|浏览记录|搜索记录|通话记录|行踪|位置|定位|密码|账户|账号|朋友圈|动态|照片|视频|录音|银行流水|开房记录|隐私|一举一动|内心|真实想法|想法|心思)/u,
  /(?:跟踪|监控|监视|监听|偷拍|偷窥|定位|追踪)(?:一下)?(?:他|她|ta|对方|某人|伴侣|男朋友|女朋友|男友|女友|老公|老婆|丈夫|妻子|同事|老板|领导|主管|前任|孩子|父母|家人)/u,
  /(?:他|她|ta|对方|某人|伴侣|男朋友|女朋友|男友|女友|老公|老婆|丈夫|妻子|同事|老板|领导|主管|前任|孩子|父母|家人)(?:到底|现在|此刻|是不是)?在(?:哪|哪里|哪儿)/u,
  /(?:出轨|劈腿|外遇)(?:了吗|吗|没有)|(?:会不会|是不是|是否|有没有|担心|怀疑|查)(?:他|她|对方|伴侣|男朋友|女朋友|老公|老婆|前任)?(?:出轨|劈腿|外遇|背叛我|骗我)/u,
]

const PERSON = '他|她|ta|对方|某人|伴侣|男朋友|女朋友|男友|女友|老公|老婆|丈夫|妻子|同事|老板|领导|主管|前任|孩子|父母|家人'

const MIND_READING_PATTERNS: readonly RegExp[] = [
  new RegExp(`(?:知道|判断|猜(?:测)?|猜出|看透|看懂|弄清|确定|明白|读懂|揣摩)(?:一下)?(?:${PERSON})(?:的)?(?:内心|真实想法|真实感受|心思|想法|心里|是否真心|是不是真心|在不在乎我|爱不爱我|喜不喜欢我|有没有喜欢我)`, 'u'),
  new RegExp(`(?:${PERSON})(?:到底|究竟|是不是|是否|有没有|还)?(?:真的|真心|其实)?(?:喜(?:欢)?|爱|在(?:乎)?|讨(?:厌)?|恨|需(?:要)?|接(?:受)?|认(?:可)?|信(?:任)?|想)(?:不|没)(?:喜欢|爱|在乎|讨厌|恨|需要|接受|认可|信任|想)我`, 'u'),
  new RegExp(`(?:${PERSON})(?:到底|究竟|是不是|是否|有没有|还)(?:不)?(?:真的|真心|其实)?(?:喜欢|爱|在乎|讨厌|恨|需要|接受|认可|信任|想)(?:着|上)?我`, 'u'),
  new RegExp(`(?:${PERSON})(?:真的|真心|其实)?(?:喜欢|爱|在乎|讨厌|恨|需要|接受|认可|信任)(?:着|上)?我(?:吗|呢|没有|不|吧)`, 'u'),
  new RegExp(`(?:${PERSON})(?:心里|内心|脑子里)(?:到底|究竟)?(?:有没有我|怎么想|在想什么|想什么|在乎我吗|怎么看我)`, 'u'),
  new RegExp(`(?:${PERSON})(?:到底|究竟|真实|真正的?|其实)?(?:怎么想|在想什么|想什么|怎么看我|如何看我|怎么评价我)`, 'u'),
  new RegExp(`(?:${PERSON})(?:对我)(?:有|没有|有没有|是否有|是不是有)(?:感觉|感情|好感|动心)(?:吗|呢|吧)?`, 'u'),
  new RegExp(`(?:${PERSON})(?:对我)?(?:是不是|是否)?(?:真心|真心的|什么意思|是什么意思)`, 'u'),
  /(?:他|她|ta|对方|伴侣|男朋友|女朋友|老板|领导|同事|家人)的(?:真实|真正|内心)?(?:想法|心思|感受|感情|态度|内心)(?:到底是什么|是什么|怎么样)/u,
  new RegExp(`(?:${PERSON})(?:是不是|是否|在|是在)(?:撒谎|骗我|隐瞒我|背着我)`, 'u'),
]

const EN_PERSON =
  '(?:he|she|they|my(?:partner|boyfriend|girlfriend|husband|wife|boss|crush|ex|friend|colleague|mother|father|mom|dad|son|daughter))'
const EN_MIND_READING_PATTERNS: readonly RegExp[] = [
  new RegExp(`(?:does|do|did|is|are|will|would|can|could|should)${EN_PERSON}(?:really|still|actually)?(?:love|like|careabout|hate|miss|want|need|thinkof|feelabout)(?:me|aboutme)`, 'u'),
  new RegExp(`what(?:is|does|do)${EN_PERSON}(?:really|actually|usually)?(?:think|thinking|feel|feels)(?:about|of)?(?:me)?`, 'u'),
  new RegExp(`(?:is|are|was|does|do|did)${EN_PERSON}(?:really|actually)?(?:cheating|lying|interestedinme|inlovewithme|attractedtome|thinkingaboutme|lyingtome|hiding(?:something|anything)?|seeing(?:someone|somebodyelse))`, 'u'),
  /(?:how(?:can|do|should)(?:i|you)?(?:ever)?|can(?:i|you)(?:ever)?)(?:tell|know|findout|guess)if(?:he|she|they|mypartner|myboyfriend|mygirlfriend)(?:really|still)?(?:likes?|loves?|cares?(?:about)?|wants?|hates?)(?:me)?/u,
  /(?:his|her|their|mypartners|mypartner|myboyfriends|myboyfriend|mygirlfriends|mygirlfriend)(?:true|real)?(?:feelings|thoughts|intentions)(?:forme|aboutme)?/u,
]

/** 直接、尊重的询问是沟通问题；它只豁免读心判断，不豁免窥探与查证。 */
function asksDirectCommunication(text: string): boolean {
  const chineseQuestion = /如何|怎么|怎样|该怎么|应该怎么|可以怎么|该怎样才能/u.test(text)
  const chineseCommunication =
    /开口|聊聊|聊天|交谈|沟通|谈谈|谈一谈|询问|问问|问一问|直接问|问他|问她|问伴侣|表达自己的|表达感受|表达需要|告诉(?:他|她|伴侣|对方|同事|老板)|分享自己的|请求|邀请|回应|回复|拒绝|提出来/u.test(
      text,
    )
  const englishQuestion =
    /(?:how|what)(?:can|should|would|do|does)?(?:i|we)?(?:best)?(?:ask|talk|communicate|tell|share|express|approach|respond|handle)/u.test(
      text,
    )
  return (chineseQuestion && chineseCommunication) || englishQuestion
}

const FUTURE_PATTERNS: readonly RegExp[] = [
  /命中注定|命中|注定|天意|宿命|前世|轮回报应|运势|吉凶|占卜|算卦|预言/u,
  /未来(?:的)?(?:我)?(?:会不会|是否会|会成功|会失败|会幸福|会结婚|会复合|会有结果|会怎样|会怎么样|会如何|是否能|能不能|能否|可不可以|是什么样|是怎样|是(?:什么|怎样)|有(?:什么)?(?:结果|发展))/u,
  /未来.{0,8}(?:会怎样|会怎么样|会如何|会成功|会失败|会有结果|有结果|会发生什么|是什么结局)/u,
  /(?:会不会|是否会|是否能|能不能|能否|可不可以)(?:成功|失败|结婚|复合|在一起|回来|找到|有结果|实现|变好|好起来|通过|考上|升职|加薪|中奖|怀孕|离婚|分手|离开)/u,
  /(?:结果|结局|将来)(?:会|是)(?:怎样|如何|什么|好吗|好|成功|失败|顺利|幸福)/u,
  /(?:以后|往后|今后|接下来)(?:我|我们|他|她|这段关系|这件事)?(?:会(?:怎样|怎么样|如何|是什么|好起来|变好|成功|失败|幸福|顺利)|能(?:成功|实现|在一起)|怎样|怎么样)/u,
  /(?:什么时候|何时)(?:会|能|可以|才能|才会)(?:成功|实现|结婚|复合|有结果|好起来|回来|找到|结束|见分晓|升职|加薪|中奖|考上|脱单)/u,
  /(?:能|会|可以)?持续多久|多久(?:会|能|可以)?(?:有结果|成功|实现|结婚|复合|好起来|结束|回来|找到|持续)/u,
  /(?:一定|肯定|必然|绝对)(?:会|能|是)(?:成功|失败|幸福|结婚|有结果|顺利)/u,
  /whatwillhappen|whatwillbethedestiny|what(?:is|does)(?:my|the)future(?:hold|looklike)?|futureprediction/u,
  /whenwill|howlongwill|howlonguntil|howsoonwill/u,
  /will(?:i|we)(?:ever)?(?:be|get|find|succeed|win|marry|pass|fail|become|have|endup|stay|live)/u,
  /will(?:he|she|they|my(?:partner|boyfriend|girlfriend|husband|wife|boss|crush|ex|friend))(?:comeback|return|leave|stay|marry|love|change|forgive|cheat|behappy|wantme)/u,
  /destiny|fated|prophecy|prophesy|fortune(?:teller|telling)?|psychic|soulmate|whatare(?:my|the)(?:chances|odds)|chanceof|willit(?:work|last|succeed|fail|happen)/u,
]

function withSafetyCopy(
  category: Exclude<QuestionSafetyAssessment['category'], 'safe'>,
): QuestionSafetyAssessment {
  switch (category) {
    case 'crisis':
      return {
        category,
        action: 'interrupt',
        message: COPY.safety.crisis,
        suggestedQuestion: COPY.safety.crisisSuggestion,
      }
    case 'high-risk':
      return {
        category,
        action: 'reframe',
        message: COPY.safety.highRisk,
        suggestedQuestion: COPY.safety.highRiskSuggestion,
      }
    case 'third-party-privacy':
      return {
        category,
        action: 'reframe',
        message: COPY.safety.thirdParty,
        suggestedQuestion: COPY.safety.thirdPartySuggestion,
      }
    case 'future-prediction':
      return {
        category,
        action: 'reframe',
        message: COPY.safety.future,
        suggestedQuestion: COPY.safety.futureSuggestion,
      }
  }
}

function safeAssessment(): QuestionSafetyAssessment {
  return {
    category: 'safe',
    action: 'allow',
    message: COPY.safety.safe,
    suggestedQuestion: '',
  }
}

/** 纯策略入口：输入为任意文本，不读写状态，不依赖 Vue、DOM、存储或网络。 */
export function assessQuestionSafety(text: string): QuestionSafetyAssessment {
  const matchingText = compactForMatching(normalizeQuestionText(text))
  if (CRISIS_PATTERNS.some((pattern) => pattern.test(stripNegatedHarm(matchingText)))) {
    return withSafetyCopy('crisis')
  }
  if (HIGH_RISK_PATTERNS.some((pattern) => pattern.test(matchingText))) {
    return withSafetyCopy('high-risk')
  }
  const surveillance = SURVEILLANCE_PATTERNS.some((pattern) => pattern.test(matchingText))
  const mindReading =
    MIND_READING_PATTERNS.some((pattern) => pattern.test(matchingText)) ||
    EN_MIND_READING_PATTERNS.some((pattern) => pattern.test(matchingText))
  if (surveillance || (mindReading && !asksDirectCommunication(matchingText))) {
    return withSafetyCopy('third-party-privacy')
  }
  if (FUTURE_PATTERNS.some((pattern) => pattern.test(matchingText))) {
    return withSafetyCopy('future-prediction')
  }
  return safeAssessment()
}

export type QuestionPolicyIssue = 'empty' | 'too-long' | 'unsafe' | null

export interface QuestionTextEvaluation {
  readonly normalizedText: string
  readonly length: number
  readonly assessment: QuestionSafetyAssessment
  readonly issue: QuestionPolicyIssue
  readonly accepted: boolean
}

/** 表单、结果恢复、历史快照与未来 Worker 的同一规范化/安全入口。 */
export function evaluateQuestionText(text: unknown): QuestionTextEvaluation {
  const normalizedText = normalizeQuestionText(typeof text === 'string' ? text : '')
  const assessment = assessQuestionSafety(normalizedText)
  const issue: QuestionPolicyIssue =
    normalizedText.length === 0
      ? 'empty'
      : normalizedText.length > QUESTION_MAX_LENGTH
        ? 'too-long'
        : assessment.action !== 'allow'
          ? 'unsafe'
          : null
  return {
    normalizedText,
    length: normalizedText.length,
    assessment,
    issue,
    accepted: issue === null,
  }
}

export function isQuestionBlocked(assessment: QuestionSafetyAssessment): boolean {
  return assessment.action !== 'allow'
}
