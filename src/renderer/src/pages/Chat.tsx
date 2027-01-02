import { attachmentBody } from '@/lib/attachment-body'
import { MessageSafety } from '@/components/Safety'
import { envelopeToMessageItem } from '@/lib/message-envelope'
import { moveMentions } from '@/lib/mention-offsets'
import DraftSync from '@/components/DraftSync'
import {workspaceSignal} from '@/lib/network/workspace-session'
import Workspace from '@/components/Workspace'
import TaskPanel from '@/components/TaskPanel'
import ThreadPanel from '@/components/ThreadPanel'
import { historyPage, mergeHistory } from '@/lib/history-page'
import { isGroupConversation } from '@/lib/conversation-utils'
import { useClientConfigStore } from '@/lib/stores/client-config-store'
import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { FloatingPortal } from '@floating-ui/react'
import { emojiText } from '@/lib/emoji'
import {
  MessageSquare,
  MoreVertical,
  Search,
  Send,
  AlertCircle,
  RotateCcw,
  ImagePlus,
  Paperclip,
  Trash2,
  AppWindow,
  FileIcon,
  Loader2
} from 'lucide-react'
import { useConversationStore } from '@/lib/stores/conversation-store'
import {
  useMessageStore,
  type MessageItem,
  type LocalMessageItem
} from '@/lib/stores/message-store'
import { useUserStore } from '@/lib/stores/user-store'
import { useGroupStore, fetchGroupInfo } from '@/lib/stores/group-store'
import { ensureUserFresh } from '@/lib/stores/user-store'
import {
  messageClient,
  workspaceClient,
  conversationClient,
  runBackgroundRpcWithRetry
} from '@/lib/network/rpc-client'
import { useMiniAppStore, ensureAgentMiniAppInfo } from '@/lib/stores/miniapp-store'
import { useNavStore } from '@/lib/stores/nav-store'
import { useMiniAppManagerStore } from '@/lib/stores/miniapp-manager-store'
import { create, toBinary } from '@bufbuild/protobuf'
import {
  MessageBodySchema,
  type MessageBody,
  MessageType,
  ImageContentSchema,
  MarkdownContentSchema,
  MessageEntitySchema,
  MentionEntitySchema,
  MessageEntityType,
  UrlEntitySchema
} from '@gen/shared/v1/message_pb'
import { TextContentSchema } from '@gen/shared/v1/message_pb'
import { ConversationType } from '@gen/shared/v1/conversation_pb'
import { AccountType } from '@gen/shared/v1/user_pb'
import {
  EditMessageRequestSchema,
  DeleteMessagesRequestSchema,
  RecallMessageRequestSchema
} from '@gen/api/v1/message_service_pb'
import { getApiBaseUrl } from '@/lib/network/rpc-client'
import { logger } from '@/lib/logger'
import { toast } from 'sonner'
import { toastRpcError } from '@/lib/rpc-error'
import {
  uploadImage,
  getImageExtension,
  saveImageToLocal,
  uploadFileWithProgress,
  getFileExtension,
  saveFileToLocal,
  MediaPurpose
} from '@/lib/network/media-client'
import ChatDetailPanel from '@/components/ChatDetailPanel'
import MessageBubble, { MessageMarkdown } from '@/components/MessageBubble'
import MessageReactions from '@/components/MessageReactions'
import RichText from '@/components/RichText'
import EmojiPicker from '@/components/EmojiPicker'
import EmojiTextarea from '@/components/EmojiTextarea'
import ImagePreviewDialog from '@/components/ImagePreviewDialog'
import MessageContextMenu, { type ContextMenuAction } from '@/components/MessageContextMenu'
import Avatar from '@/components/Avatar'
import { getAgentBadge } from '@/lib/avatar-utils'
import UserProfilePopover from '@/components/UserProfilePopover'
import SlashCommandPicker from '@/components/SlashCommandPicker'
import MentionPicker, { type MentionOption } from '@/components/MentionPicker'
import { useFloatingPopover } from '@/hooks/useFloatingPopover'
import { markConversationReadLocally } from '@/lib/conversation-read'
import { getContainedImageSize } from '@/lib/image-layout'
import { replacePreview } from '@/lib/conversation-preview'
import { int64ToString } from '@/lib/int64'
import { extractEntities } from '@/lib/message-entities'
import { HistorySearch } from '@/components/HistorySearch'
import { Receipt, useActivity } from '@/components/Activity'
import { t as translate } from '@/lib/i18n'
import {
  advanceConversationAfterOutboundMessage,
  buildAcknowledgedMessage
} from '@/lib/outbound-message'

const URL_REGEX = /https?:\/\/[^\s<>'")\]]+/gi
const MAX_IMAGE_SIZE = 20 * 1024 * 1024 // 20MB
const MAX_FILE_SIZE = 100 * 1024 * 1024 // 100MB
const IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'heif']
const IMAGE_MIME_BY_EXTENSION: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  heic: 'image/heic',
  heif: 'image/heif'
}
const SUPPORTED_IMAGE_MIME_TYPES = new Set(Object.values(IMAGE_MIME_BY_EXTENSION))

function detectUrlEntities(text: string): Array<{ offset: number; length: number; url: string }> {
  const results: Array<{ offset: number; length: number; url: string }> = []
  let match: RegExpExecArray | null
  URL_REGEX.lastIndex = 0
  while ((match = URL_REGEX.exec(text)) !== null) {
    results.push({ offset: match.index, length: match[0].length, url: match[0] })
  }
  return results
}

function getMimeType(ext: string): string {
  const map: Record<string, string> = {
    pdf: 'application/pdf',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ppt: 'application/vnd.ms-powerpoint',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    zip: 'application/zip',
    rar: 'application/x-rar-compressed',
    '7z': 'application/x-7z-compressed',
    txt: 'text/plain',
    csv: 'text/csv',
    json: 'application/json',
    xml: 'application/xml',
    mp3: 'audio/mpeg',
    m4a: 'audio/mp4',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    webm: 'video/webm',
    mp4: 'video/mp4',
    mov: 'video/quicktime',
    avi: 'video/x-msvideo'
  }
  return map[ext] || 'application/octet-stream'
}

function getImageMimeType(fileName: string, fallbackType?: string): string | null {
  const ext = getFileExtension(fileName)
  const mimeType = IMAGE_MIME_BY_EXTENSION[ext]
  if (mimeType) return mimeType
  if (fallbackType && SUPPORTED_IMAGE_MIME_TYPES.has(fallbackType)) return fallbackType
  return null
}

function hasDraggedFiles(e: React.DragEvent): boolean {
  return Array.from(e.dataTransfer?.types || []).includes('Files')
}

function getDroppedFiles(dataTransfer: DataTransfer): {
  files: File[]
  hasDirectory: boolean
  hasUnsupportedItem: boolean
} {
  const files: File[] = []
  let hasDirectory = false
  let hasUnsupportedItem = false
  const items = Array.from(dataTransfer.items || [])

  if (items.length) {
    for (const item of items) {
      if (item.kind !== 'file') {
        hasUnsupportedItem = true
        continue
      }

      const entry = item.webkitGetAsEntry?.()
      if (entry?.isDirectory) {
        hasDirectory = true
        continue
      }
      if (entry && !entry.isFile) {
        hasUnsupportedItem = true
        continue
      }

      const file = item.getAsFile()
      if (file) {
        files.push(file)
      } else {
        hasUnsupportedItem = true
      }
    }
    return { files, hasDirectory, hasUnsupportedItem }
  }

  return {
    files: Array.from(dataTransfer.files || []),
    hasDirectory,
    hasUnsupportedItem
  }
}

async function reconcileLocalMessageAfterSend(
  clientMsgId: string,
  conversationId: string,
  serverMsgId: string,
  serverCreatedAt: number,
  sentBody: MessageBody,
  threadRootId?: bigint
): Promise<void> {
  const msgStore = useMessageStore.getState()
  const localMessage = msgStore.localMessages.find(
    (message) =>
      message.client_message_id === clientMsgId && message.conversation_id === conversationId
  )

  if (!localMessage) {
    logger.debug(
      'Chat',
      `Local message already reconciled, convId=${conversationId}, clientMsgId=${clientMsgId}`
    )
    return
  }

  const userStore = useUserStore.getState()
  const senderId = userStore.myProfile?.user_id ?? 0
  const acknowledgedMessage = buildAcknowledgedMessage(
    {
      ...localMessage,
      msg_type: sentBody.type,
      content:
        sentBody.content.case === 'audio'
          ? translate('message.audio')
          : sentBody.content.case === 'video'
            ? translate('message.video')
            : localMessage.content
    },
    {
      messageId: serverMsgId,
      threadRootId: threadRootId?.toString() ?? null,
      body: toBinary(MessageBodySchema, sentBody),
      createdAt: serverCreatedAt,
      senderId
    }
  )

  msgStore.updateLocalMessageId(clientMsgId, serverMsgId)
  msgStore.updateLocalMessageState(clientMsgId, 2)
  await window.api.db.localMessages.markSent(clientMsgId, serverMsgId)

  msgStore.addMessage(acknowledgedMessage)
  await window.api.db.messages.upsert(acknowledgedMessage)

  const conversationStore = useConversationStore.getState()
  const conversation = conversationStore.conversations.find(
    (item) => item.conversation_id === conversationId
  )
  if (conversation) {
    const senderNickname = userStore.getUserDisplay(senderId).nickname
    const updatedConversation = advanceConversationAfterOutboundMessage(
      conversation,
      acknowledgedMessage,
      senderNickname
    )
    if (updatedConversation !== conversation) {
      conversationStore.upsertConversation(updatedConversation)
      await window.api.db.conversations.upsert(updatedConversation)
    }
  }

  msgStore.removeLocalMessage(clientMsgId)
  await window.api.db.localMessages.delete(clientMsgId)
  logger.debug(
    'Chat',
    `Local message reconciled, convId=${conversationId}, clientMsgId=${clientMsgId}, serverMsgId=${serverMsgId}`
  )
}

async function findPersistedLocalMessageByClientId(
  conversationId: string,
  clientMsgId: string
): Promise<LocalMessageItem | undefined> {
  const locals = (await window.api.db.localMessages.getByConversation(
    conversationId
  )) as LocalMessageItem[]
  return locals.find((m) => m.client_message_id === clientMsgId)
}

async function markLocalMessageFailedUnlessSent(
  clientMsgId: string,
  conversationId: string
): Promise<boolean> {
  const local = useMessageStore
    .getState()
    .localMessages.find((m) => m.client_message_id === clientMsgId)
  if (local?.send_state === 2) return true

  const persisted = await findPersistedLocalMessageByClientId(conversationId, clientMsgId)
  if (persisted?.send_state === 2) {
    useMessageStore.getState().updateLocalMessageId(clientMsgId, persisted.message_id)
    useMessageStore.getState().updateLocalMessageState(clientMsgId, 2)
    return true
  }

  useMessageStore.getState().updateLocalMessageState(clientMsgId, 1)
  await window.api.db.localMessages.updateSendState(clientMsgId, 1)
  return false
}

function toLocalMessageDbRecord(msg: LocalMessageItem): LocalMessageItem {
  return {
    client_message_id: msg.client_message_id,
    conversation_id: msg.conversation_id,
    message_id: msg.message_id,
    msg_type: msg.msg_type,
    content: msg.content,
    body: msg.body,
    reply_to_message_id: msg.reply_to_message_id,
    send_state: msg.send_state,
    created_at: msg.created_at
  }
}

function LocalMessageContextMenu({
  position,
  onDelete,
  onClose
}: {
  position: { x: number; y: number }
  onDelete: () => void
  onClose: () => void
}) {
  const menuRef = useRef<HTMLDivElement>(null)

  const { refs, floatingStyle } = useFloatingPopover({
    anchorCoords: position,
    placement: 'right-start',
    distance: 2,
    open: true
  })

  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) onClose()
    }
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('mousedown', handleClick)
    document.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('mousedown', handleClick)
      document.removeEventListener('keydown', handleKey)
    }
  }, [onClose])

  return (
    <FloatingPortal>
      <div
        ref={(node) => {
          if (node && refs.setFloating) refs.setFloating(node)
          ;(menuRef as React.MutableRefObject<HTMLDivElement | null>).current = node
        }}
        style={floatingStyle}
        className="z-floating min-w-[140px] py-1.5 bg-[var(--background)] border rounded-xl shadow-lg"
      >
        <button
          onClick={onDelete}
          className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm transition-colors hover:bg-[var(--muted)] text-red-500"
        >
          <Trash2 size={15} />
          {translate('delete')}
        </button>
      </div>
    </FloatingPortal>
  )
}

function LocalImagePreview({
  lm,
  onRetry,
  onContextMenu
}: {
  lm: LocalMessageItem
  onRetry?: () => void
  onContextMenu?: React.MouseEventHandler
}) {
  const { width: displayW, height: displayH } = getContainedImageSize(lm.imageWidth, lm.imageHeight)

  if (!lm.localPreviewUrl) {
    return (
      <div
        className="rounded-xl bg-[var(--muted)] animate-pulse flex items-center justify-center"
        style={{ width: displayW, height: displayH }}
        onContextMenu={onContextMenu}
      >
        <ImagePlus size={24} className="text-[var(--muted-foreground)]" />
      </div>
    )
  }

  return (
    <div
      className="relative"
      style={{ width: displayW, height: displayH }}
      onContextMenu={onContextMenu}
    >
      <img src={lm.localPreviewUrl} className="rounded-xl object-contain w-full h-full" alt="" />
      {lm.send_state === 0 && (
        <div className="absolute inset-0 rounded-xl bg-black/30 flex items-center justify-center">
          <div className="w-6 h-6 border-2 border-white/80 border-t-transparent rounded-full animate-spin" />
        </div>
      )}
      {lm.send_state === 1 && (
        <div
          className="absolute inset-0 rounded-xl bg-black/40 flex flex-col items-center justify-center gap-1 cursor-pointer"
          onClick={onRetry}
        >
          <RotateCcw size={20} className="text-white" />
          <span className="text-xs text-white">{translate('failed_to_send_click_to_retry')}</span>
        </div>
      )}
    </div>
  )
}

type TimelineItem =
  | {
      kind: 'message'
      key: string
      createdAt: number
      order: number
      message: MessageItem
    }
  | {
      kind: 'local'
      key: string
      createdAt: number
      order: number
      localMessage: LocalMessageItem
      serverMessage?: MessageItem
    }

function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}

function formatDateSeparator(date: Date): string {
  const now = new Date()
  if (date.getFullYear() === now.getFullYear()) {
    return date.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' })
  }
  return date.toLocaleDateString('zh-CN', {
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  })
}

function localMessageToMessageItem(
  lm: LocalMessageItem,
  myId: number,
  serverMessage?: MessageItem
): MessageItem {
  return {
    conversation_id: lm.conversation_id,
    message_id: lm.message_id !== '0' ? lm.message_id : serverMessage?.message_id || '0',
    client_message_id: lm.client_message_id,
    sender_id: myId,
    msg_type: serverMessage?.msg_type ?? lm.msg_type,
    content: serverMessage?.content ?? lm.content,
    body: serverMessage?.body ?? lm.body,
    reply_to_message_id: serverMessage?.reply_to_message_id ?? lm.reply_to_message_id,
    thread_root_id: serverMessage?.thread_root_id,
    reply_context: serverMessage?.reply_context ?? null,
    edited: serverMessage?.edited ?? null,
    updated_at: serverMessage?.updated_at ?? null,
    created_at: lm.created_at
  }
}

function hasMessageBody(body: LocalMessageItem['body']): boolean {
  return body instanceof Uint8Array ? body.byteLength > 0 : body.length > 0
}

export default function Chat() {
  const mediaEnabled = useClientConfigStore((s) => s.features.media)
  const selectedId = useConversationStore((s) => s.selectedId)
  const conversations = useConversationStore((s) => s.conversations)
  const conv = conversations.find((c) => c.conversation_id === selectedId)
  const messages = useMessageStore((s) => s.messages)
  const localMessages = useMessageStore((s) => s.localMessages)
  const hasMore = useMessageStore((s) => s.hasMore)
  const getUserDisplay = useUserStore((s) => s.getUserDisplay)
  const getGroupDisplay = useGroupStore((s) => s.getGroupDisplay)
  const groupMembers = useGroupStore((s) => s.groupMembers)
  const myProfile = useUserStore((s) => s.myProfile)
  const saveDraft = (id: string, draft: string | null) => {
    if (!myProfile?.user_id) return
    useConversationStore.getState().updateDraft(id, draft)
    void window.api.db.conversations
      .setDraft(id, draft, myProfile.user_id, getApiBaseUrl())
      .catch(() => logger.warn('Chat', 'Could not save local draft'))
  }
  const mainDraft = useRef<(() => void) | null>(null)
  const threadDraft = useRef<(() => void) | null>(null)
  const [input, setInput] = useState('')
  const [searchChat, setSearchChat] = useState<string | null>(null)
  const visibilityRevision = useMessageStore((s) => s.visibilityRevision)
  const [thread, setThread] = useState<{
    conversation: string
    root: string
    target: string
  } | null>(null)
  const openThread = (msg: MessageItem, target = msg.message_id) => {
    setShowDetail(false)
    setThread({
      conversation: msg.conversation_id,
      root: msg.thread_root_id || msg.message_id,
      target
    })
  }
  const citation = useRef<{message:MessageItem;session:AbortSignal} | null>(null)
  const readingAnchor = useRef<string | null>(null)
  const followNewest = useRef(true)
  const [showDetail, setShowDetail] = useState(false)
  const [pendingImage, setPendingImage] = useState<{
    name: string
    data: Uint8Array
    type: string
  } | null>(null)
  const [dragging, setDragging] = useState(false)
  const [fileUploadProgress, setFileUploadProgress] = useState<Map<string, number>>(new Map())
  const listRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const historyRequest = useRef<symbol | null>(null)
  const scrollAnchor = useRef<{ height: number; top: number } | null>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const inputAreaRef = useRef<HTMLDivElement>(null)
  const dragDepthRef = useRef(0)
  const [contextMenu, setContextMenu] = useState<{
    msg: MessageItem
    isSelf: boolean
    pos: { x: number; y: number }
  } | null>(null)
  const [safetyTarget, setSafetyTarget] = useState<MessageItem | null>(null)
  const [replyTo, setReplyTo] = useState<MessageItem | null>(null)
  const [editingMsg, setEditingMsg] = useState<MessageItem | null>(null)
  const [editingSaving, setEditingSaving] = useState(false)
  const [pendingMessageActions, setPendingMessageActions] = useState<Set<string>>(new Set())

  const [profilePopover, setProfilePopover] = useState<{
    userId: number
    pos: { x: number; y: number }
  } | null>(null)
  const [localContextMenu, setLocalContextMenu] = useState<{
    lm: LocalMessageItem
    pos: { x: number; y: number }
  } | null>(null)

  // Mention state for group chats
  const [mentionActive, setMentionActive] = useState(false)
  const [mentionFilter, setMentionFilter] = useState('')
  const [mentionStartPos, setMentionStartPos] = useState(0)
  const [mentions, setMentions] = useState<
    Array<{ userId: number; isAll: boolean; label: string; offset: number }>
  >([])

  useEffect(() => {
    setShowDetail(false)
    setSafetyTarget(null)
    const pending = citation.current
    citation.current = null
    if (pending && !pending.session.aborted && pending.message.conversation_id === selectedId) openThread(pending.message)
    else setThread(null)
    setReplyTo(null)
    setEditingMsg(null)
    setSearchChat(null)
    setContextMenu(null)
    setLocalContextMenu(null)
    setProfilePopover(null)
  }, [selectedId])

  useEffect(() => {
    if (!selectedId || conv?.readonly) return
    const frame = requestAnimationFrame(() => {
      const inputEl = inputRef.current
      if (!inputEl) return
      inputEl.focus()
      inputEl.setSelectionRange(inputEl.value.length, inputEl.value.length)
    })
    return () => cancelAnimationFrame(frame)
  }, [selectedId, conv?.readonly])

  // Load messages when conversation changes
  useEffect(() => {
    if (!selectedId) return
    const request = Symbol()
    historyRequest.current = request
    scrollAnchor.current = null
    const active = () =>
      historyRequest.current === request &&
      useConversationStore.getState().selectedId === selectedId

    const msgStore = useMessageStore.getState()
    msgStore.clear()

    // Read conv from store inside effect to avoid stale closure / extra dep
    const currentConv = useConversationStore
      .getState()
      .conversations.find((c) => c.conversation_id === selectedId)

    const lastRead = currentConv?.last_read_message_id
    readingAnchor.current =
      lastRead &&
      currentConv?.last_message_id &&
      BigInt(lastRead) < BigInt(currentConv.last_message_id)
        ? lastRead
        : null
    followNewest.current = !readingAnchor.current

    // Replace the temporary cache snapshot, keeping any live updates received while paging.
    const entryAnchor = readingAnchor.current
    const preview = new Set<MessageItem>()
    void historyPage(selectedId, undefined, active, 50, (cached) => {
      for (const row of cached) preview.add(row)
      useMessageStore.setState((state) => ({ messages: mergeHistory(cached, state.messages) }))
    })
      .then(async (result) => {
        if (!active()) return
        let { rows, hasMore } = result
        // Bridge the unread window without blocking the initial cache paint.
        // Keep very large backlogs bounded and leave earlier pages scrollable.
        for (let page = 1; page < 10 && entryAnchor && hasMore && rows.length; page++) {
          const before = rows[0].message_id
          if (BigInt(before) <= BigInt(entryAnchor) + 1n || !active()) break
          const older = await historyPage(selectedId, before, active)
          if (!active()) return
          if (!older.rows.length || BigInt(older.rows[0].message_id) >= BigInt(before)) break
          rows = mergeHistory(older.rows, rows)
          hasMore = older.hasMore
        }
        if (!active()) return
        historyRequest.current = null
        useMessageStore.setState((state) => ({
          messages: mergeHistory(
            rows,
            state.messages.filter((row) => !preview.has(row))
          ),
          hasMore
        }))
      })
      .catch(() => {
        if (active()) historyRequest.current = null
      })

    window.api.db.localMessages.getByConversation(selectedId).then((lms) => {
      if (useConversationStore.getState().selectedId !== selectedId) return
      for (const lm of lms as LocalMessageItem[]) msgStore.addLocalMessage(lm)
    })

    // Refresh group info if stale (>1 hour) or missing
    if (currentConv?.conversation_type === ConversationType.GROUP) {
      const gid = currentConv.peer_id!
      const cached = useGroupStore.getState().groupsCache.get(gid)
      const ONE_HOUR = 60 * 60 * 1000
      if (!cached || Date.now() - cached.updated_at > ONE_HOUR) {
        void fetchGroupInfo(gid)
      }
    }
    return () => {
      historyRequest.current = null
    }
  }, [selectedId])

  useEffect(() => {
    if (!selectedId || !conv?.last_message_id) return
    if (
      conv.last_read_message_id &&
      BigInt(conv.last_read_message_id) >= BigInt(conv.last_message_id)
    )
      return

    void markConversationReadLocally(selectedId, conv.last_message_id)
    runBackgroundRpcWithRetry(`ConversationService.MarkAsRead(${selectedId})`, (options) =>
      conversationClient.markAsRead(
        {
          conversationId: BigInt(selectedId),
          upToMessageId: BigInt(conv.last_message_id!)
        },
        options
      )
    ).catch(() => {})
  }, [selectedId, conv])

  // Refresh peer user info if stale (>24 hours) for private chats
  const convId = conv?.conversation_id
  const convType = conv?.conversation_type
  const peerId = conv?.peer_id
  useEffect(() => {
    if (!convType || convType === 2 || !peerId) return
    const TWENTY_FOUR_HOURS = 24 * 60 * 60 * 1000
    ensureUserFresh(peerId, TWENTY_FOUR_HOURS)
  }, [convId, convType, peerId])

  // Fetch Mini App info for agent in private chats
  const peerUser = useUserStore((s) => (peerId ? s.usersCache.get(peerId) : undefined))
  const isAgentChat =
    convType === ConversationType.PRIVATE && peerUser?.account_type === AccountType.AGENT
  const agentMiniApp = useMiniAppStore((s) =>
    peerId && isAgentChat ? s.getAgentMiniApp(peerId) : undefined
  )
  const getAgentMiniApp = useMiniAppStore((s) => s.getAgentMiniApp)
  const openMiniAppSession = useMiniAppManagerStore((s) => s.openSession)
  useEffect(() => {
    if (!isAgentChat || !peerId) return
    ensureAgentMiniAppInfo(peerId)
  }, [isAgentChat, peerId])

  // Slash command state for agent chats
  const agentCommands = agentMiniApp?.commands || []
  const showSlashPicker =
    isAgentChat && agentCommands.length > 0 && input.startsWith('/') && !input.includes(' ')
  const slashFilter = showSlashPicker ? input.slice(1) : ''

  // Mention member list for group chats
  const isGroup = conv?.conversation_type === ConversationType.GROUP
  const groupId = conv ? conv.peer_id! : 0
  const currentGroupMembers = groupMembers.get(groupId) || []
  const mentionOptions: MentionOption[] = (() => {
    if (!isGroup) return []
    const allOption: MentionOption = {
      userId: 0,
      nickname: translate('everyone'),
      avatarUrl: null,
      isAll: true
    }
    const memberOptions: MentionOption[] = currentGroupMembers
      .filter((m) => m.user_id !== myProfile?.user_id)
      .map((m) => {
        const d = getUserDisplay(m.user_id)
        return { userId: m.user_id, nickname: d.nickname, avatarUrl: d.avatar_url }
      })
    return [allOption, ...memberOptions]
  })()
  const showMentionPicker = mentionActive && isGroup && mentionOptions.length > 0

  const handleMentionSelect = (member: MentionOption) => {
    const label = member.isAll ? translate('everyone') : member.nickname
    const mentionText = `@${label} `
    const before = input.slice(0, mentionStartPos)
    const after = input.slice(mentionStartPos + 1 + mentionFilter.length) // +1 for the '@'
    const newInput = before + mentionText + after
    setInput(newInput)
    setMentionActive(false)
    // Track this mention for building entities on send
    setMentions((prev) => [
      ...moveMentions(prev, input, newInput).filter((m) => m.offset !== mentionStartPos),
      {
        userId: member.userId,
        isAll: !!member.isAll,
        offset: mentionStartPos,
        label: mentionText.trimEnd() // '@nickname' without trailing space
      }
    ])
    if (selectedId && conv && !editingMsg) saveDraft(selectedId, newInput || null)
    inputRef.current?.focus()
  }

  // Restore draft when conversation changes
  const prevDraftConvRef = useRef<string | null>(null)
  useEffect(() => {
    if (!selectedId || prevDraftConvRef.current === selectedId) return
    prevDraftConvRef.current = selectedId
    // Use microtask to avoid synchronous setState-in-effect lint rule
    queueMicrotask(() => {
      const c = useConversationStore
        .getState()
        .conversations.find((cv) => cv.conversation_id === selectedId)
      const draft = c?.draft || ''
      setInput(draft)
      setMentions([])
      setMentionActive(false)
      // Adjust textarea height for restored draft
      requestAnimationFrame(() => {
        if (inputRef.current) {
          inputRef.current.style.height = 'auto'
          inputRef.current.style.height = Math.min(inputRef.current.scrollHeight, 120) + 'px'
        }
      })
    })
  }, [selectedId])

  // Handle pending input from external navigation (e.g. command click from profile card)
  const pendingInput = useNavStore((s) => s.pendingInput)
  useEffect(() => {
    if (!pendingInput) return
    useNavStore.getState().setPendingInput(null)
    setInput(pendingInput)
    requestAnimationFrame(() => {
      if (inputRef.current) {
        inputRef.current.focus()
        inputRef.current.setSelectionRange(pendingInput.length, pendingInput.length)
        inputRef.current.style.height = 'auto'
        inputRef.current.style.height = Math.min(inputRef.current.scrollHeight, 120) + 'px'
      }
    })
  }, [pendingInput])

  // Auto scroll to bottom when messages change
  // Uses multiple rAF frames to handle images that haven't loaded yet
  useEffect(() => {
    if (!listRef.current) return
    const anchor = scrollAnchor.current
    if (anchor) {
      scrollAnchor.current = null
      listRef.current.scrollTop = anchor.top + listRef.current.scrollHeight - anchor.height
      return
    }
    const old = readingAnchor.current
    if (old && messages.length) {
      if (historyRequest.current && BigInt(messages[0].message_id) > BigInt(old) + 1n) return
      const row = messages.find(
        (m) => m.conversation_id === selectedId && BigInt(m.message_id) > BigInt(old)
      )
      if (row) {
        const target = contentRef.current?.querySelector<HTMLElement>(
          `[data-history-id="${CSS.escape(row.message_id)}"]`
        )
        if (target) {
          target.scrollIntoView({ block: 'start' })
          readingAnchor.current = null
        }
      }
      return
    }
    if (followNewest.current) listRef.current.scrollTop = listRef.current.scrollHeight
  }, [selectedId, messages, localMessages])

  // Re-scroll when content height changes (lazy-loaded cards, async images, etc.)
  useEffect(() => {
    const content = contentRef.current
    const scrollEl = listRef.current
    if (!content || !scrollEl) return
    const observer = new ResizeObserver(() => {
      if (followNewest.current) {
        scrollEl.scrollTop = scrollEl.scrollHeight
      }
    })
    observer.observe(content)
    return () => observer.disconnect()
  }, [selectedId])

  // Load more on scroll to top
  const handleScroll = useCallback(() => {
    const list = listRef.current
    if (list) followNewest.current = list.scrollHeight - list.scrollTop - list.clientHeight < 64
    if (
      !list ||
      !selectedId ||
      !hasMore ||
      historyRequest.current ||
      list.scrollTop >= 50 ||
      !messages.length
    )
      return
    const request = Symbol()
    historyRequest.current = request
    const active = () =>
      historyRequest.current === request &&
      useConversationStore.getState().selectedId === selectedId
    void historyPage(selectedId, messages[0].message_id, active)
      .then(({ rows, hasMore }) => {
        if (!active()) return
        if (rows.length) scrollAnchor.current = { height: list.scrollHeight, top: list.scrollTop }
        useMessageStore.setState((state) => ({
          messages: mergeHistory(rows, state.messages),
          hasMore
        }))
      })
      .catch(() => logger.warn('Chat', 'Unable to load earlier messages'))
      .finally(() => {
        if (active()) historyRequest.current = null
      })
  }, [selectedId, hasMore, messages])

  const sendMessage = async (inThread?: { text: string; parent: MessageItem }) => {
    const clearSentDraft = (inThread ? threadDraft : mainDraft).current
    const text = (inThread?.text ?? input).trim()
    const replyRef = inThread?.parent ?? replyTo
    if (replyRef && replyRef.conversation_id !== selectedId) return
    if (!text || !selectedId) return

    // Edit mode: update existing message
    if (!inThread && editingMsg) {
      if (editingSaving) return
      const newBody = create(MessageBodySchema, {
        type: MessageType.TEXT,
        content: { case: 'text', value: create(TextContentSchema, { text }) }
      })
      let saved = false
      setEditingSaving(true)
      try {
        const res = await messageClient.editMessage(
          create(EditMessageRequestSchema, {
            conversationId: BigInt(selectedId),
            messageId: BigInt(editingMsg.message_id),
            newBody
          })
        )
        const updatedMsg: MessageItem = {
          ...editingMsg,
          content: text,
          body: toBinary(MessageBodySchema, newBody),
          edited: 1,
          updated_at: Number(res.updatedAt)
        }
        useMessageStore.getState().addMessage(updatedMsg)
        await window.api.db.messages.upsert(updatedMsg)
        const preview = isGroupConversation(BigInt(selectedId))
          ? `${getUserDisplay(updatedMsg.sender_id).nickname}: ${text}`
          : text
        await replacePreview(selectedId, (id) => id === updatedMsg.message_id, preview)
        saved = true
      } catch (err) {
        logger.error('Chat', 'Edit failed', err)
        toastRpcError(err, translate('failed_to_edit_message'))
      } finally {
        setEditingSaving(false)
      }
      if (saved) {
        setEditingMsg(null)
        setInput(conv?.draft || '')
        if (inputRef.current) inputRef.current.style.height = 'auto'
      }
      return
    }

    const clientMsgId = Math.floor(Math.random() * Number.MAX_SAFE_INTEGER).toString()

    // Build mention entities — recalculate offsets by scanning the final text
    const mentionEntities: ReturnType<typeof create<typeof MessageEntitySchema>>[] = []
    const usedOffsets = new Set<number>()
    for (const m of inThread ? [] : mentions) {
      const idx = m.offset - (input.length - input.trimStart().length)
      if (idx >= 0 && text.startsWith(m.label, idx) && !usedOffsets.has(idx)) {
        usedOffsets.add(idx)
        mentionEntities.push(
          create(MessageEntitySchema, {
            type: MessageEntityType.MENTION,
            offset: idx,
            length: m.label.length,
            data: {
              case: 'mention',
              value: create(MentionEntitySchema, { userId: m.userId, isAll: m.isAll })
            }
          })
        )
      }
    }

    // Detect URL entities, skip ranges that overlap with mentions
    const mentionRanges = mentionEntities.map((e) => [e.offset, e.offset + e.length] as const)
    const urlEntities = detectUrlEntities(text)
      .filter((u) => !mentionRanges.some(([s, e]) => u.offset < e && u.offset + u.length > s))
      .map((u) =>
        create(MessageEntitySchema, {
          type: MessageEntityType.URL,
          offset: u.offset,
          length: u.length,
          data: { case: 'url', value: create(UrlEntitySchema, { url: u.url }) }
        })
      )

    const entities = [...mentionEntities, ...urlEntities]

    const markdown = !mentionEntities.length && text.startsWith('/md ') && text.slice(4).trim()
    const body = markdown
      ? create(MessageBodySchema, {
          type: MessageType.MARKDOWN,
          content: { case: 'markdown', value: { rawMarkdown: markdown } }
        })
      : create(MessageBodySchema, {
          type: MessageType.TEXT,
          content: { case: 'text', value: create(TextContentSchema, { text, entities }) }
        })
    const bodyBytes = toBinary(MessageBodySchema, body)

    // Optimistic: add local message
    const localMsg: LocalMessageItem = {
      client_message_id: clientMsgId,
      conversation_id: selectedId,
      message_id: '0',
      msg_type: body.type,
      content: markdown || text,
      body: bodyBytes,
      reply_to_message_id: replyRef?.message_id ?? null,
      send_state: 0,
      created_at: Date.now()
    }
    useMessageStore.getState().addLocalMessage(localMsg)
    await window.api.db.localMessages.insert(toLocalMessageDbRecord(localMsg))
    if (!inThread && useConversationStore.getState().selectedId === selectedId) {
      followNewest.current = true
      activity.edit(false)
      setInput('')
      setMentions([])
      setMentionActive(false)
      if (inputRef.current) inputRef.current.style.height = 'auto'
      setReplyTo(null)

      // Clear draft
      saveDraft(selectedId, null)
    }

    try {
      const res = await messageClient.sendMessage({
        clientMessageId: BigInt(clientMsgId),
        conversationId: BigInt(selectedId),
        body,
        ...(replyRef ? { replyToMessageId: BigInt(replyRef.message_id) } : {})
      })
      clearSentDraft?.()
      const serverMsgId = int64ToString(res.messageId)
      logger.debug('Chat', `RPC returned, serverMsgId=${serverMsgId}, clientMsgId=${clientMsgId}`)
      await reconcileLocalMessageAfterSend(
        clientMsgId,
        selectedId,
        serverMsgId,
        Number(res.createdAt),
        body,
        res.threadRootId
      )
      logger.debug('Chat', `Message sent, id=${res.messageId}`)
    } catch (err) {
      if (await markLocalMessageFailedUnlessSent(clientMsgId, selectedId)) return
      logger.error('Chat', 'Send failed', err)
    }
  }

  const retryMessage = useCallback(async (lm: LocalMessageItem) => {
    useMessageStore.getState().updateLocalMessageState(lm.client_message_id, 0)
    await window.api.db.localMessages.updateSendState(lm.client_message_id, 0)

    // Image message retry: re-upload and send
    if (
      lm.msg_type === MessageType.IMAGE &&
      lm.localImageData &&
      lm.localImageName &&
      lm.localImageType
    ) {
      try {
        const file = new File([lm.localImageData.buffer as ArrayBuffer], lm.localImageName, {
          type: lm.localImageType
        })
        const mediaInfo = await uploadImage(file, MediaPurpose.MESSAGE)

        const body = create(MessageBodySchema, {
          type: MessageType.IMAGE,
          content: {
            case: 'image',
            value: create(ImageContentSchema, {
              fileId: mediaInfo.fileId,
              thumbnailFileId: mediaInfo.thumbnailFileId || '',
              width: mediaInfo.width || lm.imageWidth || 0,
              height: mediaInfo.height || lm.imageHeight || 0,
              sizeBytes: mediaInfo.size,
              format: mediaInfo.contentType
            })
          }
        })

        const res = await messageClient.sendMessage({
          clientMessageId: BigInt(lm.client_message_id),
          conversationId: BigInt(lm.conversation_id),
          replyToMessageId: lm.reply_to_message_id ? BigInt(lm.reply_to_message_id) : undefined,
          body
        })

        const serverMsgId = int64ToString(res.messageId)

        // Save to local cache
        const ext = getImageExtension(lm.localImageType)
        try {
          const localPath = await saveImageToLocal(
            mediaInfo.fileId,
            ext,
            lm.conversation_id,
            lm.localImageData
          )
          await window.api.db.mediaFiles.upsert({
            file_id: mediaInfo.fileId,
            conversation_id: lm.conversation_id,
            message_id: serverMsgId,
            file_name: lm.localImageName,
            file_size: lm.localImageData.byteLength,
            mime_type: lm.localImageType,
            url: null,
            local_path: localPath,
            width: mediaInfo.width || lm.imageWidth || 0,
            height: mediaInfo.height || lm.imageHeight || 0,
            duration: null,
            thumbnail_url: null,
            thumbnail_path: null,
            created_at: Date.now()
          })
        } catch {
          // The server already accepted this message. Keep it out of the resend queue.
          logger.warn('Chat', 'Could not cache sent attachment')
        }

        await reconcileLocalMessageAfterSend(
          lm.client_message_id,
          lm.conversation_id,
          serverMsgId,
          Number(res.createdAt),
          body,
          res.threadRootId
        )
      } catch {
        await markLocalMessageFailedUnlessSent(lm.client_message_id, lm.conversation_id)
      }
      return
    }

    // File message retry: re-upload and send
    if (lm.msg_type === MessageType.FILE && lm.localFileData && lm.localFileName) {
      try {
        const ext = getFileExtension(lm.localFileName)
        const mimeType = getMimeType(ext)
        const file = new File([lm.localFileData.buffer as ArrayBuffer], lm.localFileName, {
          type: mimeType
        })
        const mediaInfo = await uploadFileWithProgress(file, MediaPurpose.MESSAGE, (percent) => {
          setFileUploadProgress((prev) => new Map(prev).set(lm.client_message_id, percent))
        })

        const body = attachmentBody(mediaInfo, lm.localFileName, mimeType)

        const res = await messageClient.sendMessage({
          clientMessageId: BigInt(lm.client_message_id),
          conversationId: BigInt(lm.conversation_id),
          replyToMessageId: lm.reply_to_message_id ? BigInt(lm.reply_to_message_id) : undefined,
          body
        })

        const serverMsgId = int64ToString(res.messageId)

        try {
          const localPath = await saveFileToLocal(
            mediaInfo.fileId,
            ext,
            lm.conversation_id,
            lm.localFileData
          )
          await window.api.db.mediaFiles.upsert({
            file_id: mediaInfo.fileId,
            conversation_id: lm.conversation_id,
            message_id: serverMsgId,
            file_name: lm.localFileName,
            file_size: lm.localFileData.byteLength,
            mime_type: mimeType,
            url: null,
            local_path: localPath,
            width: null,
            height: null,
            duration: null,
            thumbnail_url: null,
            thumbnail_path: null,
            created_at: Date.now()
          })
        } catch {
          // The server already accepted this message. Keep it out of the resend queue.
          logger.warn('Chat', 'Could not cache sent attachment')
        }

        await reconcileLocalMessageAfterSend(
          lm.client_message_id,
          lm.conversation_id,
          serverMsgId,
          Number(res.createdAt),
          body,
          res.threadRootId
        )

        setFileUploadProgress((prev) => {
          const m = new Map(prev)
          m.delete(lm.client_message_id)
          return m
        })
      } catch {
        setFileUploadProgress((prev) => {
          const m = new Map(prev)
          m.delete(lm.client_message_id)
          return m
        })
        await markLocalMessageFailedUnlessSent(lm.client_message_id, lm.conversation_id)
      }
      return
    }

    try {
      const isMarkdown = lm.msg_type === MessageType.MARKDOWN
      const body = isMarkdown
        ? create(MessageBodySchema, {
            type: MessageType.MARKDOWN,
            content: {
              case: 'markdown',
              value: create(MarkdownContentSchema, { rawMarkdown: lm.content || '' })
            }
          })
        : create(MessageBodySchema, {
            type: MessageType.TEXT,
            content: { case: 'text', value: create(TextContentSchema, { text: lm.content || '' }) }
          })
      const res = await messageClient.sendMessage({
        clientMessageId: BigInt(lm.client_message_id),
        conversationId: BigInt(lm.conversation_id),
        replyToMessageId: lm.reply_to_message_id ? BigInt(lm.reply_to_message_id) : undefined,
        body
      })
      const serverMsgId = int64ToString(res.messageId)
      await reconcileLocalMessageAfterSend(
        lm.client_message_id,
        lm.conversation_id,
        serverMsgId,
        Number(res.createdAt),
        body,
        res.threadRootId
      )
    } catch {
      await markLocalMessageFailedUnlessSent(lm.client_message_id, lm.conversation_id)
    }
  }, [])

  const buildPendingImage = async (file: File) => {
    const imageType = getImageMimeType(file.name, file.type)
    if (!imageType) return null
    if (file.size > MAX_IMAGE_SIZE) {
      toast.error(translate('image_size_cannot_exceed_20mb'))
      return null
    }
    const data = new Uint8Array(await file.arrayBuffer())
    return { name: file.name || 'image', data, type: imageType }
  }

  const handleImageFile = async (file: File) => {
    const image = await buildPendingImage(file)
    if (image) setPendingImage(image)
  }

  const openImagePicker = async () => {
    const result = await window.api.dialog.openFile({
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: IMAGE_EXTENSIONS }]
    })
    if (result.canceled || !result.filePaths.length) return
    const filePath = result.filePaths[0]
    const fileData = await window.api.fs.readFile(filePath).catch(() => {
      toast.error(translate('image_size_cannot_exceed_20mb'))
      return null
    })
    if (!fileData) return
    if (fileData.length > MAX_IMAGE_SIZE) {
      toast.error(translate('image_size_cannot_exceed_20mb'))
      return
    }
    const name = filePath.split(/[\\/]/).pop() || 'image'
    const type = getImageMimeType(name) || 'image/jpeg'
    setPendingImage({ name, data: fileData, type })
  }

  const sendImagePayload = async (
    imageFile: { name: string; data: Uint8Array; type: string },
    parent?: MessageItem
  ) => {
    if (!selectedId || selectedId !== useConversationStore.getState().selectedId) return

    // Create blob URL for local preview and read image dimensions
    const blob = new Blob([imageFile.data.buffer as ArrayBuffer], { type: imageFile.type })
    const previewUrl = URL.createObjectURL(blob)
    let imgW = 0,
      imgH = 0
    try {
      const dims = await new Promise<{ w: number; h: number }>((resolve, reject) => {
        const img = new Image()
        img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight })
        img.onerror = reject
        img.src = previewUrl
      })
      imgW = dims.w
      imgH = dims.h
    } catch {
      /* use defaults */
    }

    const clientMsgId = Math.floor(Math.random() * Number.MAX_SAFE_INTEGER).toString()
    const localMsg: LocalMessageItem = {
      client_message_id: clientMsgId,
      conversation_id: selectedId,
      message_id: '0',
      msg_type: MessageType.IMAGE,
      content: translate('image'),
      body: new Uint8Array(),
      reply_to_message_id: parent?.message_id ?? replyTo?.message_id ?? null,
      send_state: 0,
      created_at: Date.now(),
      localPreviewUrl: previewUrl,
      imageWidth: imgW,
      imageHeight: imgH,
      localImageData: imageFile.data,
      localImageName: imageFile.name,
      localImageType: imageFile.type
    }
    useMessageStore.getState().addLocalMessage(localMsg)
    await window.api.db.localMessages.insert(toLocalMessageDbRecord(localMsg))

    try {
      const file = new File([imageFile.data.buffer as ArrayBuffer], imageFile.name, {
        type: imageFile.type
      })
      const mediaInfo = await uploadImage(file, MediaPurpose.MESSAGE)

      const body = create(MessageBodySchema, {
        type: MessageType.IMAGE,
        content: {
          case: 'image',
          value: create(ImageContentSchema, {
            fileId: mediaInfo.fileId,
            thumbnailFileId: mediaInfo.thumbnailFileId || '',
            width: mediaInfo.width || imgW,
            height: mediaInfo.height || imgH,
            sizeBytes: mediaInfo.size,
            format: mediaInfo.contentType
          })
        }
      })

      const res = await messageClient.sendMessage({
        clientMessageId: BigInt(clientMsgId),
        conversationId: BigInt(selectedId),
        replyToMessageId: localMsg.reply_to_message_id
          ? BigInt(localMsg.reply_to_message_id)
          : undefined,
        body
      })
      if (!parent) setReplyTo((current) => (current === replyTo ? null : current))

      const serverMsgId = int64ToString(res.messageId)

      // Save to local cache
      const ext = getImageExtension(imageFile.type)
      try {
        const localPath = await saveImageToLocal(mediaInfo.fileId, ext, selectedId, imageFile.data)
        await window.api.db.mediaFiles.upsert({
          file_id: mediaInfo.fileId,
          conversation_id: selectedId,
          message_id: int64ToString(res.messageId),
          file_name: imageFile.name,
          file_size: imageFile.data.byteLength,
          mime_type: imageFile.type,
          url: null,
          local_path: localPath,
          width: mediaInfo.width || imgW,
          height: mediaInfo.height || imgH,
          duration: null,
          thumbnail_url: null,
          thumbnail_path: null,
          created_at: Date.now()
        })
      } catch {
        // The server already accepted this message. Keep it out of the resend queue.
        logger.warn('Chat', 'Could not cache sent attachment')
      }

      await reconcileLocalMessageAfterSend(
        clientMsgId,
        selectedId,
        serverMsgId,
        Number(res.createdAt),
        body,
        res.threadRootId
      )

      logger.debug('Chat', `Image sent, id=${res.messageId}`)
    } catch (err) {
      if (await markLocalMessageFailedUnlessSent(clientMsgId, selectedId)) return
      logger.error('Chat', 'Image send failed', err)
    }
  }

  const sendImageMessage = async () => {
    if (!pendingImage) return
    const imageFile = pendingImage
    setPendingImage(null)
    await sendImagePayload(imageFile)
  }

  const openFilePicker = async (parent?: MessageItem) => {
    const result = await window.api.dialog.openFile({
      properties: ['openFile'],
      filters: [{ name: 'All Files', extensions: ['*'] }]
    })
    if (result.canceled || !result.filePaths.length) return
    const filePath = result.filePaths[0]
    const name = filePath.split(/[\\/]/).pop() || 'file'

    if (useConversationStore.getState().selectedId !== selectedId) return
    // If it's an image, route to image flow (need to read data)
    const imageType = getImageMimeType(name)
    if (imageType) {
      const fileData = await window.api.fs.readFile(filePath).catch(() => {
        toast.error(translate('image_size_cannot_exceed_20mb'))
        return null
      })
      if (!fileData) return
      if (fileData.length > MAX_IMAGE_SIZE) {
        toast.error(translate('image_size_cannot_exceed_20mb'))
        return
      }
      const bytes = fileData
      if (parent) await sendImagePayload({ name, data: bytes, type: imageType }, parent)
      else setPendingImage({ name, data: bytes, type: imageType })
      return
    }

    // For file messages, show message in UI first, then read and upload
    await sendFileMessage(name, undefined, filePath, parent)
  }

  const sendFileMessage = async (
    fileName: string,
    fileData?: Uint8Array,
    filePath?: string,
    parent?: MessageItem
  ) => {
    if (!selectedId) return

    const clientMsgId = Math.floor(Math.random() * Number.MAX_SAFE_INTEGER).toString()
    const localMsg: LocalMessageItem = {
      client_message_id: clientMsgId,
      conversation_id: selectedId,
      message_id: '0',
      msg_type: MessageType.FILE,
      content: fileName,
      body: new Uint8Array(),
      reply_to_message_id: parent?.message_id ?? replyTo?.message_id ?? null,
      send_state: 0,
      created_at: Date.now()
    }
    useMessageStore.getState().addLocalMessage(localMsg)
    await window.api.db.localMessages.insert(toLocalMessageDbRecord(localMsg))

    try {
      // Read file data if not provided (deferred read for large files)
      let data = fileData
      if (!data && filePath) {
        const raw = await window.api.fs.readFile(filePath)
        if (!raw) throw new Error('Failed to read file')
        data = raw
        if (data.byteLength > MAX_FILE_SIZE) {
          useMessageStore.getState().removeLocalMessage(clientMsgId)
          await window.api.db.localMessages.delete(clientMsgId)
          toast.error(translate('file_size_cannot_exceed_100mb'))
          return
        }
      }
      if (!data) throw new Error('No file data')

      // Store file data on local message for retry
      const lm = useMessageStore
        .getState()
        .localMessages.find((m) => m.client_message_id === clientMsgId)
      if (lm) {
        lm.localFileData = data
        lm.localFileName = fileName
      }

      const ext = getFileExtension(fileName)
      const mimeType = getMimeType(ext)
      const file = new File([data.buffer as ArrayBuffer], fileName, { type: mimeType })
      const mediaInfo = await uploadFileWithProgress(file, MediaPurpose.MESSAGE, (percent) => {
        setFileUploadProgress((prev) => new Map(prev).set(clientMsgId, percent))
      })

      const body = attachmentBody(mediaInfo, fileName, mimeType)

      const res = await messageClient.sendMessage({
        clientMessageId: BigInt(clientMsgId),
        conversationId: BigInt(selectedId),
        replyToMessageId: localMsg.reply_to_message_id
          ? BigInt(localMsg.reply_to_message_id)
          : undefined,
        body
      })
      if (!parent) setReplyTo((current) => (current === replyTo ? null : current))

      const serverMsgId = int64ToString(res.messageId)

      // Save to local cache
      try {
        const localPath = await saveFileToLocal(mediaInfo.fileId, ext, selectedId, data)
        await window.api.db.mediaFiles.upsert({
          file_id: mediaInfo.fileId,
          conversation_id: selectedId,
          message_id: serverMsgId,
          file_name: fileName,
          file_size: data.byteLength,
          mime_type: mimeType,
          url: null,
          local_path: localPath,
          width: null,
          height: null,
          duration: null,
          thumbnail_url: null,
          thumbnail_path: null,
          created_at: Date.now()
        })
      } catch {
        // The server already accepted this message. Keep it out of the resend queue.
        logger.warn('Chat', 'Could not cache sent attachment')
      }

      await reconcileLocalMessageAfterSend(
        clientMsgId,
        selectedId,
        serverMsgId,
        Number(res.createdAt),
        body,
        res.threadRootId
      )

      logger.debug('Chat', `File sent, id=${res.messageId}`)
      setFileUploadProgress((prev) => {
        const m = new Map(prev)
        m.delete(clientMsgId)
        return m
      })
    } catch (err) {
      const alreadySent = await markLocalMessageFailedUnlessSent(clientMsgId, selectedId)
      setFileUploadProgress((prev) => {
        const m = new Map(prev)
        m.delete(clientMsgId)
        return m
      })
      if (alreadySent) return
      logger.error('Chat', 'File send failed', err)
    }
  }

  const sendDroppedFile = async (file: File) => {
    if (getImageMimeType(file.name, file.type)) {
      const image = await buildPendingImage(file)
      if (image) await sendImagePayload(image)
      return
    }

    if (file.size > MAX_FILE_SIZE) {
      toast.error(translate('file_size_cannot_exceed_100mb'))
      return
    }

    const buf = await file.arrayBuffer()
    await sendFileMessage(file.name || 'file', new Uint8Array(buf))
  }

  const handlePaste = (e: React.ClipboardEvent) => {
    const items = e.clipboardData?.files
    if (!items?.length) return
    if (!mediaEnabled) {
      e.preventDefault()
      return
    }
    const files = Array.from(items)
    const imageFile = files.find((file) => getImageMimeType(file.name, file.type))
    if (imageFile) {
      e.preventDefault()
      void handleImageFile(imageFile)
      return
    }

    // Non-image file pasted
    const file = files[0]
    if (file && file.size > 0) {
      e.preventDefault()
      if (file.size > MAX_FILE_SIZE) {
        toast.error(translate('file_size_cannot_exceed_100mb'))
        return
      }
      void file
        .arrayBuffer()
        .then((buf) => sendFileMessage(file.name || 'file', new Uint8Array(buf)))
    }
  }

  const handleDragEnter = (e: React.DragEvent) => {
    if (!hasDraggedFiles(e) || conv.readonly) return
    e.preventDefault()
    dragDepthRef.current += 1
    setDragging(true)
  }

  const handleDragOver = (e: React.DragEvent) => {
    if (!hasDraggedFiles(e)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = !mediaEnabled || conv.readonly ? 'none' : 'copy'
    if (!conv.readonly && mediaEnabled) setDragging(true)
  }

  const handleDragLeave = (e: React.DragEvent) => {
    if (!hasDraggedFiles(e) || conv.readonly) return
    e.preventDefault()
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
    if (dragDepthRef.current === 0) setDragging(false)
  }

  const handleDrop = (e: React.DragEvent) => {
    if (!hasDraggedFiles(e)) return
    e.preventDefault()
    dragDepthRef.current = 0
    setDragging(false)
    if (!mediaEnabled || conv.readonly) return
    const dropped = getDroppedFiles(e.dataTransfer)
    if (dropped.hasDirectory) {
      toast.error(translate('folders_are_not_supported_compress_it'))
    }
    if (dropped.hasUnsupportedItem && !dropped.files.length) {
      toast.error(translate('dropped_content_is_not_a_sendable'))
    }
    if (!dropped.files.length) return
    dropped.files.forEach((file) => {
      void sendDroppedFile(file).catch((err) => {
        logger.error('Chat', `Dropped file send failed: ${file.name}`, err)
        toast.error(translate('failed_to_send_file'))
      })
    })
  }
  const handleInputChange = (val: string, cursorPos?: number) => {
    setInput(val)
    setMentions((prev) => moveMentions(prev, input, val))
    if (selectedId && conv && !editingMsg) saveDraft(selectedId, val || null)

    // Mention detection for group chats
    if (conv?.conversation_type === ConversationType.GROUP) {
      const pos = cursorPos ?? val.length
      // Find the last '@' before cursor that isn't preceded by a non-space char
      const textBeforeCursor = val.slice(0, pos)
      const atIndex = textBeforeCursor.lastIndexOf('@')
      if (
        atIndex >= 0 &&
        (atIndex === 0 ||
          textBeforeCursor[atIndex - 1] === ' ' ||
          textBeforeCursor[atIndex - 1] === '\n')
      ) {
        const query = textBeforeCursor.slice(atIndex + 1)
        // Only show picker if no space in the query (still typing the name)
        if (!query.includes(' ') && !query.includes('\n')) {
          setMentionActive(true)
          setMentionFilter(query)
          setMentionStartPos(atIndex)
          return
        }
      }
      setMentionActive(false)
    } else {
      setMentionActive(false)
    }
  }

  const insertEmoji = (emoji: string) => {
    const inputEl = inputRef.current
    const start = inputEl?.selectionStart ?? input.length
    const end = inputEl?.selectionEnd ?? start
    const nextInput = input.slice(0, start) + emoji + input.slice(end)
    const nextCursor = start + emoji.length

    handleInputChange(nextInput, nextCursor)
    requestAnimationFrame(() => {
      if (!inputRef.current) return
      inputRef.current.focus()
      inputRef.current.setSelectionRange(nextCursor, nextCursor)
      inputRef.current.style.height = 'auto'
      inputRef.current.style.height = Math.min(inputRef.current.scrollHeight, 120) + 'px'
    })
  }

  const handleContextMenu = (e: React.MouseEvent, msg: MessageItem, isSelf: boolean) => {
    e.preventDefault()
    e.stopPropagation()
    setContextMenu({ msg, isSelf, pos: { x: e.clientX, y: e.clientY } })
  }

  const contextMenuActions: ContextMenuAction = {
    onSafety: setSafetyTarget,
    onFollow: async (msg) => {
      if (msg.conversation_id !== selectedId || msg.msg_type === MessageType.RECALLED) return
      try {
        const result = await workspaceClient.changeFollowUp({
          action: 'create',
          conversationId: BigInt(msg.conversation_id),
          messageId: BigInt(msg.message_id),
          requestId: crypto.randomUUID()
        })
        toast.success(translate(result.conflict ? 'already_following' : 'follow_up_created'))
      } catch (err) {
        toastRpcError(err, translate('follow_up_failed'))
      }
    },
    onCopy: (msg) => {
      if (msg.content) navigator.clipboard.writeText(msg.content)
    },
    onThread: openThread,
    onReply: (msg) => {
      setReplyTo(msg)
      setEditingMsg(null)
      inputRef.current?.focus()
    },
    onRecall: async (msg) => {
      if (!selectedId || pendingMessageActions.has(msg.message_id)) return
      setPendingMessageActions((current) => new Set(current).add(msg.message_id))
      const toastId = toast.loading(translate('recalling_message'))
      try {
        await messageClient.recallMessage(
          create(RecallMessageRequestSchema, {
            conversationId: BigInt(selectedId),
            messageId: BigInt(msg.message_id)
          })
        )
        const recalledMsg: MessageItem = {
          ...msg,
          msg_type: MessageType.RECALLED,
          content: translate('message_recalled'),
          body: toBinary(
            MessageBodySchema,
            create(MessageBodySchema, {
              type: MessageType.RECALLED,
              content: { case: 'recalled', value: {} }
            })
          ),
          reply_context: null,
          edited: null
        }
        useMessageStore.getState().addMessage(recalledMsg)
        await window.api.db.messages.upsert(recalledMsg)
        await replacePreview(selectedId, (id) => id === msg.message_id, recalledMsg.content)
      } catch (err) {
        logger.error('Chat', 'Recall failed', err)
        toastRpcError(err, translate('failed_to_recall_message'))
      } finally {
        toast.dismiss(toastId)
        setPendingMessageActions((current) => {
          const next = new Set(current)
          next.delete(msg.message_id)
          return next
        })
      }
    },
    onEdit: (msg) => {
      setEditingMsg(msg)
      setReplyTo(null)
      setInput(msg.content || '')
      inputRef.current?.focus()
    },
    onDelete: async (msg) => {
      if (!selectedId || pendingMessageActions.has(msg.message_id)) return
      setPendingMessageActions((current) => new Set(current).add(msg.message_id))
      const toastId = toast.loading(translate('deleting_message'))
      try {
        await messageClient.deleteMessages(
          create(DeleteMessagesRequestSchema, {
            conversationId: BigInt(selectedId),
            messageIds: [BigInt(msg.message_id)]
          })
        )
        useMessageStore.getState().removeMessage(selectedId, msg.message_id)
        await window.api.db.messages.delete(selectedId, msg.message_id)
        await replacePreview(selectedId, (id) => id === msg.message_id, null)
        if (msg.client_message_id) {
          useMessageStore.getState().removeLocalMessage(msg.client_message_id)
          await window.api.db.localMessages.delete(msg.client_message_id)
        }
      } catch (err) {
        logger.error('Chat', 'Delete failed', err)
        toastRpcError(err, translate('failed_to_delete_message'))
      } finally {
        toast.dismiss(toastId)
        setPendingMessageActions((current) => {
          const next = new Set(current)
          next.delete(msg.message_id)
          return next
        })
      }
    }
  }

  const handleLocalContextMenu = (e: React.MouseEvent, lm: LocalMessageItem) => {
    e.preventDefault()
    e.stopPropagation()
    setLocalContextMenu({ lm, pos: { x: e.clientX, y: e.clientY } })
  }

  const deleteLocalMessage = async (lm: LocalMessageItem) => {
    useMessageStore.getState().removeLocalMessage(lm.client_message_id)
    await window.api.db.localMessages.delete(lm.client_message_id)
  }

  const cancelEditOrReply = () => {
    if (editingSaving) return
    setEditingMsg(null)
    setReplyTo(null)
    if (editingMsg) setInput(conv?.draft || '')
    if (inputRef.current) inputRef.current.style.height = 'auto'
  }

  const myId = myProfile?.user_id || 0
  const activity = useActivity(selectedId, '0', myId, messages, conv?.last_message_id)
  const visibleById = useMemo(
    () => new Map<string, MessageItem>(messages.map((m) => [m.message_id, m] as const)),
    [messages]
  )
  const roots = useMemo(
    () => new Set(messages.map((m) => m.thread_root_id).filter(Boolean)),
    [messages]
  )
  const quoteFor = (row: MessageItem) => {
    const id = row.reply_to_message_id!
    const parent = visibleById.get(id)
    if (!parent || parent.msg_type === MessageType.RECALLED)
      return translate('thread_jump') + ' #' + id
    return getUserDisplay(parent.sender_id).nickname + ' · ' + (parent.content || '#' + id)
  }
  const timelineItems = useMemo<TimelineItem[]>(() => {
    const localForConversation = localMessages.filter((lm) => lm.conversation_id === selectedId)
    const localByClientId = new Map<string, LocalMessageItem>()
    for (const lm of localForConversation) {
      localByClientId.set(lm.client_message_id, lm)
    }

    const serverByClientId = new Map<string, MessageItem>()
    for (const msg of messages) {
      if (msg.client_message_id) serverByClientId.set(msg.client_message_id, msg)
    }

    const items: TimelineItem[] = []
    messages.forEach((msg, index) => {
      const localClientMatch = msg.client_message_id && localByClientId.get(msg.client_message_id)
      if (myId > 0 && msg.sender_id === myId && localClientMatch) return
      items.push({
        kind: 'message',
        key: `msg-${msg.conversation_id}-${msg.message_id}`,
        createdAt: msg.created_at,
        order: index,
        message: msg
      })
    })

    localForConversation.forEach((lm, index) => {
      const serverMessage = serverByClientId.get(lm.client_message_id)
      items.push({
        kind: 'local',
        key: `local-${lm.client_message_id}`,
        createdAt: lm.created_at,
        order: messages.length + index,
        localMessage: lm,
        serverMessage
      })
    })

    return items.sort((a, b) => a.createdAt - b.createdAt || a.order - b.order)
  }, [localMessages, messages, myId, selectedId])

  if (!selectedId || !conv) {
    return (
      <div className="chat-empty">
        <div className="chat-empty-bg" />
        <div className="relative flex flex-col items-center">
          <div className="chat-empty-icon">
            <MessageSquare size={28} strokeWidth={1.5} />
          </div>
          <p className="chat-empty-title">{translate('select_a_conversation_to_start')}</p>
          <p className="chat-empty-sub">{translate('choose_a_conversation_on_the')}</p>
          <Workspace
            key={myId}
            chat=""
            locate={(message) => {
              citation.current = {message,session:workspaceSignal()}
              useConversationStore.getState().selectConversation(message.conversation_id)
            }}
          />
        </div>
      </div>
    )
  }

  const display =
    conv.conversation_type === ConversationType.GROUP
      ? getGroupDisplay(conv.peer_id!)
      : getUserDisplay(conv.peer_id!)
  const memberCount =
    conv.conversation_type === ConversationType.GROUP
      ? (groupMembers.get(conv.peer_id!) || []).length
      : 0
  const displayTitle = 'name' in display ? display.name : display.nickname
  const title = displayTitle + (memberCount > 0 ? ` (${memberCount})` : '')
  const headerBadge =
    conv.conversation_type === ConversationType.GROUP
      ? ('group' as const)
      : getAgentBadge(
          'account_type' in display ? display.account_type : null,
          'account_type' in display && display.account_type === AccountType.AGENT
            ? getAgentMiniApp(conv.peer_id!)?.isSystemAgent
            : undefined
        )
  const signature =
    conv.conversation_type === ConversationType.GROUP
      ? 'description' in display
        ? display.description
        : null
      : 'signature' in display
        ? display.signature
        : null

  return (
    <div
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`relative flex-1 flex min-w-0 overflow-hidden ${
        dragging ? 'ring-2 ring-inset ring-[var(--primary)]/30' : ''
      }`}
    >
      {dragging && (
        <div className="pointer-events-none absolute inset-2 z-panel rounded-xl border-2 border-dashed border-[var(--primary)]/60 bg-[var(--background)]/55 flex items-center justify-center">
          <div className="h-14 w-14 rounded-full bg-[var(--primary)] text-[var(--primary-foreground)] shadow-popover flex items-center justify-center">
            <Paperclip size={24} />
          </div>
        </div>
      )}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Header */}
        <header className="h-[60px] px-5 flex items-center justify-between border-b shrink-0 titlebar-drag relative z-titlebar-content">
          <div className="flex items-center gap-3 min-w-0">
            <Avatar
              userId={conv.peer_id!}
              nickname={displayTitle}
              avatarUrl={display.avatar_url}
              size="sm"
              badge={headerBadge}
            />
            <div className="min-w-0">
              <h2 className="text-[14px] font-semibold truncate">{emojiText(title)}</h2>
              {(activity.typing || signature) && (
                <p className="text-xs text-[var(--muted-foreground)] truncate mt-0.5">
                  {emojiText(activity.typing || signature || '')}
                </p>
              )}
            </div>
          </div>
          <div className="titlebar-no-drag flex items-center gap-1">
            {!editingMsg && !conv.readonly && (
              <DraftSync
                key={'draft:' + myId + ':' + selectedId}
                chat={selectedId}
                text={input}
                clear={mainDraft}
                list={listRef}
                applyText={(text) => {
                  setMentions([])
                  handleInputChange(text)
                }}
                jump={(id) => {
                  const row = contentRef.current?.querySelector<HTMLElement>(
                    '[data-history-id="' + CSS.escape(id) + '"]'
                  )
                  if (row) {
                    row.scrollIntoView({ block: 'center' })
                    return
                  }
                  void messageClient
                    .getMessage({ conversationId: BigInt(selectedId), messageId: BigInt(id) })
                    .then(({ message }) => {
                      if (message && useConversationStore.getState().selectedId === selectedId)
                        openThread(envelopeToMessageItem(message))
                    })
                    .catch(() => toast.error(translate('thread_missing')))
                }}
              />
            )}
            <Workspace
              key={myId + ':' + selectedId}
              chat={selectedId}
              locate={(message) => {
                if (message.conversation_id === selectedId) openThread(message)
                else {
                  citation.current = {message,session:workspaceSignal()}
                  useConversationStore.getState().selectConversation(message.conversation_id)
                }
              }}
            />
            <button
              className="p-2 rounded-lg text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] transition-colors"
              title={translate('search_chat_history')}
              aria-expanded={searchChat === selectedId}
              onClick={() => setSearchChat(searchChat === selectedId ? null : selectedId)}
            >
              <Search size={16} />
            </button>
            <button
              onClick={() => {
                setThread(null)
                setShowDetail(true)
              }}
              className={`p-2 rounded-lg transition-colors ${
                showDetail
                  ? 'text-[var(--primary)] bg-[var(--primary)]/10'
                  : 'text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)]'
              }`}
              title={translate('conversation_details')}
            >
              <MoreVertical size={16} />
            </button>
          </div>
        </header>

        <TaskPanel
          key={myId + ':' + selectedId}
          conversation={selectedId}
          owner={myId}
          open={openThread}
        />
        {searchChat && searchChat === selectedId && (
          <HistorySearch
            key={searchChat}
            conversationId={searchChat}
            messages={messages}
            onClose={() => setSearchChat(null)}
            onLocate={(id) => {
              const target = contentRef.current?.querySelector<HTMLElement>(
                `[data-history-id="${CSS.escape(id)}"]`
              )
              if (!target) return false
              setSearchChat(null)
              requestAnimationFrame(() => {
                target.scrollIntoView({ block: 'center' })
                target.animate(
                  [{ backgroundColor: 'var(--muted)' }, { backgroundColor: 'transparent' }],
                  { duration: 1600 }
                )
              })
              return true
            }}
          />
        )}

        {/* Messages */}
        <div ref={listRef} onScroll={handleScroll} className="flex-1 overflow-y-auto">
          <div ref={contentRef} className="px-6 py-4 space-y-3">
            {timelineItems.map((item, idx) => {
              const itemDate = new Date(item.createdAt)
              const prevItem = idx > 0 ? timelineItems[idx - 1] : null
              const prevDate = prevItem ? new Date(prevItem.createdAt) : null
              const showDateSep = !prevDate || !isSameDay(itemDate, prevDate)
              const dateSep = showDateSep ? (
                <div className="flex items-center justify-center py-2">
                  <span className="text-[11px] text-[var(--muted-foreground)] bg-[var(--muted)] rounded-full px-3 py-0.5">
                    {formatDateSeparator(itemDate)}
                  </span>
                </div>
              ) : null
              const fullDatetime = itemDate.toLocaleString('zh-CN', {
                year: 'numeric',
                month: '2-digit',
                day: '2-digit',
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
                hour12: false
              })

              let msg: MessageItem | null = null
              if (item.kind === 'message') {
                msg = item.message
              } else if (item.serverMessage) {
                msg = localMessageToMessageItem(item.localMessage, myId, item.serverMessage)
              } else if (
                item.localMessage.send_state === 2 &&
                BigInt(item.localMessage.message_id) > 0n &&
                (item.serverMessage ||
                  (item.localMessage.msg_type !== MessageType.IMAGE &&
                    item.localMessage.msg_type !== MessageType.FILE) ||
                  hasMessageBody(item.localMessage.body))
              ) {
                msg = localMessageToMessageItem(item.localMessage, myId, item.serverMessage)
              }

              if (msg) {
                const isSelf = msg.sender_id === myId
                const sender = getUserDisplay(msg.sender_id)
                const localImage =
                  item.kind === 'local' && item.localMessage.msg_type === MessageType.IMAGE
                    ? item.localMessage
                    : null
                const imageInitialSize =
                  localImage?.imageWidth && localImage.imageHeight
                    ? { width: localImage.imageWidth, height: localImage.imageHeight }
                    : undefined

                if (msg.msg_type === MessageType.GROUP) {
                  return (
                    <div key={item.key}>
                      {dateSep}
                      <div
                        className="text-center text-[11px] text-[var(--muted-foreground)]/70 py-1.5"
                        title={fullDatetime}
                      >
                        {emojiText(msg.content ?? '')}
                      </div>
                    </div>
                  )
                }

                if (msg.msg_type === MessageType.RECALLED) {
                  return (
                    <div key={item.key}>
                      {dateSep}
                      <div
                        className="text-center text-[11px] text-[var(--muted-foreground)]/70 py-1.5"
                        title={fullDatetime}
                      >
                        {translate('message_recalled')}
                      </div>
                    </div>
                  )
                }

                return (
                  <div key={item.key} data-history-id={msg.message_id}>
                    {dateSep}
                    <div className={`flex gap-2 ${isSelf ? 'flex-row-reverse' : ''}`}>
                      <Avatar
                        userId={msg.sender_id}
                        nickname={sender.nickname}
                        avatarUrl={sender.avatar_url}
                        size="sm"
                        badge={getAgentBadge(
                          sender.account_type,
                          getAgentMiniApp(msg.sender_id)?.isSystemAgent
                        )}
                        onClick={(e) => {
                          const rect = e.currentTarget.getBoundingClientRect()
                          setProfilePopover({
                            userId: msg.sender_id,
                            pos: { x: rect.right + 4, y: rect.top }
                          })
                        }}
                      />
                      <div
                        className={`flex-1 min-w-0 flex flex-col ${isSelf ? 'items-end' : 'items-start'}`}
                      >
                        {!isSelf && conv.conversation_type === ConversationType.GROUP && (
                          <div className="text-xs text-[var(--muted-foreground)] mb-0.5">
                            {emojiText(sender.nickname)}
                          </div>
                        )}
                        {msg.reply_to_message_id && (
                          <button
                            className="text-xs bg-[var(--muted)] rounded-lg px-2 py-1 mb-1 max-w-[75%] truncate hover:text-[var(--primary)]"
                            onClick={() => {
                              const id = msg.reply_to_message_id!
                              const target = contentRef.current?.querySelector<HTMLElement>(
                                `[data-history-id="${CSS.escape(id)}"]`
                              )
                              if (target) {
                                followNewest.current = false
                                target.scrollIntoView({ block: 'center' })
                                target.animate(
                                  [
                                    { backgroundColor: 'var(--muted)' },
                                    { backgroundColor: 'transparent' }
                                  ],
                                  { duration: 1400 }
                                )
                              } else if (msg.thread_root_id) openThread(msg, id)
                            }}
                          >
                            ↪ {emojiText(quoteFor(msg))}
                          </button>
                        )}
                        <MessageBubble
                          msg={msg}
                          isSelf={isSelf}
                          imageInitialSrc={localImage?.localPreviewUrl}
                          imageInitialSize={imageInitialSize}
                          agentUserId={
                            conv.conversation_type === ConversationType.PRIVATE
                              ? conv.peer_id
                              : undefined
                          }
                          onMentionClick={(userId, e) => {
                            setProfilePopover({ userId, pos: { x: e.clientX, y: e.clientY } })
                          }}
                          onContextMenu={(e) => handleContextMenu(e, msg, isSelf)}
                        />
                        <MessageReactions msg={msg} />
                        {(msg.thread_root_id || roots.has(msg.message_id)) && (
                          <button
                            onClick={() => openThread(msg)}
                            className="inline-flex items-center gap-1 rounded-lg py-1 text-xs font-medium text-[var(--primary)] hover:underline"
                          >
                            <MessageSquare size={14} />
                            {translate('view_thread')}
                          </button>
                        )}
                        <div
                          className={`relative text-[11px] text-[var(--muted-foreground)] mt-0.5 cursor-default group/time inline-flex ${isSelf ? 'self-end' : ''}`}
                        >
                          <span>
                            {itemDate.toLocaleTimeString('zh-CN', {
                              hour: '2-digit',
                              minute: '2-digit'
                            })}
                            {msg.edited ? ` (${translate('edited')})` : ''}
                          </span>
                          {isSelf && (
                            <Receipt chat={selectedId} value={activity.receipt(msg.message_id)} />
                          )}
                          <span className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1 px-2 py-1 text-[11px] text-white bg-black/80 rounded-md whitespace-nowrap opacity-0 pointer-events-none group-hover/time:opacity-100 transition-opacity">
                            {fullDatetime}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                )
              }

              if (item.kind !== 'local') return null
              const lm = item.localMessage
              return (
                <div key={item.key}>
                  {dateSep}
                  <div className="flex gap-2 flex-row-reverse">
                    <Avatar
                      userId={myId}
                      nickname={myProfile?.nickname}
                      avatarUrl={myProfile?.avatar_url}
                      size="sm"
                      onClick={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect()
                        setProfilePopover({
                          userId: myId,
                          pos: { x: rect.right + 4, y: rect.top }
                        })
                      }}
                    />
                    <div className="flex-1 min-w-0 flex flex-col items-end">
                      {lm.msg_type === MessageType.IMAGE ? (
                        <LocalImagePreview
                          lm={lm}
                          onRetry={() => retryMessage(lm)}
                          onContextMenu={(e) => handleLocalContextMenu(e, lm)}
                        />
                      ) : lm.msg_type === MessageType.FILE ? (
                        <div
                          className="max-w-[65%] px-3.5 py-2.5 text-sm leading-relaxed rounded-2xl rounded-tr-sm bg-[var(--bubble-self)] min-w-[240px]"
                          onContextMenu={(e) => handleLocalContextMenu(e, lm)}
                        >
                          <div className="flex items-center gap-3">
                            <div className="w-10 h-10 rounded-lg bg-[var(--muted)] flex items-center justify-center shrink-0">
                              <FileIcon size={20} className="text-[var(--muted-foreground)]" />
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="text-sm font-medium truncate">
                                {emojiText(lm.content ?? '')}
                              </div>
                              {lm.send_state === 1 ? (
                                <div className="text-xs text-red-500 mt-0.5">
                                  {translate('failed_to_send')}
                                </div>
                              ) : lm.send_state === 0 ? (
                                <div className="flex items-center gap-2 mt-1">
                                  <div className="flex-1 h-1 rounded-full bg-[var(--muted)] overflow-hidden">
                                    <div
                                      className="h-full rounded-full bg-[var(--primary)] transition-all duration-200"
                                      style={{
                                        width: `${fileUploadProgress.get(lm.client_message_id) ?? 0}%`
                                      }}
                                    />
                                  </div>
                                  <span className="text-[11px] text-[var(--muted-foreground)] tabular-nums shrink-0">
                                    {fileUploadProgress.has(lm.client_message_id)
                                      ? `${fileUploadProgress.get(lm.client_message_id)}%`
                                      : translate('preparing')}
                                  </span>
                                </div>
                              ) : null}
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div
                          className={`max-w-[65%] px-3.5 py-2.5 text-sm leading-relaxed rounded-2xl rounded-tr-sm bg-[var(--bubble-self)] break-words opacity-70${lm.msg_type === MessageType.MARKDOWN ? ' markdown-body' : ' whitespace-pre-wrap'}`}
                          onContextMenu={(e) => handleLocalContextMenu(e, lm)}
                        >
                          {lm.msg_type === MessageType.MARKDOWN ? (
                            <MessageMarkdown>{lm.content ?? ''}</MessageMarkdown>
                          ) : lm.msg_type === MessageType.TEXT && lm.content ? (
                            <RichText
                              text={lm.content}
                              entities={extractEntities(lm.body)}
                              onMentionClick={(userId, e) => {
                                setProfilePopover({
                                  userId,
                                  pos: { x: e.clientX, y: e.clientY }
                                })
                              }}
                            />
                          ) : (
                            emojiText(lm.content ?? '')
                          )}
                        </div>
                      )}
                      <div className="flex items-center gap-1 mt-1">
                        {lm.send_state === 0 &&
                          lm.msg_type !== MessageType.IMAGE &&
                          lm.msg_type !== MessageType.FILE && (
                            <span className="text-[11px] text-[var(--muted-foreground)]">
                              {translate('sending')}
                            </span>
                          )}
                        {lm.send_state === 1 && lm.msg_type !== MessageType.IMAGE && (
                          <>
                            <AlertCircle size={12} className="text-red-500" />
                            <button
                              onClick={() => retryMessage(lm)}
                              className="text-[11px] text-red-500 flex items-center gap-0.5"
                            >
                              <RotateCcw size={10} /> {translate('resend')}
                            </button>
                          </>
                        )}
                        {lm.send_state === 2 && (
                          <span className="inline-flex items-center gap-0.5 text-[11px] text-[var(--muted-foreground)]">
                            {translate('sent')}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>

        {/* Input area */}
        {!conv.readonly && (
          <div ref={inputAreaRef} className="px-6 pb-4 pt-2 shrink-0 relative">
            {/* Slash command picker */}
            {showSlashPicker && (
              <SlashCommandPicker
                key={slashFilter}
                commands={agentCommands}
                filter={slashFilter}
                anchorRef={inputAreaRef}
                onSelect={(cmd) => {
                  handleInputChange('/' + cmd + ' ')
                  inputRef.current?.focus()
                }}
                onClose={() => {
                  inputRef.current?.focus()
                }}
              />
            )}
            {/* Mention picker */}
            {showMentionPicker && (
              <MentionPicker
                members={mentionOptions}
                filter={mentionFilter}
                anchorRef={inputAreaRef}
                onSelect={handleMentionSelect}
                onClose={() => {
                  setMentionActive(false)
                  inputRef.current?.focus()
                }}
              />
            )}

            {/* Compose card */}
            <div className="border border-[var(--border)] rounded-2xl bg-[var(--muted)]/50 overflow-hidden transition-colors focus-within:border-[var(--primary)]/30">
              {/* Reply / Edit indicator */}
              {(replyTo || editingMsg) && (
                <div className="flex items-center gap-2 px-3 pt-2 text-xs text-[var(--muted-foreground)]">
                  <span className="flex-1 truncate">
                    {editingMsg
                      ? translate('edit_message')
                      : emojiText(
                          `${translate('reply')} ${getUserDisplay(replyTo!.sender_id).nickname}`
                        )}
                    {': '}
                    <span className="text-[var(--foreground)]">
                      {emojiText((editingMsg || replyTo)?.content ?? '')}
                    </span>
                  </span>
                  <button
                    disabled={editingSaving}
                    onClick={cancelEditOrReply}
                    className="cursor-pointer text-[var(--muted-foreground)] hover:text-[var(--foreground)] disabled:opacity-50 disabled:cursor-default"
                  >
                    ✕
                  </button>
                </div>
              )}

              {/* Textarea */}
              <EmojiTextarea
                ref={inputRef}
                value={input}
                onBlur={() => activity.edit(false)}
                onChange={(e) => {
                  activity.edit(!!e.target.value.trim())
                  handleInputChange(e.target.value, e.target.selectionStart ?? undefined)
                  e.target.style.height = 'auto'
                  e.target.style.height = Math.min(e.target.scrollHeight, 120) + 'px'
                }}
                onKeyDown={(e) => {
                  if (
                    e.key === 'Enter' &&
                    !e.shiftKey &&
                    !e.nativeEvent.isComposing &&
                    !showSlashPicker &&
                    !mentionActive
                  ) {
                    e.preventDefault()
                    sendMessage()
                  }
                  if (e.key === 'Escape' && (replyTo || editingMsg) && !editingSaving) {
                    cancelEditOrReply()
                  }
                }}
                onPaste={handlePaste}
                placeholder={
                  editingMsg
                    ? translate('edit_message_2')
                    : replyTo
                      ? translate('reply_2')
                      : translate('type_a_message')
                }
                aria-label={translate('type_a_message_2')}
                spellCheck={false}
                rows={1}
                className="w-full bg-transparent px-3 pt-2 pb-1 text-sm outline-none resize-none"
              />

              {/* Bottom toolbar: actions left, send right */}
              <div className="flex items-center px-2 pb-1.5 pt-0.5">
                <div className="flex items-center gap-0.5">
                  <EmojiPicker onSelect={insertEmoji} inputRef={inputRef} />
                  {mediaEnabled && (
                    <button
                      onClick={openImagePicker}
                      className="cursor-pointer p-1.5 rounded-lg hover:bg-[var(--muted)] transition-colors text-[var(--muted-foreground)]"
                      title={translate('send_image')}
                    >
                      <ImagePlus size={18} />
                    </button>
                  )}
                  {mediaEnabled && (
                    <button
                      onClick={() => void openFilePicker()}
                      className="cursor-pointer p-1.5 rounded-lg hover:bg-[var(--muted)] transition-colors text-[var(--muted-foreground)]"
                      title={translate('send_file')}
                    >
                      <Paperclip size={18} />
                    </button>
                  )}
                  {isAgentChat && agentMiniApp?.miniAppEnabled && peerId && selectedId && (
                    <button
                      onClick={() => {
                        void openMiniAppSession(peerId, selectedId)
                      }}
                      className="cursor-pointer p-1.5 rounded-lg hover:bg-[var(--muted)] transition-colors text-[var(--primary)]"
                      title={translate('open_mini_app')}
                    >
                      <AppWindow size={18} />
                    </button>
                  )}
                </div>
                <div className="flex-1" />
                <button
                  onClick={() => void sendMessage()}
                  disabled={!input.trim() || editingSaving}
                  className={`p-1.5 rounded-lg transition-colors ${
                    input.trim() && !editingSaving
                      ? 'bg-[var(--primary)] text-[var(--primary-foreground)] hover:opacity-90 cursor-pointer'
                      : 'text-[var(--muted-foreground)] opacity-40 cursor-default'
                  }`}
                >
                  {editingSaving ? (
                    <Loader2 size={18} className="animate-spin" />
                  ) : (
                    <Send size={18} />
                  )}
                </button>
              </div>
            </div>
          </div>
        )}
        {conv.readonly && (
          <div className="px-5 py-3 border-t text-center text-sm text-[var(--muted-foreground)]">
            {translate('this_conversation_is_no_longer')}
          </div>
        )}
      </div>

      {thread && thread.conversation === selectedId && (
        <ThreadPanel
          key={selectedId + ':' + thread.root + ':' + visibilityRevision}
          {...thread}
          draftClear={threadDraft}
          messages={messages}
          readonly={!!conv.readonly}
          onClose={() => setThread(null)}
          onSend={(text, parent) => sendMessage({ text, parent })}
          onAttach={mediaEnabled ? (parent) => void openFilePicker(parent) : undefined}
          onContextMenu={(e, msg) => handleContextMenu(e, msg, msg.sender_id === myId)}
        />
      )}
      {safetyTarget && safetyTarget.conversation_id === selectedId && (
        <MessageSafety
          key={safetyTarget.message_id}
          msg={safetyTarget}
          candidates={messages}
          own={safetyTarget.sender_id === myId}
          onClose={() => setSafetyTarget(null)}
        />
      )}
      {showDetail && <ChatDetailPanel onClose={() => setShowDetail(false)} />}
      {contextMenu && (
        <MessageContextMenu
          msg={contextMenu.msg}
          isSelf={contextMenu.isSelf}
          position={contextMenu.pos}
          actions={contextMenuActions}
          pending={pendingMessageActions.has(contextMenu.msg.message_id)}
          onClose={() => setContextMenu(null)}
        />
      )}
      {localContextMenu && (
        <LocalMessageContextMenu
          position={localContextMenu.pos}
          onDelete={() => {
            deleteLocalMessage(localContextMenu.lm)
            setLocalContextMenu(null)
          }}
          onClose={() => setLocalContextMenu(null)}
        />
      )}
      {pendingImage && (
        <ImagePreviewDialog
          file={pendingImage}
          onConfirm={sendImageMessage}
          onCancel={() => setPendingImage(null)}
        />
      )}
      {profilePopover && (
        <UserProfilePopover
          userId={profilePopover.userId}
          position={profilePopover.pos}
          onClose={() => setProfilePopover(null)}
        />
      )}
    </div>
  )
}
