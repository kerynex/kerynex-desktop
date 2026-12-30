import { afterEach, expect, it, vi } from 'vitest'
import { isPreviewMessage, replacePreview } from '../conversation-preview'
import { useConversationStore, type ConversationItem } from '../stores/conversation-store'

const conv: ConversationItem = {
  conversation_id: '7',
  conversation_type: 2,
  peer_id: null,
  last_message_time: 300,
  last_message_id: '9007199254740993',
  last_read_message_id: '9',
  last_message_content: 'first',
  is_muted: 1,
  readonly: 0,
  draft: 'keep'
}

afterEach(() => {
  vi.unstubAllGlobals()
  useConversationStore.getState().setConversations([])
})

it('refreshes a revision and breaks timestamp ties using full-width message IDs', () => {
  expect(isPreviewMessage(conv, '9007199254740992', 300)).toBe(false)
  expect(isPreviewMessage(conv, '9007199254740993', 300)).toBe(true)
  expect(isPreviewMessage(conv, '9007199254740994', 300)).toBe(true)
  expect(isPreviewMessage(conv, '9007199254740992', 299)).toBe(false)
})

it('persists edits, recalls and deletion without changing read state, sort time or draft', async () => {
  const upsert = vi.fn()
  vi.stubGlobal('api', { db: { conversations: { upsert } } })
  useConversationStore.getState().setConversations([conv])
  for (const text of ['revised', 'recalled', null]) {
    await replacePreview('7', (id) => id === conv.last_message_id, text)
    const expected = { ...conv, last_message_content: text }
    expect(upsert).toHaveBeenLastCalledWith(expected)
    expect(useConversationStore.getState().conversations[0]).toEqual(expected)
  }
})

it('ignores a stale action and leaves other conversations untouched', async () => {
  const upsert = vi.fn()
  vi.stubGlobal('api', { db: { conversations: { upsert } } })
  useConversationStore.getState().setConversations([conv])
  await replacePreview('7', (id) => id === '12', null)
  await replacePreview('8', () => true, 'wrong')
  await replacePreview('7', () => true, 'first')
  expect(upsert).not.toHaveBeenCalled()
  expect(useConversationStore.getState().conversations).toEqual([conv])
})
