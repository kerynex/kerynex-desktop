import { DEFAULT_LOCALE, normalizeLocale, type Locale } from './locales'

let currentLocale: Locale = DEFAULT_LOCALE

export function getCurrentLocale(): Locale {
  return currentLocale
}

export function setCurrentLocale(locale: unknown): Locale {
  currentLocale = normalizeLocale(locale)
  return currentLocale
}
