import { afterEach, expect, it, vi } from 'vitest'
import { create } from '@bufbuild/protobuf'
import { MessageEnvelopeSchema, MessageType } from '@gen/shared/v1/message_pb'
import { MediaFileInfoSchema } from '@gen/shared/v1/media_pb'
import { attachmentBody } from '@/lib/attachment-body'
import { historyPage, mergeHistory } from '@/lib/history-page'

const getMessageHistory = vi.hoisted(() => vi.fn())
vi.mock('@/lib/network/rpc-client', () => ({ messageClient: { getMessageHistory } }))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it.each([
  ['audio/mp4', MessageType.AUDIO],
  ['video/mp4', MessageType.VIDEO],
  ['text/plain', MessageType.FILE]
] as const)('sends %s using its protocol type', (mime, type) => {
  const file = create(MediaFileInfoSchema, { fileId: 'f', size: 33n, durationMs: 2000n })
  const body = attachmentBody(file, 'file', mime)
  expect(body.type).toBe(type)
  expect(body.content.value).toMatchObject({ fileId: 'f', sizeBytes: 33n })
})

it('pages past a short cache, sorts large IDs and never imports a different conversation', async () => {
  const upsert = vi.fn()
  const before = 9007199254740999n
  const row = (n: bigint, conv = 1n) =>
    create(MessageEnvelopeSchema, {
      conversationId: conv,
      messageId: n,
      body: { type: MessageType.TEXT, content: { case: 'text', value: { text: 'history' } } }
    })
  vi.stubGlobal('api', { db: { messages: { upsert, getByConversation: async () => [] } } })
  getMessageHistory.mockResolvedValue({
    messages: [row(before - 1n), row(before - 2n), row(before - 3n, 4n), row(before)],
    hasMore: true
  })
  const page = await historyPage('1', String(before), () => true)
  expect(getMessageHistory).toHaveBeenCalledWith(
    {
      conversationId: 1n,
      beforeMessageId: before,
      limit: 50
    },
    { timeoutMs: 8000 }
  )
  expect(upsert).toHaveBeenCalledTimes(2)
  const rows = mergeHistory(page.rows, [{ ...page.rows[0], content: 'live' }])
  expect(rows.map((m) => m.message_id)).toEqual([String(before - 2n), String(before - 1n)])
  expect(rows[1].content).toBe('live')
})

it('uses cached rows offline and skips inactive conversations', async () => {
  const cached = [{ message_id: '99' }]
  vi.stubGlobal('api', { db: { messages: { getByConversation: async () => cached } } })
  getMessageHistory.mockRejectedValueOnce(new Error('offline'))
  const show = vi.fn()
  expect((await historyPage('1', undefined, () => true, 1, show)).rows).toEqual(cached)
  expect(show).toHaveBeenCalledWith(cached)
  await historyPage('1', undefined, () => false)
  expect(getMessageHistory).toHaveBeenCalledTimes(1)
})
