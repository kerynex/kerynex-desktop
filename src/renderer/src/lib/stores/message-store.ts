import { create } from 'zustand'
import type { MessageBodyBytes } from '@/lib/message-bytes'

export interface MessageItem {
  reactions?: string
  conversation_id: string
  message_id: string
  client_message_id: string | null
  sender_id: number
  msg_type: number
  content: string | null
  body: MessageBodyBytes
  reply_to_message_id: string | null
  thread_root_id?: string | null
  reply_context: string | null
  edited: number | null
  updated_at: number | null
  created_at: number
}

export interface LocalMessageItem {
  client_message_id: string
  conversation_id: string
  message_id: string
  msg_type: number
  content: string | null
  body: MessageBodyBytes
  reply_to_message_id: string | null
  send_state: number // 0=SENDING, 1=FAILED, 2=SENT
  created_at: number
  // Image fields (transient, not persisted to DB)
  localPreviewUrl?: string
  imageWidth?: number
  imageHeight?: number
  localImageData?: Uint8Array
  localImageName?: string
  localImageType?: string
  // File fields (transient, not persisted to DB)
  localFileData?: Uint8Array
  localFileName?: string
}

export interface StreamBuffer {
  sequence?: number
  messageId: string
  conversationId: string
  accumulatedText: string
  phase: string // START, DELTA, END, ERROR
}

export interface MessageState {
  visibilityRevision: number
  messages: MessageItem[]
  localMessages: LocalMessageItem[]
  streamBuffers: Map<string, StreamBuffer>
  hasMore: boolean
  setMessages: (msgs: MessageItem[]) => void
  setLocalMessages: (msgs: LocalMessageItem[]) => void
  prependMessages: (msgs: MessageItem[], hasMore: boolean) => void
  addMessage: (msg: MessageItem) => void
  updateMessage: (convId: string, msgId: string, updates: Partial<MessageItem>) => void
  removeMessage: (convId: string, msgId: string) => void
  addLocalMessage: (msg: LocalMessageItem) => void
  removeLocalMessage: (clientMsgId: string) => void
  updateLocalMessageState: (clientMsgId: string, state: number) => void
  updateLocalMessageId: (clientMsgId: string, messageId: string) => void
  removeLocalByConversationAndMessageId: (convId: string, msgId: string) => void
  ensureStreamBuffer: (msgId: string, buf: StreamBuffer) => StreamBuffer
  setStreamBuffer: (msgId: string, buf: StreamBuffer) => void
  removeStreamBuffer: (msgId: string) => void
  clear: () => void
}

export const useMessageStore = create<MessageState>((set) => ({
  visibilityRevision: 0,
  messages: [],
  localMessages: [],
  streamBuffers: new Map(),
  hasMore: true,

  setMessages: (msgs) =>
    set((s) => ({ messages: msgs, hasMore: true, visibilityRevision: s.visibilityRevision + 1 })),

  setLocalMessages: (msgs) => set({ localMessages: msgs }),

  prependMessages: (msgs, hasMore) => set((s) => ({ messages: [...msgs, ...s.messages], hasMore })),

  addMessage: (msg) =>
    set((s) => {
      const exists = s.messages.find(
        (m) => m.conversation_id === msg.conversation_id && m.message_id === msg.message_id
      )
      if (exists) {
        return {
          messages: s.messages.map((m) =>
            m.conversation_id === msg.conversation_id && m.message_id === msg.message_id ? msg : m
          )
        }
      }
      return { messages: [...s.messages, msg] }
    }),

  updateMessage: (convId, msgId, updates) =>
    set((s) => ({
      messages: s.messages.map((m) =>
        m.conversation_id === convId && m.message_id === msgId ? { ...m, ...updates } : m
      )
    })),

  removeMessage: (convId, msgId) =>
    set((s) => ({
      visibilityRevision: s.visibilityRevision + 1,
      messages: s.messages.filter((m) => !(m.conversation_id === convId && m.message_id === msgId))
    })),

  addLocalMessage: (msg) => set((s) => ({ localMessages: [...s.localMessages, msg] })),

  removeLocalMessage: (clientMsgId) =>
    set((s) => ({
      localMessages: s.localMessages.filter((m) => m.client_message_id !== clientMsgId)
    })),

  updateLocalMessageState: (clientMsgId, state) =>
    set((s) => ({
      localMessages: s.localMessages.map((m) =>
        m.client_message_id === clientMsgId ? { ...m, send_state: state } : m
      )
    })),

  updateLocalMessageId: (clientMsgId, messageId) =>
    set((s) => ({
      localMessages: s.localMessages.map((m) =>
        m.client_message_id === clientMsgId ? { ...m, message_id: messageId } : m
      )
    })),

  removeLocalByConversationAndMessageId: (convId, msgId) =>
    set((s) => ({
      localMessages: s.localMessages.filter(
        (m) => !(m.conversation_id === convId && m.message_id === msgId)
      )
    })),

  ensureStreamBuffer: (msgId, buf) => {
    const existing = useMessageStore.getState().streamBuffers.get(msgId)
    if (existing) return existing
    useMessageStore.getState().setStreamBuffer(msgId, buf)
    return buf
  },

  setStreamBuffer: (msgId, buf) =>
    set((s) => {
      const m = new Map(s.streamBuffers)
      m.set(msgId, buf)
      return { streamBuffers: m }
    }),

  removeStreamBuffer: (msgId) =>
    set((s) => {
      const m = new Map(s.streamBuffers)
      m.delete(msgId)
      return { streamBuffers: m }
    }),

  clear: () => set({ messages: [], localMessages: [], streamBuffers: new Map(), hasMore: true })
}))
