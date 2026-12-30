import { afterEach, expect, it, vi } from 'vitest'
import { create } from '@bufbuild/protobuf'
import { NonSnUpdateSchema } from '@gen/shared/v1/updates_pb'
import { MessageType, StreamPhase } from '@gen/shared/v1/message_pb'
import { handleNonSnUpdate } from '../update-handler'
import { useConversationStore } from '@/lib/stores/conversation-store'
import { useMessageStore } from '@/lib/stores/message-store'

afterEach(() => {
  vi.unstubAllGlobals()
  useMessageStore.getState().clear()
  useConversationStore.setState({ selectedId: null })
})
it('isolates conversations, deduplicates deltas and keeps the complete final answer', async () => {
  const upsert = vi.fn()
  vi.stubGlobal('api', { db: { messages: { upsert } } })
  useConversationStore.setState({ selectedId: '10' })
  const push = (
    phase: StreamPhase,
    seq = 0,
    delta = '',
    accumulatedText = '',
    conversationId = 10n
  ) =>
    handleNonSnUpdate(
      create(NonSnUpdateSchema, {
        update: {
          case: 'messageEnvelope',
          value: {
            conversationId,
            messageId: 11n,
            body: {
              type: MessageType.STREAM,
              content: { case: 'stream', value: { phase, seq, delta, accumulatedText } }
            }
          }
        }
      })
    )
  const state = useMessageStore.getState
  await push(StreamPhase.START, 0, '', '', 12n)
  expect(state().messages).toHaveLength(0)
  await push(StreamPhase.START)
  await push(StreamPhase.DELTA, 1, 'one')
  await push(StreamPhase.DELTA, 1, 'one')
  expect(state().messages[0].content).toBe('one')
  await push(StreamPhase.END, 0, '', 'one two')
  await push(StreamPhase.DELTA, 2, 'late')
  expect(state().messages[0].content).toBe('one two')
  expect(upsert).toHaveBeenCalledWith(
    expect.objectContaining({ content: 'one two', msg_type: MessageType.STREAM })
  )
  expect(state().streamBuffers.size).toBe(0)
})
