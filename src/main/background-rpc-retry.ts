import { Code, ConnectError, type CallOptions } from '@connectrpc/connect'
import { getApiBaseUrl } from './network-config'
import { mainLogger } from './file-logger'

const BACKGROUND_RPC_TIMEOUT_MS = 15_000
const BACKGROUND_RETRY_INITIAL_DELAY_MS = 500
const BACKGROUND_RETRY_MAX_DELAY_MS = 10_000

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

export function isRetryableMainBackgroundRpcError(err: unknown): boolean {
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

export async function runMainBackgroundRpcWithRetry<T>(
  label: string,
  call: (options: CallOptions) => Promise<T>
): Promise<T> {
  let attempt = 0
  while (true) {
    try {
      return await call({ timeoutMs: BACKGROUND_RPC_TIMEOUT_MS })
    } catch (err) {
      if (!isRetryableMainBackgroundRpcError(err)) throw err

      const delayMs = getBackgroundRetryDelay(attempt)
      attempt += 1
      mainLogger.warn('RPC', `Background RPC ${label} failed, retrying in ${delayMs}ms`, {
        attempt,
        baseUrl: getApiBaseUrl(),
        error: describeRpcError(err)
      })
      await sleep(delayMs)
    }
  }
}
