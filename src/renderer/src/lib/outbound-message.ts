import { ConversationType } from '@gen/shared/v1/conversation_pb'
import type { ConversationItem } from '@/lib/stores/conversation-store'
import type { LocalMessageItem, MessageItem } from '@/lib/stores/message-store'
import { compareInt64 } from '@/lib/int64'

interface MessageAcknowledgement {
  threadRootId?: string | null
  messageId: string
  createdAt: number
  senderId: number
  body: MessageItem['body']
}

export function buildAcknowledgedMessage(
  localMessage: LocalMessageItem,
  acknowledgement: MessageAcknowledgement
): MessageItem {
  return {
    conversation_id: localMessage.conversation_id,
    message_id: acknowledgement.messageId,
    client_message_id: localMessage.client_message_id,
    sender_id: acknowledgement.senderId,
    msg_type: localMessage.msg_type,
    content: localMessage.content,
    body: acknowledgement.body,
    reply_to_message_id: localMessage.reply_to_message_id,
    thread_root_id: acknowledgement.threadRootId ?? null,
    reply_context: null,
    edited: null,
    updated_at: null,
    created_at: acknowledgement.createdAt || localMessage.created_at
  }
}

export function advanceConversationAfterOutboundMessage(
  conversation: ConversationItem,
  message: MessageItem,
  senderNickname: string
): ConversationItem {
  const currentTime = conversation.last_message_time ?? 0
  const currentMessageId = conversation.last_message_id
  const currentEntryIsNewer =
    currentTime > message.created_at ||
    (currentTime === message.created_at &&
      currentMessageId !== null &&
      compareInt64(currentMessageId, message.message_id) >= 0)

  if (currentEntryIsNewer) return conversation

  const preview =
    message.content && conversation.conversation_type === ConversationType.GROUP
      ? `${senderNickname}: ${message.content}`
      : message.content
  const lastReadMessageId =
    conversation.last_read_message_id === null ||
    compareInt64(message.message_id, conversation.last_read_message_id) > 0
      ? message.message_id
      : conversation.last_read_message_id

  return {
    ...conversation,
    last_message_time: message.created_at,
    last_message_id: message.message_id,
    last_read_message_id: lastReadMessageId,
    last_message_content: preview
  }
}
