import { mainActivityClient } from './rpc-client'
import { isPreviewMessage } from '../shared/conversation-preview'
import { toBinary } from '@bufbuild/protobuf'
import { encodeReactions } from '../shared/reactions'
import { BrowserWindow, nativeImage, Notification } from 'electron'
import { join } from 'path'
import { is } from '@electron-toolkit/utils'
import type { Update } from '../generated/api/v1/gateway_frame_pb'
import type { GroupContent } from '../generated/shared/v1/group_event_pb'
import type { GroupInfo } from '../generated/shared/v1/group_pb'
import {
  MessageBodySchema,
  MessageType,
  StreamPhase,
  type MessageEnvelope
} from '../generated/shared/v1/message_pb'
import type { NonSnUpdate, SnUpdate } from '../generated/shared/v1/updates_pb'
import { NonSnUpdateSchema } from '../generated/shared/v1/updates_pb'
import type { UserInfo } from '../generated/shared/v1/user_pb'
import { ConversationActionType, ConversationType } from '../generated/shared/v1/conversation_pb'
import { getSessionUserId } from './auth-session'
import { getRepos } from './ipc-handlers'
import { emitNonSnUiEvent, type SyncChangedSummary } from './realtime-events'
import { mainLogger } from './file-logger'
import type { Conversation } from './storage/repositories/conversation'
import type { GroupCache } from './storage/repositories/group'
import type { Message } from './storage/repositories/message'
import type { UserCache } from './storage/repositories/user'
import { compareInt64, int64ToString, isPositiveInt64, nullableInt64ToString } from './int64'
import { translate } from '../shared/i18n'
import { windowManager } from './window-manager'
import { getNotificationPreferences } from './notification-preferences'
import { sendToRenderers } from './realtime-events'

const deliveries = new Map<string, Set<bigint>>()
function queueDelivery(env: MessageEnvelope): void {
  const me = getSessionUserId()
  if (!me || me === env.senderId || !env.senderId || isGroupConversation(env.conversationId)) return
  const key = me + ':' + env.conversationId
  const existing = deliveries.get(key)
  if (existing) {
    existing.add(env.messageId)
    return
  }
  const pending = new Set([env.messageId])
  deliveries.set(key, pending)
  setTimeout(async () => {
    deliveries.delete(key)
    const ids = [...pending]
    while (ids.length && getSessionUserId() === me) {
      await mainActivityClient
        .confirmActivity(
          { conversationId: env.conversationId, deliveredIds: ids.splice(0, 50) },
          { timeoutMs: 5000 }
        )
        .catch(() => {})
    }
  }, 200)
}

function isGroupConversation(conversationId: bigint): boolean {
  return conversationId >> 32n === 0n
}

function getPeerIdFromPrivateConversation(conversationId: bigint, myUserId: number): number {
  const high = Number(conversationId >> 32n)
  const low = Number(conversationId & 0xffffffffn)
  return high === myUserId ? low : high
}

function userInfoToCache(u: UserInfo): UserCache {
  return {
    user_id: u.userId,
    username: u.username || null,
    nickname: u.nickname || null,
    avatar_url: u.avatarUrl || null,
    signature: u.signature || null,
    account_type: u.accountType || null,
    updated_at: Date.now()
  }
}

function groupInfoToCache(g: GroupInfo): GroupCache {
  return {
    group_id: g.groupId,
    name: g.name || null,
    avatar_url: g.avatarUrl || null,
    description: g.description || null,
    owner_id: g.ownerId || null,
    status: g.status || null,
    updated_at: Date.now()
  }
}

export function cacheUpdateRelatedData(update: Update): SyncChangedSummary {
  const repos = getRepos()
  const changed: SyncChangedSummary = {}
  if (update.users?.length) {
    for (const user of update.users.map(userInfoToCache)) repos.usersCache.upsert(user)
    changed.users = true
  }
  if (update.groups?.length) {
    for (const group of update.groups.map(groupInfoToCache)) repos.groupsCache.upsert(group)
    changed.groups = true
  }
  return changed
}

function resolveNickname(userId: number): string {
  const cached = getRepos().usersCache.getById(userId)
  return cached?.nickname || cached?.username || `${translate('common.user')} ${userId}`
}

function getAppIconPath(): string {
  const iconFile = process.platform === 'win32' ? 'icon.ico' : 'icon.png'
  if (is.dev) return join(__dirname, '../../build', iconFile)
  return join(process.resourcesPath, 'build', iconFile)
}

function isMainWindowForeground(): boolean {
  const mainWin = windowManager.get('main')
  return !!mainWin && !mainWin.isDestroyed() && mainWin.isVisible() && mainWin.isFocused()
}

function showMainWindow(): BrowserWindow | null {
  const mainWin = windowManager.get('main')
  if (!mainWin || mainWin.isDestroyed()) return null
  if (mainWin.isMinimized()) mainWin.restore()
  mainWin.show()
  mainWin.focus()
  mainWin.moveTop()
  return mainWin
}

function showMainNotification(title: string, body: string, conversationId?: string): void {
  if (!getNotificationPreferences().enabled) {
    mainLogger.info('Notification', 'Skipped notification: disabled')
    return
  }

  const mainWin = windowManager.get('main')
  if (mainWin && !mainWin.isDestroyed()) {
    sendToRenderers('notification:show', { title, body, conversationId })
    mainLogger.info('Notification', `Sent renderer notification: ${title}`)
    return
  }

  if (!Notification.isSupported()) {
    mainLogger.warn('Notification', 'Native notification is not supported')
    return
  }

  try {
    const notification = new Notification({
      title,
      body,
      icon: nativeImage.createFromPath(getAppIconPath()),
      silent: false
    })
    notification.on('click', () => {
      const mainWin = showMainWindow()
      if (conversationId && mainWin) {
        mainWin.webContents.send('notification:navigate', conversationId)
      }
    })
    notification.show()
    mainLogger.info('Notification', `Shown native notification: ${title}`)
  } catch (err) {
    mainLogger.warn('Notification', 'Failed to show native notification', err)
  }
}

function getConversationTitle(conv: Conversation): string {
  if (conv.conversation_type === ConversationType.GROUP && conv.peer_id) {
    const group = getRepos().groupsCache.getById(conv.peer_id)
    return group?.name || translate('conversation.groupFallback', { id: conv.conversation_id })
  }
  if (conv.peer_id) return resolveNickname(conv.peer_id)
  return translate('conversation.fallback', { id: conv.conversation_id })
}

function getMessageSummary(env: MessageEnvelope, content: string | null): string {
  switch (env.body?.content.case) {
    case 'text':
    case 'markdown':
      return content || translate('message.generic')
    case 'audio':
      return translate('message.audio')
    case 'video':
      return translate('message.video')
    case 'image':
      return translate('message.image')
    case 'file':
      return env.body.content.value.filename || translate('message.generic')
    case 'card':
      return env.body.content.value.fallbackText || translate('message.card')
    case 'stream':
      return env.body.content.value.accumulatedText || translate('message.generic')
    case 'group':
      return translate('message.groupEvent')
    case 'recalled':
      return translate('message.recalled')
    default:
      return translate('message.generic')
  }
}

function notifyMessageIfNeeded(
  env: MessageEnvelope,
  conv: Conversation,
  content: string | null,
  isPush: boolean
): void {
  if (!isPush) {
    mainLogger.info('Notification', 'Skipped message notification: not a push update')
    return
  }
  if (isMainWindowForeground()) {
    mainLogger.info('Notification', 'Skipped message notification: main window foreground')
    return
  }
  if (conv.is_muted) {
    mainLogger.info(
      'Notification',
      `Skipped message notification: conversation muted (${conv.conversation_id})`
    )
    return
  }
  const myId = getSessionUserId()
  if (myId && env.senderId === myId) {
    mainLogger.info('Notification', 'Skipped message notification: self-sent message')
    return
  }

  const title = getConversationTitle(conv)
  const summary = getMessageSummary(env, content)
  const body =
    conv.conversation_type === ConversationType.GROUP
      ? `${resolveNickname(env.senderId)}: ${summary}`
      : summary

  showMainNotification(title, body, String(conv.conversation_id))
}

function notifyContactIfNeeded(type: 'received' | 'accepted' | 'rejected', isPush: boolean): void {
  if (!isPush) return
  if (isMainWindowForeground()) return
  const bodyMap = {
    received: translate('notification.contactReceived'),
    accepted: translate('notification.contactAccepted'),
    rejected: translate('notification.contactRejected')
  }
  showMainNotification(translate('notification.contactTitle'), bodyMap[type])
}

function groupEventContent(gc: GroupContent): string {
  switch (gc.event.case) {
    case 'memberJoined':
      return translate('new_members_joined_members', {
        members: gc.event.value.members.map((m) => resolveNickname(m.userId)).join(', ')
      })
    case 'memberLeft':
      return translate('name_left_the_group', {
        name: resolveNickname(gc.event.value.member?.userId ?? 0)
      })
    case 'memberRemoved':
      return translate('name_was_removed_from_the', {
        name: resolveNickname(gc.event.value.member?.userId ?? 0)
      })
    case 'groupInfoChanged':
      return translate('group_information_updated')
    default:
      return translate('message.groupEvent')
  }
}

function envelopeToMessage(env: MessageEnvelope): Message {
  const body = env.body ? toBinary(MessageBodySchema, env.body) : new Uint8Array()
  let content: string | null = null
  if (env.body?.content.case === 'text') content = env.body.content.value.text
  else if (env.body?.content.case === 'audio') content = translate('message.audio')
  else if (env.body?.content.case === 'video') content = translate('message.video')
  else if (env.body?.content.case === 'image') content = translate('message.image')
  else if (env.body?.content.case === 'markdown') content = env.body.content.value.rawMarkdown
  else if (env.body?.content.case === 'file') content = env.body.content.value.filename
  else if (env.body?.content.case === 'card')
    content = env.body.content.value.fallbackText || translate('message.card')
  else if (env.body?.content.case === 'stream') {
    const stream = env.body.content.value
    content =
      stream.accumulatedText ||
      (stream.phase === StreamPhase.ERROR ? translate('message.interrupted') : '')
  } else if (env.body?.content.case === 'group')
    content = groupEventContent(env.body.content.value as GroupContent)
  else if (env.body?.content.case === 'recalled') content = translate('message.recalled')

  return {
    reactions: env.reactions ? encodeReactions(env.reactions) : undefined,
    conversation_id: int64ToString(env.conversationId),
    message_id: int64ToString(env.messageId),
    client_message_id: nullableInt64ToString(env.clientMessageId),
    sender_id: env.senderId,
    msg_type: env.body?.type || 0,
    content,
    body,
    thread_root_id: env.threadRootId ? int64ToString(env.threadRootId) : null,
    reply_to_message_id: env.replyTo ? int64ToString(env.replyTo.messageId) : null,
    reply_context: env.replyTo
      ? JSON.stringify({
          messageId: int64ToString(env.replyTo.messageId),
          senderId: env.replyTo.senderId,
          senderNickname: env.replyTo.senderNickname,
          contentPreview: env.replyTo.contentPreview
        })
      : null,
    edited: env.edited ? 1 : null,
    updated_at: env.updatedAt ? Number(env.updatedAt) : null,
    created_at: Number(env.createdAt)
  }
}

function formatPreviewContent(env: MessageEnvelope, content: string | null): string | null {
  if (!content) return null
  if (!isGroupConversation(env.conversationId)) return content
  const c = env.body?.content.case
  if (c === 'group' || c === 'recalled') return content
  return `${resolveNickname(env.senderId)}: ${content}`
}

function buildConversationFromMessage(env: MessageEnvelope): Conversation {
  const convId = int64ToString(env.conversationId)
  const isGroup = isGroupConversation(env.conversationId)
  const myId = getSessionUserId() || 0
  const msgId = int64ToString(env.messageId)
  const isSelfSent = myId > 0 && env.senderId === myId
  return {
    conversation_id: convId,
    conversation_type: isGroup ? ConversationType.GROUP : ConversationType.PRIVATE,
    peer_id: isGroup
      ? Number(env.conversationId)
      : getPeerIdFromPrivateConversation(env.conversationId, myId),
    last_message_time: Number(env.createdAt),
    last_message_id: msgId,
    last_read_message_id: isSelfSent
      ? msgId
      : isPositiveInt64(msgId)
        ? (BigInt(msgId) - 1n).toString()
        : '0',
    last_message_content: null,
    is_muted: 0,
    readonly: null,
    draft: null
  }
}

function mergeChanged(a: SyncChangedSummary, b: SyncChangedSummary): SyncChangedSummary {
  return { ...a, ...b }
}

function markMatchingLocalMessageSent(env: MessageEnvelope): void {
  const repos = getRepos()
  const convId = int64ToString(env.conversationId)
  const messageId = int64ToString(env.messageId)
  const clientMessageId = nullableInt64ToString(env.clientMessageId)
  const sessionUserId = getSessionUserId()
  if (!sessionUserId || env.senderId !== sessionUserId || !isPositiveInt64(clientMessageId)) return

  const localMatch = repos.localMessages.findByConversationAndClientMessageId(
    convId,
    clientMessageId
  )
  if (localMatch) repos.localMessages.markSent(clientMessageId, messageId)
}

export async function handleSnUpdate(
  snUpdate: SnUpdate,
  isPush: boolean
): Promise<SyncChangedSummary> {
  const { update } = snUpdate
  if (!update.case || !update.value) return {}

  const repos = getRepos()
  const changed: SyncChangedSummary = {}
  mainLogger.info('UpdateHandler', `Processing ${update.case}, sn=${snUpdate.sn}, push=${isPush}`)

  switch (update.case) {
    case 'messageReactionsChanged': {
      repos.reactions.apply(update.value, getSessionUserId() ?? 0)
      changed.reactions = true
      break
    }
    case 'messageEnvelope': {
      const env = update.value as MessageEnvelope
      const msg = envelopeToMessage(env)
      repos.messages.upsert(msg)
      queueDelivery(env)
      changed.messages = true

      if (env.body?.content.case === 'image') {
        const img = env.body.content.value
        repos.mediaFiles.upsert({
          file_id: img.fileId,
          conversation_id: int64ToString(env.conversationId),
          message_id: int64ToString(env.messageId),
          file_name: null,
          file_size: Number(img.sizeBytes) || null,
          mime_type: img.format || null,
          url: null,
          local_path: null,
          width: img.width || null,
          height: img.height || null,
          duration: null,
          thumbnail_url: null,
          thumbnail_path: null,
          created_at: Number(env.createdAt)
        })
        changed.mediaFiles = true
      }

      if (env.body?.content.case === 'file') {
        const fc = env.body.content.value
        const existing = repos.mediaFiles.getByMessage(
          int64ToString(env.conversationId),
          int64ToString(env.messageId)
        )
        const alreadyCached = existing.find((f) => f.file_id === fc.fileId && f.local_path)
        if (!alreadyCached) {
          repos.mediaFiles.upsert({
            file_id: fc.fileId,
            conversation_id: int64ToString(env.conversationId),
            message_id: int64ToString(env.messageId),
            file_name: fc.filename || null,
            file_size: Number(fc.sizeBytes) || null,
            mime_type: fc.mimeType || null,
            url: null,
            local_path: null,
            width: null,
            height: null,
            duration: null,
            thumbnail_url: null,
            thumbnail_path: null,
            created_at: Number(env.createdAt)
          })
          changed.mediaFiles = true
        }
      }

      if (env.body?.content.case === 'group') {
        const gc = env.body.content.value as GroupContent
        const groupId = Number(env.conversationId)
        const now = Date.now()
        if (gc.event.case === 'memberJoined') {
          for (const mi of gc.event.value.members) {
            repos.groupMembers.upsert({
              group_id: groupId,
              user_id: mi.userId,
              role: mi.role,
              joined_at: Number(mi.joinedAt),
              cached_at: now
            })
          }
          changed.groups = true
        } else if (gc.event.case === 'memberLeft' || gc.event.case === 'memberRemoved') {
          const uid = gc.event.value.member?.userId ?? 0
          repos.groupMembers.delete(groupId, uid)
          changed.groups = true
        }
      }

      const convId = int64ToString(env.conversationId)
      const existing = repos.conversations.getById(convId)
      const preview = formatPreviewContent(env, msg.content)
      const messageId = int64ToString(env.messageId)
      const isSelfSent = env.senderId === getSessionUserId()
      let updatedConversation: Conversation
      if (existing) {
        updatedConversation = existing
        if (isPreviewMessage(existing, messageId, Number(env.createdAt))) {
          updatedConversation = {
            ...existing,
            last_message_time: Number(env.createdAt),
            last_message_id: messageId,
            last_message_content: preview
          }
        }
        if (
          isSelfSent &&
          (!updatedConversation.last_read_message_id ||
            compareInt64(messageId, updatedConversation.last_read_message_id) > 0)
        ) {
          updatedConversation = {
            ...updatedConversation,
            last_read_message_id: messageId
          }
        }
        if (updatedConversation !== existing) {
          repos.conversations.upsert(updatedConversation)
          changed.conversations = true
        }
      } else {
        updatedConversation = {
          ...buildConversationFromMessage(env),
          last_message_content: preview
        }
        repos.conversations.upsert(updatedConversation)
        changed.conversations = true
      }

      markMatchingLocalMessageSent(env)
      if (!env.edited && env.body?.type !== MessageType.RECALLED) {
        notifyMessageIfNeeded(env, updatedConversation, msg.content, isPush)
      }
      break
    }

    case 'friendRequestReceived': {
      const req = update.value.request
      if (!req) break
      repos.pendingRequests.upsert({
        request_id: Number(req.requestId),
        from_user_id: req.fromUserId,
        to_user_id: req.toUserId,
        message: req.message || null,
        status: 0,
        created_at: Number(req.createdAt)
      })
      changed.pendingRequests = true
      notifyContactIfNeeded('received', isPush)
      break
    }

    case 'friendRequestAccepted': {
      const req = update.value.request
      if (!req) break
      repos.pendingRequests.upsert({
        request_id: Number(req.requestId),
        from_user_id: req.fromUserId,
        to_user_id: req.toUserId,
        message: req.message || null,
        status: 1,
        created_at: Number(req.createdAt)
      })
      const myId = getSessionUserId()
      const peerId = req.fromUserId === myId ? req.toUserId : req.fromUserId
      repos.contacts.upsert({ user_id: peerId, alias: null })
      changed.pendingRequests = true
      changed.contacts = true
      notifyContactIfNeeded('accepted', isPush)
      break
    }

    case 'friendRequestRejected': {
      repos.pendingRequests.upsert({
        request_id: Number(update.value.requestId),
        from_user_id: getSessionUserId() || 0,
        to_user_id: update.value.rejectorId,
        message: null,
        status: 2,
        created_at: Date.now()
      })
      changed.pendingRequests = true
      notifyContactIfNeeded('rejected', isPush)
      break
    }

    case 'contactDeleted':
      repos.contacts.delete(update.value.peerUserId)
      changed.contacts = true
      break

    case 'contactAdded':
      repos.contacts.upsert({ user_id: update.value.peerUserId, alias: null })
      changed.contacts = true
      break

    case 'userBlockToggled':
      if (update.value.isBlocked) {
        repos.blockedUsers.insert({ user_id: update.value.targetUserId, blocked_at: Date.now() })
      } else {
        repos.blockedUsers.delete(update.value.targetUserId)
      }
      changed.blockedUsers = true
      break

    case 'userProfileUpdated': {
      const evt = update.value
      const existing = repos.usersCache.getById(evt.userId)
      if (existing) {
        repos.usersCache.upsert({
          ...existing,
          nickname: evt.newNickname ?? existing.nickname,
          avatar_url: evt.newAvatarUrl ?? existing.avatar_url,
          signature: evt.newSignature ?? existing.signature,
          updated_at: Date.now()
        })
        changed.users = true
      }
      break
    }

    case 'conversationAction': {
      const evt = update.value
      const convId = int64ToString(evt.conversationId)
      const conv = repos.conversations.getById(convId)
      if (evt.action === ConversationActionType.DELETE) {
        repos.conversations.delete(convId)
        if (evt.clearMessages) repos.messages.deleteByConversation(convId)
        changed.conversations = true
        changed.messages = true
      } else if (conv && evt.action === ConversationActionType.MUTE) {
        repos.conversations.upsert({ ...conv, is_muted: 1 })
        changed.conversations = true
      } else if (conv && evt.action === ConversationActionType.UNMUTE) {
        repos.conversations.upsert({ ...conv, is_muted: 0 })
        changed.conversations = true
      }
      break
    }

    case 'readReceipt': {
      const evt = update.value
      const convId = int64ToString(evt.conversationId)
      const conv = repos.conversations.getById(convId)
      if (conv) {
        const lastRead = int64ToString(evt.lastReadMessageId)
        if (!conv.last_read_message_id || compareInt64(lastRead, conv.last_read_message_id) > 0) {
          repos.conversations.upsert({ ...conv, last_read_message_id: lastRead })
          changed.conversations = true
        }
      }
      break
    }

    case 'agentStatusChanged':
      repos.agents.updateStatus(update.value.agentUserId, update.value.newStatus, Date.now())
      changed.agents = true
      break

    case 'contactAliasUpdated': {
      const contact = repos.contacts.getById(update.value.contactUserId)
      if (contact) {
        repos.contacts.upsert({ ...contact, alias: update.value.newAlias || null })
        changed.contacts = true
      }
      break
    }

    case 'usernameChanged': {
      const cached = repos.usersCache.getById(update.value.userId)
      if (cached) {
        repos.usersCache.upsert({
          ...cached,
          username: update.value.newUsername,
          updated_at: Date.now()
        })
        changed.users = true
      }
      break
    }

    case 'removedFromGroup': {
      const groupId = update.value.groupId
      repos.groups.delete(groupId)
      repos.groupMembers.deleteByGroup(groupId)
      const conv = repos.conversations.getById(groupId)
      if (conv) repos.conversations.upsert({ ...conv, readonly: 1 })
      changed.groups = true
      changed.conversations = true
      break
    }

    case 'groupDissolved': {
      const groupId = update.value.groupId
      repos.groupMembers.deleteByGroup(groupId)
      const cache = repos.groupsCache.getById(groupId)
      if (cache) repos.groupsCache.upsert({ ...cache, status: 2 })
      const conv = repos.conversations.getById(groupId)
      if (conv) repos.conversations.upsert({ ...conv, readonly: 1 })
      changed.groups = true
      changed.conversations = true
      break
    }

    case 'messageDeleted': {
      const evt = update.value
      const convId = int64ToString(evt.conversationId)
      if (evt.upToMessageId && isPositiveInt64(evt.upToMessageId)) {
        repos.messages.deleteUpTo(convId, int64ToString(evt.upToMessageId))
      } else {
        for (const mid of evt.messageIds) repos.messages.delete(convId, int64ToString(mid))
      }
      const conv = repos.conversations.getById(convId)
      const latest = conv?.last_message_id
      if (conv && latest) {
        const removed =
          evt.upToMessageId && isPositiveInt64(evt.upToMessageId)
            ? compareInt64(latest, evt.upToMessageId) <= 0
            : evt.messageIds.some((id) => int64ToString(id) === String(latest))
        if (removed) {
          repos.conversations.upsert({ ...conv, last_message_content: null })
          changed.conversations = true
        }
      }
      changed.messages = true
      break
    }

    default:
      mainLogger.info(
        'UpdateHandler',
        `Unhandled SnUpdate case: ${(update as { case: string }).case}`
      )
  }

  return changed
}

export async function handleNonSnUpdate(nonSnUpdate: NonSnUpdate): Promise<SyncChangedSummary> {
  const { update } = nonSnUpdate
  if (!update.case || !update.value) return {}

  if (update.case === 'messageEnvelope') {
    const env = update.value as MessageEnvelope
    if (env.body?.content.case === 'stream') {
      const stream = env.body.content.value
      if (stream.phase === StreamPhase.END || stream.phase === StreamPhase.ERROR) {
        const finalMsg = envelopeToMessage(env)
        getRepos().messages.upsert(finalMsg)
        emitNonSnUiEvent({
          type: 'nonSnUpdate',
          data: Array.from(toBinary(NonSnUpdateSchema, nonSnUpdate))
        })
        return { messages: true }
      }
      emitNonSnUiEvent({
        type: 'nonSnUpdate',
        data: Array.from(toBinary(NonSnUpdateSchema, nonSnUpdate))
      })
    }
  } else if (
    update.case === 'cardActionAnswer' ||
    update.case === 'typing' ||
    update.case === 'receiptsChanged'
  ) {
    emitNonSnUiEvent({
      type: 'nonSnUpdate',
      data: Array.from(toBinary(NonSnUpdateSchema, nonSnUpdate))
    })
  }

  return {}
}

export function mergeChangedSummary(...items: SyncChangedSummary[]): SyncChangedSummary {
  return items.reduce((acc, item) => mergeChanged(acc, item), {})
}
