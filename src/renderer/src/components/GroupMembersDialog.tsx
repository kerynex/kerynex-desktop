import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Loader2, Search, X } from 'lucide-react'
import { MemberRole } from '@gen/shared/v1/group_pb'
import { useUserStore } from '@/lib/stores/user-store'
import type { GroupMemberCacheItem } from '@/lib/stores/group-store'
import Avatar from '@/components/Avatar'
import { resolveUserBadge } from '@/lib/avatar-utils'
import UserProfilePopover from '@/components/UserProfilePopover'
import { t as translate } from '@/lib/i18n'

interface Props {
  open: boolean
  members: GroupMemberCacheItem[]
  isOwner: boolean
  myId: number
  onClose: () => void
  onKick?: (userId: number) => void
  kickingMemberIds?: Set<number>
}

const MAX_RENDERED_MEMBERS = 200

export default function GroupMembersDialog({ open, members, isOwner, myId, onClose, onKick, kickingMemberIds }: Props) {
  const [search, setSearch] = useState('')
  const [profilePopover, setProfilePopover] = useState<{ userId: number; pos: { x: number; y: number } } | null>(null)
  const getUserDisplay = useUserStore((s) => s.getUserDisplay)
  const dialogRef = useRef<HTMLDivElement>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return members
    return members.filter((member) => {
      const d = getUserDisplay(member.user_id)
      return d.nickname.toLowerCase().includes(q) || d.username?.toLowerCase().includes(q)
    })
  }, [members, search, getUserDisplay])

  const visibleMembers = filtered.slice(0, MAX_RENDERED_MEMBERS)

  useEffect(() => {
    if (!open) return
    previousFocusRef.current = document.activeElement as HTMLElement
    dialogRef.current?.focus()

    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handler)
    return () => {
      window.removeEventListener('keydown', handler)
      previousFocusRef.current?.focus()
    }
  }, [open, onClose])

  if (!open) return null

  return createPortal(
    <div className="fixed inset-0 z-modal flex items-center justify-center bg-black/50" onClick={onClose}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Group members"
        tabIndex={-1}
        className="w-[560px] max-w-[calc(100vw-32px)] max-h-[min(720px,calc(100vh-48px))] bg-[var(--popover)] rounded-2xl shadow-popover border border-[var(--popover-border)] outline-none flex flex-col"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b shrink-0">
        <div className="text-sm font-medium">{translate('group_members_count', { count: members.length })}</div>
          <button onClick={onClose} className="p-1 rounded-lg hover:bg-[var(--muted)]" title={translate('close')}>
            <X size={16} />
          </button>
        </div>

        <div className="px-5 py-4 border-b shrink-0">
          <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-[var(--muted)] text-sm">
            <Search size={14} className="text-[var(--muted-foreground)]" />
            <input
              type="text"
              placeholder={translate('search_group_members')}
              aria-label={translate('search_group_members')}
              spellCheck={false}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="bg-transparent outline-none flex-1 text-[var(--foreground)]"
            />
          </div>
          {filtered.length > MAX_RENDERED_MEMBERS && (
            <div className="text-xs text-[var(--muted-foreground)] mt-2">
          {translate('showing_first_members_hint', { count: MAX_RENDERED_MEMBERS })}
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {visibleMembers.length === 0 ? (
            <div className="text-xs text-[var(--muted-foreground)] text-center py-8">{translate('no_matching_members')}</div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              {visibleMembers.map((member) => {
                const d = getUserDisplay(member.user_id)
                const isGroupOwner = member.role === MemberRole.OWNER
                const kicking = kickingMemberIds?.has(member.user_id) ?? false
                return (
                  <div key={member.user_id} className="flex items-center gap-3 p-2 rounded-xl hover:bg-[var(--muted)]/50 group/member">
                    <Avatar
                      userId={member.user_id}
                      nickname={d.nickname}
                      avatarUrl={d.avatar_url}
                      size="md"
                      badge={isGroupOwner ? undefined : resolveUserBadge(member.user_id)}
                      indicator={isGroupOwner ? 'owner' : undefined}
                      onClick={(event) => {
                        const rect = event.currentTarget.getBoundingClientRect()
                        setProfilePopover({ userId: member.user_id, pos: { x: rect.right + 4, y: rect.top } })
                      }}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm truncate">{member.role === MemberRole.ADMIN ? translate('group_admin') + ' · ' : ''}{d.nickname}</div>
                      {d.username && <div className="text-xs text-[var(--muted-foreground)] truncate">{d.username}</div>}
                    </div>
                    {isOwner && member.user_id !== myId && onKick && (
                      <button
                        disabled={kicking}
                        onClick={() => onKick(member.user_id)}
                        className={`px-2 py-1 text-xs rounded-lg text-red-500 hover:bg-red-500/10 focus:opacity-100 transition-opacity disabled:opacity-60 disabled:cursor-default ${kicking ? 'opacity-100 inline-flex items-center gap-1' : 'opacity-0 group-hover/member:opacity-100'}`}
                      >
                        {kicking && <Loader2 size={12} className="animate-spin" />}
                        {kicking ? translate('removing') : translate('remove')}
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {profilePopover && (
          <UserProfilePopover
            userId={profilePopover.userId}
            position={profilePopover.pos}
            onClose={() => setProfilePopover(null)}
          />
        )}
      </div>
    </div>,
    document.body
  )
}
