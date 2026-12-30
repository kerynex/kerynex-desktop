import { create } from 'zustand'
import { compareInt64 } from '@/lib/int64'

export interface ConversationItem {
  conversation_id: string
  conversation_type: number // 1=PRIVATE, 2=GROUP
  peer_id: number | null
  last_message_time: number | null
  last_message_id: string | null
  last_read_message_id: string | null
  last_message_content: string | null
  is_muted: number
  readonly: number | null
  draft: string | null
}

export interface ConversationState {
  conversations: ConversationItem[]
  selectedId: string | null
  setConversations: (list: ConversationItem[]) => void
  upsertConversation: (conv: ConversationItem) => void
  removeConversation: (id: string) => void
  selectConversation: (id: string | null) => void
  updateDraft: (id: string, draft: string | null) => void
  getUnreadCount: (conv: ConversationItem) => number
  getBadgeUnreadCount: (conv: ConversationItem) => number
  getTotalBadgeUnreadCount: () => number
}

export const useConversationStore = create<ConversationState>((set) => ({
  conversations: [],
  selectedId: null,

  setConversations: (list) =>
    set({ conversations: list.sort((a, b) => (b.last_message_time || 0) - (a.last_message_time || 0)) }),

  upsertConversation: (conv) =>
    set((s) => {
      const idx = s.conversations.findIndex((c) => c.conversation_id === conv.conversation_id)
      const list = [...s.conversations]
      if (idx >= 0) list[idx] = { ...conv, draft: list[idx].draft }
      else list.push(conv)
      list.sort((a, b) => (b.last_message_time || 0) - (a.last_message_time || 0))
      return { conversations: list }
    }),

  removeConversation: (id) =>
    set((s) => ({
      conversations: s.conversations.filter((c) => c.conversation_id !== id),
      selectedId: s.selectedId === id ? null : s.selectedId
    })),

  selectConversation: (id) => set({ selectedId: id }),

  updateDraft: (id, draft) =>
    set((s) => ({
      conversations: s.conversations.map((c) =>
        c.conversation_id === id ? { ...c, draft } : c
      )
    })),

  getUnreadCount: (conv) => {
    if (!conv.last_message_id) return 0
    const lastRead = conv.last_read_message_id || '0'
    if (compareInt64(conv.last_message_id, lastRead) <= 0) return 0
    const unread = BigInt(conv.last_message_id) - BigInt(lastRead)
    return unread > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(unread)
  },

  getBadgeUnreadCount: (conv) => {
    if (conv.is_muted) return 0
    return useConversationStore.getState().getUnreadCount(conv)
  },

  getTotalBadgeUnreadCount: () => {
    const { conversations, getBadgeUnreadCount } = useConversationStore.getState()
    return conversations.reduce((sum, conv) => sum + getBadgeUnreadCount(conv), 0)
  }
}))
