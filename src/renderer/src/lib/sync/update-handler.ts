import { isPreviewMessage, replacePreview } from '@/lib/conversation-preview'
import { toast } from 'sonner'
import { logger } from '@/lib/logger'
import { useConversationStore, type ConversationItem } from '@/lib/stores/conversation-store'
import { useContactStore } from '@/lib/stores/contact-store'
import { useUserStore, type CachedUser } from '@/lib/stores/user-store'
import {
  useGroupStore,
  type GroupCacheItem,
  type GroupMemberCacheItem
} from '@/lib/stores/group-store'
import { useMessageStore } from '@/lib/stores/message-store'
import type { SnUpdate, NonSnUpdate } from '@gen/shared/v1/updates_pb'
import type { Update } from '@gen/api/v1/gateway_frame_pb'
import type { UserInfo } from '@gen/shared/v1/user_pb'
import type { GroupInfo } from '@gen/shared/v1/group_pb'
import { ConversationActionType, ConversationType } from '@gen/shared/v1/conversation_pb'
import { MessageType, type MessageEnvelope } from '@gen/shared/v1/message_pb'
import type { GroupContent } from '@gen/shared/v1/group_event_pb'
import { isGroupConversation, getPeerIdFromPrivateConversation } from '@/lib/conversation-utils'
import { useNavStore } from '@/lib/stores/nav-store'
import { conversationClient, runBackgroundRpcWithRetry } from '@/lib/network/rpc-client'
import { notifyNewMessage, notifyContactRequest, updateBadgeCount } from '@/lib/notification'
import { markConversationReadLocally } from '@/lib/conversation-read'
import { envelopeToMessageItem, formatPreviewContent } from '@/lib/message-envelope'
import { compareInt64, int64ToString, isPositiveInt64, previousInt64 } from '@/lib/int64'

function userInfoToCache(u: UserInfo): CachedUser {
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

function groupInfoToCache(g: GroupInfo): GroupCacheItem {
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

export function cacheUpdateRelatedData(update: Update): void {
  if (update.users?.length) {
    const cached = update.users.map(userInfoToCache)
    useUserStore.getState().setUsersCacheBatch(cached)
    for (const c of cached) window.api.db.usersCache.upsert(c)
  }
  if (update.groups?.length) {
    const cached = update.groups.map(groupInfoToCache)
    useGroupStore.getState().setGroupsCacheBatch(cached)
    for (const c of cached) window.api.db.groupsCache.upsert(c)
  }
}

function buildConversationFromMessage(env: MessageEnvelope): ConversationItem {
  const convId = int64ToString(env.conversationId)
  const isGroup = isGroupConversation(env.conversationId)
  const myId = useUserStore.getState().myProfile?.user_id || 0
  const peerId = isGroup
    ? Number(env.conversationId)
    : getPeerIdFromPrivateConversation(env.conversationId, myId)
  const msgId = int64ToString(env.messageId)
  return {
    conversation_id: convId,
    conversation_type: isGroup ? ConversationType.GROUP : ConversationType.PRIVATE,
    peer_id: peerId,
    last_message_time: Number(env.createdAt),
    last_message_id: msgId,
    last_read_message_id: previousInt64(msgId),
    last_message_content: null,
    is_muted: 0,
    readonly: null,
    draft: null
  }
}

function findLocalMessageByClientId(
  localMessages: Array<{ client_message_id: string; conversation_id: string }>,
  convId: string,
  clientMessageId: string
):
  | {
      client_message_id: string
    }
  | undefined {
  if (!isPositiveInt64(clientMessageId)) return undefined
  return localMessages.find(
    (lm) => lm.conversation_id === convId && lm.client_message_id === clientMessageId
  )
}

export async function handleSnUpdate(snUpdate: SnUpdate, isPush: boolean): Promise<void> {
  const { update } = snUpdate
  if (!update.case || !update.value) return

  logger.info('UpdateHandler', `Processing ${update.case}, sn=${snUpdate.sn}, push=${isPush}`)

  switch (update.case) {
    case 'messageEnvelope': {
      const env = update.value as MessageEnvelope
      const msg = envelopeToMessageItem(env)
      await window.api.db.messages.upsert(msg)

      // Persist media metadata for image messages
      if (env.body?.content.case === 'image') {
        const img = env.body.content.value
        window.api.db.mediaFiles.upsert({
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
      }
      // Persist media metadata for file messages (skip if already cached locally by sender)
      if (env.body?.content.case === 'file') {
        const fc = env.body.content.value
        const convId = int64ToString(env.conversationId)
        const msgId = int64ToString(env.messageId)
        try {
          const existing = (await window.api.db.mediaFiles.getByMessage(convId, msgId)) as {
            file_id: string
            local_path: string | null
          }[]
          const alreadyCached = existing.find((f) => f.file_id === fc.fileId && f.local_path)
          if (!alreadyCached) {
            window.api.db.mediaFiles.upsert({
              file_id: fc.fileId,
              conversation_id: convId,
              message_id: msgId,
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
          }
        } catch {
          window.api.db.mediaFiles.upsert({
            file_id: fc.fileId,
            conversation_id: convId,
            message_id: msgId,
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
        }
      }
      // Process group events for member cache sync
      if (env.body?.content.case === 'group') {
        const gc = env.body.content.value as GroupContent
        const gId = Number(env.conversationId)
        const now = Date.now()
        switch (gc.event.case) {
          case 'memberJoined':
            for (const mi of gc.event.value.members) {
              const member: GroupMemberCacheItem = {
                group_id: gId,
                user_id: mi.userId,
                role: mi.role,
                joined_at: Number(mi.joinedAt),
                cached_at: now
              }
              useGroupStore.getState().addGroupMember(gId, member)
              window.api.db.groupMembers.upsert(member)
            }
            break
          case 'memberLeft': {
            const uid = gc.event.value.member?.userId ?? 0
            useGroupStore.getState().removeGroupMember(gId, uid)
            window.api.db.groupMembers.delete(gId, uid)
            break
          }
          case 'memberRemoved': {
            const uid = gc.event.value.member?.userId ?? 0
            useGroupStore.getState().removeGroupMember(gId, uid)
            window.api.db.groupMembers.delete(gId, uid)
            break
          }
          case 'groupInfoChanged':
            // Group info is already updated via cacheUpdateRelatedData (update.groups)
            break
        }
      }
      // Update conversation
      const convId = int64ToString(env.conversationId)
      const convStore = useConversationStore.getState()
      const existing = convStore.conversations.find((c) => c.conversation_id === convId)
      if (existing) {
        if (isPreviewMessage(existing, msg.message_id, msg.created_at)) {
          const updated = {
            ...existing,
            last_message_time: Number(env.createdAt),
            last_message_id: int64ToString(env.messageId),
            last_message_content: formatPreviewContent(env, msg.content)
          }
          convStore.upsertConversation(updated)
          await window.api.db.conversations.upsert(updated)
        }
      } else {
        // Unknown conversation — construct locally per design doc
        const newConv = buildConversationFromMessage(env)
        newConv.last_message_content = formatPreviewContent(env, msg.content)
        convStore.upsertConversation(newConv)
        await window.api.db.conversations.upsert(newConv)
      }
      const myId = useUserStore.getState().myProfile?.user_id || 0
      const clientMessageId = int64ToString(env.clientMessageId)
      if (myId && env.senderId === myId && isPositiveInt64(clientMessageId)) {
        const msgStore = useMessageStore.getState()
        const storeMatch = findLocalMessageByClientId(
          msgStore.localMessages,
          convId,
          clientMessageId
        )
        const persistedLocalMessages = (await window.api.db.localMessages.getByConversation(
          convId
        )) as typeof msgStore.localMessages
        const dbMatch =
          storeMatch || findLocalMessageByClientId(persistedLocalMessages, convId, clientMessageId)
        logger.info(
          'UpdateHandler',
          `localMatch for convId=${convId} clientMsgId=${clientMessageId}: ${JSON.stringify(dbMatch)}`
        )
        if (dbMatch) {
          msgStore.updateLocalMessageId(dbMatch.client_message_id, int64ToString(env.messageId))
          msgStore.updateLocalMessageState(dbMatch.client_message_id, 2)
          await window.api.db.localMessages.updateMessageId(
            dbMatch.client_message_id,
            int64ToString(env.messageId)
          )
          await window.api.db.localMessages.updateSendState(dbMatch.client_message_id, 2)
        }
      }
      // Add to message store and auto-mark as read if viewing this conversation
      const currentSelectedId = useConversationStore.getState().selectedId
      const currentPage = useNavStore.getState().activePage
      logger.info(
        'UpdateHandler',
        `addMessage check: selectedId=${currentSelectedId}, convId=${convId}, page=${currentPage}`
      )
      if (currentSelectedId === convId && currentPage === 'chat') {
        logger.info(
          'UpdateHandler',
          `addMessage called for convId=${convId} msgId=${msg.message_id}`
        )
        const msgStore = useMessageStore.getState()
        msgStore.addMessage(msg)
        if (msg.msg_type === MessageType.STREAM) {
          const existingBuf = msgStore.streamBuffers.get(msg.message_id)
          if (existingBuf) {
            // END arriving as snUpdate — finalize with accumulated text
            msgStore.updateMessage(msg.conversation_id, msg.message_id, {
              content: existingBuf.accumulatedText,
              msg_type: MessageType.MARKDOWN
            })
            msgStore.removeStreamBuffer(msg.message_id)
            await window.api.db.messages.upsert({
              ...msg,
              content: existingBuf.accumulatedText,
              msg_type: MessageType.MARKDOWN
            })
          } else {
            // START — create stream buffer
            msgStore.setStreamBuffer(msg.message_id, {
              messageId: msg.message_id,
              conversationId: msg.conversation_id,
              accumulatedText: '',
              phase: 'START'
            })
          }
        }
        // Auto mark as read since user is viewing this conversation
        const msgId = int64ToString(env.messageId)
        // Re-fetch latest state to include the last_message_content update above
        const latestConv = useConversationStore
          .getState()
          .conversations.find((c) => c.conversation_id === convId)
        if (latestConv) {
          await markConversationReadLocally(convId, msgId)
          runBackgroundRpcWithRetry(`ConversationService.MarkAsRead(${convId})`, (options) =>
            conversationClient.markAsRead(
              { conversationId: BigInt(convId), upToMessageId: BigInt(msgId) },
              options
            )
          ).catch(() => {})
        }
      }
      // Notify new message and update badge (only for real-time pushes, not history sync)
      if (isPush) {
        const convForNotify = useConversationStore
          .getState()
          .conversations.find((c) => c.conversation_id === convId)
        if (convForNotify) notifyNewMessage(env, convForNotify)
      }
      updateBadgeCount()
      break
    }

    case 'friendRequestReceived': {
      const evt = update.value
      const req = evt.request
      if (!req) break
      const item = {
        request_id: Number(req.requestId),
        from_user_id: req.fromUserId,
        to_user_id: req.toUserId,
        message: req.message || null,
        status: 0,
        created_at: Number(req.createdAt)
      }
      useContactStore.getState().addPendingRequest(item)
      await window.api.db.pendingRequests.upsert(item)
      if (isPush) notifyContactRequest('received')
      break
    }

    case 'friendRequestAccepted': {
      const evt = update.value
      const req = evt.request
      if (!req) break
      useContactStore.getState().updatePendingRequestStatus(Number(req.requestId), 1)
      await window.api.db.pendingRequests.upsert({
        request_id: Number(req.requestId),
        from_user_id: req.fromUserId,
        to_user_id: req.toUserId,
        message: req.message || null,
        status: 1,
        created_at: Number(req.createdAt)
      })
      // Add peer as contact - determine peer from request direction
      const myId = useUserStore.getState().myProfile?.user_id
      const peerId = req.fromUserId === myId ? req.toUserId : req.fromUserId
      useContactStore.getState().addContact({ user_id: peerId, alias: null })
      await window.api.db.contacts.upsert({ user_id: peerId, alias: null })
      if (isPush) notifyContactRequest('accepted')
      break
    }

    case 'friendRequestRejected': {
      const evt = update.value
      const myId = useUserStore.getState().myProfile?.user_id || 0
      useContactStore.getState().updatePendingRequestStatus(Number(evt.requestId), 2)
      await window.api.db.pendingRequests.upsert({
        request_id: Number(evt.requestId),
        from_user_id: myId,
        to_user_id: evt.rejectorId,
        message: null,
        status: 2,
        created_at: Date.now()
      })
      if (isPush) notifyContactRequest('rejected')
      break
    }

    case 'friendRequestSent': {
      const evt = update.value
      const myId = useUserStore.getState().myProfile?.user_id || 0
      const reqId = Number(evt.requestId)
      const existing = useContactStore
        .getState()
        .pendingRequests.find((r) => r.request_id === reqId)
      if (!existing) {
        useContactStore.getState().addPendingRequest({
          request_id: reqId,
          from_user_id: myId,
          to_user_id: evt.targetUserId,
          message: null,
          status: 0,
          created_at: Date.now()
        })
      }
      break
    }

    case 'contactDeleted': {
      const evt = update.value
      useContactStore.getState().removeContact(evt.peerUserId)
      await window.api.db.contacts.delete(evt.peerUserId)
      break
    }

    case 'contactAdded': {
      const evt = update.value
      useContactStore.getState().addContact({ user_id: evt.peerUserId, alias: null })
      await window.api.db.contacts.upsert({ user_id: evt.peerUserId, alias: null })
      break
    }

    case 'userBlockToggled': {
      const evt = update.value
      if (evt.isBlocked) {
        useContactStore.getState().addBlockedUser({
          user_id: evt.targetUserId,
          blocked_at: Date.now()
        })
        await window.api.db.blockedUsers.insert({
          user_id: evt.targetUserId,
          blocked_at: Date.now()
        })
      } else {
        useContactStore.getState().removeBlockedUser(evt.targetUserId)
        await window.api.db.blockedUsers.delete(evt.targetUserId)
      }
      break
    }

    case 'userProfileUpdated': {
      const evt = update.value
      const userStore = useUserStore.getState()
      const existing = userStore.usersCache.get(evt.userId)
      if (existing) {
        const updated = { ...existing, updated_at: Date.now() }
        if (evt.newNickname !== undefined) updated.nickname = evt.newNickname
        if (evt.newAvatarUrl !== undefined) updated.avatar_url = evt.newAvatarUrl
        if (evt.newSignature !== undefined) updated.signature = evt.newSignature
        userStore.setUserCache(updated)
        await window.api.db.usersCache.upsert(updated)
      }
      // Update my_profile if it's the current user
      const profile = userStore.myProfile
      if (profile && profile.user_id === evt.userId) {
        const updated = { ...profile }
        if (evt.newNickname !== undefined) updated.nickname = evt.newNickname
        if (evt.newAvatarUrl !== undefined) updated.avatar_url = evt.newAvatarUrl
        if (evt.newSignature !== undefined) updated.signature = evt.newSignature
        userStore.setMyProfile(updated)
        await window.api.db.myProfile.upsert(updated)
      }
      break
    }

    case 'conversationAction': {
      const evt = update.value
      const convId = int64ToString(evt.conversationId)
      const convStore = useConversationStore.getState()
      const conv = convStore.conversations.find((c) => c.conversation_id === convId)
      if (evt.action === ConversationActionType.MUTE && conv) {
        convStore.upsertConversation({ ...conv, is_muted: 1 })
        await window.api.db.conversations.upsert({ ...conv, is_muted: 1 })
      } else if (evt.action === ConversationActionType.UNMUTE && conv) {
        convStore.upsertConversation({ ...conv, is_muted: 0 })
        await window.api.db.conversations.upsert({ ...conv, is_muted: 0 })
      } else if (evt.action === ConversationActionType.DELETE) {
        convStore.removeConversation(convId)
        await window.api.db.conversations.delete(convId)
        if (evt.clearMessages) await window.api.db.messages.deleteByConversation(convId)
      }
      break
    }

    case 'readReceipt': {
      const evt = update.value
      const convId = int64ToString(evt.conversationId)
      const convStore = useConversationStore.getState()
      const conv = convStore.conversations.find((c) => c.conversation_id === convId)
      if (conv) {
        const lastRead = int64ToString(evt.lastReadMessageId)
        if (!conv.last_read_message_id || compareInt64(lastRead, conv.last_read_message_id) > 0) {
          const updated = { ...conv, last_read_message_id: lastRead }
          convStore.upsertConversation(updated)
          await window.api.db.conversations.upsert(updated)
        }
      }
      updateBadgeCount()
      break
    }

    case 'agentStatusChanged': {
      const evt = update.value
      await window.api.db.agents.updateStatus(evt.agentUserId, evt.newStatus, Date.now())
      break
    }

    case 'contactAliasUpdated': {
      const evt = update.value
      useContactStore.getState().updateContactAlias(evt.contactUserId, evt.newAlias || null)
      const contact = useContactStore
        .getState()
        .contacts.find((c) => c.user_id === evt.contactUserId)
      if (contact) {
        await window.api.db.contacts.upsert({ ...contact, alias: evt.newAlias || null })
      }
      break
    }

    case 'usernameChanged': {
      const evt = update.value
      const userStore = useUserStore.getState()
      if (userStore.myProfile && userStore.myProfile.user_id === evt.userId) {
        const updated = {
          ...userStore.myProfile,
          username: evt.newUsername,
          can_change_username: 0
        }
        userStore.setMyProfile(updated)
        await window.api.db.myProfile.upsert(updated)
      }
      // Also update users_cache
      const cached = userStore.usersCache.get(evt.userId)
      if (cached) {
        const updatedCache = { ...cached, username: evt.newUsername, updated_at: Date.now() }
        userStore.setUserCache(updatedCache)
        await window.api.db.usersCache.upsert(updatedCache)
      }
      break
    }

    case 'removedFromGroup': {
      const evt = update.value
      useGroupStore.getState().removeGroup(evt.groupId)
      useGroupStore.getState().clearGroupMembers(evt.groupId)
      await window.api.db.groups.delete(evt.groupId)
      await window.api.db.groupMembers.deleteByGroup(evt.groupId)
      // Mark conversation readonly
      const convId = evt.groupId.toString()
      const conv = useConversationStore
        .getState()
        .conversations.find((c) => c.conversation_id === convId)
      if (conv) {
        const updated: ConversationItem = { ...conv, readonly: 1 }
        useConversationStore.getState().upsertConversation(updated)
        await window.api.db.conversations.upsert(updated)
      }
      break
    }

    case 'groupDissolved': {
      const evt = update.value
      useGroupStore.getState().clearGroupMembers(evt.groupId)
      await window.api.db.groupMembers.deleteByGroup(evt.groupId)
      const gc = useGroupStore.getState().groupsCache.get(evt.groupId)
      if (gc) {
        useGroupStore.getState().setGroupCache({ ...gc, status: 2 }) // DISSOLVED
        await window.api.db.groupsCache.upsert({ ...gc, status: 2 })
      }
      const convId = evt.groupId.toString()
      const conv = useConversationStore
        .getState()
        .conversations.find((c) => c.conversation_id === convId)
      if (conv) {
        const updated: ConversationItem = { ...conv, readonly: 1 }
        useConversationStore.getState().upsertConversation(updated)
        await window.api.db.conversations.upsert(updated)
      }
      break
    }

    case 'messageDeleted': {
      const evt = update.value
      const convId = int64ToString(evt.conversationId)
      if (evt.upToMessageId && isPositiveInt64(evt.upToMessageId)) {
        // Delete all messages up to and including this ID
        const upTo = int64ToString(evt.upToMessageId)
        await window.api.db.messages.deleteUpTo(convId, upTo)
        await replacePreview(convId, (id) => compareInt64(id, upTo) <= 0, null)
        const msgs = useMessageStore
          .getState()
          .messages.filter(
            (m) => !(m.conversation_id === convId && compareInt64(m.message_id, upTo) <= 0)
          )
        useMessageStore.getState().setMessages(msgs)
      } else if (evt.messageIds?.length) {
        // Delete specific messages by ID
        for (const mid of evt.messageIds) {
          await window.api.db.messages.delete(convId, int64ToString(mid))
          useMessageStore.getState().removeMessage(convId, int64ToString(mid))
        }
        await replacePreview(
          convId,
          (id) => evt.messageIds.some((mid) => int64ToString(mid) === id),
          null
        )
      }
      break
    }

    default:
      logger.info('UpdateHandler', `Unhandled SnUpdate case: ${(update as { case: string }).case}`)
  }
}

export async function handleNonSnUpdate(nonSnUpdate: NonSnUpdate): Promise<void> {
  const { update } = nonSnUpdate
  if (!update.case || !update.value) return

  switch (update.case) {
    case 'messageEnvelope': {
      // Streaming message
      const env = update.value as MessageEnvelope
      if (env.body?.content.case === 'stream') {
        const stream = env.body.content.value
        const msgId = int64ToString(env.messageId)
        const convId = int64ToString(env.conversationId)
        const msgStore = useMessageStore.getState()

        switch (stream.phase) {
          case 1: // START
            msgStore.ensureStreamBuffer(msgId, {
              messageId: msgId,
              conversationId: convId,
              accumulatedText: stream.accumulatedText || '',
              phase: 'START'
            })
            msgStore.addMessage(envelopeToMessageItem(env))
            break
          case 2: {
            // DELTA
            const existing = msgStore.messages.find(
              (m) => m.conversation_id === convId && m.message_id === msgId
            )
            const buf = msgStore.ensureStreamBuffer(msgId, {
              messageId: msgId,
              conversationId: convId,
              accumulatedText: existing?.content || stream.accumulatedText || '',
              phase: 'START'
            })
            const newText = buf.accumulatedText + (stream.delta || '')
            msgStore.setStreamBuffer(msgId, { ...buf, accumulatedText: newText, phase: 'DELTA' })
            if (existing) {
              msgStore.updateMessage(convId, msgId, { content: newText })
            } else {
              msgStore.addMessage({ ...envelopeToMessageItem(env), content: newText })
            }
            break
          }
          case 3: {
            // END
            const buf = msgStore.streamBuffers.get(msgId)
            const finalMsg = envelopeToMessageItem(env)
            finalMsg.msg_type = MessageType.MARKDOWN
            if (buf) {
              finalMsg.content = buf.accumulatedText + (stream.delta || '')
            } else {
              // Buffer already cleaned up by snUpdate handler — use existing message content
              const existing = msgStore.messages.find(
                (m) => m.conversation_id === convId && m.message_id === msgId
              )
              if (existing?.content) finalMsg.content = existing.content + (stream.delta || '')
            }
            await window.api.db.messages.upsert(finalMsg)
            msgStore.addMessage(finalMsg)
            msgStore.removeStreamBuffer(msgId)
            break
          }
          case 4: {
            // ERROR
            msgStore.removeStreamBuffer(msgId)
            const errMsg = envelopeToMessageItem(env)
            errMsg.content = stream.errorMessage || 'Stream error'
            msgStore.addMessage(errMsg)
            break
          }
        }
      }
      break
    }

    case 'cardActionAnswer': {
      const answer = update.value
      if (!answer.text) break
      if (answer.showAlert) {
        alert(answer.text)
      } else {
        toast.info(answer.text)
      }
      break
    }
  }
}
