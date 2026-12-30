import { useConversationStore, type ConversationItem } from '@/lib/stores/conversation-store'
import { compareInt64 } from '@/lib/int64'
import { updateBadgeCount } from '@/lib/notification'

export async function markConversationReadLocally(
  conversationId: string,
  upToMessageId?: string | null
): Promise<ConversationItem | null> {
  const conv = useConversationStore
    .getState()
    .conversations.find((item) => item.conversation_id === conversationId)
  const lastReadMessageId = upToMessageId ?? conv?.last_message_id

  if (!conv || !lastReadMessageId) return null
  if (conv.last_read_message_id && compareInt64(lastReadMessageId, conv.last_read_message_id) <= 0) {
    return conv
  }

  const updated = { ...conv, last_read_message_id: lastReadMessageId }
  useConversationStore.getState().upsertConversation(updated)
  await window.api.db.conversations.upsert(updated)
  updateBadgeCount()
  return updated
}
