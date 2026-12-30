export const SUPPORTED_LOCALES = ['zh-CN', 'en'] as const

export type Locale = (typeof SUPPORTED_LOCALES)[number]

export const DEFAULT_LOCALE: Locale = 'zh-CN'

export function normalizeLocale(value: unknown): Locale {
  if (typeof value !== 'string') return DEFAULT_LOCALE
  const normalized = value.trim().toLowerCase()
  if (normalized === 'zh' || normalized === 'zh-cn' || normalized === 'zh-hans') return 'zh-CN'
  if (normalized.startsWith('en')) return 'en'
  return DEFAULT_LOCALE
}

export function getLocaleLabel(locale: Locale): string {
  return locale === 'zh-CN' ? '简体中文' : 'English'
}
