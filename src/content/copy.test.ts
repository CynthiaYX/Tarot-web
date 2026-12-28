import { describe, expect, it } from 'vitest'
import { COPY, TAROT_DISCLAIMER } from './copy'
import { TAROT_DISCLAIMER as SOURCE_DISCLAIMER } from './tarot/metadata'
import { FEATURED_GROUPS, INSPIRATIONS } from './question-inspirations'

describe('用户可见固定文案', () => {
  it('集中维护业务文档 §11 的关键文案', () => {
    expect(COPY.common.appName).toBe('皮球的塔罗悄悄话')
    expect(COPY.common.confirm).toBe('确定')
    expect(COPY.common.cancel).toBe('取消')
    expect(COPY.home.eyebrow).toBe('PI TAROT · LITTLE WHISPERS')
    expect(COPY.home.subtitle).toBe('嘘，皮球把耳朵凑过来了。')
    expect(COPY.home.intro).toBe(
      '有什么心事，想说给皮球听？写下你的问题，翻开塔罗牌，找找藏在画里的小小暗示。',
    )
    expect(COPY.home.start).toBe('开始一次新探索')
    expect(COPY.home.continue).toBe('继续上次')
    expect(COPY.home.viewResult).toBe('查看上次结果')
    expect(COPY.question.eyebrow).toBe('STEP 01 · QUESTION')
    expect(COPY.question.title).toBe('先把问题交还给自己')
    expect(COPY.question.submit).toBe('开始探索')
    expect(COPY.reading.eyebrow).toBe('STEP 02 · READING FLOW')
    expect(COPY.reading.empty).toBe('当前没有可以恢复的活动牌局。')
    expect(COPY.result.eyebrow).toBe('YOUR READING')
    expect(COPY.result.questionLabel).toBe('本次问题')
    expect(COPY.result.backHome).toBe('返回首页')
  })

  it('灵感配置无重复分组或例句，精选为不同分组', () => {
    const ids = INSPIRATIONS.map((item) => item.id)
    const examples = INSPIRATIONS.flatMap((item) => item.examples)
    expect(new Set(ids).size).toBe(ids.length)
    expect(new Set(examples).size).toBe(examples.length)
    expect(new Set(FEATURED_GROUPS).size).toBe(FEATURED_GROUPS.length)
    expect(COPY.question).not.toHaveProperty('categories')
  })

  it('免责声明只有一个来源，不在 copy 模块里另写一份', () => {
    expect(TAROT_DISCLAIMER).toBe(SOURCE_DISCLAIMER)
    expect(TAROT_DISCLAIMER).toContain('不能替代医疗')
  })

  it('阶段标签覆盖全部阶段', () => {
    expect(Object.keys(COPY.phases)).toEqual([
      'question',
      'ready',
      'shuffling',
      'cutting',
      'spreading',
      'selecting',
      'placed',
      'revealing',
      'interpreting',
      'completed',
    ])
  })

  it('提问页说明 AI 自动解读的授权条件、隐私提醒与本地固定牌义保护', () => {
    expect(COPY.ai.consentLabel).toBe('本局启用 AI 自动解读')
    expect(`${COPY.ai.aiNoticeIntro}DeepSeek。`).toBe(
      '保持勾选时，进入解牌结果页会自动将问题和三张牌的信息发送给 DeepSeek。',
    )
    expect(COPY.ai.aiNoticePrivacy).toBe(
      '请勿填写敏感信息或未成年人信息，取消勾选仍可查看本地牌面与固定牌义。',
    )
    expect(COPY.ai.privacyDetailsLabel).toBe('隐私详情')
    expect(COPY.ai.aiStorageNote).toContain('当前浏览器')
    expect(COPY.ai.aiStorageNote).toContain('新开或清除牌局时一并删除')
    expect(COPY.ai.aiStorageNote).not.toContain('内存')
    expect(COPY.ai.legacyDisclosureNote).not.toContain('旧版本')
    expect(COPY.ai.legacyDisclosureNote).toContain('本局未确认 AI 自动解读授权')
    expect(COPY.ai.legacyDisclosureNote).toContain('固定牌义')
  })

  it('AI 文案：进入结果页自动请求、浏览器内复用与固定牌义/AI 两版标签', () => {
    expect(COPY.ai.entryAction).toBe('结合我的问题深入解读')
    expect(COPY.ai.confirm).toBe('同意并发送')
    expect(COPY.ai.dismiss).toBe('取消')
    expect(COPY.ai.baseLabel).toBe('固定牌义')
    expect(COPY.ai.enhancedLabel).toBe('AI 解读')
    expect(COPY.ai.entryDescription).toContain('进入结果页会自动让 AI')
    expect(COPY.ai.entryDescription).toContain('生成解读')
    expect(COPY.ai.entryDescription).not.toContain('未确认前不会发送任何内容')
    expect(COPY.ai.readyNote).toContain('保存在当前浏览器')
    expect(COPY.ai.readyNote).toContain('刷新页面可复用')
    expect(COPY.ai.readyNote).not.toContain('只保存在当前页面')
    expect(COPY.ai.retryHint).toContain('手动重试')
    expect(COPY.ai.retryHint).toContain('新的请求')
    expect(COPY.ai.retryHint).toContain('费用')
  })

  it('AI 隐私披露：区分本站接收字段、服务端添加的牌义和不发送的灵感信息', () => {
    expect(COPY.ai.providerLabel).toBe('实际接收服务商')
    expect(COPY.ai.questionLabel).toBe('将发送的问题')
    expect(COPY.ai).not.toHaveProperty('categoryLabel')
    expect(COPY.ai.cardsLabel).toBe('将发送的三张牌')
    expect(COPY.ai.retentionLabel).toBe('数据发送说明')
    expect(COPY.ai.disclosureIntro).toContain('服务商处理')
    expect(COPY.ai.sendingFacts).toContain('问题、三张牌的牌位、牌 ID、正逆位及必要的牌阵和版本信息')
    expect(COPY.ai.sendingFacts).toContain('本站补充牌名、牌位说明及对应方向的固定牌义')
    expect(COPY.ai.sendingFacts).toContain('不会发送灵感标签、浏览过的示例、牌堆顺序、完整牌局快照、设备标识或历史记录')
    expect(COPY.ai.sendingFacts).toContain('填入并提交的示例文字属于问题正文')
    expect(COPY.ai.sendingFacts).not.toContain('只发送')
    expect(COPY.ai.privacyNote).toContain('姓名、单位或其他可识别信息')
    expect(COPY.ai.privacyNote).toContain('先取消')
    expect(COPY.ai.storageNote).toContain('保存在当前浏览器')
    expect(COPY.ai.storageNote).toContain('刷新页面可复用')
    expect(COPY.ai.storageNote).toContain('新开或清除牌局时一并删除')
    expect(COPY.ai.storageNote).not.toContain('内存')
    expect(COPY.ai.storageNote).not.toContain('不会写入本地牌局记录')
    expect(COPY.ai.storageNote).not.toContain('再次使用需要重新确认')
    expect(COPY.ai.turnstilePrivacyNote).toContain('Cloudflare Turnstile')
    expect(COPY.ai.turnstilePrivacyNote).toContain('不可见模式')
    expect(COPY.ai.turnstilePrivacyNote).toContain('不读取问题、牌面或解读内容')
    expect(COPY.ai.turnstilePrivacyPolicy).toContain('Cloudflare Turnstile 隐私附录')
    expect(COPY.ai.cancelBoundary).toContain('随时取消正在进行的请求')
    expect(COPY.ai.cancelBoundary).toContain('不承诺撤销服务商已经产生的处理或费用')
  })

  it('AI 技术失败文案固定、可理解且都声明本地牌面与固定牌义仍可查看', () => {
    expect(Object.keys(COPY.ai.errors)).toEqual([
      'interrupted',
      'storage',
      'timeout',
      'network',
      'verification',
      'rateLimited',
      'budget',
      'disabled',
      'invalidInput',
      'version',
      'tooLarge',
      'upstream',
      'invalidResponse',
      'generic',
    ])
    for (const message of Object.values(COPY.ai.errors)) {
      expect(message.length).toBeGreaterThan(0)
      expect(message).toContain('本地牌面与固定牌义')
      expect(message).not.toContain('基础解读')
    }
    expect(COPY.ai.errors.interrupted).toContain('未完成')
    expect(COPY.ai.errors.storage).toContain('未自动发送')
    expect(COPY.ai.errors.timeout).toContain('超时')
    expect(COPY.ai.errors.timeout).toContain('手动重试')
    expect(COPY.ai.errors.network).toContain('无法连接')
    expect(COPY.ai.errors.rateLimited).toContain('过于频繁')
    expect(COPY.ai.errors.invalidResponse).toContain('未通过校验')
    expect(COPY.ai.errors.invalidResponse).toContain('整份忽略')
    expect(COPY.ai.errors.invalidInput).toContain('未能接受')
    expect(COPY.ai.blockedNote).toContain('安全复核')
    expect(COPY.ai.blockedNote).toContain('重新开始或清除本次')
  })

  it('AI 文案不包含 HTML 或密钥/模型参数占位，避免被当成富文本或配置回显', () => {
    const serialized = JSON.stringify(COPY.ai)
    expect(serialized).not.toMatch(/<\/?[a-z][^>]*>/i)
    expect(serialized).not.toMatch(/sk-[a-z0-9]/i)
    expect(serialized).not.toContain('apiKey')
    expect(serialized).not.toContain('temperature')
    expect(serialized).not.toContain('maxTokens')
  })
})
