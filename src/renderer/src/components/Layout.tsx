import { useEffect } from 'react'
import { toast } from 'sonner'
import Sidebar from './Sidebar'
import ConversationList from './ConversationList'
import Chat from '@/pages/Chat'
import Contacts, { AddContactModal } from '@/pages/Contacts'
import Agents from '@/pages/Agents'
import Settings from '@/pages/Settings'
import MiniAppManager from './MiniAppManager'
import { initialize } from '@/lib/init'
import { useAuthStore } from '@/lib/stores/auth-store'
import { useNavStore } from '@/lib/stores/nav-store'
import { useMiniAppManagerStore } from '@/lib/stores/miniapp-manager-store'
import { isMac } from '@/lib/ui-utils'
import { logger } from '@/lib/logger'

const MINI_APP_PANEL_EXIT_MS = 220

export default function Layout() {
  const activePage = useNavStore((s) => s.activePage)
  const showAddContact = useNavStore((s) => s.showAddContact)
  const setShowAddContact = useNavStore((s) => s.setShowAddContact)
  const userId = useAuthStore((s) => s.userId)
  const miniAppSessions = useMiniAppManagerStore((s) => s.sessions)
  const isMiniAppPanelClosing = useMiniAppManagerStore((s) => s.isPanelClosing)
  const panelWidth = useMiniAppManagerStore((s) => s.panelWidth)
  const hasMiniApps = miniAppSessions.length > 0
  const renderMiniAppManager = hasMiniApps || isMiniAppPanelClosing

  useEffect(() => {
    initialize().catch((err) => logger.error('Layout', 'Init failed', err))
  }, [userId])

  useEffect(() => {
    if (hasMiniApps) {
      void window.api.window.setMainExtraWidth(panelWidth)
      return
    }

    if (!isMiniAppPanelClosing) {
      void window.api.window.setMainExtraWidth(0)
      return
    }

    const timer = window.setTimeout(() => {
      void window.api.window.setMainExtraWidth(0)
    }, MINI_APP_PANEL_EXIT_MS)

    return () => window.clearTimeout(timer)
  }, [hasMiniApps, isMiniAppPanelClosing, panelWidth])

  useEffect(() => {
    return () => {
      void window.api.window.setMainExtraWidth(0)
    }
  }, [])

  return (
    <div className="flex h-screen">
      {isMac() && <div className="titlebar-drag fixed top-0 left-0 right-0 h-8 z-titlebar" />}

      <Sidebar />

      <div className="flex-1 flex min-w-0">
        <main className="flex-1 min-w-0 overflow-hidden">
          {activePage === 'chat' && (
            <div className="flex h-full min-w-0">
              <ConversationList />
              <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
                <Chat />
              </div>
            </div>
          )}

          {activePage === 'contacts' && <Contacts />}
          {activePage === 'agents' && <Agents />}
          {activePage === 'settings' && <Settings />}
        </main>

        {renderMiniAppManager && <MiniAppManager closing={isMiniAppPanelClosing} />}
      </div>

      {showAddContact && (
        <AddContactModal
          onClose={() => setShowAddContact(false)}
          onToast={(msg) => toast.success(msg)}
        />
      )}
    </div>
  )
}
