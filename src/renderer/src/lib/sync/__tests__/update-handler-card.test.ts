import { describe, it, expect, vi, beforeEach } from 'vitest'

// ─── Mocks ──────────────────────────────────────────────────────────────────

const mockToastInfo = vi.fn()
vi.mock('sonner', () => ({
  toast: {
    error: vi.fn(),
    info: (...args: unknown[]) => mockToastInfo(...args),
    success: vi.fn()
  }
}))

vi.mock('@/lib/logger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn()
  }
}))

// Mock all stores used by update-handler
vi.mock('@/lib/stores/conversation-store', () => ({
  useConversationStore: {
    getState: () => ({
      conversations: [],
      selectedId: null,
      upsertConversation: vi.fn()
    })
  }
}))

vi.mock('@/lib/stores/contact-store', () => ({
  useContactStore: {
    getState: () => ({
      addPendingRequest: vi.fn(),
      updatePendingRequestStatus: vi.fn(),
      addContact: vi.fn(),
      removeContact: vi.fn(),
      contacts: []
    })
  }
}))

vi.mock('@/lib/stores/user-store', () => ({
  useUserStore: {
    getState: () => ({
      myProfile: { user_id: 1 },
      usersCache: new Map(),
      setUsersCacheBatch: vi.fn(),
      setUserCache: vi.fn(),
      setMyProfile: vi.fn(),
      getUserDisplay: () => ({ nickname: 'User' })
    })
  }
}))

vi.mock('@/lib/stores/group-store', () => ({
  useGroupStore: {
    getState: () => ({
      setGroupsCacheBatch: vi.fn(),
      addGroupMember: vi.fn(),
      removeGroupMember: vi.fn(),
      removeGroup: vi.fn(),
      clearGroupMembers: vi.fn(),
      groupsCache: new Map(),
      setGroupCache: vi.fn()
    })
  }
}))

vi.mock('@/lib/stores/message-store', () => ({
  useMessageStore: {
    getState: () => ({
      messages: [],
      streamBuffers: new Map(),
      addMessage: vi.fn(),
      setStreamBuffer: vi.fn(),
      removeStreamBuffer: vi.fn(),
      updateMessage: vi.fn(),
      setMessages: vi.fn(),
      removeMessage: vi.fn()
    })
  }
}))

vi.mock('@/lib/stores/nav-store', () => ({
  useNavStore: {
    getState: () => ({ activePage: 'chat' })
  }
}))

vi.mock('@/lib/network/rpc-client', () => ({
  runBackgroundRpcWithRetry: (_label: string, call: (options: unknown) => Promise<unknown>) =>
    call({}),
  conversationClient: {
    markAsRead: vi.fn().mockResolvedValue({})
  }
}))

vi.mock('@/lib/conversation-utils', () => ({
  isGroupConversation: () => false,
  getPeerIdFromPrivateConversation: () => 2
}))

vi.mock('@/lib/stores/notification-store', () => ({
  useNotificationStore: {
    getState: () => ({ enabled: true, soundEnabled: true })
  }
}))

// Mock window.api for db operations
const mockDb = {
  messages: {
    upsert: vi.fn(),
    deleteByConversation: vi.fn(),
    deleteUpTo: vi.fn(),
    delete: vi.fn()
  },
  conversations: { upsert: vi.fn(), delete: vi.fn() },
  usersCache: { upsert: vi.fn() },
  groupsCache: { upsert: vi.fn() },
  contacts: { upsert: vi.fn(), delete: vi.fn() },
  pendingRequests: { upsert: vi.fn() },
  blockedUsers: { insert: vi.fn(), delete: vi.fn() },
  myProfile: { upsert: vi.fn() },
  mediaFiles: { upsert: vi.fn() },
  localMessages: {
    getByConversation: vi.fn().mockResolvedValue([]),
    updateMessageId: vi.fn(),
    updateSendState: vi.fn(),
    findByConversationAndMessageId: vi.fn().mockResolvedValue(null),
    findByConversationAndClientMessageId: vi.fn().mockResolvedValue(null),
    markSent: vi.fn(),
    delete: vi.fn()
  },
  groups: { delete: vi.fn() },
  groupMembers: { upsert: vi.fn(), delete: vi.fn(), deleteByGroup: vi.fn() },
  agents: { upsert: vi.fn() }
}

// Attach api to the existing jsdom window (don't replace window entirely)
Object.defineProperty(window, 'api', {
  value: { db: mockDb, log: { write: vi.fn() } },
  writable: true,
  configurable: true
})

// Mock alert on the existing window
const mockAlert = vi.fn()
vi.stubGlobal('alert', mockAlert)

import { handleNonSnUpdate } from '@/lib/sync/update-handler'
import type { NonSnUpdate } from '@gen/shared/v1/updates_pb'

// ─── update-handler CardActionAnswer Tests ───────────────────

describe('handleNonSnUpdate - cardActionAnswer', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('shows alert when showAlert=true and text is non-empty', async () => {
    const nonSnUpdate = {
      update: {
        case: 'cardActionAnswer' as const,
        value: {
          actionId: 'action-1',
          text: 'Operation successful!',
          showAlert: true,
          $typeName: 'shared.v1.CardActionAnswer'
        }
      }
    } as unknown as NonSnUpdate

    await handleNonSnUpdate(nonSnUpdate)

    expect(mockAlert).toHaveBeenCalledWith('Operation successful!')
    expect(mockToastInfo).not.toHaveBeenCalled()
  })

  it('shows toast when showAlert=false and text is non-empty', async () => {
    const nonSnUpdate = {
      update: {
        case: 'cardActionAnswer' as const,
        value: {
          actionId: 'action-2',
          text: 'Vote recorded',
          showAlert: false,
          $typeName: 'shared.v1.CardActionAnswer'
        }
      }
    } as unknown as NonSnUpdate

    await handleNonSnUpdate(nonSnUpdate)

    expect(mockToastInfo).toHaveBeenCalledWith('Vote recorded')
    expect(mockAlert).not.toHaveBeenCalled()
  })

  it('does nothing when text is empty', async () => {
    const nonSnUpdate = {
      update: {
        case: 'cardActionAnswer' as const,
        value: {
          actionId: 'action-3',
          text: '',
          showAlert: true,
          $typeName: 'shared.v1.CardActionAnswer'
        }
      }
    } as unknown as NonSnUpdate

    await handleNonSnUpdate(nonSnUpdate)

    expect(mockAlert).not.toHaveBeenCalled()
    expect(mockToastInfo).not.toHaveBeenCalled()
  })

  it('does nothing when update case is undefined', async () => {
    const nonSnUpdate = {
      update: {
        case: undefined,
        value: undefined
      }
    } as unknown as NonSnUpdate

    await handleNonSnUpdate(nonSnUpdate)

    expect(mockAlert).not.toHaveBeenCalled()
    expect(mockToastInfo).not.toHaveBeenCalled()
  })
})
