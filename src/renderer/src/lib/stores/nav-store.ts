import { create } from 'zustand'

export type NavPage = 'chat' | 'contacts' | 'agents' | 'settings'

interface NavState {
  activePage: NavPage
  showAddContact: boolean
  pendingInput: string | null
  setActivePage: (page: NavPage) => void
  setShowAddContact: (show: boolean) => void
  setPendingInput: (input: string | null) => void
}

export const useNavStore = create<NavState>((set) => ({
  activePage: 'chat',
  showAddContact: false,
  pendingInput: null,
  setActivePage: (page) => set({ activePage: page }),
  setShowAddContact: (show) => set({ showAddContact: show }),
  setPendingInput: (input) => set({ pendingInput: input })
}))
