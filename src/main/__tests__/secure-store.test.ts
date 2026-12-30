// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { existsSync, mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { clearRefreshToken, getRefreshToken, setRefreshToken } from '../secure-store'

const root = mkdtempSync(join(tmpdir(), 'kerynex-session-'))
vi.mock('electron', () => ({
  app: { getPath: () => root },
  safeStorage: { isEncryptionAvailable: vi.fn(() => false), encryptString: vi.fn(), decryptString: vi.fn() }
}))

it('skips all macOS keychain calls including for existing encrypted sessions', async () => {
  const { safeStorage } = await import('electron')
  const original = Object.getOwnPropertyDescriptor(process, 'platform')!
  const dir = join(root, 'secure')
  const path = join(dir, 'refresh_token')
  mkdirSync(dir, { recursive: true })
  writeFileSync(path, 'encrypted fixture')
  try {
    Object.defineProperty(process, 'platform', { ...original, value: 'darwin' })
    expect(getRefreshToken()).toBeNull()
    setRefreshToken('first')
    setRefreshToken('rotated')
    expect(getRefreshToken()).toBe('rotated')
    clearRefreshToken()
    expect(getRefreshToken()).toBeNull()
    expect(readFileSync(path, 'utf8')).toBe('encrypted fixture')
    expect(safeStorage.isEncryptionAvailable).not.toHaveBeenCalled()
    expect(safeStorage.encryptString).not.toHaveBeenCalled()
    expect(safeStorage.decryptString).not.toHaveBeenCalled()
  } finally {
    Object.defineProperty(process, 'platform', original)
    rmSync(dir, { recursive: true, force: true })
  }
})

it('keeps refresh tokens in memory without an OS keyring and clears them at logout', () => {
  const original = Object.getOwnPropertyDescriptor(process, 'platform')!
  try {
    Object.defineProperty(process, 'platform', { ...original, value: 'linux' })
    setRefreshToken('first')
    setRefreshToken('rotated')
    expect(getRefreshToken()).toBe('rotated')
    expect(existsSync(join(root, 'secure', 'refresh_token'))).toBe(false)
    clearRefreshToken()
    expect(getRefreshToken()).toBeNull()
  } finally {
    Object.defineProperty(process, 'platform', original)
    rmSync(root, { recursive: true })
  }
})
