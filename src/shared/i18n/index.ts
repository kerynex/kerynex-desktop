import { DEFAULT_LOCALE, type Locale } from './locales'
import { getCurrentLocale } from './runtime'
import zhCN from './messages.zh-CN'
import en from './messages.en'

type MessageMap = Record<keyof typeof zhCN, string>
export type I18nKey = keyof MessageMap

const catalog: Record<Locale, MessageMap> = {
  'zh-CN': zhCN,
  en
}

export function translate(
  key: I18nKey,
  params?: Record<string, string | number | boolean | null | undefined>,
  locale: Locale = getCurrentLocale()
): string {
  const messages = catalog[locale] ?? catalog[DEFAULT_LOCALE]
  const fallbackMessages = catalog[DEFAULT_LOCALE]
  let template = messages[key] ?? fallbackMessages[key] ?? key

  if (params) {
    for (const [name, value] of Object.entries(params)) {
      template = template.split(`{${name}}`).join(String(value ?? ''))
    }
  }

  return template
}

export function formatDateTime(value: number | Date, locale: Locale = getCurrentLocale()): string {
  const date = typeof value === 'number' ? new Date(value) : value
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  }).format(date)
}

export { DEFAULT_LOCALE, SUPPORTED_LOCALES, getLocaleLabel, normalizeLocale, type Locale } from './locales'
export { getCurrentLocale, setCurrentLocale } from './runtime'
