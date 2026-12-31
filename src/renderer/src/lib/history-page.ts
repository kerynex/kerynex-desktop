import { compareInt64 } from '@/lib/int64'
import { envelopeToMessageItem } from '@/lib/message-envelope'
import { messageClient } from '@/lib/network/rpc-client'
import type { MessageItem } from '@/lib/stores/message-store'

export function mergeHistory(older: MessageItem[], current: MessageItem[]) {
  const byId = new Map<string, MessageItem>()
  for (const row of [...older, ...current]) byId.set(row.message_id, row)
  return [...byId.values()].sort((a, b) => compareInt64(a.message_id, b.message_id))
}

// A cold start only prefetches a small window. A short local page does not mean
// the conversation has no earlier history.
export async function historyPage(
  id: string,
  before: string | undefined,
  active: () => boolean,
  limit = 50,
  showCached?: (rows: MessageItem[]) => void
) {
  const cached = (await window.api.db.messages.getByConversation(
    id,
    limit,
    before
  )) as MessageItem[]
  if (!active()) return { rows: cached, hasMore: true }
  if (cached.length) showCached?.(cached)
  const conversationId = BigInt(id)
  try {
    const page = await messageClient.getMessageHistory(
      {
        conversationId,
        limit,
        ...(before ? { beforeMessageId: BigInt(before) } : {})
      },
      { timeoutMs: 8000 }
    )
    const rows = page.messages
      .filter(
        (m) => m.conversationId === conversationId && (!before || m.messageId < BigInt(before))
      )
      .map(envelopeToMessageItem)
    const known = new Map(cached.map((row) => [row.message_id, row]))
    for (const row of rows) {
      if (!active()) break
      const prior = known.get(row.message_id)
      if (
        prior &&
        prior.updated_at === row.updated_at &&
        prior.msg_type === row.msg_type &&
        prior.thread_root_id === row.thread_root_id &&
        prior.reply_context === row.reply_context &&
        prior.body.length &&
        prior.content === row.content &&
        prior.reactions === row.reactions
      )
        continue
      await window.api.db.messages.upsert(row)
    }
    return { rows, hasMore: page.hasMore && rows.length > 0 }
  } catch {
    return { rows: cached, hasMore: true }
  }
}
