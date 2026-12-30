// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Code, ConnectError } from '@connectrpc/connect'

const mocks = vi.hoisted(() => {
  let storedRefreshToken: string | null = 'refresh-1'
  const refreshTokenRpc = vi.fn()
  const verifyCodeRpc = vi.fn()
  const setRefreshToken = vi.fn((token: string) => {
    storedRefreshToken = token
  })
  const clearRefreshToken = vi.fn(() => {
    storedRefreshToken = null
  })
  return {
    refreshTokenRpc,
    verifyCodeRpc,
    mockAuthClient: {
      refreshToken: refreshTokenRpc,
      loginPassword: vi.fn(),
      verifyCode: verifyCodeRpc
    },
    getStoredRefreshToken: () => storedRefreshToken,
    setStoredRefreshToken: (token: string | null) => {
      storedRefreshToken = token
    },
    setRefreshToken,
    clearRefreshToken
  }
})

vi.mock('@connectrpc/connect', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@connectrpc/connect')>()
  return {
    ...actual,
    createClient: vi.fn(() => mocks.mockAuthClient)
  }
})

vi.mock('@connectrpc/connect-node', () => ({
  createConnectTransport: vi.fn(() => ({}))
}))

vi.mock('../secure-store', () => ({
  getRefreshToken: () => mocks.getStoredRefreshToken(),
  setRefreshToken: mocks.setRefreshToken,
  clearRefreshToken: mocks.clearRefreshToken
}))

vi.mock('../network-config', () => ({
  getApiBaseUrl: () => 'http://localhost:8080'
}))

vi.mock('../file-logger', () => ({
  mainLogger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn()
  }
}))

import {
  clearSession,
  expireSession,
  setSessionExpiredHandler,
  getAccessToken,
  refreshAccessToken,
  signInAndStoreSession,
  setAuthenticatedSession
} from '../auth-session'

describe('main auth-session', () => {
  it('uses the password RPC and stores the session in main', async () => {
    const request = { identityType: 1, identityValue: 'user@example.invalid', password: 'fixture' }
    mocks.mockAuthClient.loginPassword.mockResolvedValueOnce({
      userId: 7, accessToken: 'access', refreshToken: 'refresh', expiresIn: 7200
    })
    await signInAndStoreSession(request)
    expect(mocks.mockAuthClient.loginPassword).toHaveBeenCalledWith(request)
    expect(mocks.verifyCodeRpc).not.toHaveBeenCalled()
    expect(getAccessToken()).toBe('access')
    expect(mocks.setRefreshToken).toHaveBeenCalledWith('refresh')
  })

  beforeEach(() => {
    setSessionExpiredHandler()
    vi.useFakeTimers()
    vi.clearAllMocks()
    mocks.setStoredRefreshToken('refresh-1')
    clearSession()
    mocks.setStoredRefreshToken('refresh-1')
    setAuthenticatedSession({
      userId: 1,
      accessToken: 'access-1',
      refreshToken: 'refresh-1',
      expiresIn: 1800
    })
  })

  it('deduplicates concurrent access token refreshes and persists rotated refresh token', async () => {
    mocks.refreshTokenRpc.mockResolvedValueOnce({
      accessToken: 'access-2',
      refreshToken: 'refresh-2',
      expiresIn: 1800
    })

    const [a, b] = await Promise.all([refreshAccessToken(), refreshAccessToken()])

    expect(a).toBe(true)
    expect(b).toBe(true)
    expect(mocks.refreshTokenRpc).toHaveBeenCalledTimes(1)
    expect(mocks.refreshTokenRpc).toHaveBeenCalledWith({ refreshToken: 'refresh-1' })
    expect(mocks.setRefreshToken).toHaveBeenLastCalledWith('refresh-2')
    expect(getAccessToken()).toBe('access-2')
  })

  it('clears the session when refresh token is rejected as unauthenticated', async () => {
    mocks.refreshTokenRpc.mockRejectedValueOnce(new ConnectError('unauthenticated', Code.Unauthenticated))

    const ok = await refreshAccessToken()

    expect(ok).toBe(false)
    expect(getAccessToken()).toBeNull()
    expect(mocks.clearRefreshToken).toHaveBeenCalled()
  })

  it('signals expiry once on a rejected refresh but preserves a session on outage', async () => {
    const ended = vi.fn()
    setSessionExpiredHandler(ended)
    mocks.refreshTokenRpc.mockRejectedValueOnce(new ConnectError('offline', Code.Unavailable))
    expect(await refreshAccessToken()).toBe(false)
    expect(ended).not.toHaveBeenCalled()
    expect(getAccessToken()).toBe('access-1')
    mocks.refreshTokenRpc.mockRejectedValueOnce(new ConnectError('expired', Code.Unauthenticated))
    expect(await refreshAccessToken()).toBe(false)
    expireSession()
    expect(ended).toHaveBeenCalledOnce()
    expect(getAccessToken()).toBeNull()
    setSessionExpiredHandler()
  })

  it('does not restore a revoked session from a late successful refresh', async () => {
    mocks.refreshTokenRpc.mockResolvedValueOnce({
      accessToken: 'stale', refreshToken: 'stale', expiresIn: 1800
    })
    const stale = refreshAccessToken()
    expireSession()
    expect(await stale).toBe(false)
    expect(getAccessToken()).toBeNull()
    expect(mocks.getStoredRefreshToken()).toBeNull()
  })

  it('does not let a late rejection end a different session', async () => {
    mocks.refreshTokenRpc.mockRejectedValueOnce(new ConnectError('expired', Code.Unauthenticated))
    const stale = refreshAccessToken()
    setAuthenticatedSession({
      userId: 2, accessToken: 'current', refreshToken: 'next', expiresIn: 1800
    })
    expect(await stale).toBe(false)
    expect(getAccessToken()).toBe('current')
    expect(mocks.getStoredRefreshToken()).toBe('next')
  })
})
