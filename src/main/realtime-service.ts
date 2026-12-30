import { getApiBaseUrl } from './network-config'
import { mainAuthClient, runMainBackgroundRpcWithRetry } from './rpc-client'
import { fetchDifference } from './sync-engine'
import { mainWsClient } from './ws-client'
import { mainLogger } from './file-logger'
import { normalizeGatewayWsUrl } from '../shared/service-config'

let generation = 0
let startPromise: Promise<{ ok: boolean; wsUrl?: string }> | null = null

export async function startRealtime(): Promise<{ ok: boolean; wsUrl?: string }> {
  if (startPromise) return startPromise

  const owner = generation
  startPromise = (async () => {
    try {
      await fetchDifference()
      if (owner !== generation) return { ok: false }
      const configRes = await runMainBackgroundRpcWithRetry(
        'AuthService.GetClientConfig',
        (options) => {
          if (owner !== generation) throw new Error('Realtime stopped')
          return mainAuthClient.getClientConfig({}, options)
        }
      )
      if (owner !== generation) return { ok: false }
      const wsUrl = normalizeGatewayWsUrl(configRes.gateway?.wsUrl ?? '', getApiBaseUrl())
      mainWsClient.connect(wsUrl)
      return { ok: true, wsUrl }
    } catch (err) {
      mainLogger.error('Realtime', 'Failed to start realtime', err)
      return { ok: false }
    } finally {
      if (owner === generation) startPromise = null
    }
  })()

  return startPromise
}

export function stopRealtime(): void {
  generation++
  startPromise = null
  mainWsClient.disconnect()
}
