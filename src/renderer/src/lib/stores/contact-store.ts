import { create } from 'zustand'

export interface ContactItem {
  user_id: number
  alias: string | null
}

export interface PendingRequest {
  request_id: number
  from_user_id: number
  to_user_id: number
  message: string | null
  status: number | null
  created_at: number
}

export interface BlockedUser {
  user_id: number
  blocked_at: number
}

export interface ContactState {
  contacts: ContactItem[]
  pendingRequests: PendingRequest[]
  blockedUsers: BlockedUser[]
  setContacts: (list: ContactItem[]) => void
  addContact: (c: ContactItem) => void
  removeContact: (userId: number) => void
  updateContactAlias: (userId: number, alias: string | null) => void
  setPendingRequests: (list: PendingRequest[]) => void
  addPendingRequest: (req: PendingRequest) => void
  updatePendingRequestStatus: (reqId: number, status: number) => void
  removePendingRequest: (reqId: number) => void
  getPendingIncomingCount: (myUserId?: number | null) => number
  setBlockedUsers: (list: BlockedUser[]) => void
  addBlockedUser: (b: BlockedUser) => void
  removeBlockedUser: (userId: number) => void
}

export const useContactStore = create<ContactState>((set) => ({
  contacts: [],
  pendingRequests: [],
  blockedUsers: [],

  setContacts: (list) => set({ contacts: list }),
  addContact: (c) => set((s) => ({ contacts: [...s.contacts.filter((x) => x.user_id !== c.user_id), c] })),
  removeContact: (userId) => set((s) => ({ contacts: s.contacts.filter((c) => c.user_id !== userId) })),
  updateContactAlias: (userId, alias) =>
    set((s) => ({
      contacts: s.contacts.map((c) => (c.user_id === userId ? { ...c, alias } : c))
    })),

  setPendingRequests: (list) => set({ pendingRequests: list }),
  addPendingRequest: (req) =>
    set((s) => ({
      pendingRequests: [req, ...s.pendingRequests.filter((r) => r.request_id !== req.request_id)]
    })),
  updatePendingRequestStatus: (reqId, status) =>
    set((s) => ({
      pendingRequests: s.pendingRequests.map((r) =>
        r.request_id === reqId ? { ...r, status } : r
      )
    })),
  removePendingRequest: (reqId) =>
    set((s) => ({
      pendingRequests: s.pendingRequests.filter((r) => r.request_id !== reqId)
    })),
  getPendingIncomingCount: (myUserId) => {
    return useContactStore
      .getState()
      .pendingRequests.filter((r) => r.status === 0 && r.from_user_id !== myUserId).length
  },

  setBlockedUsers: (list) => set({ blockedUsers: list }),
  addBlockedUser: (b) => set((s) => ({ blockedUsers: [...s.blockedUsers, b] })),
  removeBlockedUser: (userId) =>
    set((s) => ({ blockedUsers: s.blockedUsers.filter((b) => b.user_id !== userId) }))
}))
