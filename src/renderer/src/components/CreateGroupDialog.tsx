import { useState, useMemo, useEffect, useRef, useCallback } from 'react'
import { X, Search, Check } from 'lucide-react'
import { useContactStore } from '@/lib/stores/contact-store'
import { useUserStore } from '@/lib/stores/user-store'
import { useGroupStore, type GroupMemberCacheItem } from '@/lib/stores/group-store'
import { useConversationStore, type ConversationItem } from '@/lib/stores/conversation-store'
import { groupClient } from '@/lib/network/rpc-client'
import { ConversationType } from '@gen/shared/v1/conversation_pb'
import { MemberRole } from '@gen/shared/v1/group_pb'
import { toastRpcError } from '@/lib/rpc-error'
import { logger } from '@/lib/logger'
import { t as translate } from '@/lib/i18n'

import Avatar from '@/components/Avatar'

interface Props {
  open: boolean
  onClose: () => void
}

export default function CreateGroupDialog({ open, onClose }: Props) {
  const [name, setName] = useState('')
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [loading, setLoading] = useState(false)
  const contacts = useContactStore((s) => s.contacts)
  const getUserDisplay = useUserStore((s) => s.getUserDisplay)
  const myProfile = useUserStore((s) => s.myProfile)
  const dialogRef = useRef<HTMLDivElement>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)

  const filtered = useMemo(() => {
    if (!search) return contacts
    const q = search.toLowerCase()
    return contacts.filter((c) => {
      const d = getUserDisplay(c.user_id)
      return (d.nickname || '').toLowerCase().includes(q) || (c.alias || '').toLowerCase().includes(q)
    })
  }, [contacts, search, getUserDisplay])

  const toggle = (userId: number) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(userId)) next.delete(userId)
      else next.add(userId)
      return next
    })
  }
  const handleCreate = async () => {
    if (selected.size < 2) return
    setLoading(true)
    try {
      const memberIds = Array.from(selected)
      const groupName = name.trim() || memberIds.slice(0, 3)
        .map((id) => getUserDisplay(id).nickname)
        .join('、')

      const res = await groupClient.createGroup({ name: groupName, memberIds, avatarUrl: '', description: '' })
      const g = res.group
      if (!g) return

      // Save group to store + DB
      useGroupStore.getState().addGroup({ group_id: g.groupId })
      await window.api.db.groups.upsert({ group_id: g.groupId })

      const cache = {
        group_id: g.groupId,
        name: g.name || null,
        avatar_url: g.avatarUrl || null,
        description: g.description || null,
        owner_id: g.ownerId || null,
        status: g.status || null,
        updated_at: Date.now()
      }
      useGroupStore.getState().setGroupCache(cache)
      await window.api.db.groupsCache.upsert(cache)

      // Save initial members (creator + invited)
      const now = Date.now()
      const myId = myProfile?.user_id || 0
      const allMemberIds = [myId, ...memberIds]
      const members: GroupMemberCacheItem[] = allMemberIds.map((uid) => ({
        group_id: g.groupId, user_id: uid,
        role: uid === myId ? MemberRole.OWNER : MemberRole.MEMBER,
        joined_at: now, cached_at: now
      }))
      useGroupStore.getState().setGroupMembers(g.groupId, members)
      for (const m of members) await window.api.db.groupMembers.upsert(m)

      // Create conversation
      const conv: ConversationItem = {
        conversation_id: g.groupId.toString(),
        conversation_type: ConversationType.GROUP,
        peer_id: g.groupId,
        last_message_time: now,
        last_message_id: null,
        last_read_message_id: null,
        last_message_content: null,
        is_muted: 0, readonly: null, draft: null
      }
      useConversationStore.getState().upsertConversation(conv)
      await window.api.db.conversations.upsert(conv)
      useConversationStore.getState().selectConversation(g.groupId.toString())

      onClose()
      setName(''); setSearch(''); setSelected(new Set())
    } catch (err) {
      logger.error('CreateGroup', 'Failed', err)
      toastRpcError(err, translate('failed_to_create_group'))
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

  // Focus management: save previous focus, trap focus inside, restore on close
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

  return (
    <div className="fixed inset-0 z-modal flex items-center justify-center bg-black/50" onClick={onClose}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Create group"
        tabIndex={-1}
        className="w-[420px] bg-[var(--popover)] rounded-2xl shadow-popover border border-[var(--popover-border)] outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b">
          <span className="text-sm font-medium">{translate('create_group')}</span>
          <button onClick={onClose} className="p-1 rounded-lg hover:bg-[var(--muted)]"><X size={16} /></button>
        </div>

        <div className="px-5 py-4 space-y-4">
          {/* Group name */}
          <input
            type="text"
            placeholder={translate('group_name_optional_up_to')}
            aria-label={translate('group_name')}
            maxLength={30}
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full bg-[var(--muted)] rounded-xl px-4 py-2.5 text-sm outline-none"
          />

          {/* Search */}
          <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-[var(--muted)] text-sm">
            <Search size={14} className="text-[var(--muted-foreground)]" />
            <input
              type="text"
              placeholder={translate('search_friends')}
              aria-label={translate('search_friends')}
              spellCheck={false}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="bg-transparent outline-none flex-1 text-[var(--foreground)]"
            />
          </div>

          {/* Selected count */}
          <div className="text-xs text-[var(--muted-foreground)]">
            {translate('selected')} {selected.size} {translate('people')}{selected.size < 2 && translate('select_at_least_2')}
          </div>

          {/* Friend list */}
          <div className="max-h-[300px] overflow-y-auto space-y-1">
            {filtered.length === 0 && (
              <p className="text-center text-xs text-[var(--muted-foreground)] py-4">
                {search ? translate('no_matching_friends') : translate('no_friends')}
              </p>
            )}
            {filtered.map((c) => {
              const d = getUserDisplay(c.user_id)
              const checked = selected.has(c.user_id)
              return (
                <div
                  key={c.user_id}
                  onClick={() => toggle(c.user_id)}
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

        {/* Footer */}
        <div className="px-5 py-4 border-t flex justify-end gap-2">
          <button onClick={onClose} className="px-4 py-2 text-sm rounded-xl hover:bg-[var(--muted)]">{translate('cancel')}</button>
          <button
            onClick={handleCreate}
            disabled={selected.size < 2 || loading}
            className="px-4 py-2 text-sm rounded-xl bg-[var(--primary)] text-[var(--primary-foreground)] disabled:opacity-50"
          >
            {loading ? translate('creating') : translate('create')}
          </button>
        </div>
      </div>
    </div>
  )
}
