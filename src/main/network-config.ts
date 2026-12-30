import { is } from '@electron-toolkit/utils'
import { createHash } from 'crypto'
import { getApiBaseUrlOverride } from './secure-store'
import { mainLogger } from './file-logger'
import { FALLBACK_API_BASE_URL, isDesktopServiceAllowed, normalizeApiBaseUrl } from '../shared/service-config'

const DEFAULT_API_BASE_URL = normalizeApiBaseUrl(
  process.env.VITE_API_BASE_URL || FALLBACK_API_BASE_URL
)

let customBaseUrl: string | null = null
let baseUrlLogged = false
let invalidOverride = false

export function isServiceBlocked(): boolean {
  return invalidOverride || !isDesktopServiceAllowed(getApiBaseUrl(), is.dev)
}

export function getApiBaseUrl(): string {
  const url = customBaseUrl || DEFAULT_API_BASE_URL
  if (!baseUrlLogged) {
    baseUrlLogged = true
    mainLogger.info('RPC', `API base URL: ${url}`)
  }
  return url
}

export function setApiBaseUrl(url: string | null): void {
  const prev = getApiBaseUrl()
  customBaseUrl = url ? normalizeApiBaseUrl(url) : null
  invalidOverride = false
  const next = getApiBaseUrl()
  if (prev !== next) mainLogger.info('RPC', `API base URL changed: ${prev} -> ${next}`)
}

export function getDefaultApiBaseUrl(): string {
  return DEFAULT_API_BASE_URL
}

export function hasCustomApiBaseUrl(): boolean {
  return customBaseUrl !== null
}

export function getServiceScopeKey(): string {
  return createHash('sha256').update(getApiBaseUrl()).digest('hex').slice(0, 16)
}

export async function restoreApiBaseUrl(): Promise<void> {
  try {
    const saved = getApiBaseUrlOverride()
    if (saved) setApiBaseUrl(saved)
  } catch (err) {
    invalidOverride = true
    mainLogger.warn('RPC', 'Failed to load saved API base URL', err)
  }
}
