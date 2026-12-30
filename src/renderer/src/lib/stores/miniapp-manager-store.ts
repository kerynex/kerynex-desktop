import { create } from 'zustand'
import { logger } from '@/lib/logger'
import {
  buildMiniAppDedupeKey,
  openMiniAppView,
  openMiniAppWindow,
  prepareMiniAppSession,
  type MiniAppSessionPayload
} from '@/lib/miniapp'

export type MiniAppSessionMode = 'docked' | 'windowed'

export interface MiniAppSession extends MiniAppSessionPayload {
  mode: MiniAppSessionMode
  title: string
  iconUrl: string
  pendingDock?: boolean
}

const MINI_APP_PANEL_EXIT_MS = 220

interface MiniAppManagerState {
  sessions: MiniAppSession[]
  closingSessions: MiniAppSession[]
  activeSessionId: string | null
  isOpening: boolean
  isPanelClosing: boolean
  panelWidth: number
  openSession: (agentUserId: number, conversationId: string, startParam?: string) => Promise<void>
  activateSession: (sessionId: string) => void
  closeSession: (sessionId: string) => void
  undockSession: (sessionId: string) => Promise<void>
  dockSession: (sessionId: string) => void
  focusSessionWindow: (sessionId: string) => Promise<void>
  markWindowClosed: (sessionId: string) => void
  setPanelWidth: (width: number) => void
}

function toSession(payload: MiniAppSessionPayload, mode: MiniAppSessionMode): MiniAppSession {
  return {
    ...payload,
    mode,
    title: payload.agentName,
    iconUrl: payload.agentAvatarUrl
  }
}

function getNextActiveSessionId(sessions: MiniAppSession[], closingId: string): string | null {
  const docked = sessions.filter((session) => session.mode === 'docked' && session.instanceId !== closingId)
  return docked.at(-1)?.instanceId ?? null
}

export const useMiniAppManagerStore = create<MiniAppManagerState>((set, get) => ({
  sessions: [],
  closingSessions: [],
  activeSessionId: null,
  isOpening: false,
  isPanelClosing: false,
  panelWidth: 420,

  openSession: async (agentUserId, conversationId, startParam = '') => {
    const existing = get().sessions.find(
      (session) => session.dedupeKey === buildMiniAppDedupeKey(agentUserId, conversationId, startParam)
    )

    if (existing) {
      if (existing.mode === 'windowed') {
        try {
          await openMiniAppWindow(existing)
        } catch (err) {
          logger.error('MiniAppManagerStore', 'Failed to focus existing mini app window', err)
          throw err
        }
      }
      set({ activeSessionId: existing.instanceId })
      return
    }

    set({ isOpening: true })
    try {
      const payload = await prepareMiniAppSession(agentUserId, conversationId, startParam)
      await openMiniAppView(payload, 'docked')
      const session = toSession(payload, 'docked')
      set((state) => ({
        sessions: [...state.sessions, session],
        closingSessions: [],
        activeSessionId: session.instanceId,
        isOpening: false,
        isPanelClosing: false
      }))
    } catch (err) {
      set({ isOpening: false })
      throw err
    }
  },

  activateSession: (sessionId) => {
    set({ activeSessionId: sessionId })
  },

  closeSession: (sessionId) => {
    const session = get().sessions.find((item) => item.instanceId === sessionId)
    if (session) {
      window.miniApp.close(sessionId)
    }
    set((state) => {
      const nextSessions = state.sessions.filter((item) => item.instanceId !== sessionId)
      const isClosingLastSession = nextSessions.length === 0 && state.sessions.length > 0
      return {
        sessions: nextSessions,
        closingSessions: isClosingLastSession ? state.sessions : state.closingSessions,
        isPanelClosing: isClosingLastSession,
        activeSessionId:
          state.activeSessionId === sessionId
            ? getNextActiveSessionId(state.sessions, sessionId)
            : state.activeSessionId
      }
    })
    if (get().sessions.length === 0) {
      window.setTimeout(() => {
        if (get().sessions.length === 0) {
          set({ closingSessions: [], isPanelClosing: false })
        }
      }, MINI_APP_PANEL_EXIT_MS)
    }
  },

  undockSession: async (sessionId) => {
    const session = get().sessions.find((item) => item.instanceId === sessionId)
    if (!session) return
    try {
      await openMiniAppWindow(session)
      set((state) => ({
        sessions: state.sessions.map((item) =>
          item.instanceId === sessionId
            ? { ...item, mode: 'windowed', pendingDock: false }
            : item
        ),
        activeSessionId:
          state.activeSessionId === sessionId
            ? getNextActiveSessionId(state.sessions, sessionId)
            : state.activeSessionId
      }))
    } catch (err) {
      logger.error('MiniAppManagerStore', 'Failed to undock mini app session', err)
      throw err
    }
  },

  dockSession: (sessionId) => {
    const session = get().sessions.find((item) => item.instanceId === sessionId)
    if (!session) return
    set((state) => ({
      sessions: state.sessions.map((item) =>
        item.instanceId === sessionId ? { ...item, mode: 'docked', pendingDock: false } : item
      ),
      activeSessionId: sessionId
    }))
    if (session.mode === 'windowed') {
      void window.miniApp.dock(sessionId)
    }
  },

  focusSessionWindow: async (sessionId) => {
    await window.miniApp.focus(sessionId)
  },

  markWindowClosed: (sessionId) => {
    set((state) => {
      const session = state.sessions.find((item) => item.instanceId === sessionId)
      if (!session) return state
      if (session.pendingDock) {
        return {
          sessions: state.sessions.map((item) =>
            item.instanceId === sessionId
              ? { ...item, mode: 'docked', pendingDock: false }
              : item
          ),
          activeSessionId: sessionId
        }
      }
      if (session.mode !== 'windowed') {
        const nextSessions = state.sessions.filter((item) => item.instanceId !== sessionId)
        const isClosingLastSession = nextSessions.length === 0 && state.sessions.length > 0
        return {
          sessions: nextSessions,
          closingSessions: isClosingLastSession ? state.sessions : state.closingSessions,
          isPanelClosing: isClosingLastSession,
          activeSessionId:
            state.activeSessionId === sessionId
              ? getNextActiveSessionId(state.sessions, sessionId)
              : state.activeSessionId
        }
      }
      return {
        sessions: state.sessions.map((item) =>
          item.instanceId === sessionId ? { ...item, mode: 'docked' } : item
        ),
        activeSessionId: sessionId
      }
    })
    if (get().sessions.length === 0) {
      window.setTimeout(() => {
        if (get().sessions.length === 0) {
          set({ closingSessions: [], isPanelClosing: false })
        }
      }, MINI_APP_PANEL_EXIT_MS)
    }
  },

  setPanelWidth: (width) => {
    set({ panelWidth: Math.max(360, Math.min(720, Math.round(width))) })
  }
}))
