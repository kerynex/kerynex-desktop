import { replacePreview } from './conversation-preview'
import { Code, ConnectError } from '@connectrpc/connect'
import { logger } from '@/lib/logger'
import {
  syncClient,
  conversationClient,
  contactClient,
  groupClient,
  userClient,
  messageClient,
  runBackgroundRpcWithRetry,
  setApiBaseUrl,
  getApiBaseUrl
} from '@/lib/network/rpc-client'
import { useConversationStore, type ConversationItem } from '@/lib/stores/conversation-store'
import { useContactStore } from '@/lib/stores/contact-store'
import { useUserStore, type CachedUser, type UserProfile } from '@/lib/stores/user-store'
import {
  useGroupStore,
  type GroupCacheItem,
  type GroupMemberCacheItem
} from '@/lib/stores/group-store'
import {
  useMessageStore,
  type LocalMessageItem,
  type MessageItem
} from '@/lib/stores/message-store'
import { initLocalSn, getLocalSn } from '@/lib/sync/sync-engine'
import { useNetStatusStore } from '@/lib/network/net-status'
import type { ConversationInfo } from '@gen/shared/v1/conversation_pb'
import type { UserInfo } from '@gen/shared/v1/user_pb'
import { isFinished } from '@/lib/streams'
import { MessageType } from '@gen/shared/v1/message_pb'
import {
  updateBadgeCount,
  registerBadgeCountUpdater,
  registerNotificationHandler
} from '@/lib/notification'
import { checkForUpdates } from '@/lib/stores/update-store'
import { useMiniAppStore } from '@/lib/stores/miniapp-store'
import { fromBinary } from '@bufbuild/protobuf'
import { NonSnUpdateSchema } from '@gen/shared/v1/updates_pb'
import { handleNonSnUpdate } from '@/lib/sync/update-handler'
import { envelopeToMessageItem, formatPreviewContent } from '@/lib/message-envelope'
import { int64ToString, nullableInt64ToString } from '@/lib/int64'

const COLD_START_MESSAGE_PREFETCH_LIMIT = 20
const COLD_START_MESSAGE_PREFETCH_CONCURRENCY = 4

function convInfoToItem(c: ConversationInfo): ConversationItem {
  return {
    conversation_id: int64ToString(c.conversationId),
    conversation_type: c.type,
    peer_id: c.peerId || null,
    last_message_time: Number(c.lastMessageTime) || null,
    last_message_id: nullableInt64ToString(c.lastMessageId),
    last_read_message_id: nullableInt64ToString(c.lastReadMessageId),
    last_message_content: null,
    is_muted: c.isMuted ? 1 : 0,
    readonly: null,
    draft: null
  }
}

function userInfoToCache(u: UserInfo): CachedUser {
  return {
    user_id: u.userId,
    username: u.username || null,
    nickname: u.nickname || null,
    avatar_url: u.avatarUrl || null,
    signature: u.signature || null,
    account_type: u.accountType || null,
    updated_at: Date.now()
  }
}

async function cacheUserInfos(users: UserInfo[]): Promise<void> {
  if (!users.length) return
  const cached = users.map(userInfoToCache)
  useUserStore.getState().setUsersCacheBatch(cached)
  for (const u of cached) await window.api.db.usersCache.upsert(u)
}

async function coldStart(): Promise<void> {
  logger.info('Init', 'Cold start: fetching all data')

  // Get current state (sn)
  const stateRes = await runBackgroundRpcWithRetry('SyncService.GetCurrentState', (options) =>
    syncClient.getCurrentState({}, options)
  )
  const latestSn = Number(stateRes.state?.latestSn) || 0
  logger.info('Init', `Server latest_sn=${latestSn}`)

  // Parallel fetch all lists
  const [convRes, contactRes, blockedRes, pendingRes, groupRes] = await Promise.all([
    fetchAllConversations(),
    runBackgroundRpcWithRetry('ContactService.ListContacts', (options) =>
      contactClient.listContacts({ limit: 200 }, options)
    ),
    runBackgroundRpcWithRetry('ContactService.ListBlocked', (options) =>
      contactClient.listBlocked({}, options)
    ),
    runBackgroundRpcWithRetry('ContactService.ListPendingRequests', (options) =>
      contactClient.listPendingRequests({ limit: 100 }, options)
    ),
    runBackgroundRpcWithRetry('GroupService.ListGroups', (options) =>
      groupClient.listGroups({ limit: 200 }, options)
    ).catch((error: unknown) => {
      // Some servers only offer direct messages.
      if (error instanceof ConnectError && error.code === Code.Unimplemented) return { groups: [] }
      throw error
    })
  ])

  // Save conversations
  const savedDrafts = new Map((await window.api.db.conversations.getAll())
    .map((item) => [item.conversation_id, item.draft]))
  const convItems = convRes.map(convInfoToItem).map((item) => ({
    ...item, draft: savedDrafts.get(item.conversation_id) ?? null
  }))
  useConversationStore.getState().setConversations(convItems)
  for (const c of convItems) await window.api.db.conversations.upsert(c)
  await prefetchLatestMessagesForConversations(convItems)

  // Save contacts
  const contactItems = contactRes.contacts.map((c) => ({
    user_id: c.user?.userId || 0,
    alias: c.alias || null
  }))
  useContactStore.getState().setContacts(contactItems)
  for (const c of contactItems) await window.api.db.contacts.upsert(c)

  // Cache contact user info
  if (contactRes.contacts.length) {
    await cacheUserInfos(contactRes.contacts.map((c) => c.user).filter((u): u is UserInfo => !!u))
  }

  // Save blocked users
  const blockedItems = blockedRes.blocked.map((b) => ({
    user_id: b.user?.userId || 0,
    blocked_at: Number(b.blockedAt)
  }))
  useContactStore.getState().setBlockedUsers(blockedItems)
  for (const b of blockedItems) await window.api.db.blockedUsers.insert(b)

  // Save pending requests
  const pendingItems = pendingRes.items.map((r) => ({
    request_id: Number(r.requestId),
    from_user_id: r.fromUserId || 0,
    to_user_id: r.toUserId || 0,
    message: r.message || null,
    status: 0,
    created_at: Number(r.createdAt)
  }))
  useContactStore.getState().setPendingRequests(pendingItems)
  for (const p of pendingItems) await window.api.db.pendingRequests.upsert(p)

  // Cache user info from pending requests
  if (pendingRes.users?.length) {
    await cacheUserInfos(pendingRes.users)
  }

  // Save groups
  const groupItems = groupRes.groups.map((g) => ({
    group_id: g.groupId
  }))
  useGroupStore.getState().setGroups(groupItems)
  for (const g of groupItems) await window.api.db.groups.upsert(g)

  const groupCaches: GroupCacheItem[] = groupRes.groups.map((g) => ({
    group_id: g.groupId,
    name: g.name || null,
    avatar_url: g.avatarUrl || null,
    description: g.description || null,
    owner_id: g.ownerId || null,
    status: g.status || null,
    updated_at: Date.now()
  }))
  useGroupStore.getState().setGroupsCacheBatch(groupCaches)
  for (const gc of groupCaches) await window.api.db.groupsCache.upsert(gc)

  // Fetch members for each group via getGroupInfo (returns members + users)
  for (const g of groupRes.groups) {
    try {
      const infoRes = await runBackgroundRpcWithRetry(
        `GroupService.GetGroupInfo(${g.groupId})`,
        (options) => groupClient.getGroupInfo({ groupId: g.groupId }, options)
      )
      const items: GroupMemberCacheItem[] = infoRes.members.map((mi) => ({
        group_id: g.groupId,
        user_id: mi.userId,
        role: mi.role,
        joined_at: Number(mi.joinedAt),
        cached_at: Date.now()
      }))
      useGroupStore.getState().setGroupMembers(g.groupId, items)
      for (const m of items) await window.api.db.groupMembers.upsert(m)
      // Cache member user info
      await cacheUserInfos(infoRes.users)
    } catch (err) {
      logger.warn('Init', `Failed to fetch members for group ${g.groupId}`, err)
    }
  }

  // Fetch difference to catch up
  await window.api.sync.fetchDifference()
  await reloadStoresFromLocalDb()
}

async function fetchAllConversations(): Promise<ConversationInfo[]> {
  const all: ConversationInfo[] = []
  let beforeTime: bigint | undefined
  while (true) {
    const res = await runBackgroundRpcWithRetry(
      'ConversationService.ListConversations',
      (options) =>
        conversationClient.listConversations(
          {
            beforeTime,
            limit: 100
          },
          options
        )
    )
    all.push(...res.conversations)

    // Cache related users and groups
    if (res.relatedUsers?.length) {
      await cacheUserInfos(res.relatedUsers)
    }
    if (res.relatedGroups?.length) {
      const groups: GroupCacheItem[] = res.relatedGroups.map((g) => ({
        group_id: g.groupId,
        name: g.name || null,
        avatar_url: g.avatarUrl || null,
        description: g.description || null,
        owner_id: g.ownerId || null,
        status: g.status || null,
        updated_at: Date.now()
      }))
      useGroupStore.getState().setGroupsCacheBatch(groups)
      for (const gc of groups) await window.api.db.groupsCache.upsert(gc)
    }

    if (!res.hasMore || res.conversations.length === 0) break
    const last = res.conversations[res.conversations.length - 1]
    beforeTime = last.lastMessageTime
  }
  return all
}

async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  task: (item: T) => Promise<void>
): Promise<void> {
  let nextIndex = 0
  const workerCount = Math.min(concurrency, items.length)
  const workers = Array.from({ length: workerCount }, async () => {
    while (true) {
      const index = nextIndex
      nextIndex += 1
      if (index >= items.length) return
      await task(items[index])
    }
  })
  await Promise.all(workers)
}

async function prefetchLatestMessagesForConversations(
  conversations: ConversationItem[]
): Promise<void> {
  if (!conversations.length) return
  logger.info('Init', `Prefetching latest messages for ${conversations.length} conversations`)

  await runWithConcurrency(conversations, COLD_START_MESSAGE_PREFETCH_CONCURRENCY, async (conv) => {
    try {
      const res = await runBackgroundRpcWithRetry(
        `MessageService.GetMessageHistory(${conv.conversation_id})`,
        (options) =>
          messageClient.getMessageHistory(
            {
              conversationId: BigInt(conv.conversation_id),
              limit: COLD_START_MESSAGE_PREFETCH_LIMIT
            },
            options
          )
      )
      await cacheUserInfos(res.relatedUsers)

      for (const env of res.messages) {
        const msg = envelopeToMessageItem(env)
        await window.api.db.messages.upsert(msg)
        if (msg.message_id === conv.last_message_id) {
          await replacePreview(
            conv.conversation_id,
            (id) => id === msg.message_id,
            formatPreviewContent(env, msg.content)
          )
        }
      }
    } catch (err) {
      logger.warn(
        'Init',
        `Failed to prefetch messages for conversation ${conv.conversation_id}`,
        err
      )
    }
  })
}

async function hotStart(): Promise<void> {
  logger.info('Init', 'Hot start: loading from local DB')

  await reloadStoresFromLocalDb()

  // Load agent mini app info from local cache
  await useMiniAppStore.getState().loadFromLocalCache()

  // Fetch difference in main process
  const syncResult = await window.api.sync.fetchDifference()
  await reloadStoresFromLocalDb()

  // Refresh profile
  try {
    const profileRes = await runBackgroundRpcWithRetry('UserService.GetProfile', (options) =>
      userClient.getProfile({}, options)
    )
    if (profileRes.profile) {
      const p = profileRes.profile
      const profile: UserProfile = {
        user_id: p.userId,
        username: p.username || null,
        phone: p.phone || null,
        email: p.email || null,
        nickname: p.nickname || null,
        avatar_url: p.avatarUrl || null,
        signature: p.signature || null,
        has_password: p.hasPassword ? 1 : 0,
        can_change_username: p.canChangeUsername ? 1 : 0,
        created_at: Number(p.createdAt)
      }
      useUserStore.getState().setMyProfile(profile)
      await window.api.db.myProfile.upsert(profile)
    }
  } catch (err) {
    logger.warn('Init', 'Failed to refresh profile', err)
  }

  if (syncResult.coldStartRequired) {
    logger.info('Init', 'update_too_long, clearing DB and switching to cold start')
    await window.api.db.clearAllExceptProfileAndMedia()
    await window.api.db.syncState.upsert({ key: 'current', local_sn: 0, local_sn_updated_at: 0 })
    await coldStart()
    return
  }
}

async function reloadStoresFromLocalDb(): Promise<void> {
  const [convs, contacts, blocked, pending, groups, usersCache, groupsCache] = await Promise.all([
    window.api.db.conversations.getAll(),
    window.api.db.contacts.getAll(),
    window.api.db.blockedUsers.getAll(),
    window.api.db.pendingRequests.getAll(),
    window.api.db.groups.getAll(),
    window.api.db.usersCache.getAll(),
    window.api.db.groupsCache.getAll()
  ])

  useConversationStore.getState().setConversations(convs)
  useContactStore.getState().setContacts(contacts)
  useContactStore.getState().setBlockedUsers(blocked)
  useContactStore.getState().setPendingRequests(pending)
  useGroupStore.getState().setGroups(groups)
  useUserStore.getState().setUsersCacheBatch(usersCache)
  useGroupStore.getState().setGroupsCacheBatch(groupsCache)

  // Load agent mini app info from local cache
  await useMiniAppStore.getState().loadFromLocalCache()

  // Load group members from DB
  for (const g of groups) {
    const dbMembers = await window.api.db.groupMembers.getByGroup(g.group_id)
    if (dbMembers.length > 0) {
      useGroupStore.getState().setGroupMembers(g.group_id, dbMembers)
    }
  }
}

async function reloadActiveConversationMessages(): Promise<void> {
  const selectedId = useConversationStore.getState().selectedId
  if (!selectedId) return
  const [msgs, localMsgs] = await Promise.all([
    window.api.db.messages.getByConversation(selectedId, 50),
    window.api.db.localMessages.getByConversation(selectedId)
  ])
  if (useConversationStore.getState().selectedId !== selectedId) return
  const sorted = (msgs as MessageItem[]).reverse()
  const msgStore = useMessageStore.getState()
  msgStore.setMessages(sorted)
  for (const msg of sorted) {
    if (msg.msg_type !== MessageType.STREAM) continue
    if (isFinished(msg)) {
      msgStore.removeStreamBuffer(msg.message_id)
      continue
    }
    msgStore.ensureStreamBuffer(msg.message_id, {
      messageId: msg.message_id,
      conversationId: msg.conversation_id,
      accumulatedText: msg.content || '',
      phase: 'START'
    })
  }
  msgStore.setLocalMessages(localMsgs as LocalMessageItem[])
}

async function initRealtime(): Promise<void> {
  const result = await window.api.realtime.start()
  if (!result.ok) logger.error('Init', 'Failed to start realtime')
}

async function fillMissingPreviews(): Promise<void> {
  const convStore = useConversationStore.getState()
  const convs = convStore.conversations.filter((c) => !c.last_message_content && c.last_message_id)
  if (!convs.length) return
  logger.info('Init', `Filling missing previews for ${convs.length} conversations`)
  for (const conv of convs) {
    try {
      const latest = conv.last_message_id
      if (!latest) continue
      const msg = await window.api.db.messages.getById(conv.conversation_id, latest)
      if (msg?.content) {
        await replacePreview(conv.conversation_id, (id) => id === latest, msg.content)
      }
    } catch {
      // Non-critical, skip
    }
  }
}

let initPromise: Promise<void> | null = null
let realtimeListenersRegistered = false

function registerMainRealtimeHandlers(): void {
  if (realtimeListenersRegistered) return
  realtimeListenersRegistered = true

  window.api.realtime.onStatusChanged((status) => {
    useNetStatusStore.getState().setStatus(status)
  })

  window.api.sync.onApplied((event) => {
    const changed = (event as { changed?: { messages?: boolean; reactions?: boolean } })?.changed
    reloadStoresFromLocalDb()
      .then(() => (changed?.messages ? reloadActiveConversationMessages() : undefined))
      .then(async () => {
        const selected = useConversationStore.getState().selectedId
        if (!changed?.reactions || !selected) return
        const views = await window.api.db.messages.getReactions(selected)
        if (useConversationStore.getState().selectedId !== selected) return
        const store = useMessageStore.getState()
        for (const [id, reactions] of Object.entries(views)) store.updateMessage(selected, id, { reactions })
      })
      .then(() => updateBadgeCount())
      .catch((err) => logger.error('Sync', 'Failed to refresh stores after sync', err))
  })

  window.api.sync.onColdStartRequired(() => {
    logger.warn('Sync', 'Cold start required by main process')
  })

  window.api.sync.onNonSnUiEvent((event) => {
    const payload = event as { type?: string; data?: number[] }
    if (payload.type !== 'nonSnUpdate' || !payload.data) return
    try {
      const update = fromBinary(NonSnUpdateSchema, new Uint8Array(payload.data))
      void handleNonSnUpdate(update)
    } catch (err) {
      logger.warn('Sync', 'Failed to process non-sn UI event', err)
    }
  })
}

export function initialize(): Promise<void> {
  if (!initPromise) {
    initPromise = doInitialize().finally(() => {
      initPromise = null
    })
  }
  return initPromise
}

async function doInitialize(): Promise<void> {
  registerMainRealtimeHandlers()

  // Ensure custom RPC URL is loaded before any RPC calls.
  // In the fresh-login flow (main-fresh), checkAuth() is skipped,
  // so the saved URL would not be applied otherwise.
  try {
    const serviceConfig = await window.api.network.getConfig()
    if (serviceConfig.apiBaseUrl !== getApiBaseUrl()) {
      setApiBaseUrl(serviceConfig.apiBaseUrl)
    }
  } catch {
    logger.warn('Init', 'Failed to load service configuration')
  }

  // Load profile
  const profile = await window.api.db.myProfile.get()
  if (profile) useUserStore.getState().setMyProfile(profile)

  // Determine cold/hot start by checking local_sn in DB
  await initLocalSn()
  const isColdStart = getLocalSn() === 0
  logger.info('Init', `Starting initialization, cold=${isColdStart}`)

  if (isColdStart) {
    await coldStart()
  } else {
    await hotStart()
  }

  // Fill missing conversation previews from last message in DB
  await fillMissingPreviews()

  await initRealtime()
  registerBadgeCountUpdater()
  registerNotificationHandler()
  checkForUpdates() // fire-and-forget, result cached in store
  logger.info('Init', 'Initialization complete')
}
