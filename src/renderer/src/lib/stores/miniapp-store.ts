/**
 * Mini App state store.
 *
 * Caches agent Mini App enabled status to avoid repeated RPC calls.
 * Used by the Chat UI to show/hide the Mini App menu button.
 */
import { create } from 'zustand'
import { agentClient, runBackgroundRpcWithRetry } from '@/lib/network/rpc-client'
import { logger } from '@/lib/logger'
import type { AgentInfo, AgentCommandInfo } from '@gen/shared/v1/agent_pb'

interface MiniAppAgentInfo {
  miniAppEnabled: boolean
  miniAppUrl: string
  miniAppPermissions: number
  agentName: string
  agentAvatarUrl: string
  commands: AgentCommandInfo[]
  isSystemAgent: boolean
  fetchedAt: number
}

interface MiniAppState {
  /** Map from agentUserId to cached Mini App info */
  agentMiniAppInfo: Map<number, MiniAppAgentInfo>
  /** Set of agent IDs currently being fetched */
  fetching: Set<number>
  /** Get cached Mini App info for an agent */
  getAgentMiniApp: (agentUserId: number) => MiniAppAgentInfo | undefined
  /** Fetch and cache agent Mini App info */
  fetchAgentMiniApp: (agentUserId: number) => Promise<MiniAppAgentInfo | null>
  /** Update cache from an AgentInfo object */
  updateFromAgentInfo: (agentUserId: number, info: AgentInfo) => void
  /** Load cached agent info from local database */
  loadFromLocalCache: () => Promise<void>
  /** Clear all cached data */
  clear: () => void
}

/** Cache TTL: 24 hours (agent info rarely changes) */
const CACHE_TTL_MS = 24 * 60 * 60 * 1000

export const useMiniAppStore = create<MiniAppState>((set, get) => ({
  agentMiniAppInfo: new Map(),
  fetching: new Set(),

  getAgentMiniApp: (agentUserId) => {
    return get().agentMiniAppInfo.get(agentUserId)
  },

  fetchAgentMiniApp: async (agentUserId) => {
    // Skip if already fetching
    if (get().fetching.has(agentUserId)) return get().agentMiniAppInfo.get(agentUserId) ?? null

    set((s) => ({ fetching: new Set(s.fetching).add(agentUserId) }))

    try {
      const res = await runBackgroundRpcWithRetry(
        `AgentService.GetAgentInfo(${agentUserId})`,
        (options) => agentClient.getAgentInfo({ agentUserId }, options)
      )
      if (!res.agent) return null

      const info: MiniAppAgentInfo = {
        miniAppEnabled: res.agent.miniAppEnabled,
        miniAppUrl: res.agent.miniAppUrl,
        miniAppPermissions: res.agent.miniAppPermissions,
        agentName: res.agent.user?.nickname || res.agent.user?.username || 'Agent',
        agentAvatarUrl: res.agent.user?.avatarUrl || '',
        commands: res.agent.commands || [],
        isSystemAgent: res.agent.isSystemAgent,
        fetchedAt: Date.now()
      }

      set((s) => {
        const newMap = new Map(s.agentMiniAppInfo)
        newMap.set(agentUserId, info)
        const newFetching = new Set(s.fetching)
        newFetching.delete(agentUserId)
        return { agentMiniAppInfo: newMap, fetching: newFetching }
      })

      // Persist to local database
      await persistToLocalCache(agentUserId, info)

      return info
    } catch (err) {
      logger.error('MiniAppStore', `Failed to fetch agent info for ${agentUserId}`, err)
      set((s) => {
        const newFetching = new Set(s.fetching)
        newFetching.delete(agentUserId)
        return { fetching: newFetching }
      })
      return null
    }
  },

  updateFromAgentInfo: (agentUserId, agentInfo) => {
    const info: MiniAppAgentInfo = {
      miniAppEnabled: agentInfo.miniAppEnabled,
      miniAppUrl: agentInfo.miniAppUrl,
      miniAppPermissions: agentInfo.miniAppPermissions,
      agentName: agentInfo.user?.nickname || agentInfo.user?.username || 'Agent',
      agentAvatarUrl: agentInfo.user?.avatarUrl || '',
      commands: agentInfo.commands || [],
      isSystemAgent: agentInfo.isSystemAgent,
      fetchedAt: Date.now()
    }
    set((s) => {
      const newMap = new Map(s.agentMiniAppInfo)
      newMap.set(agentUserId, info)
      return { agentMiniAppInfo: newMap }
    })
    persistToLocalCache(agentUserId, info).catch(() => {})
  },

  loadFromLocalCache: async () => {
    try {
      const agents = await window.api.db.agents.getAll()
      if (!agents || agents.length === 0) return

      const newMap = new Map<number, MiniAppAgentInfo>()
      for (const a of agents as Array<{
        agent_id: number
        commands: string | null
        is_system_agent: number
        mini_app_enabled: number
        updated_at: number
      }>) {
        let commands: AgentCommandInfo[] = []
        if (a.commands) {
          try {
            const parsed = JSON.parse(a.commands)
            if (Array.isArray(parsed)) commands = parsed
          } catch {
            /* ignore */
          }
        }
        newMap.set(a.agent_id, {
          miniAppEnabled: a.mini_app_enabled === 1,
          miniAppUrl: '',
          miniAppPermissions: 0,
          agentName: '',
          agentAvatarUrl: '',
          commands,
          isSystemAgent: a.is_system_agent === 1,
          fetchedAt: Date.now()
        })
      }
      set({ agentMiniAppInfo: newMap })
      logger.info('MiniAppStore', `Loaded ${newMap.size} agents from local cache`)
    } catch (err) {
      logger.error('MiniAppStore', 'Failed to load local cache', err)
    }
  },

  clear: () => set({ agentMiniAppInfo: new Map(), fetching: new Set() })
}))

/** Persist agent info to local database */
async function persistToLocalCache(agentUserId: number, info: MiniAppAgentInfo): Promise<void> {
  try {
    await window.api.db.agents.upsert({
      agent_id: agentUserId,
      description: null,
      commands:
        info.commands.length > 0
          ? JSON.stringify(
              info.commands.map((c) => ({ command: c.command, description: c.description }))
            )
          : null,
      creator_id: null,
      status: null,
      created_at: null,
      updated_at: info.fetchedAt,
      is_system_agent: info.isSystemAgent ? 1 : 0,
      mini_app_enabled: info.miniAppEnabled ? 1 : 0
    })
  } catch (err) {
    logger.error('MiniAppStore', `Failed to persist agent ${agentUserId}`, err)
  }
}

/**
 * Ensure agent Mini App info is fresh.
 * When force=true, always fetch from server (e.g. when viewing agent profile).
 * Otherwise fetches only if not cached or TTL expired (stale-while-revalidate).
 */
export function ensureAgentMiniAppInfo(agentUserId: number, force = false): void {
  const store = useMiniAppStore.getState()
  const cached = store.agentMiniAppInfo.get(agentUserId)
  if (force || !cached || Date.now() - cached.fetchedAt > CACHE_TTL_MS) {
    store.fetchAgentMiniApp(agentUserId)
  }
}
