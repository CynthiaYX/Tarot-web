export const SITE_ORIGIN = 'https://pi-tarot.link' as const

export type SeoLocale = 'zh-hans' | 'en' | 'zh-hant' | 'ja' | 'ko' | 'es'
export type LocaleRolloutStatus = 'published' | 'planned'

export interface LocaleDefinition {
  /** 内部配置与目录使用的稳定小写标识，不等同于对外语言标签。 */
  readonly internalId: SeoLocale
  readonly pathPrefix: string
  readonly hreflang: string
  readonly htmlLang: string
  readonly ogLocale: string
  readonly status: LocaleRolloutStatus
  readonly siteName: string
  readonly brandAliases: readonly string[]
}

export const LOCALE_DEFINITIONS: Readonly<Record<SeoLocale, LocaleDefinition>> = Object.freeze({
  'zh-hans': {
    internalId: 'zh-hans',
    pathPrefix: '/',
    hreflang: 'zh-Hans',
    htmlLang: 'zh-Hans',
    ogLocale: 'zh_CN',
    status: 'published',
    siteName: '皮球的塔罗悄悄话',
    brandAliases: ['Pi Tarot'],
  },
  en: {
    internalId: 'en',
    pathPrefix: '/en/',
    hreflang: 'en',
    htmlLang: 'en',
    ogLocale: 'en_US',
    status: 'planned',
    siteName: 'Pi Tarot',
    brandAliases: [],
  },
  'zh-hant': {
    internalId: 'zh-hant',
    pathPrefix: '/zh-hant/',
    hreflang: 'zh-Hant',
    htmlLang: 'zh-Hant',
    ogLocale: 'zh_TW',
    status: 'planned',
    siteName: '皮球的塔羅悄悄話',
    brandAliases: ['Pi Tarot'],
  },
  ja: {
    internalId: 'ja',
    pathPrefix: '/ja/',
    hreflang: 'ja',
    htmlLang: 'ja',
    ogLocale: 'ja_JP',
    status: 'planned',
    siteName: 'Pi Tarot',
    brandAliases: [],
  },
  ko: {
    internalId: 'ko',
    pathPrefix: '/ko/',
    hreflang: 'ko',
    htmlLang: 'ko',
    ogLocale: 'ko_KR',
    status: 'planned',
    siteName: 'Pi Tarot',
    brandAliases: [],
  },
  es: {
    internalId: 'es',
    pathPrefix: '/es/',
    hreflang: 'es',
    htmlLang: 'es',
    ogLocale: 'es_ES',
    status: 'planned',
    siteName: 'Pi Tarot',
    brandAliases: [],
  },
})

export const LOCALE_ORDER: readonly SeoLocale[] = [
  'zh-hans',
  'en',
  'zh-hant',
  'ja',
  'ko',
  'es',
]
