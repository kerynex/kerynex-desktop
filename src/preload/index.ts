import type { SignInInput } from '../shared/sign-in'
import { contextBridge, ipcRenderer } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'
import type { OpenDialogOptions, SaveDialogOptions } from 'electron'
import type { Locale } from '../shared/i18n'
import type { ResolvedServiceConfig } from '../shared/service-config'
import type {
  MyProfile,
  Conversation,
  Message,
  LocalMessage,
  Contact,
  PendingFriendRequest,
  UserCache,
  BlockedUser,
  Group,
  GroupCache,
  GroupMemberCache,
  SyncState,
  AgentCache,
  MediaFile
} from './index.d'

const auth = {
  loginSuccess: (userId: number, isNewUser: boolean, expiresIn: number) =>
    ipcRenderer.send('auth:login-success', userId, isNewUser, expiresIn),
  logout: () => ipcRenderer.send('auth:logout'),
  showWindow: () => ipcRenderer.send('window:show'),
  getAccessToken: () => ipcRenderer.invoke('auth:getAccessToken'),
  refreshAccessToken: () => ipcRenderer.invoke('auth:refreshAccessToken'),
  signIn: async (params: SignInInput) => {
    const result = await ipcRenderer.invoke('auth:signIn', params)
    if (result?.ok) return result.value
    throw new Error(result?.error || 'Sign-in failed')
  },
  checkSession: () => ipcRenderer.invoke('auth:checkSession'),
  onAuthReady: (cb: (userId: number, isNewUser: boolean, expiresIn: number) => void) => {
    ipcRenderer.on('auth:ready', (_, userId, isNewUser, expiresIn) => {
      cb(userId, isNewUser, expiresIn)
    })
  }
}

const imagePreview = {
  open: (data: {
    src: string
    fileId: string
    conversationId: string
    allFileIds?: string[]
    currentIndex?: number
  }) => ipcRenderer.send('image-preview:open', data),
  close: () => ipcRenderer.send('image-preview:close'),
  onShow: (
    cb: (data: {
      src: string
      fileId: string
      conversationId: string
      allFileIds?: string[]
      currentIndex?: number
    }) => void
  ) => {
    ipcRenderer.on('image-preview:show', (_, data) => cb(data))
  }
}

const miniApp = {
  open: (params: {
    instanceId: string
    agentUserId: number
    agentName: string
    agentAvatarUrl: string
    miniAppUrl: string
    initData: string
    startParam: string
    platform: string
    allowedOrigins: string[]
    permissions: number
    themeParams: string
    conversationId: string
    mode?: 'docked' | 'windowed'
  }) => ipcRenderer.invoke('miniapp:open', params),
  close: (instanceId: string) => ipcRenderer.send('miniapp:close', instanceId),
  focus: (instanceId: string) => ipcRenderer.invoke('miniapp:focus', instanceId),
  openDevTools: (instanceId: string) => ipcRenderer.invoke('miniapp:openDevTools', instanceId),
  dock: (instanceId: string) => ipcRenderer.invoke('miniapp:dock', instanceId),
  undock: (instanceId: string) => ipcRenderer.invoke('miniapp:undock', instanceId),
  activateDocked: (instanceId: string) => ipcRenderer.invoke('miniapp:activateDocked', instanceId),
  setDockBounds: (
    instanceId: string,
    bounds: { x: number; y: number; width: number; height: number }
  ) => ipcRenderer.send('miniapp:setDockBounds', instanceId, bounds),
  hideDocked: () => ipcRenderer.send('miniapp:hideDocked'),
  pushTheme: (themeParams: Record<string, string>) =>
    ipcRenderer.send('miniapp:pushTheme', themeParams),
  onShareRequest: (
    cb: (data: {
      agentUserId: number
      title?: string
      description?: string
      start_param?: string
    }) => void
  ) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      data: {
        agentUserId: number
        title?: string
        description?: string
        start_param?: string
      }
    ) => cb(data)
    ipcRenderer.on('miniapp:shareRequest', listener)
    return () => ipcRenderer.removeListener('miniapp:shareRequest', listener)
  },
  onWindowClosed: (cb: (instanceId: string) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, instanceId: string) => cb(instanceId)
    ipcRenderer.on('miniapp:windowClosed', listener)
    return () => ipcRenderer.removeListener('miniapp:windowClosed', listener)
  }
}

const api = {
  getUserDataPath: () => ipcRenderer.invoke('app:getUserDataPath'),
  getMediaDataPath: () => ipcRenderer.invoke('app:getMediaDataPath'),
  getVersion: () => ipcRenderer.invoke('app:getVersion'),
  checkForUpdates: () => ipcRenderer.invoke('app:checkForUpdates'),
  i18n: {
    getLocale: () => ipcRenderer.invoke('i18n:getLocale'),
    setLocale: (locale: Locale) => ipcRenderer.invoke('i18n:setLocale', locale),
    onLocaleChanged: (cb: (locale: Locale) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, locale: Locale) => cb(locale)
      ipcRenderer.on('i18n:localeChanged', listener)
      return () => ipcRenderer.removeListener('i18n:localeChanged', listener)
    }
  },
  window: {
    setMainExtraWidth: (extraWidth: number) =>
      ipcRenderer.invoke('window:setMainExtraWidth', extraWidth),
    setThemeSource: (themeSource: 'light' | 'dark') =>
      ipcRenderer.send('window:setThemeSource', themeSource),
    showMain: (conversationId?: string) => ipcRenderer.send('window:showMain', conversationId)
  },
  setBadgeCount: (count: number, summary?: { messageUnread: number; pendingContacts: number }) =>
    ipcRenderer.send('app:setBadgeCount', count, summary),
  beep: () => ipcRenderer.send('app:beep'),
  log: {
    write: (level: string, tag: string, ...args: unknown[]) =>
      ipcRenderer.send('log:write', level, tag, ...args)
  },
  db: {
    myProfile: {
      get: () => ipcRenderer.invoke('db:myProfile:get'),
      upsert: (data: MyProfile) => ipcRenderer.invoke('db:myProfile:upsert', data),
      delete: (userId: number) => ipcRenderer.invoke('db:myProfile:delete', userId)
    },
    conversations: {
      getAll: () => ipcRenderer.invoke('db:conversations:getAll'),
      getById: (id: string) => ipcRenderer.invoke('db:conversations:getById', id),
      upsert: (data: Conversation) => ipcRenderer.invoke('db:conversations:upsert', data),
      setDraft: (id: string, draft: string | null, owner: number, service: string) =>
        ipcRenderer.invoke('db:conversations:setDraft', id, draft, owner, service),
      delete: (id: string) => ipcRenderer.invoke('db:conversations:delete', id)
    },
    messages: {
      searchText: (convId: string, query: string, offset: number) =>
        ipcRenderer.invoke('db:messages:searchText', convId, query, offset),
      getReactions: (convId: string) => ipcRenderer.invoke('db:reactions:get', convId),
      mergeReactions: (payload: string, owner: number) => ipcRenderer.invoke('db:reactions:merge', payload, owner),
      getByConversation: (convId: string, limit?: number, beforeCreatedAt?: number) =>
        ipcRenderer.invoke('db:messages:getByConversation', convId, limit, beforeCreatedAt),
      getById: (convId: string, msgId: string) =>
        ipcRenderer.invoke('db:messages:getById', convId, msgId),
      upsert: (data: Message) => ipcRenderer.invoke('db:messages:upsert', data),
      delete: (convId: string, msgId: string) =>
        ipcRenderer.invoke('db:messages:delete', convId, msgId),
      deleteByConversation: (convId: string) =>
        ipcRenderer.invoke('db:messages:deleteByConversation', convId),
      deleteUpTo: (convId: string, upToMsgId: string) =>
        ipcRenderer.invoke('db:messages:deleteUpTo', convId, upToMsgId)
    },
    localMessages: {
      getByConversation: (convId: string) =>
        ipcRenderer.invoke('db:localMessages:getByConversation', convId),
      insert: (data: LocalMessage) => ipcRenderer.invoke('db:localMessages:insert', data),
      updateSendState: (clientMsgId: string, state: number) =>
        ipcRenderer.invoke('db:localMessages:updateSendState', clientMsgId, state),
      updateMessageId: (clientMsgId: string, messageId: string) =>
        ipcRenderer.invoke('db:localMessages:updateMessageId', clientMsgId, messageId),
      markSent: (clientMsgId: string, messageId: string) =>
        ipcRenderer.invoke('db:localMessages:markSent', clientMsgId, messageId),
      findByConversationAndMessageId: (convId: string, msgId: string) =>
        ipcRenderer.invoke('db:localMessages:findByConversationAndMessageId', convId, msgId),
      findByConversationAndClientMessageId: (convId: string, clientMsgId: string) =>
        ipcRenderer.invoke(
          'db:localMessages:findByConversationAndClientMessageId',
          convId,
          clientMsgId
        ),
      delete: (clientMsgId: string) => ipcRenderer.invoke('db:localMessages:delete', clientMsgId)
    },
    contacts: {
      getAll: () => ipcRenderer.invoke('db:contacts:getAll'),
      getById: (userId: number) => ipcRenderer.invoke('db:contacts:getById', userId),
      upsert: (data: Contact) => ipcRenderer.invoke('db:contacts:upsert', data),
      delete: (userId: number) => ipcRenderer.invoke('db:contacts:delete', userId)
    },
    pendingRequests: {
      getAll: () => ipcRenderer.invoke('db:pendingRequests:getAll'),
      upsert: (data: PendingFriendRequest) => ipcRenderer.invoke('db:pendingRequests:upsert', data),
      delete: (reqId: number) => ipcRenderer.invoke('db:pendingRequests:delete', reqId)
    },
    usersCache: {
      getAll: () => ipcRenderer.invoke('db:usersCache:getAll'),
      getById: (userId: number) => ipcRenderer.invoke('db:usersCache:getById', userId),
      upsert: (data: UserCache) => ipcRenderer.invoke('db:usersCache:upsert', data),
      delete: (userId: number) => ipcRenderer.invoke('db:usersCache:delete', userId)
    },
    blockedUsers: {
      getAll: () => ipcRenderer.invoke('db:blockedUsers:getAll'),
      insert: (data: BlockedUser) => ipcRenderer.invoke('db:blockedUsers:insert', data),
      delete: (userId: number) => ipcRenderer.invoke('db:blockedUsers:delete', userId)
    },
    groups: {
      getAll: () => ipcRenderer.invoke('db:groups:getAll'),
      getById: (groupId: number) => ipcRenderer.invoke('db:groups:getById', groupId),
      upsert: (data: Group) => ipcRenderer.invoke('db:groups:upsert', data),
      delete: (groupId: number) => ipcRenderer.invoke('db:groups:delete', groupId)
    },
    groupsCache: {
      getAll: () => ipcRenderer.invoke('db:groupsCache:getAll'),
      getById: (groupId: number) => ipcRenderer.invoke('db:groupsCache:getById', groupId),
      upsert: (data: GroupCache) => ipcRenderer.invoke('db:groupsCache:upsert', data),
      delete: (groupId: number) => ipcRenderer.invoke('db:groupsCache:delete', groupId)
    },
    groupMembers: {
      getByGroup: (groupId: number) => ipcRenderer.invoke('db:groupMembers:getByGroup', groupId),
      upsert: (data: GroupMemberCache) => ipcRenderer.invoke('db:groupMembers:upsert', data),
      delete: (groupId: number, userId: number) =>
        ipcRenderer.invoke('db:groupMembers:delete', groupId, userId),
      deleteByGroup: (groupId: number) =>
        ipcRenderer.invoke('db:groupMembers:deleteByGroup', groupId)
    },
    syncState: {
      getByKey: (key: string) => ipcRenderer.invoke('db:syncState:getByKey', key),
      upsert: (data: SyncState) => ipcRenderer.invoke('db:syncState:upsert', data)
    },
    agents: {
      getById: (agentId: number) => ipcRenderer.invoke('db:agents:getById', agentId),
      getAll: () => ipcRenderer.invoke('db:agents:getAll'),
      upsert: (data: AgentCache) => ipcRenderer.invoke('db:agents:upsert', data),
      delete: (agentId: number) => ipcRenderer.invoke('db:agents:delete', agentId),
      updateStatus: (agentId: number, status: number, updatedAt: number) =>
        ipcRenderer.invoke('db:agents:updateStatus', agentId, status, updatedAt)
    },
    mediaFiles: {
      getByConversation: (convId: string) =>
        ipcRenderer.invoke('db:mediaFiles:getByConversation', convId),
      getByMessage: (convId: string, msgId: string) =>
        ipcRenderer.invoke('db:mediaFiles:getByMessage', convId, msgId),
      upsert: (data: MediaFile) => ipcRenderer.invoke('db:mediaFiles:upsert', data),
      updateLocalPath: (fileId: string, localPath: string) =>
        ipcRenderer.invoke('db:mediaFiles:updateLocalPath', fileId, localPath)
    },
    clearAllExceptProfileAndMedia: () => ipcRenderer.invoke('db:clearAllExceptProfileAndMedia'),
    switchUser: (userId: number) => ipcRenderer.invoke('db:switchUser', userId),
    closeUserDb: () => ipcRenderer.invoke('db:closeUserDb')
  },
  secure: {
    getRefreshToken: () => ipcRenderer.invoke('secure:getRefreshToken'),
    setRefreshToken: (token: string) => ipcRenderer.invoke('secure:setRefreshToken', token),
    clearRefreshToken: () => ipcRenderer.invoke('secure:clearRefreshToken'),
    getDeviceId: () => ipcRenderer.invoke('secure:getDeviceId')
  },
  network: {
    getConfig: () => ipcRenderer.invoke('network:getConfig'),
    testConfig: (apiBaseUrl: string): Promise<ResolvedServiceConfig> =>
      ipcRenderer.invoke('network:testConfig', apiBaseUrl),
    applyConfig: (options: { apiBaseUrl: string; resetSession?: boolean }) =>
      ipcRenderer.invoke('network:applyConfig', options)
  },
  fs: {
    saveFile: (filePath: string, data: Uint8Array | number[]) =>
      ipcRenderer.invoke('fs:saveFile', filePath, data),
    readFile: (filePath: string) => ipcRenderer.invoke('fs:readFile', filePath),
    fileExists: (filePath: string) => ipcRenderer.invoke('fs:fileExists', filePath),
    copyFile: (src: string, dest: string) => ipcRenderer.invoke('fs:copyFile', src, dest)
  },
  dialog: {
    openFile: (options: OpenDialogOptions) => ipcRenderer.invoke('dialog:openFile', options),
    saveFile: (options: SaveDialogOptions) => ipcRenderer.invoke('dialog:saveFile', options)
  },
  shell: {
    openPath: (filePath: string) => ipcRenderer.invoke('shell:openPath', filePath),
    showItemInFolder: (filePath: string) => ipcRenderer.invoke('shell:showItemInFolder', filePath)
  },
  notify: {
    show: (title: string, body: string, conversationId?: string) =>
      ipcRenderer.send('app:notify', title, body, conversationId),
    setPreferences: (preferences: { enabled?: boolean }) =>
      ipcRenderer.send('app:setNotificationPreferences', preferences),
    onShow: (cb: (payload: { title: string; body: string; conversationId?: string }) => void) => {
      const listener = (
        _event: Electron.IpcRendererEvent,
        payload: { title: string; body: string; conversationId?: string }
      ) => cb(payload)
      ipcRenderer.on('notification:show', listener)
      return () => ipcRenderer.removeListener('notification:show', listener)
    },
    onNavigate: (cb: (conversationId: string) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, conversationId: string) =>
        cb(conversationId)
      ipcRenderer.on('notification:navigate', listener)
      return () => ipcRenderer.removeListener('notification:navigate', listener)
    }
  },
  realtime: {
    start: () => ipcRenderer.invoke('realtime:start'),
    stop: () => ipcRenderer.invoke('realtime:stop'),
    onStatusChanged: (cb: (status: 'online' | 'offline' | 'reconnecting') => void) => {
      const listener = (
        _event: Electron.IpcRendererEvent,
        status: 'online' | 'offline' | 'reconnecting'
      ) => cb(status)
      ipcRenderer.on('realtime:statusChanged', listener)
      return () => ipcRenderer.removeListener('realtime:statusChanged', listener)
    }
  },
  sync: {
    fetchDifference: () => ipcRenderer.invoke('sync:fetchDifference'),
    onApplied: (cb: (event: unknown) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => cb(payload)
      ipcRenderer.on('sync:applied', listener)
      return () => ipcRenderer.removeListener('sync:applied', listener)
    },
    onColdStartRequired: (cb: () => void) => {
      const listener = () => cb()
      ipcRenderer.on('sync:coldStartRequired', listener)
      return () => ipcRenderer.removeListener('sync:coldStartRequired', listener)
    },
    onNonSnUiEvent: (cb: (event: unknown) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => cb(payload)
      ipcRenderer.on('sync:nonSnUiEvent', listener)
      return () => ipcRenderer.removeListener('sync:nonSnUiEvent', listener)
    }
  }
}

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
    contextBridge.exposeInMainWorld('auth', auth)
    contextBridge.exposeInMainWorld('imagePreview', imagePreview)
    contextBridge.exposeInMainWorld('miniApp', miniApp)
  } catch (error) {
    ipcRenderer.send('log:write', 'ERROR', 'Preload', 'Failed to expose bridge APIs', error)
  }
} else {
  window.electron = electronAPI
  window.api = api
  window.auth = auth
  window.imagePreview = imagePreview
  window.miniApp = miniApp
}
