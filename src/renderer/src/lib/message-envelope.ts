import { toBinary } from '@bufbuild/protobuf'
import { encodeReactions } from '@shared/reactions'
import { MessageBodySchema, StreamPhase, type MessageEnvelope } from '@gen/shared/v1/message_pb'
import type { GroupContent } from '@gen/shared/v1/group_event_pb'
import type { MessageItem } from '@/lib/stores/message-store'
import { useUserStore } from '@/lib/stores/user-store'
import { isGroupConversation } from '@/lib/conversation-utils'
import { int64ToString, nullableInt64ToString } from '@/lib/int64'
import { t as translate } from '@/lib/i18n'

function resolveNickname(userId: number): string {
  return useUserStore.getState().getUserDisplay(userId).nickname
}

function groupEventContent(gc: GroupContent): string {
  switch (gc.event.case) {
    case 'memberJoined': {
      const names = gc.event.value.members.map((m) => resolveNickname(m.userId)).join(', ')
      return translate('new_members_joined_names', { names })
    }
    case 'memberLeft':
      return translate('member_left_group_named', { name: resolveNickname(gc.event.value.member?.userId ?? 0) })
    case 'memberRemoved':
      return translate('member_removed_group_named', { name: resolveNickname(gc.event.value.member?.userId ?? 0) })
    case 'groupInfoChanged':
      return translate('group_information_updated')
    default:
      return translate('group_event')
  }
}

export function envelopeToMessageItem(env: MessageEnvelope): MessageItem {
  const bodyBytes = env.body ? toBinary(MessageBodySchema, env.body) : new Uint8Array()
  let content: string | null = null
  if (env.body?.content.case === 'text') content = env.body.content.value.text
  else if (env.body?.content.case === 'audio') content = translate('message.audio')
  else if (env.body?.content.case === 'video') content = translate('message.video')
  else if (env.body?.content.case === 'image') content = translate('image')
  else if (env.body?.content.case === 'markdown') content = env.body.content.value.rawMarkdown
  else if (env.body?.content.case === 'file') content = env.body.content.value.filename
  else if (env.body?.content.case === 'card')
    content = env.body.content.value.fallbackText || translate('card_message')
  else if (env.body?.content.case === 'stream') {
    const stream = env.body.content.value
    content = stream.accumulatedText || (stream.phase === StreamPhase.ERROR ? translate('message.interrupted') : '')
  }
  else if (env.body?.content.case === 'group')
    content = groupEventContent(env.body.content.value as GroupContent)
  else if (env.body?.content.case === 'recalled') content = translate('message_recalled')

  return {
    reactions: env.reactions ? encodeReactions(env.reactions) : undefined,
    conversation_id: int64ToString(env.conversationId),
    message_id: int64ToString(env.messageId),
    client_message_id: nullableInt64ToString(env.clientMessageId),
    sender_id: env.senderId,
    msg_type: env.body?.type || 0,
    content,
    body: Array.from(bodyBytes),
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

export function formatPreviewContent(env: MessageEnvelope, content: string | null): string | null {
  if (!content) return null
  const isGroup = isGroupConversation(env.conversationId)
  if (!isGroup) return content
  const c = env.body?.content.case
  if (c === 'group' || c === 'recalled') return content
  const nickname = resolveNickname(env.senderId)
  return `${nickname}: ${content}`
}
