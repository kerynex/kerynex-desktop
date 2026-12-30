import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { create } from '@bufbuild/protobuf'
import { ReactionConfigSchema, MessageReactionViewSchema } from '@gen/shared/v1/reaction_pb'
import { encodeReactions } from '@shared/reactions'
import { useClientConfigStore } from '@/lib/stores/client-config-store'
import { useAuthStore } from '@/lib/stores/auth-store'
import type { MessageItem } from '@/lib/stores/message-store'
import MessageReactions from './MessageReactions'

const rpc = vi.hoisted(() => ({
  setMessageReaction: vi.fn(),
  removeMessageReaction: vi.fn(),
  listMessageReactors: vi.fn()
}))
vi.mock('@/lib/network/rpc-client', () => ({
  messageClient: rpc,
  authClient: {},
  runBackgroundRpcWithRetry: vi.fn()
}))
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn() } }))
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))

const message: MessageItem = {
  conversation_id: '1',
  message_id: '2',
  client_message_id: null,
  sender_id: 8,
  msg_type: 1,
  content: 'hello',
  body: new Uint8Array(),
  reply_to_message_id: null,
  reply_context: null,
  edited: 0,
  updated_at: null,
  created_at: 1,
  reactions: encodeReactions(
    create(MessageReactionViewSchema, {
      state: {
        conversationId: 1n,
        messageId: 2n,
        revision: 1n,
        counts: [{ emoji: '👍', count: 1 }]
      }
    })
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  useClientConfigStore.setState({
    reactionConfig: create(ReactionConfigSchema, {
      enabled: true,
      emojis: ['👍', '❤️'],
      maxPerUser: 3
    })
  })
  useAuthStore.setState({ userId: 7 })
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
  }
})
afterEach(cleanup)

describe('message reaction interaction', () => {
  it('shows optimistic selection and restores it on failure', async () => {
    let reject!: (error: Error) => void
    rpc.setMessageReaction.mockImplementation(
      () =>
        new Promise((_, fail) => {
          reject = fail
        })
    )
    render(<MessageReactions msg={message} />)
    fireEvent.click(screen.getByRole('button', { name: '👍 1' }))
    expect(screen.getByRole('button', { name: '👍 2' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: '👍 2' })).toBeDisabled()
    await act(async () => {
      reject(new Error('offline'))
    })
    expect(screen.getByRole('button', { name: '👍 1' })).toHaveAttribute('aria-pressed', 'false')
    expect(rpc.setMessageReaction).toHaveBeenCalledWith({
      conversationId: 1n,
      messageId: 2n,
      emoji: '👍'
    })
  })
  it('loads the responder list independently from message activity', async () => {
    rpc.listMessageReactors.mockResolvedValue({
      users: [{ userId: 8, nickname: 'Alice', avatarUrl: '' }],
      nextUserId: 8,
      hasMore: false
    })
    render(<MessageReactions msg={message} />)
    fireEvent.click(screen.getByRole('button', { name: /👍$/ }))
    await waitFor(() => expect(screen.getByText('Alice')).toBeVisible())
    expect(rpc.listMessageReactors).toHaveBeenCalledWith({
      conversationId: 1n,
      messageId: 2n,
      emoji: '👍',
      afterUserId: 0,
      limit: 30
    })
  })
})
