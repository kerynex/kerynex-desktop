import { create } from 'zustand'
import { runBackgroundRpcWithRetry, userClient } from '@/lib/network/rpc-client'
import { logger } from '@/lib/logger'

export interface UserProfile {
  user_id: number
  username: string | null
  phone: string | null
  email: string | null
  nickname: string | null
  avatar_url: string | null
  signature: string | null
  has_password: number
  can_change_username: number
  created_at: number
}

export interface CachedUser {
  user_id: number
  username: string | null
  nickname: string | null
  avatar_url: string | null
  signature: string | null
  account_type: number | null
  updated_at: number
}

export interface UserState {
  myProfile: UserProfile | null
  usersCache: Map<number, CachedUser>
  setMyProfile: (profile: UserProfile) => void
  clearMyProfile: () => void
  setUserCache: (user: CachedUser) => void
  setUsersCacheBatch: (users: CachedUser[]) => void
  getUserDisplay: (userId: number) => {
    nickname: string
    avatar_url: string | null
    username: string | null
    signature: string | null
    account_type: number | null
  }
}

export const useUserStore = create<UserState>((set, get) => ({
  myProfile: null,
  usersCache: new Map(),

  setMyProfile: (profile) => set({ myProfile: profile }),
  clearMyProfile: () => set({ myProfile: null, usersCache: new Map() }),

  setUserCache: (user) =>
    set((s) => {
      const existing = s.usersCache.get(user.user_id)
      if (existing && existing.updated_at === user.updated_at) return s
      const m = new Map(s.usersCache)
      m.set(user.user_id, user)
      return { usersCache: m }
    }),

  setUsersCacheBatch: (users) =>
    set((s) => {
      let m = s.usersCache
      for (const u of users) {
        const existing = m.get(u.user_id)
        if (!existing || existing.updated_at !== u.updated_at) {
          if (m === s.usersCache) m = new Map(s.usersCache)
          m.set(u.user_id, u)
        }
      }
      return m === s.usersCache ? s : { usersCache: m }
    }),

  getUserDisplay: (userId) => {
    const cached = get().usersCache.get(userId)
    if (cached)
      return {
        nickname: cached.nickname || `User ${userId}`,
        avatar_url: cached.avatar_url,
        username: cached.username || null,
        signature: cached.signature || null,
        account_type: cached.account_type ?? null
      }
    const profile = get().myProfile
    if (profile && profile.user_id === userId)
      return {
        nickname: profile.nickname || `User ${userId}`,
        avatar_url: profile.avatar_url,
        username: profile.username || null,
        signature: profile.signature || null,
        account_type: 1
      }
    return {
      nickname: `User ${userId}`,
      avatar_url: null,
      username: null,
      signature: null,
      account_type: null
    }
  }
}))

// In-flight fetch dedup: avoid multiple concurrent requests for the same user
const pendingFetches = new Map<number, Promise<void>>()

/**
 * Fetch user info from server via BatchGetUserInfo and update both
 * the Zustand store and the local DB. Sets updated_at to now.
 */
export async function fetchUserInfo(userIds: number[]): Promise<void> {
  if (!userIds.length) return
  try {
    const res = await runBackgroundRpcWithRetry('UserService.BatchGetUserInfo', (options) =>
      userClient.batchGetUserInfo({ userIds }, options)
    )
    const now = Date.now()
    const store = useUserStore.getState()
    for (const [, info] of Object.entries(res.users)) {
      const cached: CachedUser = {
        user_id: info.userId,
        username: info.username || null,
        nickname: info.nickname || null,
        avatar_url: info.avatarUrl || null,
        signature: info.signature || null,
        account_type: info.accountType || null,
        updated_at: now
      }
      store.setUserCache(cached)
      window.api.db.usersCache.upsert(cached)
    }
  } catch (err) {
    logger.error('UserStore', 'fetchUserInfo failed', err)
  }
}

/**
 * Check if a user's cached info is stale (older than maxAgeMs).
 * If stale or missing, fetch from server. Deduplicates concurrent calls.
 */
export function ensureUserFresh(userId: number, maxAgeMs: number): void {
  const cached = useUserStore.getState().usersCache.get(userId)
  const age = cached ? Date.now() - cached.updated_at : Infinity
  if (cached && age <= maxAgeMs) {
    logger.debug(
      'UserStore',
      `ensureUserFresh: userId=${userId} fresh (age=${Math.round(age / 1000)}s, max=${Math.round(maxAgeMs / 1000)}s)`
    )
    return
  }

  if (pendingFetches.has(userId)) return
  logger.info(
    'UserStore',
    `ensureUserFresh: userId=${userId} stale (age=${cached ? Math.round(age / 1000) + 's' : 'missing'}), fetching`
  )
  const p = fetchUserInfo([userId]).finally(() => pendingFetches.delete(userId))
  pendingFetches.set(userId, p)
}
