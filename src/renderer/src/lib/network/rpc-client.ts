import {
  Code,
  ConnectError,
  createClient,
  type CallOptions,
  type Client,
  type Transport,
  type Interceptor
} from '@connectrpc/connect'
import { createConnectTransport } from '@connectrpc/connect-web'
import type { DescService } from '@bufbuild/protobuf'
import { resetWorkspaceSession, workspaceRequest, workspaceSignal } from './workspace-session'
import { AuthService } from '@gen/api/v1/auth_service_pb'
import { UserService } from '@gen/api/v1/user_service_pb'
import { SyncService } from '@gen/api/v1/sync_service_pb'
import { ConversationService } from '@gen/api/v1/conversation_service_pb'
import { ContactService } from '@gen/api/v1/contact_service_pb'
import { TaskService } from '@gen/api/v1/task_service_pb'
import { ActivityService } from '@gen/api/v1/activity_service_pb'
import { WorkspaceService } from '@gen/api/v1/workspace_service_pb'
import { SafetyService } from '@gen/api/v1/safety_service_pb'
import { MessageService } from '@gen/api/v1/message_service_pb'
import { GroupService } from '@gen/api/v1/group_service_pb'
import { MediaService } from '@gen/api/v1/media_service_pb'
import { AgentService } from '@gen/api/v1/agent_service_pb'
import { logger } from '@/lib/logger'
import { FALLBACK_API_BASE_URL, normalizeApiBaseUrl } from '@shared/service-config'

const DEFAULT_API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || (import.meta.env.DEV ? '' : FALLBACK_API_BASE_URL)

const BACKGROUND_RPC_TIMEOUT_MS = 15_000
const BACKGROUND_RETRY_INITIAL_DELAY_MS = 500
const BACKGROUND_RETRY_MAX_DELAY_MS = 10_000

let customBaseUrl: string | null = null
let baseUrlLogged = false

export function getApiBaseUrl(): string {
  const url = customBaseUrl || DEFAULT_API_BASE_URL
  if (!baseUrlLogged) {
    baseUrlLogged = true
    logger.info('RPC', `API base URL: ${url}`)
  }
  return url
}

export function setApiBaseUrl(url: string | null): void {
  const prev = getApiBaseUrl()
  customBaseUrl = url ? normalizeApiBaseUrl(url) : null
  const next = getApiBaseUrl()
  if (prev !== next) {
    resetWorkspaceSession()
    logger.info('RPC', `API base URL changed: ${prev} → ${next}`)
  }
  rebuildTransport()
}

// ── Token refresh with concurrency deduplication ──────────────────
// Ensures only one refresh RPC runs at a time. All concurrent 401
// callers await the same promise and retry with the fresh token.
// After a successful refresh the new refresh token is also persisted
// to disk so the app can survive a crash.

let refreshPromise: Promise<boolean> | null = null

async function refreshAccessToken(): Promise<boolean> {
  if (refreshPromise) return refreshPromise

  refreshPromise = (async () => {
    try {
      logger.info('RPC', 'Refreshing access token')
      return await window.auth.refreshAccessToken()
    } catch (err) {
      logger.error('RPC', 'Token refresh failed', err)
      return false
    } finally {
      refreshPromise = null
    }
  })()

  return refreshPromise
}

/**
 * Expose a way for the auth-store timer and WS client to trigger a
 * refresh through the same dedup path used by the interceptor.
 */
export async function refreshAccessTokenDedup(): Promise<boolean> {
  return refreshAccessToken()
}

function describeRpcError(err: unknown): Record<string, unknown> {
  const e = err as { code?: number; status?: number; cause?: { status?: number } }
  return { code: e?.code, status: e?.status ?? e?.cause?.status }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function getHeaderCount(headers: unknown): number {
  if (!headers || typeof headers !== 'object' || typeof (headers as Headers).forEach !== 'function')
    return 0
  let count = 0
  ;(headers as Headers).forEach(() => {
    count += 1
  })
  return count
}

function getErrorCause(err: unknown): unknown {
  if (!err || typeof err !== 'object') return undefined
  return (err as { cause?: unknown }).cause
}

function getErrorName(err: unknown): string | undefined {
  if (!err || typeof err !== 'object') return undefined
  const name = (err as { name?: unknown }).name
  return typeof name === 'string' ? name : undefined
}

function getErrorCode(err: unknown): string | number | undefined {
  if (!err || typeof err !== 'object') return undefined
  const code = (err as { code?: unknown }).code
  return typeof code === 'string' || typeof code === 'number' ? code : undefined
}

function getHttpStatus(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined
  const e = err as {
    status?: unknown
    cause?: { status?: unknown; response?: { status?: unknown } }
  }
  if (typeof e.status === 'number') return e.status
  if (typeof e.cause?.status === 'number') return e.cause.status
  if (typeof e.cause?.response?.status === 'number') return e.cause.response.status
  return undefined
}

function hasNetworkCause(err: unknown): boolean {
  const name = getErrorName(err)
  if (name === 'TypeError' || name === 'AbortError' || name === 'TimeoutError') return true

  const code = getErrorCode(err)
  return (
    code === 'ECONNRESET' ||
    code === 'ECONNREFUSED' ||
    code === 'ETIMEDOUT' ||
    code === 'ENOTFOUND' ||
    code === 'EAI_AGAIN' ||
    code === 'UND_ERR_CONNECT_TIMEOUT' ||
    code === 'UND_ERR_HEADERS_TIMEOUT' ||
    code === 'UND_ERR_SOCKET'
  )
}

function hasServerResponse(err: ConnectError): boolean {
  return getHeaderCount(err.metadata) > 0 || getHttpStatus(err) !== undefined
}

export function isRetryableBackgroundRpcError(err: unknown): boolean {
  if (err instanceof ConnectError) {
    const cause = getErrorCause(err)
    if (err.code === Code.DeadlineExceeded && !hasServerResponse(err)) return true
    if (err.code === Code.Unavailable && (hasNetworkCause(cause) || !hasServerResponse(err)))
      return true
    if (err.code === Code.Unknown && hasNetworkCause(cause)) return true
    return false
  }

  return hasNetworkCause(err)
}

function getBackgroundRetryDelay(attempt: number): number {
  return Math.min(BACKGROUND_RETRY_INITIAL_DELAY_MS * 2 ** attempt, BACKGROUND_RETRY_MAX_DELAY_MS)
}

export async function runBackgroundRpcWithRetry<T>(
  label: string,
  call: (options: CallOptions) => Promise<T>
): Promise<T> {
  let attempt = 0
  while (true) {
    try {
      return await call({ timeoutMs: BACKGROUND_RPC_TIMEOUT_MS })
    } catch (err) {
      if (!isRetryableBackgroundRpcError(err)) throw err

      const delayMs = getBackgroundRetryDelay(attempt)
      attempt += 1
      logger.warn('RPC', `Background RPC ${label} failed, retrying in ${delayMs}ms`, {
        attempt,
        baseUrl: getApiBaseUrl(),
        error: describeRpcError(err)
      })
      await sleep(delayMs)
    }
  }
}

// Only the main process can distinguish a revoked session from a failed network request.
const authInterceptor: Interceptor = (next) => async (req) => {
  const token = await window.auth.getAccessToken()
  req.signal.throwIfAborted()
  if (token) {
    req.header.set('Authorization', `Bearer ${token}`)
  }

  logger.info('RPC', `→ ${req.service.typeName}.${req.method.name}`)

  try {
    const res = await next(req)
    logger.info('RPC', `← ${req.service.typeName}.${req.method.name}`)
    return res
  } catch (err: unknown) {
    const connectErr = err as { code?: number }
    logger.error('RPC', `✗ ${req.service.typeName}.${req.method.name}`, {
      baseUrl: getApiBaseUrl(),
      error: describeRpcError(err)
    })
    if (connectErr.code === 16 && token && !req.signal.aborted) {
      // 401 Unauthenticated — try refreshing the token
      const refreshed = await refreshAccessToken()
      if (refreshed) {
        const newToken = await window.auth.getAccessToken()
        if (!newToken || req.signal.aborted) throw err
        req.header.set('Authorization', `Bearer ${newToken}`)
        try {
          const retryRes = await next(req)
          logger.info('RPC', `← ${req.service.typeName}.${req.method.name} retry`)
          return retryRes
        } catch (retryErr) {
          logger.error('RPC', `✗ ${req.service.typeName}.${req.method.name} retry`, {
            baseUrl: getApiBaseUrl(),
            error: describeRpcError(retryErr)
          })
          throw retryErr
        }
      }
    }
    throw err
  }
}

// Actual transport, swapped on URL change
let currentTransport: Transport = createConnectTransport({
  baseUrl: getApiBaseUrl(),
  useBinaryFormat: true,
  interceptors: [authInterceptor]
})

// Proxy transport: delegates to currentTransport so existing client references
// stay valid after rebuildTransport() — avoids ES module live-binding issues.
const transport: Transport = {
  unary(method, signal, timeoutMs, header, input, contextValues) {
    const service = method.parent.typeName
    if (
      ['api.v1.WorkspaceService', 'api.v1.SafetyService', 'api.v1.TaskService'].includes(service) ||
      (service === 'api.v1.MessageService' && method.name === 'GetMessage')
    ) {
      const bound = workspaceSignal(signal)
      const canReplay = [
        'ListFollowUps',
        'ChangeFollowUp',
        'PublishFollowUp',
        'GetMessage'
      ].includes(method.name)
      return workspaceRequest(
        bound,
        () =>
          currentTransport.unary(method, bound, timeoutMs ?? 8000, header, input, contextValues),
        (error) => canReplay && isRetryableBackgroundRpcError(error)
      )
    }
    return currentTransport.unary(method, signal, timeoutMs, header, input, contextValues)
  },
  stream(method, signal, timeoutMs, header, input, contextValues) {
    return currentTransport.stream(method, signal, timeoutMs, header, input, contextValues)
  }
}

function rebuildTransport(): void {
  currentTransport = createConnectTransport({
    baseUrl: getApiBaseUrl(),
    useBinaryFormat: true,
    interceptors: [authInterceptor]
  })
}

export function createRpcClient<S extends DescService>(service: S): Client<S> {
  return createClient(service, transport)
}

export const authClient = createClient(AuthService, transport)
export const userClient = createClient(UserService, transport)
export const syncClient = createClient(SyncService, transport)
export const conversationClient = createClient(ConversationService, transport)
export const contactClient = createClient(ContactService, transport)
export const taskClient = createClient(TaskService, transport)
export const activityClient = createClient(ActivityService, transport)
export const workspaceClient = createClient(WorkspaceService, transport)
export const safetyClient = createClient(SafetyService, transport)
export const messageClient = createClient(MessageService, transport)
export const groupClient = createClient(GroupService, transport)
export const mediaClient = createClient(MediaService, transport)
export const agentClient = createClient(AgentService, transport)
