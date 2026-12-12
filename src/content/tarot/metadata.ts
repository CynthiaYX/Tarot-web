export const TAROT_SCHEMA_VERSION = 'tarot-schema-v1' as const
export const TAROT_CONTENT_VERSION = 'tarot-content-v0.1-draft' as const
export const TAROT_CONTENT_STATUS = 'draft-unreviewed' as const
export const TAROT_SPREAD_VERSION = 'spread-v1' as const

export const TAROT_DISCLAIMER =
  '塔罗仅用于自我探索与行动启发，不是对未来的确定预测，也不能替代医疗、法律、投资、财务或其他专业意见。请结合可观察的事实、个人判断和必要的专业帮助作出决定。' as const

export const TAROT_CONTENT_NOTICE =
  '当前牌义为原创开发草稿，正式牌面、字体、音效、牌义审核及相关授权尚未完成。' as const

export const TAROT_CONTENT_METADATA = {
  schemaVersion: TAROT_SCHEMA_VERSION,
  contentVersion: TAROT_CONTENT_VERSION,
  status: TAROT_CONTENT_STATUS,
  spreadVersion: TAROT_SPREAD_VERSION,
  notice: TAROT_CONTENT_NOTICE,
} as const
