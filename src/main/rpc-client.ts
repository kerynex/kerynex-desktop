import { createClient, type Client, type Interceptor, type Transport } from '@connectrpc/connect'
import { createConnectTransport } from '@connectrpc/connect-node'
import type { DescService } from '@bufbuild/protobuf'
import { ActivityService } from '../generated/api/v1/activity_service_pb'
import { AuthService } from '../generated/api/v1/auth_service_pb'
import { SyncService } from '../generated/api/v1/sync_service_pb'
import { ConversationService } from '../generated/api/v1/conversation_service_pb'
import { getAccessToken, refreshAccessToken, sessionGuard } from './auth-session'
import { getApiBaseUrl } from './network-config'
import { mainLogger } from './file-logger'
export {
  isRetryableMainBackgroundRpcError,
  runMainBackgroundRpcWithRetry
} from './background-rpc-retry'

function describeRpcError(err: unknown): Record<string, unknown> {
  const e = err as { code?: number; status?: number; cause?: { status?: number } }
  return { code: e?.code, status: e?.status ?? e?.cause?.status }
}

const authInterceptor: Interceptor = (next) => async (req) => {
  const active = sessionGuard()
  const token = getAccessToken()
  if (token) req.header.set('Authorization', `Bearer ${token}`)

  try {
    return await next(req)
  } catch (err: unknown) {
    const connectErr = err as { code?: number }
    mainLogger.error('RPC', `${req.service.typeName}.${req.method.name} failed`, {
      baseUrl: getApiBaseUrl(),
      error: describeRpcError(err)
    })
    if (connectErr.code === 16 && token && active()) {
      const refreshed = await refreshAccessToken()
      const nextToken = getAccessToken()
      if (active() && refreshed && nextToken) {
        req.header.set('Authorization', `Bearer ${nextToken}`)
        try {
          return await next(req)
        } catch (retryErr) {
          mainLogger.error('RPC', `${req.service.typeName}.${req.method.name} retry failed`, {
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

let currentTransport: Transport = createConnectTransport({
  httpVersion: '1.1',
  baseUrl: getApiBaseUrl(),
  useBinaryFormat: true,
  interceptors: [authInterceptor]
})

const transport: Transport = {
  unary(method, signal, timeoutMs, header, input, contextValues) {
    return currentTransport.unary(method, signal, timeoutMs, header, input, contextValues)
  },
  stream(method, signal, timeoutMs, header, input, contextValues) {
    return currentTransport.stream(method, signal, timeoutMs, header, input, contextValues)
  }
}

export function rebuildMainTransport(): void {
  currentTransport = createConnectTransport({
    httpVersion: '1.1',
    baseUrl: getApiBaseUrl(),
    useBinaryFormat: true,
    interceptors: [authInterceptor]
  })
}

export function createMainRpcClient<S extends DescService>(service: S): Client<S> {
  return createClient(service, transport)
}

export const mainActivityClient = createClient(ActivityService, transport)
export const mainAuthClient = createClient(AuthService, transport)
export const mainSyncClient = createClient(SyncService, transport)
export const mainConversationClient = createClient(ConversationService, transport)
