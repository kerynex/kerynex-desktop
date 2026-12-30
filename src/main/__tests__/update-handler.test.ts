// @vitest-environment node

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SnUpdate } from '../../generated/shared/v1/updates_pb'
import type { MessageEnvelope } from '../../generated/shared/v1/message_pb'

const mockRepos = {
  messages: {
    upsert: vi.fn(),
    delete: vi.fn(),
    deleteByConversation: vi.fn(),
    deleteUpTo: vi.fn()
  },
  conversations: { getById: vi.fn(), upsert: vi.fn(), delete: vi.fn() },
  localMessages: {
    findByConversationAndMessageId: vi.fn(),
    findByConversationAndClientMessageId: vi.fn(),
    markSent: vi.fn(),
    delete: vi.fn()
  },
  mediaFiles: { upsert: vi.fn(), getByMessage: vi.fn() },
  groupMembers: { upsert: vi.fn(), delete: vi.fn(), deleteByGroup: vi.fn() },
  pendingRequests: { upsert: vi.fn() },
  contacts: { upsert: vi.fn(), delete: vi.fn(), getById: vi.fn() },
  blockedUsers: { insert: vi.fn(), delete: vi.fn() },
  usersCache: { getById: vi.fn(), upsert: vi.fn() },
  groups: { delete: vi.fn() },
  groupsCache: { getById: vi.fn(), upsert: vi.fn() },
  agents: { updateStatus: vi.fn() }
}

vi.mock('electron', () => ({
  BrowserWindow: class {},
  nativeImage: { createFromPath: vi.fn() },
  Notification: Object.assign(vi.fn(), { isSupported: vi.fn(() => false) })
}))

vi.mock('@electron-toolkit/utils', () => ({
  is: { dev: true }
}))

vi.mock('../window-manager', () => ({
  windowManager: { get: vi.fn(() => null) }
}))

vi.mock('../ipc-handlers', () => ({
  getRepos: () => mockRepos
}))

vi.mock('../auth-session', () => ({
  getSessionUserId: () => 1
}))

vi.mock('../realtime-events', () => ({
  emitNonSnUiEvent: vi.fn()
}))

vi.mock('../file-logger', () => ({
  mainLogger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn()
  }
}))

let handleSnUpdate: typeof import('../update-handler').handleSnUpdate

beforeAll(async () => {
  ;({ handleSnUpdate } = await import('../update-handler'))
})

describe('main update-handler', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockRepos.conversations.getById.mockReturnValue(undefined)
    mockRepos.localMessages.findByConversationAndMessageId.mockReturnValue(null)
    mockRepos.localMessages.findByConversationAndClientMessageId.mockReturnValue(null)
    mockRepos.mediaFiles.getByMessage.mockReturnValue([])
  })

  it('persists pushed message and creates a conversation projection', async () => {
    const env = {
      conversationId: 10n,
      messageId: 20n,
      senderId: 2,
      createdAt: 1000n
    } as MessageEnvelope
    const update = {
      sn: 1,
      update: {
        case: 'messageEnvelope',
        value: env
      }
    } as SnUpdate

    const changed = await handleSnUpdate(update, true)

    expect(mockRepos.messages.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        conversation_id: '10',
        message_id: '20',
        sender_id: 2,
        created_at: 1000
      })
    )
    expect(mockRepos.conversations.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        conversation_id: '10',
        last_message_id: '20'
      })
    )
    expect(changed).toEqual({ messages: true, conversations: true })
  })

  it('marks matching local message sent after self server message arrives', async () => {
    mockRepos.conversations.getById.mockReturnValue({
      conversation_id: '10',
      last_message_time: 1_000,
      last_message_id: '20',
      last_read_message_id: '19',
      last_message_content: 'older'
    })
    mockRepos.localMessages.findByConversationAndClientMessageId.mockReturnValue({
      client_message_id: '99'
    })
    const update = {
      sn: 2,
      update: {
        case: 'messageEnvelope',
        value: {
          conversationId: 10n,
          messageId: 21n,
          clientMessageId: 99n,
          senderId: 1,
          createdAt: 1001n
        }
      }
    } as unknown as SnUpdate

    await handleSnUpdate(update, true)

    expect(mockRepos.localMessages.markSent).toHaveBeenCalledWith('99', '21')
    expect(mockRepos.localMessages.delete).not.toHaveBeenCalled()
    expect(mockRepos.conversations.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        last_message_id: '21',
        last_read_message_id: '21'
      })
    )
  })

  it('creates self-sent conversations without an unread badge', async () => {
    const update = {
      sn: 3,
      update: {
        case: 'messageEnvelope',
        value: {
          conversationId: 10n,
          messageId: 21n,
          clientMessageId: 99n,
          senderId: 1,
          createdAt: 1_001n
        }
      }
    } as unknown as SnUpdate

    await handleSnUpdate(update, false)

    expect(mockRepos.conversations.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        last_message_id: '21',
        last_read_message_id: '21'
      })
    )
  })

  it('persists accepted friend request and adds the peer contact', async () => {
    const update = {
      sn: 3,
      update: {
        case: 'friendRequestAccepted',
        value: {
          request: {
            requestId: 7n,
            fromUserId: 1,
            toUserId: 42,
            message: 'hi',
            createdAt: 123n
          }
        }
      }
    } as unknown as SnUpdate

    const changed = await handleSnUpdate(update, true)

    expect(mockRepos.pendingRequests.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ request_id: 7, status: 1 })
    )
    expect(mockRepos.contacts.upsert).toHaveBeenCalledWith({ user_id: 42, alias: null })
    expect(changed).toEqual({ pendingRequests: true, contacts: true })
  })
})

describe('latest message preview', () => {
  const existing = {
    last_message_id: '21',
    last_message_time: 1000,
    last_message_content: 'old',
    draft: 'keep'
  }
  beforeEach(() => {
    vi.clearAllMocks()
    mockRepos.conversations.getById.mockReturnValue(existing)
  })

  it('refreshes the latest revision and ignores an older message at the same time', async () => {
    for (const messageId of [20n, 21n]) {
      const value = { conversationId: 10n, messageId, senderId: 2, createdAt: 1000n, edited: true }
      await handleSnUpdate({ update: { case: 'messageEnvelope', value } } as SnUpdate, true)
    }
    expect(mockRepos.conversations.upsert).toHaveBeenCalledTimes(1)
    expect(mockRepos.conversations.upsert).toHaveBeenCalledWith({
      ...existing,
      last_message_content: null
    })
  })

  it.each([
    [0n, [20n], false],
    [0n, [21n], true],
    [20n, [], false],
    [21n, [], true]
  ] as const)(
    'clears only a deleted preview up to %s or in %s',
    async (upToMessageId, ids, cleared) => {
      const value = { conversationId: 10n, messageIds: [...ids], upToMessageId }
      const changed = await handleSnUpdate(
        { update: { case: 'messageDeleted', value } } as SnUpdate,
        true
      )
      expect(Boolean(changed.conversations)).toBe(cleared)
      expect(mockRepos.conversations.upsert).toHaveBeenCalledTimes(cleared ? 1 : 0)
      if (cleared)
        expect(mockRepos.conversations.upsert).toHaveBeenCalledWith({
          ...existing,
          last_message_content: null
        })
    }
  )
})
