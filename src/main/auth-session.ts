import type { SignInInput } from '../shared/sign-in'
import { createClient } from '@connectrpc/connect'
import { Code, ConnectError } from '@connectrpc/connect'
import { createConnectTransport } from '@connectrpc/connect-node'
import type { DeviceInput } from '../generated/api/v1/auth_service_pb'
import { AuthService } from '../generated/api/v1/auth_service_pb'
import { clearRefreshToken, getRefreshToken, setRefreshToken } from './secure-store'
import { getApiBaseUrl } from './network-config'
import { mainLogger } from './file-logger'
import { runMainBackgroundRpcWithRetry } from './background-rpc-retry'

interface SessionState {
  accessToken: string | null
  userId: number | null
  expiresAt: number | null
  deviceInfo?: DeviceInput
}

export interface SessionCheckResult {
  loggedIn: boolean
  userId: number | null
  transientFailure?: boolean
}

const REFRESH_SKEW_MS = 10 * 60 * 1000
const MIN_REFRESH_DELAY_MS = 30_000

let state: SessionState = {
  accessToken: null,
  userId: null,
  expiresAt: null
}

let refreshPromise: Promise<boolean> | null = null
let refreshTimer: ReturnType<typeof setTimeout> | null = null

let onSessionExpired: (() => void) | undefined

export function setSessionExpiredHandler(handler?: () => void): void {
  onSessionExpired = handler
}

export function expireSession(): void {
  if (!state.userId) return
  clearSession()
  onSessionExpired?.()
}

export function sessionGuard(): () => boolean {
  const owner = state
  return () => state === owner
}

function createPlainAuthClient() {
  const transport = createConnectTransport({
    httpVersion: '1.1',
    baseUrl: getApiBaseUrl(),
    useBinaryFormat: true
  })
  return createClient(AuthService, transport)
}

function isUnauthenticated(err: unknown): boolean {
  return err instanceof ConnectError && err.code === Code.Unauthenticated
}

function scheduleRefresh(expiresInSeconds: number): void {
  const active = sessionGuard()
  if (refreshTimer) clearTimeout(refreshTimer)
  const delay = Math.max(expiresInSeconds * 1000 - REFRESH_SKEW_MS, MIN_REFRESH_DELAY_MS)
  mainLogger.debug('Auth', `Token refresh scheduled in ${Math.round(delay / 1000)}s`)
  refreshTimer = setTimeout(() => {
    refreshAccessToken({ background: true })
      .then((ok) => {
        if (!ok && active() && state.userId) scheduleRefresh(30)
      })
      .catch((err) => {
        mainLogger.warn('Auth', 'Scheduled token refresh failed', err)
        if (active() && state.userId) scheduleRefresh(30)
      })
  }, delay)
}

export function getAccessToken(): string | null {
  return state.accessToken
}

export function getSessionUserId(): number | null {
  return state.userId
}

export function getSessionDeviceInfo(): DeviceInput | undefined {
  return state.deviceInfo
}

export function setSessionDeviceInfo(deviceInfo?: DeviceInput): void {
  state.deviceInfo = deviceInfo
}

export function setAuthenticatedSession(params: {
  userId: number
  accessToken: string
  refreshToken: string
  expiresIn: number
  deviceInfo?: DeviceInput
}): void {
  refreshPromise = null
  setRefreshToken(params.refreshToken)
  state = {
    accessToken: params.accessToken,
    userId: params.userId,
    expiresAt: Date.now() + params.expiresIn * 1000,
    deviceInfo: params.deviceInfo
  }
  scheduleRefresh(params.expiresIn)
}

export function clearSession(): void {
  refreshPromise = null
  state = { accessToken: null, userId: null, expiresAt: null }
  if (refreshTimer) {
    clearTimeout(refreshTimer)
    refreshTimer = null
  }
  clearRefreshToken()
}

export async function refreshAccessToken(options: { background?: boolean } = {}): Promise<boolean> {
  if (refreshPromise) return refreshPromise

  const refreshToken = getRefreshToken()
  if (!refreshToken || !state.userId) {
    if (state.userId) expireSession()
    return false
  }

  const active = sessionGuard()
  const request = (async () => {
    try {
      mainLogger.info('Auth', 'Refreshing access token')
      const authClient = createPlainAuthClient()
      const res = options.background
        ? await runMainBackgroundRpcWithRetry('AuthService.RefreshToken', (callOptions) => {
            if (!active()) throw new Error('Session changed')
            return authClient.refreshToken({ refreshToken }, callOptions)
          })
        : await authClient.refreshToken({ refreshToken })
      if (!active()) return false
      state.accessToken = res.accessToken
      state.expiresAt = Date.now() + res.expiresIn * 1000
      setRefreshToken(res.refreshToken)
      scheduleRefresh(res.expiresIn || 1800)
      mainLogger.info('Auth', 'Token refreshed successfully')
      return true
    } catch (err) {
      if (!active()) return false
      mainLogger.error('Auth', 'Token refresh failed')
      if (isUnauthenticated(err)) expireSession()
      return false
    }
  })()
  refreshPromise = request
  try {
    return await request
  } finally {
    if (refreshPromise === request) refreshPromise = null
  }
}

export type SignInParams = SignInInput<DeviceInput>

export async function signInAndStoreSession(params: SignInParams) {
  const client = createPlainAuthClient()
  const res = 'password' in params
    ? await client.loginPassword(params)
    : await client.verifyCode(params)
  setAuthenticatedSession({
    userId: res.userId,
    accessToken: res.accessToken,
    refreshToken: res.refreshToken,
    expiresIn: res.expiresIn,
    deviceInfo: params.deviceInfo
  })
  return res
}

export async function restoreSession(userId: number): Promise<SessionCheckResult> {
  const refreshToken = getRefreshToken()
  if (!refreshToken) {
    clearSession()
    return { loggedIn: false, userId: null }
  }

  if (state.userId !== userId) {
    refreshPromise = null
    state = { accessToken: null, expiresAt: null, userId }
  }
  const active = sessionGuard()
  const ok = await refreshAccessToken()
  if (!active()) return { loggedIn: false, userId: null }
  if (ok) return { loggedIn: true, userId }

  if (state.userId) {
    scheduleRefresh(30)
    return { loggedIn: true, userId, transientFailure: true }
  }

  return { loggedIn: false, userId: null }
}
