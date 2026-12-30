import { create } from 'zustand'

export type NetStatus = 'online' | 'offline' | 'reconnecting'

export interface NetStatusState {
  status: NetStatus
  setStatus: (status: NetStatus) => void
}

export const useNetStatusStore = create<NetStatusState>((set) => ({
  status: 'offline',
  setStatus: (status) => set({ status })
}))
