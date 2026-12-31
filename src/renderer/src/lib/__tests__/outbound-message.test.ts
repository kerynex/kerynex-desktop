import { describe, expect, it } from 'vitest'
import { ConversationType } from '@gen/shared/v1/conversation_pb'
import type { ConversationItem } from '@/lib/stores/conversation-store'
import type { LocalMessageItem, MessageItem } from '@/lib/stores/message-store'
import {
  advanceConversationAfterOutboundMessage,
  buildAcknowledgedMessage
} from '@/lib/outbound-message'

const localMessage: LocalMessageItem = {
  client_message_id: '9001',
  conversation_id: '10003',
  message_id: '0',
  msg_type: 1,
  content: 'hello',
  body: [1, 2, 3],
  reply_to_message_id: null,
  send_state: 0,
  created_at: 1_000
}

const conversation: ConversationItem = {
  conversation_id: '10003',
  conversation_type: ConversationType.GROUP,
  peer_id: 10003,
  last_message_time: 900,
  last_message_id: '10',
  last_read_message_id: '10',
  last_message_content: 'older',
  is_muted: 0,
  readonly: 0,
  draft: null
}

describe('outbound message acknowledgement', () => {
  it('keeps the direct parent and server-derived root distinct', () => {
    const confirmed = buildAcknowledgedMessage(
      { ...localMessage, reply_to_message_id: '9007199254740995' },
      {
        messageId: '9007199254740996',
        threadRootId: '9007199254740993',
        createdAt: 1200,
        senderId: 10009,
        body: localMessage.body
      }
    )
    expect(confirmed.thread_root_id).toBe('9007199254740993')
    expect(confirmed.reply_to_message_id).toBe('9007199254740995')
  })

  it('promotes an optimistic message to a canonical server message', () => {
    expect(
      buildAcknowledgedMessage(localMessage, {
        messageId: '11',
        createdAt: 1_100,
        senderId: 10009,
        body: localMessage.body
      })
    ).toEqual({
      conversation_id: '10003',
      message_id: '11',
      client_message_id: '9001',
      sender_id: 10009,
      msg_type: 1,
      content: 'hello',
      body: [1, 2, 3],
      reply_to_message_id: null,
      thread_root_id: null,
      reply_context: null,
      edited: null,
      updated_at: null,
      created_at: 1_100
    })
  })

  it.each([2, 5])('stores uploaded bytes instead of the empty preview for type %i', (msg_type) => {
    const body = new Uint8Array([8, msg_type])
    const message = buildAcknowledgedMessage(
      { ...localMessage, msg_type, body: [] },
      { messageId: '11', createdAt: 1100, senderId: 10009, body }
    )
    expect(message.body).toEqual(body)
  })

  it('advances the group preview and read cursor for a sent message', () => {
    const message: MessageItem = buildAcknowledgedMessage(localMessage, {
      messageId: '11',
      createdAt: 1_100,
      senderId: 10009,
      body: localMessage.body
    })

    expect(advanceConversationAfterOutboundMessage(conversation, message, 'Alice')).toEqual({
      ...conversation,
      last_message_time: 1_100,
      last_message_id: '11',
      last_read_message_id: '11',
      last_message_content: 'Alice: hello'
    })
  })

  it('does not let a delayed acknowledgement replace a newer conversation entry', () => {
    const newerConversation = {
      ...conversation,
      last_message_time: 2_000,
      last_message_id: '12',
      last_read_message_id: '12',
      last_message_content: 'newer'
    }
    const delayedMessage = buildAcknowledgedMessage(localMessage, {
      messageId: '11',
      createdAt: 1_100,
      senderId: 10009,
      body: localMessage.body
    })

    expect(
      advanceConversationAfterOutboundMessage(newerConversation, delayedMessage, 'Alice')
    ).toBe(newerConversation)
  })

  it('does not prefix private conversation previews with the sender name', () => {
    const privateConversation = {
      ...conversation,
      conversation_type: ConversationType.PRIVATE
    }
    const message = buildAcknowledgedMessage(localMessage, {
      messageId: '11',
      createdAt: 1_100,
      senderId: 10009,
      body: localMessage.body
    })

    expect(
      advanceConversationAfterOutboundMessage(privateConversation, message, 'Alice')
        .last_message_content
    ).toBe('hello')
  })
})
