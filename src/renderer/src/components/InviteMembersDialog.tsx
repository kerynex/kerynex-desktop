import { useState, useMemo, useEffect, useRef, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { X, Search, Check } from 'lucide-react'
import { useContactStore } from '@/lib/stores/contact-store'
import { useUserStore } from '@/lib/stores/user-store'
import { useGroupStore, type GroupMemberCacheItem } from '@/lib/stores/group-store'
import { groupClient } from '@/lib/network/rpc-client'
import { MemberRole } from '@gen/shared/v1/group_pb'
import { logger } from '@/lib/logger'
import { toastRpcError } from '@/lib/rpc-error'
import { t as translate } from '@/lib/i18n'

import Avatar from '@/components/Avatar'

interface Props {
  open: boolean
  groupId: number
  onClose: () => void
}

export default function InviteMembersDialog({ open, groupId, onClose }: Props) {
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [loading, setLoading] = useState(false)
  const contacts = useContactStore((s) => s.contacts)
  const getUserDisplay = useUserStore((s) => s.getUserDisplay)
  const groupMembers = useGroupStore((s) => s.groupMembers)
  const dialogRef = useRef<HTMLDivElement>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)

  const existingIds = useMemo(() => {
    const members = groupMembers.get(groupId) || []
    return new Set(members.map((m) => m.user_id))
  }, [groupMembers, groupId])

  const available = useMemo(() => {
    const list = contacts.filter((c) => !existingIds.has(c.user_id))
    if (!search) return list
    const q = search.toLowerCase()
    return list.filter((c) => {
      const d = getUserDisplay(c.user_id)
      return (d.nickname || '').toLowerCase().includes(q) || (c.alias || '').toLowerCase().includes(q)
    })
  }, [contacts, existingIds, search, getUserDisplay])
  const toggle = (userId: number) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(userId)) next.delete(userId)
      else next.add(userId)
      return next
    })
  }

  const handleInvite = async () => {
    if (selected.size === 0) return
    setLoading(true)
    try {
      const memberIds = Array.from(selected)
      await groupClient.inviteMembers({ groupId, memberIds })
      // Optimistically add to store + DB
      const now = Date.now()
      for (const uid of memberIds) {
        const member: GroupMemberCacheItem = {
          group_id: groupId, user_id: uid,
          role: MemberRole.MEMBER, joined_at: now, cached_at: now
        }
        useGroupStore.getState().addGroupMember(groupId, member)
        await window.api.db.groupMembers.upsert(member)
      }
      onClose()
      setSearch(''); setSelected(new Set())
    } catch (err) {
      logger.error('InviteMembers', 'Failed', err)
      toastRpcError(err, translate('failed_to_invite_members'))
    } finally {
      setLoading(false)
    }
  }

  // Focus trap handler
  const handleTabTrap = useCallback((e: KeyboardEvent) => {
    if (e.key !== 'Tab' || !dialogRef.current) return
    const focusable = dialogRef.current.querySelectorAll<HTMLElement>(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
    )
    if (focusable.length === 0) return
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (e.shiftKey) {
      if (document.activeElement === first) {
        e.preventDefault()
        last.focus()
      }
    } else {
      if (document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
  }, [])

  // Focus management
  useEffect(() => {
    if (!open) return
    previousFocusRef.current = document.activeElement as HTMLElement
    dialogRef.current?.focus()

    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      handleTabTrap(e)
    }
    window.addEventListener('keydown', handler)
    return () => {
      window.removeEventListener('keydown', handler)
      previousFocusRef.current?.focus()
    }
  }, [open, onClose, handleTabTrap])

  if (!open) return null

  return createPortal(
    <div className="fixed inset-0 z-modal flex items-center justify-center bg-black/50" onClick={onClose}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Invite members"
        tabIndex={-1}
        className="w-[520px] max-w-[calc(100vw-32px)] max-h-[min(680px,calc(100vh-48px))] bg-[var(--popover)] rounded-2xl shadow-popover border border-[var(--popover-border)] outline-none flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b">
          <span className="text-sm font-medium">{translate('invite_members')}</span>
          <button onClick={onClose} className="p-1 rounded-lg hover:bg-[var(--muted)]"><X size={16} /></button>
        </div>

        <div className="px-5 py-4 space-y-3 min-h-0 flex-1 flex flex-col">
          <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-[var(--muted)] text-sm">
            <Search size={14} className="text-[var(--muted-foreground)]" />
            <input
              type="text" placeholder={translate('search_friends')} aria-label={translate('search_friends')} spellCheck={false} value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="bg-transparent outline-none flex-1 text-[var(--foreground)]"
            />
          </div>

          <div className="min-h-[260px] max-h-[420px] overflow-y-auto space-y-1">
            {available.length === 0 && (
              <p className="text-center text-xs text-[var(--muted-foreground)] py-4">
                {search ? translate('no_matching_friends') : translate('no_friends_to_invite')}
              </p>
            )}
            {available.map((c) => {
              const d = getUserDisplay(c.user_id)
              const checked = selected.has(c.user_id)
              return (
                <div
                  key={c.user_id} onClick={() => toggle(c.user_id)}
                  className="flex items-center gap-3 px-3 py-2 rounded-xl cursor-pointer hover:bg-[var(--muted)]/50"
                >
                  <div className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                    checked ? 'bg-[var(--primary)] border-[var(--primary)]' : 'border-[var(--border)]'
                  }`}>
                    {checked && <Check size={12} className="text-white" />}
                  </div>
                  <Avatar userId={c.user_id} nickname={d.nickname} avatarUrl={d.avatar_url} size="xs" />
                  <span className="text-sm truncate">{c.alias || d.nickname}</span>
                </div>
              )
            })}
          </div>
        </div>

        <div className="px-5 py-4 border-t flex justify-end gap-2">
          <button onClick={onClose} className="px-4 py-2 text-sm rounded-xl hover:bg-[var(--muted)]">{translate('cancel')}</button>
          <button
            onClick={handleInvite} disabled={selected.size === 0 || loading}
            className="px-4 py-2 text-sm rounded-xl bg-[var(--primary)] text-[var(--primary-foreground)] disabled:opacity-50"
          >
          {loading ? translate('inviting') : translate('invite_count', { count: selected.size })}
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}
