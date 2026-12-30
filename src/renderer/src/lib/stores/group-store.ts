import { create } from 'zustand'
import { MemberRole } from '@gen/shared/v1/group_pb'
import { groupClient, runBackgroundRpcWithRetry } from '@/lib/network/rpc-client'
import { useUserStore } from '@/lib/stores/user-store'
import { logger } from '@/lib/logger'

export interface GroupItem {
  group_id: number
}

export interface GroupCacheItem {
  group_id: number
  name: string | null
  avatar_url: string | null
  description: string | null
  owner_id: number | null
  status: number | null
  updated_at: number
}

export interface GroupMemberCacheItem {
  group_id: number
  user_id: number
  role: number
  joined_at: number
  cached_at: number
}

function sortGroupMembers(
  members: GroupMemberCacheItem[],
  ownerId?: number | null
): GroupMemberCacheItem[] {
  return members
    .map((member, index) => ({ member, index }))
    .sort((a, b) => {
      const aIsOwner = a.member.role === MemberRole.OWNER || a.member.user_id === ownerId
      const bIsOwner = b.member.role === MemberRole.OWNER || b.member.user_id === ownerId
      if (aIsOwner !== bIsOwner) return aIsOwner ? -1 : 1
      return a.index - b.index
    })
    .map(({ member }) => member)
}

// Track in-flight fetches to avoid duplicate requests
const pendingFetches = new Map<number, Promise<void>>()

/**
 * Fetch group info from server and persist to DB + stores.
 * Deduplicates concurrent calls for the same groupId.
 */
export async function fetchGroupInfo(groupId: number): Promise<void> {
  const existing = pendingFetches.get(groupId)
  if (existing) return existing

  const promise = (async () => {
    try {
      const res = await runBackgroundRpcWithRetry(
        `GroupService.GetGroupInfo(${groupId})`,
        (options) => groupClient.getGroupInfo({ groupId }, options)
      )
      const now = Date.now()

      // 1. Persist group cache
      if (res.group) {
        const cache: GroupCacheItem = {
          group_id: res.group.groupId,
          name: res.group.name || null,
          avatar_url: res.group.avatarUrl || null,
          description: res.group.description || null,
          owner_id: res.group.ownerId || null,
          status: res.group.status || null,
          updated_at: now
        }
        useGroupStore.getState().setGroupCache(cache)
        await window.api.db.groupsCache.upsert(cache)
      }

      // 2. Persist group members (replace all)
      const members: GroupMemberCacheItem[] = res.members.map((mi) => ({
        group_id: groupId,
        user_id: mi.userId || 0,
        role: mi.role,
        joined_at: Number(mi.joinedAt),
        cached_at: now
      }))
      await window.api.db.groupMembers.deleteByGroup(groupId)
      for (const m of members) await window.api.db.groupMembers.upsert(m)
      useGroupStore.getState().setGroupMembers(groupId, members)

      // 3. Persist user info
      for (const user of res.users) {
        const cached = {
          user_id: user.userId,
          username: user.username || null,
          nickname: user.nickname || null,
          avatar_url: user.avatarUrl || null,
          signature: user.signature || null,
          account_type: user.accountType || null,
          updated_at: now
        }
        useUserStore.getState().setUserCache(cached)
        await window.api.db.usersCache.upsert(cached)
      }

      logger.debug('GroupStore', `Fetched group info for ${groupId}, ${members.length} members`)
    } catch (err) {
      logger.error('GroupStore', `Failed to fetch group info for ${groupId}`, err)
    }
  })()

  pendingFetches.set(groupId, promise)
  try {
    await promise
  } finally {
    pendingFetches.delete(groupId)
  }
}

export interface GroupState {
  groups: GroupItem[]
  groupsCache: Map<number, GroupCacheItem>
  groupMembers: Map<number, GroupMemberCacheItem[]>
  setGroups: (list: GroupItem[]) => void
  addGroup: (g: GroupItem) => void
  removeGroup: (groupId: number) => void
  setGroupCache: (cache: GroupCacheItem) => void
  setGroupsCacheBatch: (list: GroupCacheItem[]) => void
  getGroupDisplay: (groupId: number) => {
    name: string
    avatar_url: string | null
    description: string | null
  }
  setGroupMembers: (groupId: number, members: GroupMemberCacheItem[]) => void
  addGroupMember: (groupId: number, member: GroupMemberCacheItem) => void
  removeGroupMember: (groupId: number, userId: number) => void
  clearGroupMembers: (groupId: number) => void
}

export const useGroupStore = create<GroupState>((set, get) => ({
  groups: [],
  groupsCache: new Map(),
  groupMembers: new Map(),

  setGroups: (list) => set({ groups: list }),
  addGroup: (g) =>
    set((s) => ({ groups: [...s.groups.filter((x) => x.group_id !== g.group_id), g] })),
  removeGroup: (groupId) =>
    set((s) => ({ groups: s.groups.filter((g) => g.group_id !== groupId) })),

  setGroupCache: (cache) =>
    set((s) => {
      const m = new Map(s.groupsCache)
      m.set(cache.group_id, cache)
      return { groupsCache: m }
    }),

  setGroupsCacheBatch: (list) =>
    set((s) => {
      const m = new Map(s.groupsCache)
      for (const g of list) m.set(g.group_id, g)
      return { groupsCache: m }
    }),

  getGroupDisplay: (groupId) => {
    const cached = get().groupsCache.get(groupId)
    if (cached)
      return {
        name: cached.name || `Group ${groupId}`,
        avatar_url: cached.avatar_url,
        description: cached.description || null
      }
    return { name: `Group ${groupId}`, avatar_url: null, description: null }
  },

  setGroupMembers: (groupId, members) =>
    set((s) => {
      const m = new Map(s.groupMembers)
      m.set(groupId, sortGroupMembers(members, s.groupsCache.get(groupId)?.owner_id))
      return { groupMembers: m }
    }),

  addGroupMember: (groupId, member) =>
    set((s) => {
      const m = new Map(s.groupMembers)
      const existing = m.get(groupId) || []
      const filtered = existing.filter((x) => x.user_id !== member.user_id)
      m.set(groupId, sortGroupMembers([...filtered, member], s.groupsCache.get(groupId)?.owner_id))
      return { groupMembers: m }
    }),

  removeGroupMember: (groupId, userId) =>
    set((s) => {
      const m = new Map(s.groupMembers)
      const existing = m.get(groupId)
      if (existing)
        m.set(
          groupId,
          existing.filter((x) => x.user_id !== userId)
        )
      return { groupMembers: m }
    }),

  clearGroupMembers: (groupId) =>
    set((s) => {
      const m = new Map(s.groupMembers)
      m.delete(groupId)
      return { groupMembers: m }
    })
}))
