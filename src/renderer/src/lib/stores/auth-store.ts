import { resetWorkspaceSession } from '../network/workspace-session'
import { create } from 'zustand'
import { authClient, setApiBaseUrl } from '@/lib/network/rpc-client'
import { logger } from '@/lib/logger'
import { useConversationStore } from './conversation-store'
import { useContactStore } from './contact-store'
import { useGroupStore } from './group-store'
import { useUserStore } from './user-store'
import { useMessageStore } from './message-store'
import { resetSyncState } from '@/lib/sync/sync-engine'

export interface AuthState {
  isLoggedIn: boolean
  isNewUser: boolean
  isLoading: boolean
  userId: number | null
  setLoggedIn: (userId: number, isNew?: boolean) => void
  logout: () => Promise<void>
  checkAuth: () => Promise<void>
}

let checkAuthRunning = false

export const useAuthStore = create<AuthState>((set) => ({
  isLoggedIn: false,
  isNewUser: false,
  isLoading: true,
  userId: null,

  setLoggedIn: (userId, isNew = false) => {
    resetWorkspaceSession()
    // Clear all in-memory stores before switching user
    useConversationStore.getState().setConversations([])
    useContactStore.getState().setContacts([])
    useContactStore.getState().setPendingRequests([])
    useContactStore.getState().setBlockedUsers([])
    useGroupStore.getState().setGroups([])
    useUserStore.getState().clearMyProfile()
    useMessageStore.getState().clear()
    resetSyncState()
    set({ isLoggedIn: true, isNewUser: isNew, userId, isLoading: false })
  },

  logout: async () => {
    resetWorkspaceSession()
    try {
      await authClient.logout({})
    } catch (err) {
      logger.warn('Auth', 'Logout RPC failed', err)
    }
    await window.api.realtime.stop()
    await window.api.db.closeUserDb()
    useConversationStore.getState().setConversations([])
    useContactStore.getState().setContacts([])
    useContactStore.getState().setPendingRequests([])
    useContactStore.getState().setBlockedUsers([])
    useGroupStore.getState().setGroups([])
    useUserStore.getState().clearMyProfile()
    useMessageStore.getState().clear()
    // Transition to login window last — skip set() to avoid flash
    window.auth.logout()
  },

  checkAuth: async () => {
    if (checkAuthRunning) return
    checkAuthRunning = true
    try {
      // Load custom RPC URL before any RPC calls
      try {
        const serviceConfig = await window.api.network.getConfig()
        setApiBaseUrl(serviceConfig.apiBaseUrl)
      } catch {
        logger.warn('Auth', 'Failed to load service configuration, using default')
      }

      logger.info('Auth', `Restoring session from userData: ${await window.api.getUserDataPath()}`)
      const result = await window.auth.checkSession()
      if (result.loggedIn && result.userId) {
        resetWorkspaceSession()
        set({ isLoggedIn: true, userId: result.userId, isLoading: false })
        return
      }
    } catch (err) {
      logger.error('Auth', 'checkAuth failed', err)
    } finally {
      checkAuthRunning = false
    }
    set({ isLoggedIn: false, isLoading: false })
  }
}))

export function startTokenRefreshTimer(expiresInSeconds: number): void {
  logger.debug('Auth', `Token refresh is managed by main process, expiresIn=${expiresInSeconds}s`)
}
