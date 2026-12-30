import { create } from 'zustand'
import { authClient, runBackgroundRpcWithRetry } from '@/lib/network/rpc-client'
import { logger } from '@/lib/logger'
import { serviceFeatures, type ResolvedServiceConfig } from '@shared/service-config'
import type { ReactionConfig } from '@gen/shared/v1/reaction_pb'

export interface LoginConfigState {
  emailEnabled: boolean
  phoneEnabled: boolean
}

interface ClientConfigState {
  features: ReturnType<typeof serviceFeatures>
  loginConfig: LoginConfigState | null
  gatewayWsUrl: string | null
  loading: boolean
  loaded: boolean
  blocked: boolean
  reactionConfig: ReactionConfig | null
  refreshClientConfig: (opts?: { background?: boolean }) => Promise<void>
  applyResolvedConfig: (config: ResolvedServiceConfig) => void
}

export const useClientConfigStore = create<ClientConfigState>((set, get) => ({
  features: serviceFeatures(),
  loginConfig: null,
  gatewayWsUrl: null,
  loading: false,
  loaded: false,
  blocked: false,
  reactionConfig: null,

  applyResolvedConfig: (config) => {
    set({
      blocked: false,
      features: config.features,
      gatewayWsUrl: config.gatewayWsUrl,
      loginConfig: config.login,
      reactionConfig: null,
      loading: false,
      loaded: true
    })
  },

  refreshClientConfig: async (opts) => {
    if (get().loading || get().blocked) return
    set({ loading: true })
    try {
      let features = serviceFeatures()
      const onHeader = (headers: Headers) => { features = serviceFeatures(headers) }
      const res = opts?.background
        ? await runBackgroundRpcWithRetry('AuthService.GetClientConfig', (options) =>
            authClient.getClientConfig({}, { ...options, onHeader })
          )
        : await authClient.getClientConfig({}, { onHeader })
      set({
        features,
        gatewayWsUrl: res.gateway?.wsUrl || null,
        reactionConfig: res.reactions ?? null,
        loginConfig: {
          emailEnabled: !!res.login?.emailEnabled,
          phoneEnabled: !!res.login?.phoneEnabled
        },
        loading: false,
        loaded: true
      })
    } catch (err) {
      logger.error('ClientConfig', 'Failed to get client config', err)
      set({
        gatewayWsUrl: null,
        loginConfig: {
          emailEnabled: false,
          phoneEnabled: false
        },
        loading: false,
        loaded: true
      })
    }
  }
}))
