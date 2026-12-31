import { useState, useMemo, useRef, useEffect } from 'react'
import { Search, VolumeX, Plus, Users, UserPlus } from 'lucide-react'
import { useConversationStore, type ConversationItem } from '@/lib/stores/conversation-store'
import { useUserStore } from '@/lib/stores/user-store'
import { useGroupStore } from '@/lib/stores/group-store'
import { useNavStore } from '@/lib/stores/nav-store'
import { isMac } from '@/lib/ui-utils'
import { useMiniAppStore, ensureAgentMiniAppInfo } from '@/lib/stores/miniapp-store'
import CreateGroupDialog from '@/components/CreateGroupDialog'
import Avatar from '@/components/Avatar'
import { getAgentBadge } from '@/lib/avatar-utils'
import { formatUnreadBadge } from '@/lib/unread-utils'
import { ConversationType } from '@gen/shared/v1/conversation_pb'
import { AccountType } from '@gen/shared/v1/user_pb'
import { useI18n } from '@/lib/i18n'
import { emojiText } from '@/lib/emoji'

function formatTime(ts: number | null, yesterday: string): string {
  if (!ts) return ''
  const d = new Date(ts)
  const now = new Date()
  const diff = now.getTime() - d.getTime()
  if (diff < 86400000 && d.getDate() === now.getDate()) {
    return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`
  }
  if (diff < 172800000) return yesterday
  return `${d.getMonth() + 1}/${d.getDate()}`
}

export default function ConversationList() {
  const { t } = useI18n()
  const [search, setSearch] = useState('')
  const [showCreateGroup, setShowCreateGroup] = useState(false)
  const [showPlusMenu, setShowPlusMenu] = useState(false)
  const plusMenuRef = useRef<HTMLDivElement>(null)
  const conversations = useConversationStore((s) => s.conversations)
  const selectedId = useConversationStore((s) => s.selectedId)
  const selectConversation = useConversationStore((s) => s.selectConversation)
  const getUnreadCount = useConversationStore((s) => s.getUnreadCount)
  const getAgentMiniApp = useMiniAppStore((s) => s.getAgentMiniApp)
  const getUserDisplay = useUserStore((s) => s.getUserDisplay)
  const getGroupDisplay = useGroupStore((s) => s.getGroupDisplay)

  // Ensure agent info is loaded for all agent conversations
  useEffect(() => {
    for (const c of conversations) {
      if (c.conversation_type !== ConversationType.GROUP && c.peer_id) {
        const u = useUserStore.getState().getUserDisplay(c.peer_id)
        if (u.account_type === AccountType.AGENT) {
          ensureAgentMiniAppInfo(c.peer_id)
        }
      }
    }
  }, [conversations])

  // Close plus menu on outside click
  useEffect(() => {
    if (!showPlusMenu) return
    const handler = (e: MouseEvent) => {
      if (plusMenuRef.current && !plusMenuRef.current.contains(e.target as Node)) {
        setShowPlusMenu(false)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [showPlusMenu])

  const filtered = useMemo(() => {
    if (!search) return conversations
    const q = search.toLowerCase()
    return conversations.filter((c) => {
      const display = c.conversation_type === ConversationType.GROUP
        ? getGroupDisplay(c.peer_id!)
        : getUserDisplay(c.peer_id!)
      const name = 'name' in display ? display.name : display.nickname
      return (name || '').toLowerCase().includes(q)
    })
  }, [conversations, search, getUserDisplay, getGroupDisplay])

  const getDisplay = (c: ConversationItem) => {
    if (c.conversation_type === ConversationType.GROUP) {
      const g = getGroupDisplay(c.peer_id!)
      return { name: g.name, avatar: g.name?.charAt(0) || t('sidebar.contacts').charAt(0), avatar_url: g.avatar_url, account_type: null as number | null, badge: 'group' as const }
    }
    const u = getUserDisplay(c.peer_id!)
    const agentInfo = u.account_type === AccountType.AGENT ? getAgentMiniApp(c.peer_id!) : undefined
    const badge = getAgentBadge(u.account_type, agentInfo?.isSystemAgent)
    return { name: u.nickname, avatar: u.nickname?.charAt(0) || '?', avatar_url: u.avatar_url, account_type: u.account_type, badge }
  }

  return (
    <aside className="w-[var(--conversation-list-width)] flex flex-col border-r bg-[var(--background)] shrink-0">
      <div className={`${isMac() ? 'pt-10' : 'pt-3'} px-3 pb-3 flex items-center gap-2 relative z-titlebar-content`}>
        <div className="titlebar-no-drag relative flex-1">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted-foreground)]" />
          <input
            type="text"
            placeholder={t('common.search')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label={t('conversation.searchAria')}
            spellCheck={false}
            className="w-full bg-[var(--muted)] rounded-lg pl-9 pr-3 py-2 text-sm outline-none"
          />
        </div>
        <div className="relative" ref={plusMenuRef}>
          <button
            onClick={() => setShowPlusMenu((v) => !v)}
            className={`titlebar-no-drag p-2 rounded-xl transition-colors shrink-0 ${
              showPlusMenu
                ? 'bg-[var(--primary)]/10 text-[var(--primary)]'
                : 'bg-[var(--muted)] hover:bg-[var(--border)] text-[var(--muted-foreground)]'
            }`}
            title={t('conversation.new')}
          >
            <Plus size={16} />
          </button>
          {showPlusMenu && (
            <div className="absolute right-0 top-full mt-2 w-[170px] bg-[var(--popover)] border border-[var(--popover-border)] rounded-xl shadow-popover py-1 z-floating">
              <button
                className="w-full flex items-center gap-3 px-3 h-11 text-sm text-[var(--foreground)] hover:bg-[var(--primary)]/5 transition-colors rounded-lg mx-0"
                onClick={() => { setShowPlusMenu(false); setShowCreateGroup(true) }}
              >
                <Users size={16} className="text-[var(--muted-foreground)]" />
                {t('conversation.createGroup')}
              </button>
              <button
                className="w-full flex items-center gap-3 px-3 h-11 text-sm text-[var(--foreground)] hover:bg-[var(--primary)]/5 transition-colors rounded-lg mx-0"
                onClick={() => { setShowPlusMenu(false); useNavStore.getState().setShowAddContact(true) }}
              >
                <UserPlus size={16} className="text-[var(--muted-foreground)]" />
                {t('conversation.addFriend')}
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto">
        {filtered.length === 0 && (
          <p className="text-center text-sm text-[var(--muted-foreground)] mt-8">
            {search ? t('conversation.noMatches') : t('conversation.empty')}
          </p>
        )}
        {filtered.map((conv) => {
          const display = getDisplay(conv)
          const unread = getUnreadCount(conv)
          return (
            <div
              key={conv.conversation_id}
              role="button"
              tabIndex={0}
              onClick={() => selectConversation(conv.conversation_id)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectConversation(conv.conversation_id) } }}
              className={`flex items-center gap-3 px-4 py-3 cursor-pointer transition-colors relative ${
                selectedId === conv.conversation_id
                  ? 'bg-[var(--primary)]/8'
                  : 'hover:bg-[var(--muted)]/50'
              }`}
            >
              {/* Avatar */}
              <Avatar
                userId={conv.peer_id!}
                nickname={display.name}
                avatarUrl={display.avatar_url}
                size="md"
                badge={display.badge}
              />

              {/* Info */}
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1">
                  <span className="text-sm font-medium truncate">
                    {emojiText(display.name)}
                  </span>
                  {conv.is_muted ? <VolumeX size={12} className="text-[var(--muted-foreground)] shrink-0" /> : null}
                </div>
                <div className="text-xs text-[var(--muted-foreground)] truncate mt-0.5">
                  {conv.draft ? (
                    <span>
                      <span className="text-red-500">{t('message.draft')}</span> {emojiText(conv.draft)}
                    </span>
                  ) : conv.last_message_content ? (
                    <span>{emojiText(conv.last_message_content)}</span>
                  ) : null}
                </div>
              </div>

              {/* Time + badge */}
              <div className="flex flex-col items-end gap-1 shrink-0">
                <span className="text-[11px] text-[var(--muted-foreground)]">
                  {formatTime(conv.last_message_time, t('common.yesterday'))}
                </span>
                {unread > 0 && !conv.is_muted && (
                  <span className="min-w-[18px] h-[18px] bg-red-500 text-white rounded-full text-[11px] flex items-center justify-center px-1">
                    {formatUnreadBadge(unread)}
                  </span>
                )}
              </div>
            </div>
          )
        })}
      </div>

      <CreateGroupDialog open={showCreateGroup} onClose={() => setShowCreateGroup(false)} />
    </aside>
  )
}
