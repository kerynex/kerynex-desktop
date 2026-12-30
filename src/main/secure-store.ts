import { safeStorage } from 'electron'
import { readFileSync, writeFileSync, existsSync, mkdirSync, unlinkSync } from 'fs'
import { join } from 'path'
import { app } from 'electron'
import { randomUUID } from 'crypto'

// Resolve paths lazily so app.setPath('userData') takes effect first
function getStoreDir(): string {
  return join(app.getPath('userData'), 'secure')
}
function getTokenPath(): string {
  return join(getStoreDir(), 'refresh_token')
}
function getDeviceIdPath(): string {
  return join(getStoreDir(), 'device_id')
}
function getApiBaseUrlPath(): string {
  return join(getStoreDir(), 'rpc_url')
}

function ensureDir(): void {
  const dir = getStoreDir()
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
}

// Even probing macOS safeStorage can open a blocking keychain dialog.
// Never touch the system keychain or an earlier encrypted token in session-only mode.
let transientToken: string | null = null

export function getRefreshToken(): string | null {
  if (process.platform === 'darwin' || transientToken) return transientToken
  const p = getTokenPath()
  if (!existsSync(p)) return null
  try {
    const encrypted = readFileSync(p)
    return safeStorage.decryptString(encrypted)
  } catch {
    return null
  }
}

export function setRefreshToken(token: string): void {
  if (process.platform === 'darwin') {
    transientToken = token
    return
  }
  if (!safeStorage.isEncryptionAvailable() ||
      (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')) {
    clearRefreshToken()
    transientToken = token
    return
  }
  ensureDir()
  const encrypted = safeStorage.encryptString(token)
  writeFileSync(getTokenPath(), encrypted, { mode: 0o600 })
  transientToken = null
}

export function clearRefreshToken(): void {
  transientToken = null
  if (process.platform === 'darwin') return
  const p = getTokenPath()
  if (existsSync(p)) {
    writeFileSync(p, '')
  }
}

export function getApiBaseUrlOverride(): string | null {
  const p = getApiBaseUrlPath()
  if (!existsSync(p)) return null
  try {
    return readFileSync(p, 'utf-8').trim() || null
  } catch {
    return null
  }
}

export function setApiBaseUrlOverride(url: string): void {
  ensureDir()
  writeFileSync(getApiBaseUrlPath(), url, 'utf-8')
}

export function clearApiBaseUrlOverride(): void {
  const p = getApiBaseUrlPath()
  if (existsSync(p)) unlinkSync(p)
}

export function getDeviceId(): string {
  ensureDir()
  const p = getDeviceIdPath()
  if (existsSync(p)) {
    const content = readFileSync(p, 'utf-8').trim()
    if (content) return content
  }
  const id = randomUUID()
  writeFileSync(p, id, 'utf-8')
  return id
}
