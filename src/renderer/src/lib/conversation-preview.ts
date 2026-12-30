import { useConversationStore } from '@/lib/stores/conversation-store'
export { isPreviewMessage } from '@shared/conversation-preview'

export async function replacePreview(
  conversationId: string,
  matches: (latest: string) => boolean,
  content: string | null
): Promise<void> {
  const store = useConversationStore.getState()
  const conv = store.conversations.find((c) => c.conversation_id === conversationId)
  if (
    !conv?.last_message_id ||
    !matches(conv.last_message_id) ||
    conv.last_message_content === content
  )
    return
  const next = { ...conv, last_message_content: content }
  store.upsertConversation(next)
  await window.api.db.conversations.upsert(next)
}
