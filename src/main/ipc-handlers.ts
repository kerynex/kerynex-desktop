import { app, ipcMain, dialog, shell, type IpcMainInvokeEvent } from 'electron'
import { join } from 'path'
import { mkdirSync, existsSync } from 'fs'
import { readAttachmentFile, saveAttachmentFile, copyAttachmentFile } from './attachment-files'
import type { DatabaseSync } from 'node:sqlite'
import {
  MyProfileRepository,
  ContactRepository,
  PendingFriendRequestRepository,
  UserCacheRepository,
  BlockedUserRepository
} from './storage/repositories/user'
import { ConversationRepository } from './storage/repositories/conversation'
import { MessageRepository, LocalMessageRepository } from './storage/repositories/message'
import { ReactionRepository } from './storage/repositories/reaction'
import {
  GroupRepository,
  GroupCacheRepository,
  GroupMemberCacheRepository
} from './storage/repositories/group'
import { SyncStateRepository } from './storage/repositories/sync-state'
import { AgentCacheRepository } from './storage/repositories/agent'
import { MediaFileRepository } from './storage/repositories/media-file'
import {
  getRefreshToken,
  setRefreshToken,
  clearRefreshToken,
  getDeviceId,
  setApiBaseUrlOverride,
  clearApiBaseUrlOverride
} from './secure-store'
import { openUserDatabase } from './storage/database'
import { writeLogLine } from './file-logger'
import { checkForUpdates } from './updater'
import { mainLogger } from './file-logger'
import {
  clearSession,
  getAccessToken,
  getSessionUserId,
  refreshAccessToken,
  restoreSession,
  signInAndStoreSession
} from './auth-session'
import { rebuildMainTransport } from './rpc-client'
import {
  getApiBaseUrl,
  getDefaultApiBaseUrl,
  getServiceScopeKey,
  hasCustomApiBaseUrl,
  isServiceBlocked,
  restoreApiBaseUrl,
  setApiBaseUrl
} from './network-config'
import { startRealtime, stopRealtime } from './realtime-service'
import { fetchDifference, resetMainSyncState } from './sync-engine'
import type { SignInParams } from './auth-session'
import { resolveServiceConfig } from './service-config'

// User DB state
let userDb: DatabaseSync | null = null
let repos: ReturnType<typeof createRepos> | null = null

export function createRepos(db: DatabaseSync) {
  return {
    contacts: new ContactRepository(db),
    pendingRequests: new PendingFriendRequestRepository(db),
    usersCache: new UserCacheRepository(db),
    blockedUsers: new BlockedUserRepository(db),
    conversations: new ConversationRepository(db),
    messages: new MessageRepository(db),
    reactions: new ReactionRepository(db),
    localMessages: new LocalMessageRepository(db),
    groups: new GroupRepository(db),
    groupsCache: new GroupCacheRepository(db),
    groupMembers: new GroupMemberCacheRepository(db),
    syncState: new SyncStateRepository(db),
    agents: new AgentCacheRepository(db),
    mediaFiles: new MediaFileRepository(db)
  }
}

export function getRepos() {
  if (!repos) throw new Error('User database not initialized. Call db:switchUser first.')
  return repos
}

export function hasUserDatabase(): boolean {
  return !!repos
}

function errorMessage(err: unknown): string {
  if (!err || typeof err !== 'object') return String(err)
  const e = err as { message?: string; code?: number | string; cause?: { code?: string } }
  const parts = [e.message, e.code !== undefined ? `code=${e.code}` : '', e.cause?.code].filter(
    Boolean
  )
  return parts.join(' ') || 'Unknown error'
}

function sanitizeIpcArg(channel: string, value: unknown): unknown {
  if (channel === 'db:conversations:setDraft') return '<redacted>'
  if (channel.startsWith('network:') || channel === 'auth:signIn') return '<redacted>'
  if (channel.includes('Token')) {
    if (!value || typeof value !== 'object') return '<redacted>'
    const record = value as Record<string, unknown>
    return Object.fromEntries(
      Object.entries(record).map(([key, item]) => [
        key,
        key.toLowerCase().includes('token') || key === 'code'
          ? '<redacted>'
          : sanitizeIpcArg(channel, item)
      ])
    )
  }
  if (value instanceof Uint8Array) return `<${value.byteLength} bytes>`
  if (Array.isArray(value))
    return value.length > 20
      ? `<array length=${value.length}>`
      : value.map((item) => sanitizeIpcArg(channel, item))
  if (!value || typeof value !== 'object') return value
  const out: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value)) {
    out[key] =
      key === 'body' || key === 'data' || key === 'draft'
        ? '<redacted>'
        : sanitizeIpcArg(channel, item)
  }
  return out
}

export function registerIpcHandlers(commonDb: DatabaseSync): () => void {
  const myProfile = new MyProfileRepository(commonDb)
  const networkConfigReady = restoreApiBaseUrl().then(() => rebuildMainTransport())

  type Repos = ReturnType<typeof createRepos> & { myProfile: MyProfileRepository }
  const handle = <Args extends unknown[]>(
    channel: string,
    listener: (event: IpcMainInvokeEvent, ...args: Args) => unknown | Promise<unknown>
  ): void => {
    ipcMain.handle(channel, async (event, ...args: Args) => {
      try {
        return await listener(event, ...args)
      } catch (err) {
        mainLogger.error('IPC', `${channel} failed`, {
          senderUrl: event.senderFrame?.url,
          args: args.map((arg) => sanitizeIpcArg(channel, arg)),
          error: err
        })
        throw err
      }
    })
  }

  let databaseOwner: number | null = null
  const closeUserDb = (): void => {
    if (userDb) {
      userDb.close()
      databaseOwner = null
      userDb = null
      repos = null
    }
  }

  const switchUserDb = (userId: number): void => {
    closeUserDb()
    const userDir = join(app.getPath('userData'), 'accounts', getServiceScopeKey(), String(userId))
    mkdirSync(userDir, { recursive: true })
    userDb = openUserDatabase(join(userDir, 'kerynex.db'))
    repos = createRepos(userDb)
    databaseOwner = userId
  }

  handle('app:getUserDataPath', () => app.getPath('userData'))
  handle('app:getMediaDataPath', () => {
    const userId = getSessionUserId()
    if (!userId) throw new Error('No active user session')
    return join(app.getPath('userData'), 'media', getServiceScopeKey(), String(userId))
  })
  handle('app:getVersion', () => app.getVersion())

  // Switch user database
  handle('db:switchUser', (_, userId: number) => {
    switchUserDb(userId)
  })

  handle('db:closeUserDb', () => {
    closeUserDb()
  })

  // MyProfile (common DB)
  handle('db:myProfile:get', () => myProfile.get())
  handle('db:myProfile:upsert', (_, ...[data]: Parameters<Repos['myProfile']['upsert']>) =>
    myProfile.upsert(data)
  )
  handle('db:myProfile:delete', (_, ...[userId]: Parameters<Repos['myProfile']['delete']>) =>
    myProfile.delete(userId)
  )

  // Conversations
  handle('db:conversations:getAll', () => getRepos().conversations.getAll())
  handle('db:conversations:getById', (_, ...[id]: Parameters<Repos['conversations']['getById']>) =>
    getRepos().conversations.getById(id)
  )
  handle('db:conversations:upsert', (_, ...[data]: Parameters<Repos['conversations']['upsert']>) =>
    getRepos().conversations.upsert(data)
  )
  handle(
    'db:conversations:setDraft',
    (_, id: string, draft: string | null, owner: number, service: string) => {
      if (
        !owner ||
        owner !== databaseOwner ||
        owner !== getSessionUserId() ||
        service !== getApiBaseUrl()
      )
        return
      getRepos().conversations.setDraft(id, draft)
    }
  )
  handle('db:conversations:delete', (_, ...[id]: Parameters<Repos['conversations']['delete']>) =>
    getRepos().conversations.delete(id)
  )

  // Messages
  handle('db:reactions:get', (_, ...[convId]: Parameters<Repos['reactions']['all']>) =>
    getRepos().reactions.all(convId)
  )
  handle(
    'db:reactions:merge',
    (_, payload: Parameters<Repos['reactions']['merge']>[0], owner: number) => {
      if (getSessionUserId() !== owner) return
      getRepos().reactions.merge(payload)
    }
  )
  handle(
    'db:messages:getByConversation',
    (_, ...[convId, limit, beforeMessageId]: Parameters<Repos['messages']['getByConversation']>) =>
      getRepos().messages.getByConversation(convId, limit, beforeMessageId)
  )
  handle(
    'db:messages:searchText',
    (_, ...[convId, query, offset]: Parameters<Repos['messages']['searchText']>) =>
      getRepos().messages.searchText(convId, query, offset)
  )
  handle('db:messages:getById', (_, ...[convId, msgId]: Parameters<Repos['messages']['getById']>) =>
    getRepos().messages.getById(convId, msgId)
  )
  handle('db:messages:upsert', (_, ...[data]: Parameters<Repos['messages']['upsert']>) => {
    if (data.body && !Buffer.isBuffer(data.body)) {
      data.body = Buffer.from(data.body)
    }
    return getRepos().messages.upsert(data)
  })
  handle('db:messages:delete', (_, ...[convId, msgId]: Parameters<Repos['messages']['delete']>) =>
    getRepos().messages.delete(convId, msgId)
  )
  handle(
    'db:messages:deleteByConversation',
    (_, ...[convId]: Parameters<Repos['messages']['deleteByConversation']>) =>
      getRepos().messages.deleteByConversation(convId)
  )
  handle(
    'db:messages:deleteUpTo',
    (_, ...[convId, upToMsgId]: Parameters<Repos['messages']['deleteUpTo']>) =>
      getRepos().messages.deleteUpTo(convId, upToMsgId)
  )

  // LocalMessages
  handle(
    'db:localMessages:getByConversation',
    (_, ...[convId]: Parameters<Repos['localMessages']['getByConversation']>) =>
      getRepos().localMessages.getByConversation(convId)
  )
  handle(
    'db:localMessages:insert',
    (_, ...[data]: Parameters<Repos['localMessages']['insert']>) => {
      if (data.body && !Buffer.isBuffer(data.body)) {
        data.body = Buffer.from(
          typeof data.body === 'object' ? JSON.stringify(data.body) : String(data.body)
        )
      }
      return getRepos().localMessages.insert(data)
    }
  )
  handle(
    'db:localMessages:updateSendState',
    (_, ...[clientMsgId, state]: Parameters<Repos['localMessages']['updateSendState']>) =>
      getRepos().localMessages.updateSendState(clientMsgId, state)
  )
  handle(
    'db:localMessages:delete',
    (_, ...[clientMsgId]: Parameters<Repos['localMessages']['delete']>) =>
      getRepos().localMessages.delete(clientMsgId)
  )
  handle(
    'db:localMessages:updateMessageId',
    (_, ...[clientMsgId, messageId]: Parameters<Repos['localMessages']['updateMessageId']>) =>
      getRepos().localMessages.updateMessageId(clientMsgId, messageId)
  )
  handle(
    'db:localMessages:markSent',
    (_, ...[clientMsgId, messageId]: Parameters<Repos['localMessages']['markSent']>) =>
      getRepos().localMessages.markSent(clientMsgId, messageId)
  )
  handle(
    'db:localMessages:findByConversationAndMessageId',
    (_, ...[convId, msgId]: Parameters<Repos['localMessages']['findByConversationAndMessageId']>) =>
      getRepos().localMessages.findByConversationAndMessageId(convId, msgId)
  )
  handle(
    'db:localMessages:findByConversationAndClientMessageId',
    (
      _,
      ...[convId, clientMsgId]: Parameters<
        Repos['localMessages']['findByConversationAndClientMessageId']
      >
    ) => getRepos().localMessages.findByConversationAndClientMessageId(convId, clientMsgId)
  )

  // Contacts
  handle('db:contacts:getAll', () => getRepos().contacts.getAll())
  handle('db:contacts:getById', (_, ...[userId]: Parameters<Repos['contacts']['getById']>) =>
    getRepos().contacts.getById(userId)
  )
  handle('db:contacts:upsert', (_, ...[data]: Parameters<Repos['contacts']['upsert']>) =>
    getRepos().contacts.upsert(data)
  )
  handle('db:contacts:delete', (_, ...[userId]: Parameters<Repos['contacts']['delete']>) =>
    getRepos().contacts.delete(userId)
  )

  // PendingFriendRequests
  handle('db:pendingRequests:getAll', () => getRepos().pendingRequests.getAll())
  handle(
    'db:pendingRequests:upsert',
    (_, ...[data]: Parameters<Repos['pendingRequests']['upsert']>) =>
      getRepos().pendingRequests.upsert(data)
  )
  handle(
    'db:pendingRequests:delete',
    (_, ...[reqId]: Parameters<Repos['pendingRequests']['delete']>) =>
      getRepos().pendingRequests.delete(reqId)
  )

  // UsersCache
  handle('db:usersCache:getAll', () => getRepos().usersCache.getAll())
  handle('db:usersCache:getById', (_, ...[userId]: Parameters<Repos['usersCache']['getById']>) =>
    getRepos().usersCache.getById(userId)
  )
  handle('db:usersCache:upsert', (_, ...[data]: Parameters<Repos['usersCache']['upsert']>) =>
    getRepos().usersCache.upsert(data)
  )
  handle('db:usersCache:delete', (_, ...[userId]: Parameters<Repos['usersCache']['delete']>) =>
    getRepos().usersCache.delete(userId)
  )

  // BlockedUsers
  handle('db:blockedUsers:getAll', () => getRepos().blockedUsers.getAll())
  handle('db:blockedUsers:insert', (_, ...[data]: Parameters<Repos['blockedUsers']['insert']>) =>
    getRepos().blockedUsers.insert(data)
  )
  handle('db:blockedUsers:delete', (_, ...[userId]: Parameters<Repos['blockedUsers']['delete']>) =>
    getRepos().blockedUsers.delete(userId)
  )

  // Groups
  handle('db:groups:getAll', () => getRepos().groups.getAll())
  handle('db:groups:getById', (_, ...[groupId]: Parameters<Repos['groups']['getById']>) =>
    getRepos().groups.getById(groupId)
  )
  handle('db:groups:upsert', (_, ...[data]: Parameters<Repos['groups']['upsert']>) =>
    getRepos().groups.upsert(data)
  )
  handle('db:groups:delete', (_, ...[groupId]: Parameters<Repos['groups']['delete']>) =>
    getRepos().groups.delete(groupId)
  )

  // GroupsCache
  handle('db:groupsCache:getAll', () => getRepos().groupsCache.getAll())
  handle('db:groupsCache:getById', (_, ...[groupId]: Parameters<Repos['groupsCache']['getById']>) =>
    getRepos().groupsCache.getById(groupId)
  )
  handle('db:groupsCache:upsert', (_, ...[data]: Parameters<Repos['groupsCache']['upsert']>) =>
    getRepos().groupsCache.upsert(data)
  )
  handle('db:groupsCache:delete', (_, ...[groupId]: Parameters<Repos['groupsCache']['delete']>) =>
    getRepos().groupsCache.delete(groupId)
  )

  // GroupMembers
  handle(
    'db:groupMembers:getByGroup',
    (_, ...[groupId]: Parameters<Repos['groupMembers']['getByGroup']>) =>
      getRepos().groupMembers.getByGroup(groupId)
  )
  handle('db:groupMembers:upsert', (_, ...[data]: Parameters<Repos['groupMembers']['upsert']>) =>
    getRepos().groupMembers.upsert(data)
  )
  handle(
    'db:groupMembers:delete',
    (_, ...[groupId, userId]: Parameters<Repos['groupMembers']['delete']>) =>
      getRepos().groupMembers.delete(groupId, userId)
  )
  handle(
    'db:groupMembers:deleteByGroup',
    (_, ...[groupId]: Parameters<Repos['groupMembers']['deleteByGroup']>) =>
      getRepos().groupMembers.deleteByGroup(groupId)
  )

  // SyncState
  handle('db:syncState:getByKey', (_, ...[key]: Parameters<Repos['syncState']['getByKey']>) =>
    getRepos().syncState.getByKey(key)
  )
  handle('db:syncState:upsert', (_, ...[data]: Parameters<Repos['syncState']['upsert']>) =>
    getRepos().syncState.upsert(data)
  )

  // AgentsCache
  handle('db:agents:getById', (_, ...[agentId]: Parameters<Repos['agents']['getById']>) =>
    getRepos().agents.getById(agentId)
  )
  handle('db:agents:getAll', () => getRepos().agents.getAll())
  handle('db:agents:upsert', (_, ...[data]: Parameters<Repos['agents']['upsert']>) =>
    getRepos().agents.upsert(data)
  )
  handle('db:agents:delete', (_, ...[agentId]: Parameters<Repos['agents']['delete']>) =>
    getRepos().agents.delete(agentId)
  )
  handle(
    'db:agents:updateStatus',
    (_, ...[agentId, status, updatedAt]: Parameters<Repos['agents']['updateStatus']>) =>
      getRepos().agents.updateStatus(agentId, status, updatedAt)
  )

  // MediaFiles
  handle(
    'db:mediaFiles:getByConversation',
    (_, ...[convId]: Parameters<Repos['mediaFiles']['getByConversation']>) =>
      getRepos().mediaFiles.getByConversation(convId)
  )
  handle(
    'db:mediaFiles:getByMessage',
    (_, ...[convId, msgId]: Parameters<Repos['mediaFiles']['getByMessage']>) =>
      getRepos().mediaFiles.getByMessage(convId, msgId)
  )
  handle('db:mediaFiles:upsert', (_, ...[data]: Parameters<Repos['mediaFiles']['upsert']>) =>
    getRepos().mediaFiles.upsert(data)
  )
  handle(
    'db:mediaFiles:updateLocalPath',
    (_, ...[fileId, localPath]: Parameters<Repos['mediaFiles']['updateLocalPath']>) =>
      getRepos().mediaFiles.updateLocalPath(fileId, localPath)
  )

  // File system operations
  handle('fs:saveFile', (_, filePath: string, data: Uint8Array | number[]) =>
    saveAttachmentFile(filePath, data)
  )
  handle('fs:readFile', (_, filePath: string) => readAttachmentFile(filePath))
  handle('fs:fileExists', (_, filePath: string) => existsSync(filePath))

  // Dialog
  handle('dialog:openFile', (_, options: Electron.OpenDialogOptions) =>
    dialog.showOpenDialog(options)
  )
  handle('dialog:saveFile', (_, options: Electron.SaveDialogOptions) =>
    dialog.showSaveDialog(options)
  )

  // File system operations — copyFile
  handle('fs:copyFile', (_, src: string, dest: string) => copyAttachmentFile(src, dest))

  // Shell operations
  handle('shell:openPath', (_, filePath: string) => shell.openPath(filePath))
  handle('shell:showItemInFolder', (_, filePath: string) => shell.showItemInFolder(filePath))

  // Secure store
  handle('secure:getRefreshToken', () => getRefreshToken())
  handle('secure:setRefreshToken', (_, token: string) => setRefreshToken(token))
  handle('secure:clearRefreshToken', () => clearRefreshToken())
  handle('secure:getDeviceId', () => getDeviceId())
  // Service configuration. Only the bootstrap API URL is user-editable;
  // all runtime endpoints are discovered from GetClientConfig.
  handle('network:getConfig', async () => {
    await networkConfigReady
    return {
      apiBaseUrl: getApiBaseUrl(),
      defaultApiBaseUrl: getDefaultApiBaseUrl(),
      blocked: isServiceBlocked(),
      isCustom: hasCustomApiBaseUrl()
    }
  })
  handle('network:testConfig', async (_, apiBaseUrl: string) => {
    await networkConfigReady
    return resolveServiceConfig(apiBaseUrl)
  })
  handle(
    'network:applyConfig',
    async (_, options: { apiBaseUrl: string; resetSession?: boolean }) => {
      await networkConfigReady
      const resolved = await resolveServiceConfig(options.apiBaseUrl)
      const changed = isServiceBlocked() || resolved.apiBaseUrl !== getApiBaseUrl()
      const sessionActive = !!getRefreshToken() || !!getAccessToken()

      if (changed && sessionActive && !options.resetSession) {
        throw new Error('Changing the server requires signing out of the current session')
      }

      if (changed && sessionActive) {
        stopRealtime()
        clearSession()
        resetMainSyncState()
        closeUserDb()
      }

      // Retire the previous session before persisting a different endpoint.
      if (resolved.isCustom) setApiBaseUrlOverride(resolved.apiBaseUrl)
      else clearApiBaseUrlOverride()

      setApiBaseUrl(resolved.isCustom ? resolved.apiBaseUrl : null)
      rebuildMainTransport()

      return {
        ...resolved,
        changed,
        sessionReset: changed && sessionActive
      }
    }
  )

  // Auth/session in main process
  handle('auth:getAccessToken', () => getAccessToken())
  handle('auth:refreshAccessToken', () => (isServiceBlocked() ? false : refreshAccessToken()))
  handle('auth:signIn', async (_, params: SignInParams) => {
    try {
      await networkConfigReady
      if (isServiceBlocked()) throw new Error('Invalid service address')
      mainLogger.info('Auth', `Sign-in using API base URL: ${getApiBaseUrl()}`)
      const res = await signInAndStoreSession(params)
      switchUserDb(res.userId)
      if (res.user) {
        myProfile.upsert({
          user_id: res.userId,
          username: res.user.username || null,
          phone: res.user.phone || null,
          email: res.user.email || null,
          nickname: res.user.nickname || null,
          avatar_url: res.user.avatarUrl || null,
          signature: res.user.signature || null,
          has_password: res.user.hasPassword ? 1 : 0,
          can_change_username: res.user.canChangeUsername ? 1 : 0,
          created_at: Number(res.user.createdAt)
        })
      }
      return {
        ok: true,
        value: {
          userId: res.userId,
          isNewUser: 'isNewUser' in res && res.isNewUser,
          expiresIn: res.expiresIn
        }
      }
    } catch (err) {
      mainLogger.warn('Auth', 'Sign-in failed')
      return {
        ok: false,
        error: errorMessage(err)
      }
    }
  })
  handle('auth:checkSession', async () => {
    await networkConfigReady
    if (isServiceBlocked()) return { loggedIn: false, userId: null }
    const profile = myProfile.get()
    if (!profile) return { loggedIn: false, userId: null }
    const result = await restoreSession(profile.user_id)
    if (result.loggedIn && result.userId) switchUserDb(result.userId)
    return result
  })

  // Realtime/sync controls
  handle('realtime:start', () => startRealtime())
  handle('realtime:stop', () => {
    stopRealtime()
  })
  handle('sync:fetchDifference', async () => {
    const coldStartRequired = await fetchDifference()
    return { ok: true, coldStartRequired }
  })

  // Log (renderer → file)
  ipcMain.on('log:write', (_, level: string, tag: string, ...args: unknown[]) => {
    writeLogLine(level, tag, ...args)
  })

  // Update check
  handle('app:checkForUpdates', () => checkForUpdates())

  // Bulk clear
  handle('db:clearAllExceptProfileAndMedia', () => {
    if (!userDb) return
    userDb.exec(`
      DELETE FROM conversations;
      DELETE FROM messages;
      DELETE FROM local_messages;
      DELETE FROM contacts;
      DELETE FROM pending_friend_requests;
      DELETE FROM users_cache;
      DELETE FROM blocked_users;
      DELETE FROM groups;
      DELETE FROM groups_cache;
      DELETE FROM group_members_cache;
      DELETE FROM agents_cache;
      DELETE FROM sync_state;
    `)
  })

  return closeUserDb
}
