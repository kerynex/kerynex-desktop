import { is } from '@electron-toolkit/utils'
import { createClient } from '@connectrpc/connect'
import { createConnectTransport } from '@connectrpc/connect-node'
import { AuthService } from '../generated/api/v1/auth_service_pb'
import {
  isDesktopServiceAllowed,
  normalizeApiBaseUrl,
  normalizeGatewayWsUrl,
  serviceFeatures,
  type ResolvedServiceConfig
} from '../shared/service-config'
import { getDefaultApiBaseUrl } from './network-config'

const CONFIG_PROBE_TIMEOUT_MS = 10_000

export async function resolveServiceConfig(apiBaseUrl: string): Promise<ResolvedServiceConfig> {
  const normalizedApiBaseUrl = normalizeApiBaseUrl(apiBaseUrl)
  if (!isDesktopServiceAllowed(normalizedApiBaseUrl, is.dev)) {
    throw new Error('An HTTPS API base address is required')
  }
  const transport = createConnectTransport({
    httpVersion: '1.1',
    baseUrl: normalizedApiBaseUrl,
    useBinaryFormat: true
  })
  const client = createClient(AuthService, transport)
  let features = serviceFeatures()
  const response = await client.getClientConfig({}, {
    timeoutMs: CONFIG_PROBE_TIMEOUT_MS,
    onHeader: (headers) => { features = serviceFeatures(headers) }
  })
  const gatewayWsUrl = normalizeGatewayWsUrl(response.gateway?.wsUrl ?? '', normalizedApiBaseUrl)
  const defaultApiBaseUrl = getDefaultApiBaseUrl()

  return {
    features,
    apiBaseUrl: normalizedApiBaseUrl,
    defaultApiBaseUrl,
    isCustom: normalizedApiBaseUrl !== defaultApiBaseUrl,
    gatewayWsUrl,
    login: {
      emailEnabled: !!response.login?.emailEnabled,
      phoneEnabled: !!response.login?.phoneEnabled
    }
  }
}
