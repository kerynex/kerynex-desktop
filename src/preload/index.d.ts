import type { SignInInput } from '../shared/sign-in'
import { ElectronAPI } from '@electron-toolkit/preload'
import type { Locale } from '../shared/i18n'
import type { ResolvedServiceConfig } from '../shared/service-config'

// ── Database record types ──

interface MyProfile {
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

interface Conversation {
  conversation_id: string
  conversation_type: number
  peer_id: number | null
  last_message_time: number | null
  last_message_id: string | null
  last_read_message_id: string | null
  last_message_content: string | null
  is_muted: number
  readonly: number | null
  draft: string | null
}

type MessageBodyBytes = Uint8Array | number[]

interface Message {
  conversation_id: string
  message_id: string
  client_message_id: string | null
  sender_id: number
  msg_type: number
  content: string | null
  body: MessageBodyBytes
  reply_to_message_id: string | null
  thread_root_id?: string | null
  reply_context: string | null
  edited: number | null
  updated_at: number | null
  created_at: number
}

interface LocalMessage {
  client_message_id: string
  conversation_id: string
  message_id: string
  msg_type: number
  content: string | null
  body: MessageBodyBytes
  reply_to_message_id: string | null
  send_state: number
  created_at: number
}

interface Contact {
  user_id: number
  alias: string | null
}

interface PendingFriendRequest {
  request_id: number
  from_user_id: number
  to_user_id: number
  message: string | null
  status: number | null
  created_at: number
}

interface UserCache {
  user_id: number
  username: string | null
  nickname: string | null
  avatar_url: string | null
  signature: string | null
  account_type: number | null
  updated_at: number
}

interface BlockedUser {
  user_id: number
  blocked_at: number
}

interface Group {
  group_id: number
}

interface GroupCache {
  group_id: number
  name: string | null
  avatar_url: string | null
  description: string | null
  owner_id: number | null
  status: number | null
  updated_at: number
}

interface GroupMemberCache {
  group_id: number
  user_id: number
  role: number
  joined_at: number
  cached_at: number
}

interface AgentCache {
  agent_id: number
  description: string | null
  commands: string | null
  creator_id: number | null
  status: number | null
  created_at: number | null
  updated_at: number
  is_system_agent: number
  mini_app_enabled: number
}

interface SyncState {
  key: string
  local_sn: number
  local_sn_updated_at: number
}

interface MediaFile {
  file_id: string
  conversation_id: string
  message_id: string
  file_name: string | null
  file_size: number | null
  mime_type: string | null
  url: string | null
  local_path: string | null
  width: number | null
  height: number | null
  duration: number | null
  thumbnail_url: string | null
  thumbnail_path: string | null
  created_at: number
}

// ── DB API ──

interface DbApi {
  myProfile: {
    get: () => Promise<MyProfile | undefined>
    upsert: (data: MyProfile) => Promise<void>
    delete: (userId: number) => Promise<void>
  }
  conversations: {
    getAll: () => Promise<Conversation[]>
    getById: (id: string) => Promise<Conversation | undefined>
    upsert: (data: Conversation) => Promise<void>
    setDraft: (id: string, draft: string | null, owner: number, service: string) => Promise<void>
    delete: (id: string) => Promise<void>
  }
  messages: {
    searchText: (convId: string, query: string, offset: number) =>
      Promise<Pick<Message, 'message_id' | 'sender_id' | 'content' | 'created_at'>[]>
    getReactions: (convId: string) => Promise<Record<string, string>>
    mergeReactions: (payload: string, owner: number) => Promise<void>
    getByConversation: (
      convId: string,
      limit?: number,
      beforeMessageId?: string
    ) => Promise<Message[]>
    getById: (convId: string, msgId: string) => Promise<Message | undefined>
    upsert: (data: Message) => Promise<void>
    delete: (convId: string, msgId: string) => Promise<void>
    deleteByConversation: (convId: string) => Promise<void>
    deleteUpTo: (convId: string, upToMsgId: string) => Promise<void>
  }
  localMessages: {
    getByConversation: (convId: string) => Promise<LocalMessage[]>
    insert: (data: LocalMessage) => Promise<void>
    updateSendState: (clientMsgId: string, state: number) => Promise<void>
    updateMessageId: (clientMsgId: string, messageId: string) => Promise<void>
    markSent: (clientMsgId: string, messageId: string) => Promise<void>
    findByConversationAndMessageId: (
      convId: string,
      msgId: string
    ) => Promise<LocalMessage | undefined>
    findByConversationAndClientMessageId: (
      convId: string,
      clientMsgId: string
    ) => Promise<LocalMessage | undefined>
    delete: (clientMsgId: string) => Promise<void>
  }
  contacts: {
    getAll: () => Promise<Contact[]>
    getById: (userId: number) => Promise<Contact | undefined>
    upsert: (data: Contact) => Promise<void>
    delete: (userId: number) => Promise<void>
  }
  pendingRequests: {
    getAll: () => Promise<PendingFriendRequest[]>
    upsert: (data: PendingFriendRequest) => Promise<void>
    delete: (reqId: number) => Promise<void>
  }
  usersCache: {
    getAll: () => Promise<UserCache[]>
    getById: (userId: number) => Promise<UserCache | undefined>
    upsert: (data: UserCache) => Promise<void>
    delete: (userId: number) => Promise<void>
  }
  blockedUsers: {
    getAll: () => Promise<BlockedUser[]>
    insert: (data: BlockedUser) => Promise<void>
    delete: (userId: number) => Promise<void>
  }
  groups: {
    getAll: () => Promise<Group[]>
    getById: (groupId: number) => Promise<Group | undefined>
    upsert: (data: Group) => Promise<void>
    delete: (groupId: number) => Promise<void>
  }
  groupsCache: {
    getAll: () => Promise<GroupCache[]>
    getById: (groupId: number) => Promise<GroupCache | undefined>
    upsert: (data: GroupCache) => Promise<void>
    delete: (groupId: number) => Promise<void>
  }
  groupMembers: {
    getByGroup: (groupId: number) => Promise<GroupMemberCache[]>
    upsert: (data: GroupMemberCache) => Promise<void>
    delete: (groupId: number, userId: number) => Promise<void>
    deleteByGroup: (groupId: number) => Promise<void>
  }
  syncState: {
    getByKey: (key: string) => Promise<SyncState | undefined>
    upsert: (data: SyncState) => Promise<void>
  }
  agents: {
    getById: (agentId: number) => Promise<AgentCache | undefined>
    getAll: () => Promise<AgentCache[]>
    upsert: (data: AgentCache) => Promise<void>
    delete: (agentId: number) => Promise<void>
    updateStatus: (agentId: number, status: number, updatedAt: number) => Promise<void>
  }
  mediaFiles: {
    getByConversation: (convId: string) => Promise<MediaFile[]>
    getByMessage: (convId: string, msgId: string) => Promise<MediaFile[]>
    upsert: (data: MediaFile) => Promise<void>
    updateLocalPath: (fileId: string, localPath: string) => Promise<void>
  }
  clearAllExceptProfileAndMedia: () => Promise<void>
  switchUser: (userId: number) => Promise<void>
  closeUserDb: () => Promise<void>
}

// ── Secure store ──

interface SecureApi {
  getRefreshToken: () => Promise<string | null>
  setRefreshToken: (token: string) => Promise<void>
  clearRefreshToken: () => Promise<void>
  getDeviceId: () => Promise<string>
}

interface ServiceConfigSnapshot {
  blocked: boolean
  apiBaseUrl: string
  defaultApiBaseUrl: string
  isCustom: boolean
}

interface NetworkApi {
  getConfig: () => Promise<ServiceConfigSnapshot>
  testConfig: (apiBaseUrl: string) => Promise<ResolvedServiceConfig>
  applyConfig: (options: {
    apiBaseUrl: string
    resetSession?: boolean
  }) => Promise<ResolvedServiceConfig & { changed: boolean; sessionReset: boolean }>
}

// ── File system ──

interface FsApi {
  saveFile: (filePath: string, data: Uint8Array | number[]) => Promise<void>
  readFile: (filePath: string) => Promise<Uint8Array | null>
  fileExists: (filePath: string) => Promise<boolean>
  copyFile: (src: string, dest: string) => Promise<void>
}

// ── Native dialogs ──

interface DialogApi {
  openFile: (options: Electron.OpenDialogOptions) => Promise<Electron.OpenDialogReturnValue>
  saveFile: (options: Electron.SaveDialogOptions) => Promise<Electron.SaveDialogReturnValue>
}

// ── Shell ──

interface ShellApi {
  openPath: (filePath: string) => Promise<string>
  showItemInFolder: (filePath: string) => Promise<void>
}

// ── Auth bridge ──

interface AuthBridge {
  loginSuccess: (userId: number, isNewUser: boolean, expiresIn: number) => void
  logout: () => void
  showWindow: () => void
  getAccessToken: () => Promise<string | null>
  refreshAccessToken: () => Promise<boolean>
  signIn: (params: SignInInput) => Promise<{
    userId: number
    isNewUser: boolean
    expiresIn: number
  }>
  checkSession: () => Promise<{
    loggedIn: boolean
    userId: number | null
    transientFailure?: boolean
  }>
  onAuthReady: (cb: (userId: number, isNewUser: boolean, expiresIn: number) => void) => void
}

interface RealtimeApi {
  start: () => Promise<{ ok: boolean; wsUrl?: string }>
  stop: () => Promise<void>
  onStatusChanged: (cb: (status: 'online' | 'offline' | 'reconnecting') => void) => () => void
}

interface SyncApi {
  fetchDifference: () => Promise<{ ok: boolean; coldStartRequired: boolean }>
  onApplied: (cb: (event: unknown) => void) => () => void
  onColdStartRequired: (cb: () => void) => () => void
  onNonSnUiEvent: (cb: (event: unknown) => void) => () => void
}

// ── Image preview ──

interface ImagePreviewData {
  src: string
  fileId: string
  conversationId: string
  allFileIds?: string[]
  currentIndex?: number
}

interface ImagePreviewBridge {
  open: (data: ImagePreviewData) => void
  close: () => void
  onShow: (cb: (data: ImagePreviewData) => void) => void
}

// ── Mini App ──

interface MiniAppLaunchParams {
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
}

interface MiniAppDockBounds {
  x: number
  y: number
  width: number
  height: number
}

interface MiniAppShareRequest {
  agentUserId: number
  title?: string
  description?: string
  start_param?: string
}

interface MiniAppBridge {
  open: (params: MiniAppLaunchParams) => Promise<void>
  close: (instanceId: string) => void
  focus: (instanceId: string) => Promise<void>
  openDevTools: (instanceId: string) => Promise<void>
  dock: (instanceId: string) => Promise<void>
  undock: (instanceId: string) => Promise<void>
  activateDocked: (instanceId: string) => Promise<void>
  setDockBounds: (instanceId: string, bounds: MiniAppDockBounds) => void
  hideDocked: () => void
  pushTheme: (themeParams: Record<string, string>) => void
  onShareRequest: (cb: (data: MiniAppShareRequest) => void) => () => void
  onWindowClosed: (cb: (instanceId: string) => void) => () => void
}

// ── Logging ──

interface LogApi {
  write: (level: string, tag: string, ...args: unknown[]) => void
}

interface I18nApi {
  getLocale: () => Promise<Locale>
  setLocale: (locale: Locale) => Promise<Locale>
  onLocaleChanged: (cb: (locale: Locale) => void) => () => void
}

// ── Global window augmentation ──

declare global {
  interface Window {
    electron: ElectronAPI
    api: {
      window: {
        setMainExtraWidth: (extraWidth: number) => Promise<void>
        setThemeSource: (themeSource: 'light' | 'dark') => void
        showMain: (conversationId?: string) => void
      }
      getUserDataPath: () => Promise<string>
      getMediaDataPath: () => Promise<string>
      getVersion: () => Promise<string>
      i18n: I18nApi
      checkForUpdates: () => Promise<{
        hasUpdate: boolean
        currentVersion: string
        latestVersion: string
        releaseDate: string
        downloadUrl: string
      }>
      setBadgeCount: (
        count: number,
        summary?: { messageUnread: number; pendingContacts: number }
      ) => void
      beep: () => void
      log: LogApi
      db: DbApi
      secure: SecureApi
      network: NetworkApi
      fs: FsApi
      dialog: DialogApi
      shell: ShellApi
      notify: {
        show: (title: string, body: string, conversationId?: string) => void
        setPreferences: (preferences: { enabled?: boolean }) => void
        onShow: (
          cb: (payload: { title: string; body: string; conversationId?: string }) => void
        ) => () => void
        onNavigate: (cb: (conversationId: string) => void) => () => void
      }
      realtime: RealtimeApi
      sync: SyncApi
    }
    auth: AuthBridge
    imagePreview: ImagePreviewBridge
    miniApp: MiniAppBridge
  }
}
