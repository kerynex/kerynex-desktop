import { app } from 'electron'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { DEFAULT_LOCALE, type Locale, normalizeLocale } from '../shared/i18n'

interface AppPreferences {
  locale: Locale
}

const DEFAULT_PREFERENCES: AppPreferences = {
  locale: DEFAULT_LOCALE
}

function getPreferencesPath(): string {
  return join(app.getPath('userData'), 'preferences.json')
}

function readPreferences(): AppPreferences {
  const path = getPreferencesPath()
  if (!existsSync(path)) return DEFAULT_PREFERENCES

  try {
    const parsed = JSON.parse(readFileSync(path, 'utf-8')) as Partial<AppPreferences>
    return {
      locale: normalizeLocale(parsed.locale)
    }
  } catch {
    return DEFAULT_PREFERENCES
  }
}

function writePreferences(preferences: AppPreferences): void {
  const path = getPreferencesPath()
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(preferences, null, 2), 'utf-8')
}

export function getLocalePreference(): Locale {
  return readPreferences().locale
}

export function setLocalePreference(locale: Locale): Locale {
  const nextLocale = normalizeLocale(locale)
  writePreferences({
    ...readPreferences(),
    locale: nextLocale
  })
  return nextLocale
}
