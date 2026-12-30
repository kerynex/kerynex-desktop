import { create } from 'zustand'

export interface TokenState {
  accessToken: string | null
  refreshToken: string | null
  userId: number | null
  setTokens: (access: string, refresh: string, userId: number) => void
  clearTokens: () => void
}

export const useTokenStore = create<TokenState>((set) => ({
  accessToken: null,
  refreshToken: null,
  userId: null,
  setTokens: (accessToken, refreshToken, userId) =>
    set({ accessToken, refreshToken, userId }),
  clearTokens: () => set({ accessToken: null, refreshToken: null, userId: null })
}))
