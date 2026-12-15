export const TAROT_SCHEMA_VERSION = 'tarot-schema-v1' as const
export const TAROT_CONTENT_VERSION = 'tarot-content-v0.3' as const
export const TAROT_CONTENT_STATUS = 'editorial-draft' as const
export const TAROT_SPREAD_VERSION = 'spread-v1' as const
/** 牌面静态素材的发布目录版本；与牌义内容版本相互独立。 */
export const TAROT_ASSET_VERSION = 'tarot-content-v0.1-draft' as const

export const TAROT_DISCLAIMER =
  '塔罗仅用于自我探索与行动启发，不是对未来的确定预测，也不能替代医疗、法律、投资、财务或其他专业意见。请结合可观察的事实、个人判断和必要的专业帮助作出决定。' as const

export const TAROT_CONTENT_NOTICE =
  '当前牌义为离线原创中文编辑稿，供自我反思参考，不是确定预测；牌义仍在持续校订。' as const

export const TAROT_CONTENT_METADATA = {
  schemaVersion: TAROT_SCHEMA_VERSION,
  contentVersion: TAROT_CONTENT_VERSION,
  status: TAROT_CONTENT_STATUS,
  spreadVersion: TAROT_SPREAD_VERSION,
  notice: TAROT_CONTENT_NOTICE,
} as const
