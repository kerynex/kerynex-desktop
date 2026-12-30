import { useEffect, useState, useRef } from 'react'
import { createPortal } from 'react-dom'
import { t as translate } from '@/lib/i18n'
import {
  AppWindow,
  Terminal,
  MessageSquare,
  MoreHorizontal,
  PenLine,
  UserPlus,
  Loader2
} from 'lucide-react'
import { toast } from 'sonner'
import { useUserStore, ensureUserFresh } from '@/lib/stores/user-store'
import { useContactStore } from '@/lib/stores/contact-store'
import { useConversationStore, type ConversationItem } from '@/lib/stores/conversation-store'
import { useNavStore } from '@/lib/stores/nav-store'
import { useConfirm } from '@/hooks/useConfirm'
import { contactClient } from '@/lib/network/rpc-client'
import { encodePrivateConversationId } from '@/lib/conversation-utils'
import { ConversationType } from '@gen/shared/v1/conversation_pb'
import { AccountType } from '@gen/shared/v1/user_pb'
import { useMiniAppStore, ensureAgentMiniAppInfo } from '@/lib/stores/miniapp-store'
import { logger } from '@/lib/logger'
import { toastRpcError } from '@/lib/rpc-error'
import Avatar from '@/components/Avatar'
import { getAgentBadge } from '@/lib/avatar-utils'

interface Props {
  userId: number
  /** Called after translate('message') navigates away */
  onAction?: () => void
  /** Constrain height with scroll for popover usage */
  compact?: boolean
}

export default function UserProfileCard({ userId, onAction, compact }: Props) {
  const getUserDisplay = useUserStore((s) => s.getUserDisplay)
  const myProfile = useUserStore((s) => s.myProfile)
  const contacts = useContactStore((s) => s.contacts)
  const pendingRequests = useContactStore((s) => s.pendingRequests)
  const blockedUsers = useContactStore((s) => s.blockedUsers)
  const [confirm, confirmDialog] = useConfirm()
  const [actionLoading, setActionLoading] = useState(false)
  const [friendDialogOpen, setFriendDialogOpen] = useState(false)
  const [friendMessage, setFriendMessage] = useState('')
  const [friendRequestLoading, setFriendRequestLoading] = useState(false)

  const display = getUserDisplay(userId)
  const isAgent = display.account_type === AccountType.AGENT
  const contact = contacts.find((c) => c.user_id === userId)
  const isBlocked = blockedUsers.some((b) => b.user_id === userId)
  const isSelf = myProfile?.user_id === userId
  const pendingFriendRequest = myProfile
    ? pendingRequests.find(
        (r) =>
          r.status === 0 &&
          ((r.from_user_id === myProfile.user_id && r.to_user_id === userId) ||
            (r.from_user_id === userId && r.to_user_id === myProfile.user_id))
      )
    : undefined
  const hasOutgoingFriendRequest =
    !!pendingFriendRequest && pendingFriendRequest.from_user_id === myProfile?.user_id
  const hasIncomingFriendRequest =
    !!pendingFriendRequest && pendingFriendRequest.to_user_id === myProfile?.user_id

  const cachedAgentMiniApp = useMiniAppStore((s) =>
    isAgent ? s.getAgentMiniApp(userId) : undefined
  )
  const isSystemAgent = cachedAgentMiniApp?.isSystemAgent ?? false

  // Refresh user info
  useEffect(() => {
    ensureUserFresh(userId, 5 * 60 * 1000)
  }, [userId])

  // Fetch agent info into miniapp-store (force refresh for latest data)
  useEffect(() => {
    if (!isAgent) return
    ensureAgentMiniAppInfo(userId, true)
  }, [userId, isAgent])

  const startChat = async () => {
    if (!myProfile) return
    const convId = encodePrivateConversationId(myProfile.user_id, userId).toString()
    const convStore = useConversationStore.getState()
    if (!convStore.conversations.find((c) => c.conversation_id === convId)) {
      const newConv: ConversationItem = {
        conversation_id: convId,
        conversation_type: ConversationType.PRIVATE,
        peer_id: userId,
        last_message_time: null,
        last_message_id: null,
        last_read_message_id: null,
        last_message_content: null,
        is_muted: 0,
        readonly: null,
        draft: null
      }
      convStore.upsertConversation(newConv)
      await window.api.db.conversations.upsert(newConv)
    }
    convStore.selectConversation(convId)
    useNavStore.getState().setActivePage('chat')
    onAction?.()
  }

  const startChatWithCommand = async (command: string) => {
    await startChat()
    useNavStore.getState().setPendingInput('/' + command + ' ')
  }

  const toggleBlock = async () => {
    if (!isBlocked) {
      if (!(await confirm({ message: translate('block_this_user'), danger: true }))) return
    }
    setActionLoading(true)
    try {
      if (isBlocked) {
        await contactClient.unblockUser({ targetUserId: userId })
        useContactStore.getState().removeBlockedUser(userId)
        await window.api.db.blockedUsers.delete(userId)
      } else {
        await contactClient.blockUser({ targetUserId: userId })
        useContactStore.getState().addBlockedUser({ user_id: userId, blocked_at: Date.now() })
        await window.api.db.blockedUsers.insert({ user_id: userId, blocked_at: Date.now() })
      }
    } catch (err) {
      logger.error('UserProfileCard', 'Toggle block failed', err)
      toastRpcError(err, isBlocked ? translate('failed_to_unblock_user') : translate('failed_to_block_user'))
    } finally {
      setActionLoading(false)
    }
  }

  const removeContact = async () => {
    if (!(await confirm({ message: translate('delete_this_contact'), danger: true }))) return
    setActionLoading(true)
    try {
      await contactClient.deleteContact({ contactUserId: userId })
      useContactStore.getState().removeContact(userId)
      await window.api.db.contacts.delete(userId)
    } catch (err) {
      logger.error('UserProfileCard', 'Delete contact failed', err)
      toastRpcError(err, translate('failed_to_delete_contact'))
    } finally {
      setActionLoading(false)
    }
  }

  const sendFriendRequest = async () => {
    if (!myProfile || friendRequestLoading) return
    const message = friendMessage.trim()
    setFriendRequestLoading(true)
    try {
      const res = await contactClient.sendFriendRequest({ targetUserId: userId, message })
      const item = {
        request_id: Number(res.requestId),
        from_user_id: myProfile.user_id,
        to_user_id: userId,
        message: message || null,
        status: 0,
        created_at: Date.now()
      }
      useContactStore.getState().addPendingRequest(item)
      await window.api.db.pendingRequests.upsert(item)
      toast.success(translate('friend_request_sent'))
      setFriendDialogOpen(false)
      setFriendMessage('')
    } catch (err) {
      logger.error('UserProfileCard', 'Send friend request failed', err)
      toastRpcError(err, translate('failed_to_send_friend_request'))
    } finally {
      setFriendRequestLoading(false)
    }
  }

  const addAgentContact = async () => {
    setActionLoading(true)
    try {
      await contactClient.addContact({ targetUserId: userId })
      useContactStore.getState().addContact({ user_id: userId, alias: null })
      await window.api.db.contacts.upsert({ user_id: userId, alias: null })
      toast.success(translate('added'))
    } catch (err) {
      logger.error('UserProfileCard', 'Add agent contact failed', err)
      toastRpcError(err, translate('failed_to_add_agent'))
    } finally {
      setActionLoading(false)
    }
  }

  const commands = cachedAgentMiniApp?.commands ?? []
  const canStartChat = !!contact

  return (
    <div className={`flex flex-col w-full ${compact ? 'max-h-[400px]' : ''}`}>
      {/* Header — left-right layout, always fixed */}
      <div className="flex items-start gap-3 shrink-0">
        <Avatar
          userId={userId}
          nickname={display.nickname}
          avatarUrl={display.avatar_url}
          size="lg"
          badge={getAgentBadge(display.account_type, isSystemAgent)}
        />
        <div className="flex-1 min-w-0 pt-0.5">
          <h3 className="text-base font-semibold truncate">{contact?.alias || display.nickname}</h3>
          {display.username && (
            <div className="text-xs text-[var(--muted-foreground)] mt-0.5">@{display.username}</div>
          )}
          <div className="text-xs text-[var(--muted-foreground)] mt-0.5">ID: {userId}</div>
        </div>
        {!isSelf && (
          <MoreMenu
            isBlocked={isBlocked}
            hasContact={!!contact}
            loading={actionLoading}
            onToggleBlock={toggleBlock}
            onRemoveContact={removeContact}
          />
        )}
      </div>

      {/* Scrollable middle area */}
      <div className={`mt-3 min-h-0 ${compact ? 'overflow-y-auto flex-1' : ''}`}>
        {/* Signature */}
        <div>
          <div className="flex items-center gap-1">
            <PenLine size={10} className="text-[var(--muted-foreground)]" />
            <span className="text-[10px] text-[var(--muted-foreground)]">{translate('signature')}</span>
          </div>
          <p className="text-xs text-[var(--muted-foreground)] mt-0.5 line-clamp-2 pl-2">
            {display.signature || translate('no_signature_yet')}
          </p>
        </div>

        {/* Agent tags */}
        {isAgent && cachedAgentMiniApp?.miniAppEnabled && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            <span className="flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-green-500/10 text-green-500 text-[10px] font-medium">
              <AppWindow size={10} />
              Mini App
            </span>
          </div>
        )}

        {/* Commands */}
        {isAgent && contact && commands.length > 0 && (
          <div className="mt-4 w-full">
            <div className="flex items-center gap-1 mb-1.5">
              <Terminal size={11} className="text-[var(--muted-foreground)]" />
              <span className="text-[10px] text-[var(--muted-foreground)]">{translate('commands')}</span>
            </div>
            <table className="w-full text-[11px] pl-2">
              <tbody>
                {commands.map((cmd) => (
                  <tr
                    key={cmd.command}
                    onClick={() => startChatWithCommand(cmd.command)}
                    className="cursor-pointer hover:bg-[var(--muted)]/50 rounded-lg transition-colors"
                  >
                    <td className="text-[var(--primary)] font-mono pr-3 py-0.5 align-middle whitespace-nowrap">
                      {cmd.command}
                    </td>
                    <td className="text-[var(--muted-foreground)] py-0.5">{cmd.description}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Actions — always fixed */}
      {!isSelf && (
        <div className="flex items-center gap-2 mt-4 shrink-0">
          {canStartChat ? (
            <button
              onClick={startChat}
              className="flex items-center gap-1.5 flex-1 justify-center py-2 bg-[var(--primary)] text-[var(--primary-foreground)] rounded-xl text-xs hover:opacity-90"
            >
              <MessageSquare size={14} />
          {translate('message')}
            </button>
          ) : isAgent ? (
            <button
              onClick={addAgentContact}
              disabled={actionLoading}
              className="flex items-center gap-1.5 flex-1 justify-center py-2 bg-[var(--primary)] text-[var(--primary-foreground)] rounded-xl text-xs hover:opacity-90 disabled:opacity-60 disabled:cursor-default"
            >
              {actionLoading ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <UserPlus size={14} />
              )}
              {actionLoading ? translate('adding') : translate('add_agent')}
            </button>
          ) : (
            <button
              onClick={() => setFriendDialogOpen(true)}
              disabled={
                friendRequestLoading || hasOutgoingFriendRequest || hasIncomingFriendRequest
              }
              className="flex items-center gap-1.5 flex-1 justify-center py-2 bg-[var(--primary)] text-[var(--primary-foreground)] rounded-xl text-xs hover:opacity-90 disabled:opacity-60 disabled:cursor-default"
            >
              {friendRequestLoading ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <UserPlus size={14} />
              )}
              {hasOutgoingFriendRequest
                ? translate('sent')
                : hasIncomingFriendRequest
                  ? translate('pending')
                  : translate('add_friend')}
            </button>
          )}
        </div>
      )}
      {friendDialogOpen && (
        <FriendRequestDialog
          message={friendMessage}
          loading={friendRequestLoading}
          onMessageChange={setFriendMessage}
          onCancel={() => {
            if (friendRequestLoading) return
            setFriendDialogOpen(false)
            setFriendMessage('')
          }}
          onConfirm={sendFriendRequest}
        />
      )}
      {confirmDialog}
    </div>
  )
}

function FriendRequestDialog({
  message,
  loading,
  onMessageChange,
  onCancel,
  onConfirm
}: {
  message: string
  loading: boolean
  onMessageChange: (value: string) => void
  onCancel: () => void
  onConfirm: () => void
}) {
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !loading) onCancel()
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [loading, onCancel])

  return createPortal(
    <div
      className="fixed inset-0 z-modal flex items-center justify-center bg-black/50"
      onMouseDown={(event) => event.stopPropagation()}
      onClick={onCancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Friend request message"
        className="bg-[var(--popover)] rounded-xl shadow-popover border border-[var(--popover-border)] w-[340px] p-5 animate-in fade-in zoom-in-95 duration-150"
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        <p className="text-sm font-medium mb-3">{translate('add_friend')}</p>
        <textarea
          autoFocus
          value={message}
          onChange={(event) => onMessageChange(event.target.value.slice(0, 200))}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault()
              onConfirm()
            }
          }}
          placeholder={translate('enter_a_reason_optional')}
          maxLength={200}
          rows={3}
          disabled={loading}
          className="w-full bg-[var(--muted)] rounded-lg px-3 py-2 text-sm outline-none border border-transparent focus:border-[var(--primary)] resize-none disabled:opacity-60"
        />
        <div className="text-xs text-[var(--muted-foreground)] text-right mt-1 mb-3">
          {message.length}/200
        </div>
        <div className="flex justify-end gap-2">
          <button
            onClick={onCancel}
            disabled={loading}
            className="px-4 py-1.5 text-sm rounded-lg border border-[var(--border)] text-[var(--muted-foreground)] hover:bg-[var(--muted)] transition-colors disabled:opacity-50"
          >
              {translate('cancel')}
          </button>
          <button
            onClick={onConfirm}
            disabled={loading}
            className="px-4 py-1.5 text-sm rounded-lg bg-[var(--primary)] text-[var(--primary-foreground)] hover:opacity-90 transition-colors disabled:opacity-60 inline-flex items-center gap-1.5"
          >
            {loading && <Loader2 size={14} className="animate-spin" />}
            {loading ? translate('sending_2') : translate('send')}
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}

function MoreMenu({
  isBlocked,
  hasContact,
  loading,
  onToggleBlock,
  onRemoveContact
}: {
  isBlocked: boolean
  hasContact: boolean
  loading: boolean
  onToggleBlock: () => void
  onRemoveContact: () => void
}) {
  const [open, setOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [open])

  return (
    <div ref={menuRef} className="relative">
      <button
        onClick={() => setOpen(!open)}
        className="p-2 rounded-xl hover:bg-[var(--muted)] transition-colors"
      >
        <MoreHorizontal size={16} />
      </button>
      {open && (
        <div className="absolute right-0 top-full mt-1 bg-[var(--popover)] border border-[var(--popover-border)] rounded-xl shadow-popover py-1 min-w-[130px] z-floating">
          <button
            onClick={() => {
              setOpen(false)
              onToggleBlock()
            }}
            disabled={loading}
            className={`w-full text-left px-3 py-2 text-xs hover:bg-[var(--muted)] transition-colors disabled:opacity-50 ${isBlocked ? 'text-red-500' : ''}`}
          >
            {isBlocked ? translate('unblock') : translate('block')}
          </button>
          {hasContact && (
            <button
              onClick={() => {
                setOpen(false)
                onRemoveContact()
              }}
              disabled={loading}
              className="w-full text-left px-3 py-2 text-xs text-red-500 hover:bg-[var(--muted)] transition-colors disabled:opacity-50"
            >
          {translate('delete_contact')}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
