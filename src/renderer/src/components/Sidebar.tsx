import { useState, useEffect, useRef } from 'react'
import { Bot, MessageSquare, Users, Settings, Sun, Moon, Wifi, WifiOff } from 'lucide-react'
import { useUserStore } from '@/lib/stores/user-store'
import { useContactStore } from '@/lib/stores/contact-store'
import { useConversationStore } from '@/lib/stores/conversation-store'
import { useNetStatusStore } from '@/lib/network/net-status'
import { useNavStore, type NavPage } from '@/lib/stores/nav-store'
import { isMac } from '@/lib/ui-utils'
import { useI18n } from '@/lib/i18n'
import { formatUnreadBadge } from '@/lib/unread-utils'
import ProfilePopover from './ProfilePopover'
import Avatar from './Avatar'

export default function Sidebar() {
  const { t } = useI18n()
  const [dark, setDark] = useState(() => {
    const saved = localStorage.getItem('theme')
    if (saved) return saved === 'dark'
    return window.matchMedia('(prefers-color-scheme: dark)').matches
  })
  const [profileOpen, setProfileOpen] = useState(false)
  const avatarRef = useRef<HTMLDivElement>(null)
  const myProfile = useUserStore((s) => s.myProfile)
  const myUserId = myProfile?.user_id
  const pendingCount = useContactStore((s) => s.getPendingIncomingCount(myUserId))
  const totalUnread = useConversationStore((s) =>
    s.conversations.reduce((sum, conv) => sum + s.getBadgeUnreadCount(conv), 0)
  )
  const netStatus = useNetStatusStore((s) => s.status)
  const activePage = useNavStore((s) => s.activePage)
  const setActivePage = useNavStore((s) => s.setActivePage)

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
    localStorage.setItem('theme', dark ? 'dark' : 'light')
    window.api.window.setThemeSource(dark ? 'dark' : 'light')
  }, [dark])

  const topNavItems = [
    { icon: MessageSquare, label: t('sidebar.messages'), page: 'chat' as NavPage, badge: totalUnread },
    { icon: Users, label: t('sidebar.contacts'), page: 'contacts' as NavPage, badge: pendingCount },
    { icon: Bot, label: t('common.agent'), page: 'agents' as NavPage, badge: 0 }
  ]

  return (
    <aside className={`w-[72px] flex flex-col items-center ${isMac() ? 'pt-14' : 'pt-3'} pb-3 bg-[var(--muted)] border-r shrink-0`}>
      {/* Top: Account */}
      <div
        ref={avatarRef}
        className="titlebar-no-drag p-1.5 rounded-xl cursor-pointer hover:bg-[var(--accent)] transition-colors"
        title={myProfile?.nickname || 'User'}
        onClick={() => setProfileOpen(!profileOpen)}
      >
        <Avatar
          userId={myProfile?.user_id || 0}
          nickname={myProfile?.nickname}
          avatarUrl={myProfile?.avatar_url}
          size="sm"
        />
      </div>

      {/* Middle: Navigation */}
      <div className="flex flex-col items-center gap-1.5 mt-3">
        {topNavItems.map(({ icon: Icon, label, page, badge }) => (
          <button
            key={page}
            title={label}
            onClick={() => setActivePage(page)}
            className={`titlebar-no-drag w-10 h-10 flex items-center justify-center rounded-xl transition-colors relative ${
              activePage === page
                ? 'text-[var(--primary)] bg-[var(--primary)]/10'
                : 'text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]'
            }`}
          >
            <Icon size={20} />
            {badge && badge > 0 ? (
              <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 bg-red-500 text-white rounded-full text-[10px] flex items-center justify-center px-1">
                {formatUnreadBadge(badge)}
              </span>
            ) : null}
          </button>
        ))}
      </div>

      <div className="flex-1" />

      {/* Bottom: System area */}
      <div className="flex flex-col items-center">
        {/* Settings */}
        <button
          title={t('common.settings')}
          onClick={() => setActivePage('settings')}
          className={`titlebar-no-drag w-10 h-10 flex items-center justify-center rounded-xl transition-colors relative ${
            activePage === 'settings'
              ? 'text-[var(--primary)] bg-[var(--primary)]/10'
              : 'text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]'
          }`}
        >
          <Settings size={20} />
        </button>

        {/* Divider */}
        <div className="w-6 h-px bg-[var(--border)] my-1.5" />

        {/* Network + Theme group */}
        <div className="flex flex-col items-center gap-0.5">
          {/* Network status */}
          <div
            className="titlebar-no-drag w-8 h-8 flex items-center justify-center"
            title={netStatus === 'online' ? t('sidebar.network.online') : netStatus === 'reconnecting' ? t('sidebar.network.reconnecting') : t('sidebar.network.offline')}
          >
            {netStatus === 'online' ? (
              <Wifi size={14} className="text-green-500" />
            ) : (
              <WifiOff size={14} className={netStatus === 'reconnecting' ? 'text-yellow-500 animate-pulse' : 'text-[var(--muted-foreground)] opacity-50'} />
            )}
          </div>

          {/* Theme toggle */}
          <button
            onClick={() => setDark(!dark)}
            className="titlebar-no-drag w-8 h-8 flex items-center justify-center rounded-lg text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)] transition-colors"
            title={dark ? t('sidebar.theme.light') : t('sidebar.theme.dark')}
          >
            {dark ? <Sun size={15} /> : <Moon size={15} />}
          </button>
        </div>
      </div>

      {/* Profile popover */}
      <ProfilePopover open={profileOpen} onClose={() => setProfileOpen(false)} anchorRef={avatarRef} />
    </aside>
  )
}
