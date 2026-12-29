/**
 * 独立公开内容的数据契约。这里只描述可审阅的内容，不包含发布许可；
 * 是否进入公开构建由审计记录与发布清单决定。
 */
export interface CardSiteEntry {
  readonly cardId: string
  readonly title: string
  readonly description: string
  readonly overview: string
  readonly positionPrompts: {
    readonly situation: string
    readonly obstacle: string
    readonly advice: string
  }
  readonly lifeQuestions: readonly {
    readonly context: string
    readonly question: string
  }[]
  readonly relatedCardIds: readonly string[]
}

export interface GuideSection {
  readonly id: string
  readonly heading: string
  readonly paragraphs: readonly string[]
  readonly list?: readonly string[]
}

export interface GuideSiteEntry {
  readonly id: string
  readonly title: string
  readonly description: string
  readonly authorRole: string
  /** ISO 日期，不能晚于实际构建日或更新时间。 */
  readonly publishedDate: string
  readonly updatedDate: string
  readonly intro: string
  readonly sections: readonly GuideSection[]
  readonly relatedCardIds: readonly string[]
}

export interface StaticSitePageEntry {
  readonly id: 'about' | 'faq'
  readonly title: string
  readonly description: string
  readonly authorRole: string
  readonly updatedDate: string
  readonly intro: string
  readonly sections: readonly {
    readonly id: string
    readonly heading: string
    readonly paragraphs: readonly string[]
  }[]
}

export interface FaqSiteEntry {
  readonly id: 'faq'
  readonly title: string
  readonly description: string
  readonly authorRole: string
  readonly updatedDate: string
  readonly intro: string
  readonly questions: readonly {
    readonly id: string
    readonly question: string
    readonly answer: readonly string[]
  }[]
}

export type PublicIndexEntry =
  | { readonly type: 'cards-index'; readonly id: string; readonly title: string; readonly description: string }
  | { readonly type: 'guides-index'; readonly id: string; readonly title: string; readonly description: string }
