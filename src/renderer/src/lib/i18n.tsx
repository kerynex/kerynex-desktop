import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import {
  DEFAULT_LOCALE,
  SUPPORTED_LOCALES,
  getLocaleLabel,
  normalizeLocale,
  setCurrentLocale,
  translate,
  type I18nKey,
  type Locale
} from '@shared/i18n'

/* eslint-disable react-refresh/only-export-components */

interface I18nContextValue {
  locale: Locale
  supportedLocales: readonly Locale[]
  getLocaleLabel: (locale: Locale) => string
  setLocale: (locale: Locale) => Promise<void>
  t: (key: I18nKey, params?: Record<string, string | number | boolean | null | undefined>) => string
}

const I18nContext = createContext<I18nContextValue | null>(null)

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(() => {
    const browserLocale = typeof navigator !== 'undefined' ? navigator.language : undefined
    return setCurrentLocale(normalizeLocale(browserLocale))
  })

  useEffect(() => {
    let cancelled = false

    window.api.i18n
      .getLocale()
      .then((storedLocale) => {
        if (cancelled) return
        setLocaleState(setCurrentLocale(storedLocale))
      })
      .catch(() => {
        if (!cancelled) setLocaleState(setCurrentLocale(DEFAULT_LOCALE))
      })

    const unsubscribe = window.api.i18n.onLocaleChanged((nextLocale) => {
      setLocaleState(setCurrentLocale(nextLocale))
    })

    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [])

  const setLocale = useCallback(async (nextLocale: Locale) => {
    const normalized = normalizeLocale(nextLocale)
    setLocaleState(setCurrentLocale(normalized))
    try {
      const persisted = await window.api.i18n.setLocale(normalized)
      setLocaleState(setCurrentLocale(persisted))
    } catch (error) {
      setLocaleState(setCurrentLocale(locale))
      throw error
    }
  }, [locale])

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      supportedLocales: SUPPORTED_LOCALES,
      getLocaleLabel,
      setLocale,
      t: (key, params) => translate(key, params, locale)
    }),
    [locale, setLocale]
  )

  return (
    <I18nContext.Provider value={value}>
      {children}
    </I18nContext.Provider>
  )
}

export function useI18n(): I18nContextValue {
  const context = useContext(I18nContext)
  if (!context) throw new Error('useI18n must be used within I18nProvider')
  return context
}

export function t(key: I18nKey, params?: Record<string, string | number | boolean | null | undefined>): string {
  return translate(key, params)
}
