import { useState, useEffect, useMemo, useRef } from 'react'
import { AppWindow, Camera, ChevronDown, ChevronUp, Loader2, Pencil, Plus, X } from 'lucide-react'
import { useConversationStore } from '@/lib/stores/conversation-store'
import { useGroupStore, fetchGroupInfo, type GroupMemberCacheItem } from '@/lib/stores/group-store'
import { useUserStore } from '@/lib/stores/user-store'
import { useMessageStore } from '@/lib/stores/message-store'
import { conversationClient, groupClient } from '@/lib/network/rpc-client'
import { ConversationActionType } from '@gen/shared/v1/conversation_pb'
import { ConversationType } from '@gen/shared/v1/conversation_pb'
import { AccountType } from '@gen/shared/v1/user_pb'
import { MemberRole } from '@gen/shared/v1/group_pb'
import { logger } from '@/lib/logger'
import { toastRpcError } from '@/lib/rpc-error'
import { useConfirm } from '@/hooks/useConfirm'
import { updateBadgeCount } from '@/lib/notification'
import { markConversationReadLocally } from '@/lib/conversation-read'
import { t as translate } from '@/lib/i18n'

import Avatar from '@/components/Avatar'
import InviteMembersDialog from '@/components/InviteMembersDialog'
import ToggleSwitch from '@/components/ToggleSwitch'
import UserProfilePopover from '@/components/UserProfilePopover'
import AvatarCropDialog from '@/components/AvatarCropDialog'
import { useMiniAppStore, ensureAgentMiniAppInfo } from '@/lib/stores/miniapp-store'
import { resolveUserBadge } from '@/lib/avatar-utils'
import { useMiniAppManagerStore } from '@/lib/stores/miniapp-manager-store'
import { uploadImage, MediaPurpose } from '@/lib/network/media-client'

interface Props {
  onClose: () => void
}

const EMPTY_GROUP_MEMBERS: GroupMemberCacheItem[] = []

function timestamp(): number {
  return Date.now()
}

export default function ChatDetailPanel({ onClose }: Props) {
  const selectedId = useConversationStore((s) => s.selectedId)
  const conversations = useConversationStore((s) => s.conversations)
  const [confirm, confirmDialog] = useConfirm()
  const conv = conversations.find((c) => c.conversation_id === selectedId)
  const groupsCache = useGroupStore((s) => s.groupsCache)
  const groupMembers = useGroupStore((s) => s.groupMembers)
  const getUserDisplay = useUserStore((s) => s.getUserDisplay)
  const myProfile = useUserStore((s) => s.myProfile)
  const [showInvite, setShowInvite] = useState(false)
  const [editingName, setEditingName] = useState(false)
  const [editingDesc, setEditingDesc] = useState(false)
  const [nameInput, setNameInput] = useState('')
  const [descInput, setDescInput] = useState('')
  const [savingName, setSavingName] = useState(false)
  const [savingDesc, setSavingDesc] = useState(false)
  const [savingAvatar, setSavingAvatar] = useState(false)
  const [avatarCropFile, setAvatarCropFile] = useState<File | null>(null)
  const [savingMute, setSavingMute] = useState(false)
  const [pendingAction, setPendingAction] = useState<
    'clear' | 'delete' | 'leave' | 'dissolve' | null
  >(null)
  const [kickingMemberIds, setKickingMemberIds] = useState<Set<number>>(new Set())
  const [membersExpanded, setMembersExpanded] = useState(false)
  const [profilePopover, setProfilePopover] = useState<{
    userId: number
    pos: { x: number; y: number }
  } | null>(null)
  const [entered, setEntered] = useState(false)
  const [closing, setClosing] = useState(false)
  const avatarInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setEntered(true)
    }, 30)
    return () => window.clearTimeout(timer)
  }, [])

  const closeWithAnimation = () => {
    if (closing) return
    setClosing(true)
    window.setTimeout(onClose, 440)
  }

  const isGroup = conv?.conversation_type === ConversationType.GROUP
  const groupId = conv ? conv.peer_id! : 0
  const groupInfo = isGroup ? groupsCache.get(groupId) : null
  const members = isGroup ? groupMembers.get(groupId) || EMPTY_GROUP_MEMBERS : EMPTY_GROUP_MEMBERS
  const myId = myProfile?.user_id || 0
  const isOwner = isGroup && groupInfo?.owner_id === myId
  const canManage = isOwner || members.some((m) => m.user_id === myId && m.role === MemberRole.ADMIN)
  const COLLAPSED_LIMIT = canManage ? 15 : 16
  const needsExpand = members.length > COLLAPSED_LIMIT
  const visibleMembers = useMemo(() => {
    if (!needsExpand || membersExpanded) return members
    return members.slice(0, COLLAPSED_LIMIT)
  }, [members, membersExpanded, needsExpand, COLLAPSED_LIMIT])

  // Agent Mini App detection for private chats
  const peerId = conv ? conv.peer_id! : 0
  const peerUser = useUserStore((s) => (peerId ? s.usersCache.get(peerId) : undefined))
  const isAgentChat = !isGroup && peerUser?.account_type === AccountType.AGENT
  const agentMiniApp = useMiniAppStore((s) =>
    peerId && isAgentChat ? s.getAgentMiniApp(peerId) : undefined
  )
  const openMiniAppSession = useMiniAppManagerStore((s) => s.openSession)
  useEffect(() => {
    if (!isAgentChat || !peerId) return
    ensureAgentMiniAppInfo(peerId)
  }, [isAgentChat, peerId])

  // Refresh group info on panel open if stale (>5 minutes)
  useEffect(() => {
    if (!isGroup || !groupId) return
    const check = (): void => {
      const cached = useGroupStore.getState().groupsCache.get(groupId)
      const FIVE_MINUTES = 5 * 60 * 1000
      if (!cached || Date.now() - cached.updated_at > FIVE_MINUTES) {
        void fetchGroupInfo(groupId)
      }
    }
    check()
  }, [isGroup, groupId])

  const toggleMute = async () => {
    if (!conv || !selectedId || savingMute) return
    const action = conv.is_muted ? ConversationActionType.UNMUTE : ConversationActionType.MUTE
    setSavingMute(true)
    try {
      await conversationClient.updateConversationAction({
        conversationId: BigInt(selectedId),
        action,
        clearMessages: false
      })
      const updated = { ...conv, is_muted: conv.is_muted ? 0 : 1 }
      useConversationStore.getState().upsertConversation(updated)
      await window.api.db.conversations.upsert(updated)
    } catch (err) {
      logger.error('ChatDetail', 'Toggle mute failed', err)
      toastRpcError(err, translate('operation_failed'))
    } finally {
      setSavingMute(false)
    }
  }

  const clearMessages = async () => {
    if (!selectedId || pendingAction) return
    if (
      !(await confirm({
        title: translate('clear_chat_history'),
        message: translate('chat_history_cannot_be_restored'),
        danger: true,
        confirmText: translate('clear')
      }))
    )
      return
    setPendingAction('clear')
    try {
      await conversationClient.updateConversationAction({
        conversationId: BigInt(selectedId),
        action: ConversationActionType.DELETE,
        clearMessages: true
      })
      await window.api.db.messages.deleteByConversation(selectedId)
      await markConversationReadLocally(selectedId)
      useMessageStore.getState().clear()
    } catch (err) {
      logger.error('ChatDetail', 'Clear messages failed', err)
      toastRpcError(err, translate('failed_to_clear_chat_history'))
    } finally {
      setPendingAction(null)
    }
  }

  const deleteConversation = async () => {
    if (!selectedId || pendingAction) return
    if (
      !(await confirm({
        title: translate('delete_conversation'),
        message: translate('it_will_be_removed_from'),
        danger: true,
        confirmText: translate('delete')
      }))
    )
      return
    setPendingAction('delete')
    try {
      await conversationClient.updateConversationAction({
        conversationId: BigInt(selectedId),
        action: ConversationActionType.DELETE,
        clearMessages: false
      })
      useConversationStore.getState().removeConversation(selectedId)
      await window.api.db.conversations.delete(selectedId)
      updateBadgeCount()
      onClose()
    } catch (err) {
      logger.error('ChatDetail', 'Delete conversation failed', err)
      toastRpcError(err, translate('failed_to_delete_conversation'))
    } finally {
      setPendingAction(null)
    }
  }

  const dissolveGroup = async () => {
    if (!groupInfo || pendingAction) return
    if (
      !(await confirm({
        title: translate('dissolve_group'),
        message: translate('dissolve_group_confirm_named', { name: groupInfo.name }),
        danger: true,
        confirmText: translate('dissolve')
      }))
    )
      return
    setPendingAction('dissolve')
    try {
      await groupClient.dissolveGroup({ groupId: groupInfo.group_id })
      useGroupStore.getState().clearGroupMembers(groupInfo.group_id)
      await window.api.db.groupMembers.deleteByGroup(groupInfo.group_id)
      useConversationStore.getState().removeConversation(selectedId)
      useGroupStore.getState().removeGroup(groupInfo.group_id)
      await window.api.db.conversations.delete(selectedId)
      await window.api.db.groups.delete(groupInfo.group_id)
      updateBadgeCount()
      onClose()
    } catch (err) {
      logger.error('ChatDetail', 'Dissolve group failed', err)
      toastRpcError(err, translate('failed_to_dissolve_group'))
    } finally {
      setPendingAction(null)
    }
  }

  const leaveGroup = async () => {
    if (!conv || pendingAction) return
    if (
      !(await confirm({
        title: translate('leave_group'),
        message: translate('you_will_no_longer_receive'),
        danger: true,
        confirmText: translate('leave')
      }))
    )
      return
    setPendingAction('leave')
    try {
      await groupClient.leaveGroup({ groupId })
      useGroupStore.getState().clearGroupMembers(groupId)
      await window.api.db.groupMembers.deleteByGroup(groupId)
      useGroupStore.getState().removeGroup(groupId)
      await window.api.db.groups.delete(groupId)
      const updated = { ...conv, readonly: 1 }
      useConversationStore.getState().upsertConversation(updated)
      await window.api.db.conversations.upsert(updated)
      onClose()
    } catch (err) {
      logger.error('ChatDetail', 'Leave group failed', err)
      toastRpcError(err, translate('failed_to_leave_group'))
    } finally {
      setPendingAction(null)
    }
  }

  const kickMember = async (userId: number) => {
    if (kickingMemberIds.has(userId)) return
    const d = getUserDisplay(userId)
    if (
      !(await confirm({
        title: translate('remove_member'),
        message: translate('remove_member_confirm_named', { name: d.nickname }),
        danger: true,
        confirmText: translate('remove')
      }))
    )
      return
    setKickingMemberIds((current) => new Set(current).add(userId))
    try {
      await groupClient.removeMember({ groupId, targetId: userId })
      useGroupStore.getState().removeGroupMember(groupId, userId)
      await window.api.db.groupMembers.delete(groupId, userId)
    } catch (err) {
      logger.error('ChatDetail', 'Kick member failed', err)
      toastRpcError(err, translate('failed_to_remove_member'))
    } finally {
      setKickingMemberIds((current) => {
        const next = new Set(current)
        next.delete(userId)
        return next
      })
    }
  }
  const saveName = async () => {
    const val = nameInput.trim()
    if (!val || !groupInfo || savingName) return
    setSavingName(true)
    let saved = false
    try {
      await groupClient.updateGroupName({ groupId, name: val })
      const now = timestamp()
      useGroupStore.getState().setGroupCache({ ...groupInfo, name: val, updated_at: now })
      await window.api.db.groupsCache.upsert({ ...groupInfo, name: val, updated_at: now })
      saved = true
    } catch (err) {
      logger.error('ChatDetail', 'Update name failed', err)
      toastRpcError(err, translate('failed_to_update_group_name'))
    } finally {
      setSavingName(false)
    }
    if (saved) setEditingName(false)
  }

  const saveDesc = async () => {
    const val = descInput.trim()
    if (!groupInfo || savingDesc) return
    setSavingDesc(true)
    let saved = false
    try {
      await groupClient.updateGroupDescription({ groupId, description: val })
      const now = timestamp()
      useGroupStore
        .getState()
        .setGroupCache({ ...groupInfo, description: val || null, updated_at: now })
      await window.api.db.groupsCache.upsert({
        ...groupInfo,
        description: val || null,
        updated_at: now
      })
      saved = true
    } catch (err) {
      logger.error('ChatDetail', 'Update description failed', err)
      toastRpcError(err, translate('failed_to_update_group_description'))
    } finally {
      setSavingDesc(false)
    }
    if (saved) setEditingDesc(false)
  }

  const handleAvatarChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    event.target.value = ''
    setAvatarCropFile(file)
  }

  const saveAvatar = async (file: File) => {
    if (!groupInfo || savingAvatar) return
    setSavingAvatar(true)
    setAvatarCropFile(null)
    try {
      const fileInfo = await uploadImage(file, MediaPurpose.AVATAR)
      const publicUrl = fileInfo.publicUrl
      if (!publicUrl) throw new Error('Upload returned no public URL')
      await groupClient.updateGroupAvatar({ groupId, avatarUrl: publicUrl })
      const now = timestamp()
      const updated = { ...groupInfo, avatar_url: publicUrl, updated_at: now }
      useGroupStore.getState().setGroupCache(updated)
      await window.api.db.groupsCache.upsert(updated)
    } catch (err) {
      logger.error('ChatDetail', 'Update avatar failed', err)
      toastRpcError(err, translate('failed_to_update_group_avatar'))
    } finally {
      setSavingAvatar(false)
    }
  }

  if (!conv || !selectedId) return confirmDialog || null

  return (
    <>
      <div
        className="titlebar-no-drag absolute inset-0 z-panel"
        onMouseDown={() => {
          if (document.querySelector('[aria-modal="true"]')) return
          closeWithAnimation()
        }}
      >
        <aside
          className={`absolute right-0 top-[60px] bottom-0 w-[340px] overflow-hidden border-l border-[var(--border)] bg-[var(--background)] flex flex-col transition-transform duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform ${
            entered && !closing
              ? 'translate-x-0'
              : 'translate-x-[calc(100%+1px)] pointer-events-none'
          }`}
          onMouseDown={(event) => event.stopPropagation()}
        >
          {/* Panel header */}
          <div className="h-[52px] px-5 flex items-center justify-between border-b shrink-0">
            <span className="text-[14px] font-semibold text-[var(--foreground)]">{translate('conversation_info')}</span>
            <button
              onClick={closeWithAnimation}
              className="p-1.5 rounded-lg text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] transition-colors"
              title={translate('close')}
            >
              <X size={16} />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto">
            {/* Group members */}
            {isGroup && (
              <div className="px-5 pt-5 pb-5">
                <div className="text-[12px] font-medium text-[var(--muted-foreground)] mb-3">
              {translate('group_members_count_dot', { count: members.length })}
                </div>
                <div className="grid grid-cols-4 gap-x-2 gap-y-4">
                  {visibleMembers.map((m) => {
                    const d = getUserDisplay(m.user_id)
                    const memberBadge =
                      m.role === MemberRole.OWNER ? undefined : resolveUserBadge(m.user_id)
                    return (
                      <div
                        key={m.user_id}
                        className="flex flex-col items-center gap-1.5 relative group/member"
                      >
                        <Avatar
                          userId={m.user_id}
                          nickname={d.nickname}
                          avatarUrl={d.avatar_url}
                          size="md"
                          badge={memberBadge}
                          indicator={m.role === MemberRole.OWNER ? 'owner' : undefined}
                          onClick={(event) => {
                            const rect = event.currentTarget.getBoundingClientRect()
                            setProfilePopover({
                              userId: m.user_id,
                              pos: { x: rect.right + 4, y: rect.top }
                            })
                          }}
                        />
                        <span className="text-[11px] text-[var(--muted-foreground)] truncate w-full text-center leading-tight max-w-[64px]">
                          {m.role === MemberRole.ADMIN ? translate('group_admin') + ' · ' : ''}{d.nickname}
                        </span>
                        {isOwner && m.user_id !== myId && (
                          <button
                            disabled={kickingMemberIds.has(m.user_id)}
                            onClick={() => kickMember(m.user_id)}
                            className={`absolute -top-0.5 -right-0.5 w-3 h-3 rounded-full bg-red-500/90 text-white items-center justify-center focus:opacity-100 transition-opacity disabled:cursor-default text-[8px] leading-none ${kickingMemberIds.has(m.user_id) ? 'opacity-100 flex' : 'opacity-0 group-hover/member:opacity-100'}`}
                          >
                            {kickingMemberIds.has(m.user_id) ? (
                              <Loader2 size={7} className="animate-spin" />
                            ) : (
                              '×'
                            )}
                          </button>
                        )}
                      </div>
                    )
                  })}
                  {canManage && (
                    <div className="flex flex-col items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setShowInvite(true)}
                        className="w-10 h-10 rounded-xl bg-[var(--muted)] hover:bg-[var(--border)] flex items-center justify-center text-[var(--muted-foreground)] transition-colors"
                        title={translate('invite_members')}
                      >
                        <Plus size={16} />
                      </button>
                      <span className="text-[11px] text-transparent leading-tight">{translate('placeholder')}</span>
                    </div>
                  )}
                </div>
                {needsExpand && (
                  <button
                    type="button"
                    onClick={() => setMembersExpanded(!membersExpanded)}
                    className="w-full mt-3 py-1.5 text-[12px] text-[var(--primary)] hover:opacity-70 flex items-center justify-center gap-1"
                  >
                    {membersExpanded ? (
                      <>
                    {translate('collapse')} <ChevronUp size={12} />
                      </>
                    ) : (
                      <>
                    {translate('show_more')} <ChevronDown size={12} />
                      </>
                    )}
                  </button>
                )}
                {members.length === 0 && (
                  <div className="text-xs text-[var(--muted-foreground)] py-2">{translate('no_member_information')}</div>
                )}
              </div>
            )}

            {/* Group info */}
            {isGroup && canManage && groupInfo && (
              <div className="px-5 pt-4 pb-4 border-t">
                <div className="text-[12px] font-medium text-[var(--muted-foreground)] mb-3">
          {translate('group_profile')}
                </div>
                {/* Avatar */}
                <div className="flex items-center justify-between h-[48px]">
                  <span className="text-[13px] text-[var(--muted-foreground)] shrink-0">
          {translate('group_avatar')}
                  </span>
                  <div className="relative h-10 w-10 shrink-0">
                    <Avatar
                      userId={groupId}
                      nickname={groupInfo.name}
                      avatarUrl={groupInfo.avatar_url}
                      size="md"
                      badge="group"
                    />
                    <button
                      type="button"
                      onClick={() => !savingAvatar && avatarInputRef.current?.click()}
                      disabled={savingAvatar}
                      className="absolute inset-0 flex items-center justify-center rounded-xl bg-black/40 opacity-0 transition-opacity hover:opacity-100 focus:opacity-100 disabled:opacity-70"
                      title={translate('change_group_avatar')}
                    >
                      {savingAvatar ? (
                        <Loader2 size={15} className="animate-spin text-white" />
                      ) : (
                        <Camera size={15} className="text-white" />
                      )}
                    </button>
                    <input
                      ref={avatarInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/gif,image/webp"
                      className="hidden"
                      onChange={handleAvatarChange}
                    />
                  </div>
                </div>
                {/* Name */}
                <div className="flex items-center justify-between h-[38px]">
                  <span className="text-[13px] text-[var(--muted-foreground)] shrink-0">
                    {translate('group_name')}
                  </span>
                  {editingName ? (
                    <div className="flex items-center gap-1.5">
                      <input
                        value={nameInput}
                        onChange={(e) => setNameInput(e.target.value)}
                        maxLength={30}
                        autoFocus
                        disabled={savingName}
                        className="bg-[var(--muted)] rounded-lg px-2 py-1 text-[13px] outline-none w-[130px]"
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') saveName()
                          if (e.key === 'Escape' && !savingName) setEditingName(false)
                        }}
                      />
                      <button
                        disabled={savingName}
                        onClick={saveName}
                        className="text-[11px] text-[var(--primary)] disabled:opacity-60 inline-flex items-center gap-0.5"
                      >
                        {savingName && <Loader2 size={10} className="animate-spin" />}
                        {savingName ? translate('saving') : translate('save')}
                      </button>
                      <button
                        disabled={savingName}
                        onClick={() => setEditingName(false)}
                        className="text-[11px] text-[var(--muted-foreground)] disabled:opacity-50"
                      >
                        {translate('cancel')}
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={() => {
                        setNameInput(groupInfo.name || '')
                        setEditingName(true)
                      }}
                      className="flex items-center gap-1.5 text-[13px] min-w-0 group/name"
                    >
                      <span className="text-[var(--foreground)] truncate">{groupInfo.name}</span>
                      <Pencil
                        size={11}
                        className="text-[var(--muted-foreground)] opacity-0 group-hover/name:opacity-100 transition-opacity shrink-0"
                      />
                    </button>
                  )}
                </div>
                {/* Description */}
                <div className="flex items-center justify-between min-h-[38px]">
                  <span className="text-[13px] text-[var(--muted-foreground)] shrink-0">
                    {translate('group_description')}
                  </span>
                  {editingDesc ? (
                    <div className="flex flex-col gap-1 flex-1 ml-3">
                      <textarea
                        value={descInput}
                        onChange={(e) => setDescInput(e.target.value)}
                        maxLength={200}
                        autoFocus
                        rows={2}
                        disabled={savingDesc}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape' && !savingDesc) setEditingDesc(false)
                        }}
                        className="bg-[var(--muted)] rounded-lg px-2 py-1 text-[13px] outline-none resize-none"
                      />
                      <div className="flex gap-1.5 justify-end">
                        <button
                          disabled={savingDesc}
                          onClick={saveDesc}
                          className="text-[11px] text-[var(--primary)] disabled:opacity-60 inline-flex items-center gap-0.5"
                        >
                          {savingDesc && <Loader2 size={10} className="animate-spin" />}
                          {savingDesc ? translate('saving') : translate('save')}
                        </button>
                        <button
                          disabled={savingDesc}
                          onClick={() => setEditingDesc(false)}
                          className="text-[11px] text-[var(--muted-foreground)] disabled:opacity-50"
                        >
                        {translate('cancel')}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      onClick={() => {
                        setDescInput(groupInfo.description || '')
                        setEditingDesc(true)
                      }}
                      className="flex items-center gap-1.5 text-[13px] flex-1 min-w-0 ml-3 justify-end group/desc"
                    >
                      <span className="text-[var(--foreground)] truncate text-right">
                        {groupInfo.description || translate('no_description')}
                      </span>
                      <Pencil
                        size={11}
                        className="text-[var(--muted-foreground)] shrink-0 opacity-0 group-hover/desc:opacity-100 transition-opacity"
                      />
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Conversation settings */}
            <div className="px-5 pt-4 pb-4 border-t">
              <div className="text-[12px] font-medium text-[var(--muted-foreground)] mb-3">
          {translate('conversation_settings')}
              </div>
              <div className="flex items-center justify-between h-[38px]">
                <span className="text-[13px]">{translate('mute_notifications')}</span>
                <div className="flex items-center gap-2">
                  {savingMute && (
                    <Loader2 size={12} className="animate-spin text-[var(--muted-foreground)]" />
                  )}
                  <ToggleSwitch
                    checked={!!conv.is_muted}
                    onChange={toggleMute}
                    ariaLabel={translate('mute_notifications')}
                    disabled={savingMute}
                  />
                </div>
              </div>
              <button
                type="button"
                disabled={!!pendingAction}
                onClick={clearMessages}
                className="w-full text-left flex items-center h-[38px] cursor-pointer rounded-lg -mx-1 px-1 text-[13px] text-[var(--muted-foreground)] hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-500/5 transition-colors disabled:opacity-60 disabled:cursor-default"
              >
          {translate('clear_chat_history')}
                {pendingAction === 'clear' ? (
                  <span className="ml-auto text-[11px] text-[var(--muted-foreground)] inline-flex items-center gap-1">
                    <Loader2 size={12} className="animate-spin" />
                {translate('processing')}
                  </span>
                ) : null}
              </button>
            </div>

            {/* Agent Mini App */}
            {isAgentChat && agentMiniApp?.miniAppEnabled && peerId > 0 && selectedId && (
              <div className="px-5 py-4 border-t">
                <button
                  onClick={() => {
                    void openMiniAppSession(peerId, selectedId)
                  }}
                  className="w-full flex items-center gap-2.5 py-2 cursor-pointer hover:opacity-70"
                >
                  <AppWindow size={16} className="text-[var(--primary)]" />
                  <span className="text-[13px] text-[var(--primary)] font-medium">{translate('open_app')}</span>
                </button>
              </div>
            )}

            {/* Danger zone */}
            <div className="px-5 pt-4 pb-5 border-t">
              <div className="text-[12px] font-medium text-[var(--muted-foreground)] mb-3">
          {translate('danger_zone')}
              </div>
              {isGroup && !isOwner && (
                <button
                  type="button"
                  disabled={!!pendingAction}
                  onClick={leaveGroup}
                  className="w-full text-left flex items-center h-[38px] cursor-pointer rounded-lg -mx-1 px-1 text-[13px] text-red-500 hover:bg-red-50 dark:hover:bg-red-500/5 transition-colors disabled:opacity-60 disabled:cursor-default"
                >
                {translate('leave_group')}
                  {pendingAction === 'leave' ? (
                    <span className="ml-auto text-[11px] text-[var(--muted-foreground)] inline-flex items-center gap-1">
                      <Loader2 size={12} className="animate-spin" />
                {translate('processing')}
                    </span>
                  ) : null}
                </button>
              )}
              {isGroup && isOwner && (
                <button
                  type="button"
                  disabled={!!pendingAction}
                  onClick={dissolveGroup}
                  className="w-full text-left flex items-center h-[38px] cursor-pointer rounded-lg -mx-1 px-1 text-[13px] text-red-500 hover:bg-red-50 dark:hover:bg-red-500/5 transition-colors disabled:opacity-60 disabled:cursor-default"
                >
                {translate('dissolve_group')}
                  {pendingAction === 'dissolve' ? (
                    <span className="ml-auto text-[11px] text-[var(--muted-foreground)] inline-flex items-center gap-1">
                      <Loader2 size={12} className="animate-spin" />
                {translate('processing')}
                    </span>
                  ) : null}
                </button>
              )}
              <button
                type="button"
                disabled={!!pendingAction}
                onClick={deleteConversation}
                className="w-full text-left flex items-center h-[38px] cursor-pointer rounded-lg -mx-1 px-1 text-[13px] text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-red-500 transition-colors disabled:opacity-60 disabled:cursor-default"
              >
              {translate('delete_conversation')}
                {pendingAction === 'delete' ? (
                  <span className="ml-auto text-[11px] text-[var(--muted-foreground)] inline-flex items-center gap-1">
                    <Loader2 size={12} className="animate-spin" />
                {translate('processing')}
                  </span>
                ) : null}
              </button>
            </div>
          </div>

          {isGroup && (
            <InviteMembersDialog
              open={showInvite}
              groupId={groupId}
              onClose={() => setShowInvite(false)}
            />
          )}
          {profilePopover && (
            <UserProfilePopover
              userId={profilePopover.userId}
              position={profilePopover.pos}
              onClose={() => setProfilePopover(null)}
            />
          )}
          {avatarCropFile && (
            <AvatarCropDialog
              file={avatarCropFile}
        title={translate('adjust_group_avatar')}
              onCancel={() => setAvatarCropFile(null)}
              onConfirm={saveAvatar}
            />
          )}
        </aside>
      </div>
      {confirmDialog}
    </>
  )
}
