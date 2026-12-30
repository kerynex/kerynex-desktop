import { SearchAccountType } from '@gen/api/v1/contact_service_pb'
import { useState, useMemo, useEffect, useRef, useCallback } from 'react'
import { t as translate } from '@/lib/i18n'
import {
  Camera,
  Plus,
  Search,
  X,
  UserPlus,
  Trash2,
  ChevronDown,
  ChevronUp,
  Loader2,
  Pencil
} from 'lucide-react'
import { create } from '@bufbuild/protobuf'
import { useContactStore } from '@/lib/stores/contact-store'
import { useUserStore } from '@/lib/stores/user-store'
import { useGroupStore, fetchGroupInfo } from '@/lib/stores/group-store'
import { useNavStore } from '@/lib/stores/nav-store'
import { agentClient, contactClient, groupClient } from '@/lib/network/rpc-client'
import { logger } from '@/lib/logger'
import { useConfirm } from '@/hooks/useConfirm'
import { toastRpcError } from '@/lib/rpc-error'
import { AccountType } from '@gen/shared/v1/user_pb'
import {
  AgentCommandInfoSchema,
  AgentCommandListSchema,
  type AgentInfo,
  type AgentProfile
} from '@gen/shared/v1/agent_pb'
import { ConversationType } from '@gen/shared/v1/conversation_pb'
import { MemberRole } from '@gen/shared/v1/group_pb'
import Avatar from '@/components/Avatar'
import InviteMembersDialog from '@/components/InviteMembersDialog'
import { getAgentBadge, resolveUserBadge } from '@/lib/avatar-utils'
import UserProfileCard from '@/components/UserProfileCard'
import UserProfilePopover from '@/components/UserProfilePopover'
import AgentDetailCard from '@/components/AgentDetailCard'
import type { AgentConfigDraft, AgentMiniAppDraft } from '@/components/AgentDetailCard'
import CreateAgentDialog from '@/components/CreateAgentDialog'
import CreateGroupDialog from '@/components/CreateGroupDialog'
import AvatarCropDialog from '@/components/AvatarCropDialog'
import { useMiniAppStore } from '@/lib/stores/miniapp-store'
import { useMiniAppManagerStore } from '@/lib/stores/miniapp-manager-store'
import { useConversationStore, type ConversationItem } from '@/lib/stores/conversation-store'
import { encodePrivateConversationId } from '@/lib/conversation-utils'
import { uploadImage, MediaPurpose } from '@/lib/network/media-client'

type View = 'directory' | 'requests'
type Filter = 'all' | 'users' | 'groups' | 'agents'
type Selection =
  | { type: 'user'; id: number }
  | { type: 'agent'; id: number }
  | { type: 'group'; id: number }

type DirectoryItem =
  | {
      type: 'user'
      id: number
      name: string
      subtitle: string
      avatarUrl: string | null
      accountType: number | null
      isSystemAgent?: boolean
    }
  | {
      type: 'agent'
      id: number
      name: string
      subtitle: string
      avatarUrl: string | null
      accountType: number | null
      isSystemAgent?: boolean
      isMine: boolean
    }
  | {
      type: 'group'
      id: number
      name: string
      subtitle: string
      avatarUrl: string | null
      isMine: boolean
    }

export default function Contacts() {
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [view, setView] = useState<View>('directory')
  const [confirm, confirmDialog] = useConfirm()
  const [selection, setSelection] = useState<Selection | null>(null)
  const [myAgents, setMyAgents] = useState<AgentProfile[]>([])
  const [agentInfos, setAgentInfos] = useState<Map<number, AgentInfo>>(new Map())
  const [loadingMyAgents, setLoadingMyAgents] = useState(false)
  const [creatingAgent, setCreatingAgent] = useState(false)
  const [showCreateAgent, setShowCreateAgent] = useState(false)

  const [toast, setToast] = useState<string | null>(null)
  const [processingRequests, setProcessingRequests] = useState<Set<number>>(new Set())
  const [showAddContact, setShowAddContact] = useState(false)
  const [showCreateGroup, setShowCreateGroup] = useState(false)
  const showToast = (msg: string) => {
    setToast(msg)
    setTimeout(() => setToast(null), 2000)
  }

  const contacts = useContactStore((s) => s.contacts)
  const pendingRequests = useContactStore((s) => s.pendingRequests)
  const getPendingIncomingCount = useContactStore((s) => s.getPendingIncomingCount)
  const getUserDisplay = useUserStore((s) => s.getUserDisplay)
  const myProfile = useUserStore((s) => s.myProfile)
  const getAgentMiniApp = useMiniAppStore((s) => s.getAgentMiniApp)
  const updateAgentCache = useMiniAppStore((s) => s.updateFromAgentInfo)
  const openMiniAppSession = useMiniAppManagerStore((s) => s.openSession)
  const groups = useGroupStore((s) => s.groups)
  const getGroupDisplay = useGroupStore((s) => s.getGroupDisplay)
  const groupMembers = useGroupStore((s) => s.groupMembers)
  const groupsCache = useGroupStore((s) => s.groupsCache)
  const myAgentById = useMemo(() => {
    const map = new Map<number, AgentProfile>()
    for (const agent of myAgents) {
      if (agent.user?.userId) map.set(agent.user.userId, agent)
    }
    return map
  }, [myAgents])
  const myAgentIds = useMemo(() => new Set(myAgentById.keys()), [myAgentById])

  // Sort pending requests by created_at descending
  const sortedRequests = useMemo(
    () => [...pendingRequests].sort((a, b) => b.created_at - a.created_at),
    [pendingRequests]
  )
  const pendingCount = getPendingIncomingCount(myProfile?.user_id)

  const refreshMyAgents = useCallback(async () => {
    setLoadingMyAgents(true)
    try {
      const res = await agentClient.listMyAgents({})
      setMyAgents(res.agents)
    } catch (err) {
      logger.error('Contacts', 'List my agents failed', err)
      toastRpcError(err, translate('failed_to_load_my_agents'))
    } finally {
      setLoadingMyAgents(false)
    }
  }, [])

  useEffect(() => {
    void refreshMyAgents()
  }, [refreshMyAgents])

  useEffect(() => {
    for (const group of groups) {
      const cached = useGroupStore.getState().groupsCache.get(group.group_id)
      if (!cached || Date.now() - cached.updated_at > 5 * 60 * 1000) {
        void fetchGroupInfo(group.group_id)
      }
    }
  }, [groups])

  useEffect(() => {
    if (selection?.type !== 'agent') return
    if (myAgentIds.has(selection.id) || agentInfos.has(selection.id)) return
    agentClient
      .getAgentInfo({ agentUserId: selection.id })
      .then((res) => {
        if (!res.agent) return
        setAgentInfos((current) => {
          const next = new Map(current)
          next.set(selection.id, res.agent!)
          return next
        })
        updateAgentCache(selection.id, res.agent)
      })
      .catch((err) => {
        logger.error('Contacts', `Get agent info failed: ${selection.id}`, err)
      })
  }, [selection, myAgentIds, agentInfos, updateAgentCache])

  const directoryItems = useMemo<DirectoryItem[]>(() => {
    const items: DirectoryItem[] = []
    for (const c of contacts) {
      const d = getUserDisplay(c.user_id)
      const isAgent = d.account_type === AccountType.AGENT
      const mini = getAgentMiniApp(c.user_id)
      if (isAgent) {
        items.push({
          type: 'agent',
          id: c.user_id,
          name: c.alias || d.nickname,
          subtitle: d.signature || d.username || `ID: ${c.user_id}`,
          avatarUrl: d.avatar_url,
          accountType: d.account_type,
          isSystemAgent: mini?.isSystemAgent,
          isMine: myAgentIds.has(c.user_id)
        })
      } else {
        items.push({
          type: 'user',
          id: c.user_id,
          name: c.alias || d.nickname,
          subtitle: d.signature || d.username || `ID: ${c.user_id}`,
          avatarUrl: d.avatar_url,
          accountType: d.account_type
        })
      }
    }

    for (const agent of myAgents) {
      const user = agent.user
      if (!user || items.some((item) => item.type === 'agent' && item.id === user.userId)) continue
      items.push({
        type: 'agent',
        id: user.userId,
        name: user.nickname || user.username || 'Agent',
        subtitle: user.signature || user.username || `ID: ${user.userId}`,
        avatarUrl: user.avatarUrl || null,
        accountType: user.accountType,
        isSystemAgent: agent.isSystemAgent,
        isMine: true
      })
    }

    for (const group of groups) {
      const d = getGroupDisplay(group.group_id)
      const count = groupMembers.get(group.group_id)?.length
      const ownerId = groupsCache.get(group.group_id)?.owner_id
      items.push({
        type: 'group',
        id: group.group_id,
        name: d.name,
        subtitle: count ? translate('members_count_short', { count }) : d.description || `ID: ${group.group_id}`,
        avatarUrl: d.avatar_url,
        isMine: ownerId != null && ownerId === myProfile?.user_id
      })
    }

    const q = search.trim().toLowerCase()
    return items
      .filter((item) => {
        if (filter === 'users') return item.type === 'user'
        if (filter === 'groups') return item.type === 'group'
        if (filter === 'agents') return item.type === 'agent'
        return true
      })
      .filter(
        (item) =>
          !q || item.name.toLowerCase().includes(q) || item.subtitle.toLowerCase().includes(q)
      )
      .sort((a, b) => {
        // In groups/agents tabs, sort "mine" first then alphabetically within each section
        if (filter === 'groups' || filter === 'agents') {
          const aIsMine = 'isMine' in a && a.isMine ? 0 : 1
          const bIsMine = 'isMine' in b && b.isMine ? 0 : 1
          if (aIsMine !== bIsMine) return aIsMine - bIsMine
          return a.name.localeCompare(b.name)
        }
        // In "all" tab, flat alphabetical sort (no type grouping)
        return a.name.localeCompare(b.name)
      })
  }, [
    contacts,
    getUserDisplay,
    getAgentMiniApp,
    myAgentIds,
    myAgents,
    groups,
    getGroupDisplay,
    groupMembers,
    groupsCache,
    myProfile,
    search,
    filter
  ])

  const acceptRequest = async (reqId: number) => {
    setProcessingRequests((s) => new Set(s).add(reqId))
    try {
      await contactClient.acceptFriendRequest({ requestId: BigInt(reqId) })
      useContactStore.getState().updatePendingRequestStatus(reqId, 1)
      const updated = useContactStore.getState().pendingRequests.find((r) => r.request_id === reqId)
      if (updated) await window.api.db.pendingRequests.upsert(updated)
    } catch (err) {
      logger.error('Contacts', 'Accept request failed', err)
      toastRpcError(err, translate('failed_to_accept_friend_request'))
    } finally {
      setProcessingRequests((s) => {
        const next = new Set(s)
        next.delete(reqId)
        return next
      })
    }
  }

  const rejectRequest = async (reqId: number) => {
    setProcessingRequests((s) => new Set(s).add(reqId))
    try {
      await contactClient.rejectFriendRequest({ requestId: BigInt(reqId) })
      useContactStore.getState().updatePendingRequestStatus(reqId, 2)
      const updated = useContactStore.getState().pendingRequests.find((r) => r.request_id === reqId)
      if (updated) await window.api.db.pendingRequests.upsert(updated)
    } catch (err) {
      logger.error('Contacts', 'Reject request failed', err)
      toastRpcError(err, translate('failed_to_reject_friend_request'))
    } finally {
      setProcessingRequests((s) => {
        const next = new Set(s)
        next.delete(reqId)
        return next
      })
    }
  }

  const deleteRequest = async (reqId: number) => {
    useContactStore.getState().removePendingRequest(reqId)
    await window.api.db.pendingRequests.delete(reqId)
  }

  const openAgentMiniApp = async (agentUserId: number) => {
    const convId = await ensurePrivateConversation(agentUserId)
    if (!convId) return
    try {
      await openMiniAppSession(agentUserId, convId)
    } catch (err) {
      logger.error('Contacts', 'Open agent mini app failed', err)
      toastRpcError(err, translate('failed_to_open_app'))
    }
  }

  const createAgent = async (data: { username: string; name: string; signature: string }) => {
    setCreatingAgent(true)
    try {
      const res = await agentClient.createAgent(data)
      if (res.profile) {
        setMyAgents((items) => [
          res.profile!,
          ...items.filter((a) => a.user?.userId !== res.profile?.user?.userId)
        ])
        const userId = res.profile.user?.userId
        if (userId) {
          setSelection({ type: 'agent', id: userId })
          setView('directory')
          setFilter('agents')
        }
      }
      showToast(translate('agent_created'))
      if (res.token || res.secretKey) showToast(translate('token_secret_key_once_hint'))
      setShowCreateAgent(false)
    } catch (err) {
      logger.error('Contacts', 'Create agent failed', err)
      toastRpcError(err, translate('failed_to_create_agent'))
    } finally {
      setCreatingAgent(false)
    }
  }

  const saveAgentConfig = async (agentUserId: number, data: AgentConfigDraft) => {
    try {
      const commandItems = data.commands.map((cmd) => create(AgentCommandInfoSchema, cmd))
      const commands = create(AgentCommandListSchema, { items: commandItems })
      await agentClient.setAgentConfig({
        agentUserId,
        visibility: data.visibility,
        ipWhitelist: data.ipWhitelist,
        commands,
        deliveryMode: data.deliveryMode,
        webhookUrl: data.webhookUrl || undefined
      })
      setMyAgents((items) =>
        items.map((agent) =>
          agent.user?.userId === agentUserId
            ? {
                ...agent,
                visibility: data.visibility,
                ipWhitelist: data.ipWhitelist,
                commands: commandItems,
                deliveryMode: data.deliveryMode
              }
            : agent
        )
      )
      showToast(translate('agent_config_saved'))
      return true
    } catch (err) {
      logger.error('Contacts', 'Save agent config failed', err)
      toastRpcError(err, translate('failed_to_save_agent_config'))
      return false
    }
  }

  const saveAgentMiniApp = async (agentUserId: number, data: AgentMiniAppDraft) => {
    try {
      await agentClient.setAgentMiniApp({
        agentUserId,
        enabled: data.enabled,
        url: data.url,
        allowedOrigins: data.allowedOrigins,
        permissions: data.permissions
      })
      setMyAgents((items) =>
        items.map((agent) =>
          agent.user?.userId === agentUserId
            ? {
                ...agent,
                miniAppEnabled: data.enabled,
                miniAppUrl: data.url,
                miniAppAllowedOrigins: data.allowedOrigins,
                miniAppPermissions: data.permissions
              }
            : agent
        )
      )
      showToast(translate('mini_app_config_saved'))
      return true
    } catch (err) {
      logger.error('Contacts', 'Save mini app config failed', err)
      toastRpcError(err, translate('failed_to_save_mini_app_config'))
      return false
    }
  }

  const deleteAgent = async (agentUserId: number) => {
    if (
      !(await confirm({
        message: translate('delete_agent_confirm_readonly'),
        danger: true
      }))
    )
      return false
    try {
      await agentClient.deleteMyAgent({ agentUserId })
      setMyAgents((items) => items.filter((a) => a.user?.userId !== agentUserId))
      if (selection?.type === 'agent' && selection.id === agentUserId) setSelection(null)
      showToast(translate('agent_deleted'))
      return true
    } catch (err) {
      logger.error('Contacts', 'Delete agent failed', err)
      toastRpcError(err, translate('failed_to_delete_agent'))
      return false
    }
  }

  const regenerateToken = async (agentUserId: number) => {
    if (!(await confirm({ message: translate('regenerate_token_confirm'), danger: true })))
      return null
    try {
      const res = await agentClient.regenerateAgentToken({ agentUserId })
      showToast(translate('token_regenerated'))
      return res.token
    } catch (err) {
      logger.error('Contacts', 'Regenerate token failed', err)
      toastRpcError(err, translate('failed_to_regenerate_token'))
      return null
    }
  }

  const regenerateSecret = async (agentUserId: number) => {
    if (
      !(await confirm({ message: translate('regenerate_secret_key_the_old_key'), danger: true }))
    )
      return null
    try {
      const res = await agentClient.regenerateAgentSecretKey({ agentUserId })
      showToast(translate('secret_key_regenerated'))
      return res.secretKey
    } catch (err) {
      logger.error('Contacts', 'Regenerate secret failed', err)
      toastRpcError(err, translate('failed_to_regenerate_secret_key'))
      return null
    }
  }

  return (
    <div className="flex-1 flex min-w-0 h-full">
      {/* Left panel */}
      <aside className="w-[var(--conversation-list-width)] bg-[var(--background)] flex flex-col shrink-0 border-r">
        <div className="p-3 titlebar-no-drag relative z-titlebar-content">
          <div className="relative">
            <Search
              size={16}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted-foreground)]"
            />
            <input
              type="text"
              placeholder={translate('search')}
              aria-label={translate('search_contacts')}
              spellCheck={false}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full bg-[var(--muted)] rounded-lg pl-9 pr-3 py-2 text-sm outline-none"
            />
          </div>
          <div className="mt-2 flex gap-1 overflow-x-auto">
            {[
              ['all', translate('all')],
              ['users', translate('users')],
              ['groups', translate('group_chat')],
              ['agents', 'Agent']
            ].map(([value, label]) => (
              <button
                key={value}
                onClick={() => {
                  setFilter(value as Filter)
                  setView('directory')
                }}
                className={`shrink-0 px-2.5 h-7 rounded-md text-[11px] transition-colors ${
                  filter === value
                    ? 'bg-[var(--primary)]/10 text-[var(--primary)]'
                    : 'text-[var(--muted-foreground)] hover:bg-[var(--muted)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto">
          {/* Per-tab action buttons */}
          {(filter === 'users' || filter === 'all') && (
            <button
              onClick={() => setShowAddContact(true)}
              className="w-full flex items-center gap-3 px-4 py-2.5 border-b hover:bg-[var(--muted)]/50"
            >
              <div className="w-[38px] h-[38px] rounded-xl bg-[var(--primary)] flex items-center justify-center">
                <UserPlus size={16} className="text-[var(--primary-foreground)]" />
              </div>
              <div className="text-left">
                <div className="text-[13px] font-medium">{translate('add_friend')}</div>
              </div>
            </button>
          )}
          {filter === 'groups' && (
            <button
              onClick={() => setShowCreateGroup(true)}
              className="w-full flex items-center gap-3 px-4 py-2.5 border-b hover:bg-[var(--muted)]/50"
            >
              <div className="w-[38px] h-[38px] rounded-xl bg-[var(--primary)] flex items-center justify-center">
                <Plus size={16} className="text-[var(--primary-foreground)]" />
              </div>
              <div className="text-left">
                <div className="text-[13px] font-medium">{translate('create_group')}</div>
              </div>
            </button>
          )}
          {filter === 'agents' && (
            <>
              <button
                onClick={() => setShowAddContact(true)}
                className="w-full flex items-center gap-3 px-4 py-2.5 border-b hover:bg-[var(--muted)]/50"
              >
                <div className="w-[38px] h-[38px] rounded-xl bg-[var(--primary)] flex items-center justify-center">
                  <UserPlus size={16} className="text-[var(--primary-foreground)]" />
                </div>
                <div className="text-left">
                  <div className="text-[13px] font-medium">{translate('add_agent')}</div>
                </div>
              </button>
              <button
                onClick={() => setShowCreateAgent(true)}
                className="w-full flex items-center gap-3 px-4 py-2.5 border-b hover:bg-[var(--muted)]/50"
              >
                <div className="w-[38px] h-[38px] rounded-xl bg-[var(--primary)] flex items-center justify-center">
                  <Plus size={16} className="text-[var(--primary-foreground)]" />
                </div>
                <div className="text-left">
                  <div className="text-[13px] font-medium">{translate('create_agent')}</div>
                  <div className="text-[11px] text-[var(--muted-foreground)]">
                  {loadingMyAgents ? translate('syncing') : translate('create_manage_own_agent')}
                  </div>
                </div>
              </button>
            </>
          )}

          {/* Friend requests entry — only in "all" tab */}
          {filter === 'all' && (
            <div
              onClick={() => {
                setView('requests')
                setSelection(null)
              }}
              className={`flex items-center gap-3 px-4 py-2.5 cursor-pointer border-b ${view === 'requests' ? 'bg-[var(--primary)]/8' : 'hover:bg-[var(--muted)]/50'}`}
            >
              <div className="w-[38px] h-[38px] rounded-xl bg-orange-500 flex items-center justify-center">
                <UserPlus size={16} className="text-white" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-[13px] font-medium">{translate('friend_requests')}</div>
                <div className="text-[11px] text-[var(--muted-foreground)]">
                  {pendingCount > 0 ? translate('new_requests_count', { count: pendingCount }) : translate('no_new_requests')}
                </div>
              </div>
              {pendingCount > 0 && (
                <span className="min-w-[18px] h-[18px] bg-red-500 text-white rounded-full text-[11px] flex items-center justify-center px-1">
                  {pendingCount}
                </span>
              )}
            </div>
          )}

          {/* Directory list with divider support for groups/agents tabs */}
          {(() => {
            // Determine divider insertion point for groups/agents tabs
            const needsDivider = filter === 'groups' || filter === 'agents'
            const firstNonMineIndex = needsDivider
              ? directoryItems.findIndex((item) => !('isMine' in item && item.isMine))
              : -1
            // Show section headers only when both sections have items
            const hasBothSections = needsDivider && firstNonMineIndex > 0

            return directoryItems.map((item, index) => {
              const selected =
                view === 'directory' && selection?.type === item.type && selection.id === item.id
              const dividerLabel = filter === 'groups' ? translate('joined') : translate('added_by_me')
              const mineLabel = filter === 'groups' ? translate('created_by_me') : translate('created_by_me')

              return (
                <div key={`${item.type}:${item.id}`}>
                  {/* Section header for "mine" items — only when both sections exist */}
                  {hasBothSections && index === 0 && (
                    <div className="px-4 pt-3 pb-1">
                      <span className="text-[11px] text-[var(--muted-foreground)] font-medium">
                        {mineLabel}
                      </span>
                    </div>
                  )}
                  {/* Divider between mine and non-mine — only when both sections exist */}
                  {hasBothSections && index === firstNonMineIndex && (
                    <div className="px-4 pt-3 pb-1 border-t mt-1">
                      <span className="text-[11px] text-[var(--muted-foreground)] font-medium">
                        {dividerLabel}
                      </span>
                    </div>
                  )}
                  <div
                    onClick={() => {
                      setView('directory')
                      setSelection({ type: item.type, id: item.id } as Selection)
                    }}
                    className={`flex items-center gap-3 px-4 py-2.5 cursor-pointer ${
                      selected ? 'bg-[var(--primary)]/8' : 'hover:bg-[var(--muted)]/50'
                    }`}
                  >
                    <Avatar
                      userId={item.id}
                      nickname={item.name}
                      avatarUrl={item.avatarUrl}
                      size="sm"
                      badge={
                        item.type === 'group'
                          ? 'group'
                          : getAgentBadge(item.accountType, item.isSystemAgent)
                      }
                    />
                    <div className="flex-1 min-w-0">
                      <div className="text-[13px] font-medium truncate">
                        {item.name}
                        {item.type === 'agent' && item.isMine && (
                          <span className="text-[10px] text-[var(--primary)] ml-1">{translate('mine')}</span>
                        )}
                      </div>
                      <div className="text-[11px] text-[var(--muted-foreground)] truncate">
                        {item.subtitle}
                      </div>
                    </div>
                  </div>
                </div>
              )
            })
          })()}
          {directoryItems.length === 0 && (
            <div className="text-xs text-[var(--muted-foreground)] text-center py-8">{translate('no_content')}</div>
          )}
        </div>
      </aside>

      {/* Right panel */}
      <main className="flex-1 flex flex-col bg-[var(--background)] min-w-0">
        {view === 'requests' ? (
          <div className="p-5">
            <h3 className="text-sm font-medium mb-4">{translate('friend_requests_count', { count: pendingCount })}</h3>
            <div className="space-y-3">
              {sortedRequests.map((r) => {
                const isOutgoing = r.from_user_id === myProfile?.user_id
                const displayUserId = isOutgoing ? r.to_user_id : r.from_user_id
                const d = getUserDisplay(displayUserId)
                return (
                  <div
                    key={r.request_id}
                    className="flex items-start gap-3 p-4 rounded-xl bg-[var(--muted)]"
                  >
                    <Avatar
                      userId={displayUserId}
                      nickname={d.nickname}
                      avatarUrl={d.avatar_url}
                      size="md"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium">
                        {d.nickname}
                        {isOutgoing && (
                          <span className="text-[11px] text-[var(--muted-foreground)] ml-1.5">
                            {translate('sent_by_me_marker')}
                          </span>
                        )}
                      </div>
                      {r.message && (
                        <div className="text-xs text-[var(--muted-foreground)] mt-1 truncate">
                          {r.message}
                        </div>
                      )}
                      <div className="flex gap-2 mt-3">
                        {r.status === 0 ? (
                          isOutgoing ? (
                            <span className="text-xs text-[var(--muted-foreground)]">{translate('pending')}</span>
                          ) : (
                            <>
                              <button
                                onClick={() => acceptRequest(r.request_id)}
                                disabled={processingRequests.has(r.request_id)}
                                className="px-4 py-1.5 bg-[var(--primary)] text-[var(--primary-foreground)] rounded-lg text-xs hover:opacity-90 disabled:opacity-50"
                              >
                                {processingRequests.has(r.request_id) ? translate('processing_ellipsis') : translate('accept')}
                              </button>
                              <button
                                onClick={() => rejectRequest(r.request_id)}
                                disabled={processingRequests.has(r.request_id)}
                                className="px-4 py-1.5 bg-[var(--muted)] border rounded-lg text-xs hover:opacity-80 disabled:opacity-50"
                              >
                                {translate('reject')}
                              </button>
                            </>
                          )
                        ) : (
                          <>
                            <span className="text-xs text-[var(--muted-foreground)]">
                              {r.status === 1 ? translate('accepted') : translate('rejected')}
                            </span>
                            <button
                              onClick={() => deleteRequest(r.request_id)}
                              className="ml-auto p-1.5 rounded-lg hover:bg-[var(--background)] text-[var(--muted-foreground)]"
                              title={translate('delete')}
                            >
                              <Trash2 size={14} />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                )
              })}
              {sortedRequests.length === 0 && (
                <div className="text-sm text-[var(--muted-foreground)] text-center py-8">
                  {translate('no_friend_requests')}
                </div>
              )}
            </div>
          </div>
        ) : selection?.type === 'user' ? (
          <div className="p-8 overflow-y-auto">
            <UserProfileCard userId={selection.id} />
          </div>
        ) : selection?.type === 'agent' ? (
          <div className="overflow-y-auto">
            {agentInfos.get(selection.id) || myAgentById.get(selection.id) ? (
              <AgentDetailCard
                agent={agentInfos.get(selection.id)}
                ownerProfile={myAgentById.get(selection.id)}
                isContact={contacts.some((c) => c.user_id === selection.id)}
                onChat={startChat}
                onOpenMiniApp={openAgentMiniApp}
                onSaveConfig={saveAgentConfig}
                onSaveMiniApp={saveAgentMiniApp}
                onDelete={deleteAgent}
                onRegenerateToken={regenerateToken}
                onRegenerateSecret={regenerateSecret}
              />
            ) : (
              <AgentDetailLoading />
            )}
          </div>
        ) : selection?.type === 'group' ? (
          <GroupDetail groupId={selection.id} />
        ) : (
          <div className="flex items-center justify-center h-full text-[var(--muted-foreground)] text-sm">
            {translate('select_contact_to_view_details')}
          </div>
        )}
      </main>

      {showCreateAgent && (
        <CreateAgentDialog
          creating={creatingAgent}
          onClose={() => setShowCreateAgent(false)}
          onCreate={createAgent}
        />
      )}

      {showAddContact && (
        <AddContactModal onClose={() => setShowAddContact(false)} onToast={showToast} />
      )}

      <CreateGroupDialog open={showCreateGroup} onClose={() => setShowCreateGroup(false)} />

      {/* Toast */}
      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-modal px-4 py-2 bg-[var(--foreground)] text-[var(--background)] rounded-lg text-sm shadow-lg">
          {toast}
        </div>
      )}
      {confirmDialog}
    </div>
  )
}

function GroupDetail({ groupId }: { groupId: number }) {
  const getGroupDisplay = useGroupStore((s) => s.getGroupDisplay)
  const groupMembers = useGroupStore((s) => s.groupMembers)
  const groupsCache = useGroupStore((s) => s.groupsCache)
  const getUserDisplay = useUserStore((s) => s.getUserDisplay)
  const myProfile = useUserStore((s) => s.myProfile)
  const [confirm, confirmDialog] = useConfirm()
  const [showInvite, setShowInvite] = useState(false)
  const [profilePopover, setProfilePopover] = useState<{
    userId: number
    pos: { x: number; y: number }
  } | null>(null)
  const [membersExpanded, setMembersExpanded] = useState(false)
  const [kickingMemberIds, setKickingMemberIds] = useState<Set<number>>(new Set())
  const [editingName, setEditingName] = useState(false)
  const [editingDesc, setEditingDesc] = useState(false)
  const [nameInput, setNameInput] = useState('')
  const [descInput, setDescInput] = useState('')
  const [savingName, setSavingName] = useState(false)
  const [savingDesc, setSavingDesc] = useState(false)
  const [savingAvatar, setSavingAvatar] = useState(false)
  const [avatarCropFile, setAvatarCropFile] = useState<File | null>(null)
  const [pendingAction, setPendingAction] = useState<'leave' | 'dissolve' | null>(null)
  const avatarInputRef = useRef<HTMLInputElement>(null)

  const display = getGroupDisplay(groupId)
  const members = useMemo(() => groupMembers.get(groupId) ?? [], [groupMembers, groupId])
  const groupInfo = groupsCache.get(groupId)
  const myId = myProfile?.user_id || 0
  const isOwner = groupInfo?.owner_id === myId
  const COLLAPSED_LIMIT = isOwner ? 15 : 16
  const needsExpand = members.length > COLLAPSED_LIMIT
  const visibleMembers = useMemo(() => {
    if (!needsExpand || membersExpanded) return members
    return members.slice(0, COLLAPSED_LIMIT)
  }, [members, membersExpanded, needsExpand, COLLAPSED_LIMIT])

  useEffect(() => {
    void fetchGroupInfo(groupId)
    setMembersExpanded(false)
  }, [groupId])

  const kickMember = async (userId: number) => {
    if (kickingMemberIds.has(userId)) return
    const d = getUserDisplay(userId)
    if (!(await confirm({ message: translate('remove_member_confirm_named', { name: d.nickname }), danger: true }))) return
    setKickingMemberIds((current) => new Set(current).add(userId))
    try {
      await groupClient.removeMember({ groupId, targetId: userId })
      useGroupStore.getState().removeGroupMember(groupId, userId)
      await window.api.db.groupMembers.delete(groupId, userId)
    } catch (err) {
      logger.error('Contacts', 'Kick member failed', err)
      toastRpcError(err, translate('failed_to_remove_member'))
    } finally {
      setKickingMemberIds((current) => {
        const next = new Set(current)
        next.delete(userId)
        return next
      })
    }
  }

  const saveName = async () => {
    const val = nameInput.trim()
    if (!val || !groupInfo || savingName) return
    setSavingName(true)
    let saved = false
    try {
      await groupClient.updateGroupName({ groupId, name: val })
      const now = Date.now()
      useGroupStore.getState().setGroupCache({ ...groupInfo, name: val, updated_at: now })
      await window.api.db.groupsCache.upsert({ ...groupInfo, name: val, updated_at: now })
      saved = true
    } catch (err) {
      logger.error('Contacts', 'Update name failed', err)
      toastRpcError(err, translate('failed_to_update_group_name'))
    } finally {
      setSavingName(false)
    }
    if (saved) setEditingName(false)
  }

  const saveDesc = async () => {
    const val = descInput.trim()
    if (!groupInfo || savingDesc) return
    setSavingDesc(true)
    let saved = false
    try {
      await groupClient.updateGroupDescription({ groupId, description: val })
      const now = Date.now()
      useGroupStore
        .getState()
        .setGroupCache({ ...groupInfo, description: val || null, updated_at: now })
      await window.api.db.groupsCache.upsert({
        ...groupInfo,
        description: val || null,
        updated_at: now
      })
      saved = true
    } catch (err) {
      logger.error('Contacts', 'Update description failed', err)
      toastRpcError(err, translate('failed_to_update_group_description'))
    } finally {
      setSavingDesc(false)
    }
    if (saved) setEditingDesc(false)
  }

  const handleAvatarChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    event.target.value = ''
    setAvatarCropFile(file)
  }

  const saveAvatar = async (file: File) => {
    if (!groupInfo || savingAvatar) return
    setSavingAvatar(true)
    setAvatarCropFile(null)
    try {
      const fileInfo = await uploadImage(file, MediaPurpose.AVATAR)
      const publicUrl = fileInfo.publicUrl
      if (!publicUrl) throw new Error('Upload returned no public URL')
      await groupClient.updateGroupAvatar({ groupId, avatarUrl: publicUrl })
      const now = Date.now()
      const updated = { ...groupInfo, avatar_url: publicUrl, updated_at: now }
      useGroupStore.getState().setGroupCache(updated)
      await window.api.db.groupsCache.upsert(updated)
    } catch (err) {
      logger.error('Contacts', 'Update avatar failed', err)
      toastRpcError(err, translate('failed_to_update_group_avatar'))
    } finally {
      setSavingAvatar(false)
    }
  }

  const leaveGroup = async () => {
    if (pendingAction) return
    if (!(await confirm({ message: translate('leave_this_group'), danger: true }))) return
    setPendingAction('leave')
    try {
      await groupClient.leaveGroup({ groupId })
      useGroupStore.getState().clearGroupMembers(groupId)
      await window.api.db.groupMembers.deleteByGroup(groupId)
      useGroupStore.getState().removeGroup(groupId)
      await window.api.db.groups.delete(groupId)
    } catch (err) {
      logger.error('Contacts', 'Leave group failed', err)
      toastRpcError(err, translate('failed_to_leave_group'))
    } finally {
      setPendingAction(null)
    }
  }

  const dissolveGroup = async () => {
    if (!groupInfo || pendingAction) return
    if (
      !(await confirm({
        message: translate('dissolve_group_confirm_named_short', { name: groupInfo.name }),
        danger: true
      }))
    )
      return
    setPendingAction('dissolve')
    try {
      await groupClient.dissolveGroup({ groupId: groupInfo.group_id })
      useGroupStore.getState().clearGroupMembers(groupInfo.group_id)
      await window.api.db.groupMembers.deleteByGroup(groupInfo.group_id)
      useGroupStore.getState().removeGroup(groupInfo.group_id)
      await window.api.db.groups.delete(groupInfo.group_id)
    } catch (err) {
      logger.error('Contacts', 'Dissolve group failed', err)
      toastRpcError(err, translate('failed_to_dissolve_group'))
    } finally {
      setPendingAction(null)
    }
  }

  return (
    <div className="p-8 overflow-y-auto">
      <div className="flex items-start gap-4">
        <div className="relative h-16 w-16 shrink-0">
          <Avatar
            userId={groupId}
            nickname={display.name}
            avatarUrl={display.avatar_url}
            size="lg"
            badge="group"
          />
          {isOwner && (
            <>
              <button
                type="button"
                onClick={() => !savingAvatar && avatarInputRef.current?.click()}
                disabled={savingAvatar}
                className="absolute inset-0 flex items-center justify-center rounded-2xl bg-black/40 opacity-0 transition-opacity hover:opacity-100 focus:opacity-100 disabled:opacity-70"
                title={translate('change_group_avatar')}
              >
                {savingAvatar ? (
                  <Loader2 size={20} className="animate-spin text-white" />
                ) : (
                  <Camera size={20} className="text-white" />
                )}
              </button>
              <input
                ref={avatarInputRef}
                type="file"
                accept="image/jpeg,image/png,image/gif,image/webp"
                className="hidden"
                onChange={handleAvatarChange}
              />
            </>
          )}
        </div>
        <div className="min-w-0">
          <h2 className="text-xl font-semibold truncate">{display.name}</h2>
          <div className="text-xs text-[var(--muted-foreground)] mt-1">ID: {groupId}</div>
          <p className="text-sm text-[var(--muted-foreground)] mt-3 max-w-xl">
            {display.description || translate('no_group_description')}
          </p>
        </div>
      </div>

      {/* Group member grid — matches ChatDetailPanel layout */}
      <section className="mt-7">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-medium">{translate('group_members_count', { count: members.length })}</h3>
        </div>
        {members.length > 0 ? (
          <>
            <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 gap-3 max-w-2xl">
              {visibleMembers.map((member) => {
                const d = getUserDisplay(member.user_id)
                return (
                  <div
                    key={member.user_id}
                    className="flex flex-col items-center gap-1 relative group/member"
                  >
                    <Avatar
                      userId={member.user_id}
                      nickname={d.nickname}
                      avatarUrl={d.avatar_url}
                      size="md"
                      badge={
                        member.role === MemberRole.OWNER
                          ? undefined
                          : resolveUserBadge(member.user_id)
                      }
                      indicator={member.role === MemberRole.OWNER ? 'owner' : undefined}
                      onClick={(event) => {
                        const rect = event.currentTarget.getBoundingClientRect()
                        setProfilePopover({
                          userId: member.user_id,
                          pos: { x: rect.right + 4, y: rect.top }
                        })
                      }}
                    />
                    <div className="text-[11px] text-center truncate w-full">{d.nickname}</div>
                    {isOwner && member.user_id !== myId && (
                      <button
                        disabled={kickingMemberIds.has(member.user_id)}
                        onClick={() => kickMember(member.user_id)}
                        className={`absolute -top-1 -right-1 w-4 h-4 rounded-full bg-red-500 text-white text-[10px] items-center justify-center focus:opacity-100 focus-visible:ring-2 transition-opacity disabled:cursor-default ${kickingMemberIds.has(member.user_id) ? 'opacity-100 flex' : 'opacity-0 group-hover/member:opacity-100'}`}
                      >
                        {kickingMemberIds.has(member.user_id) ? (
                          <Loader2 size={10} className="animate-spin" />
                        ) : (
                          '×'
                        )}
                      </button>
                    )}
                  </div>
                )
              })}
              {isOwner && (
                <div className="flex flex-col items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setShowInvite(true)}
                    className="w-10 h-10 rounded-xl bg-[var(--muted)] hover:bg-[var(--muted)]/70 flex items-center justify-center text-[var(--muted-foreground)]"
                    title={translate('invite_members')}
                  >
                    <Plus size={18} />
                  </button>
                  <span className="text-[11px] text-transparent">{translate('placeholder')}</span>
                </div>
              )}
            </div>
            {needsExpand && (
              <button
                type="button"
                onClick={() => setMembersExpanded(!membersExpanded)}
                className="w-full mt-2 py-1.5 text-xs text-[var(--primary)] hover:opacity-70 flex items-center justify-center gap-1"
              >
                {membersExpanded ? (
                  <>
                    {translate('collapse')} <ChevronUp size={14} />
                  </>
                ) : (
                  <>
                    {translate('show_more')} <ChevronDown size={14} />
                  </>
                )}
              </button>
            )}
          </>
        ) : (
          <div className="text-xs text-[var(--muted-foreground)]">{translate('no_member_information')}</div>
        )}
      </section>

      {/* Group settings (owner only) */}
      {isOwner && groupInfo && (
        <section className="mt-6 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs text-[var(--muted-foreground)]">{translate('group_name')}</span>
            {editingName ? (
              <div className="flex items-center gap-1">
                <input
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  maxLength={30}
                  autoFocus
                  disabled={savingName}
                  className="bg-[var(--muted)] rounded-lg px-2 py-1 text-xs outline-none w-[140px]"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') saveName()
                    if (e.key === 'Escape' && !savingName) setEditingName(false)
                  }}
                />
                <button
                  disabled={savingName}
                  onClick={saveName}
                  className="text-xs text-[var(--primary)] disabled:opacity-60 inline-flex items-center gap-1"
                >
                  {savingName && <Loader2 size={12} className="animate-spin" />}
                  {savingName ? translate('saving') : translate('save')}
                </button>
                <button
                  disabled={savingName}
                  onClick={() => setEditingName(false)}
                  className="text-xs text-[var(--muted-foreground)] disabled:opacity-50"
                >{translate('cancel')}</button>
              </div>
            ) : (
              <button
                onClick={() => {
                  setNameInput(groupInfo.name || '')
                  setEditingName(true)
                }}
                className="flex items-center gap-1 text-sm hover:opacity-70"
              >
                {groupInfo.name} <Pencil size={12} className="text-[var(--muted-foreground)]" />
              </button>
            )}
          </div>
          <div className="flex items-start justify-between">
            <span className="text-xs text-[var(--muted-foreground)] pt-1">{translate('group_description')}</span>
            {editingDesc ? (
              <div className="flex flex-col gap-1 flex-1 ml-2">
                <textarea
                  value={descInput}
                  onChange={(e) => setDescInput(e.target.value)}
                  maxLength={200}
                  autoFocus
                  rows={3}
                  disabled={savingDesc}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape' && !savingDesc) setEditingDesc(false)
                  }}
                  className="bg-[var(--muted)] rounded-lg px-2 py-1 text-xs outline-none resize-none"
                />
                <div className="flex gap-1 justify-end">
                  <button
                    disabled={savingDesc}
                    onClick={saveDesc}
                    className="text-xs text-[var(--primary)] disabled:opacity-60 inline-flex items-center gap-1"
                  >
                    {savingDesc && <Loader2 size={12} className="animate-spin" />}
                    {savingDesc ? translate('saving') : translate('save')}
                  </button>
                  <button
                    disabled={savingDesc}
                    onClick={() => setEditingDesc(false)}
                    className="text-xs text-[var(--muted-foreground)] disabled:opacity-50"
                  >{translate('cancel')}</button>
                </div>
              </div>
            ) : (
              <button
                onClick={() => {
                  setDescInput(groupInfo.description || '')
                  setEditingDesc(true)
                }}
                className="flex items-center justify-end gap-1 text-sm hover:opacity-70 text-right flex-1 min-w-0 ml-2"
              >
                <span className="truncate text-right">{groupInfo.description || translate('no_description')}</span>
                <Pencil size={12} className="text-[var(--muted-foreground)] shrink-0" />
              </button>
            )}
          </div>
        </section>
      )}

      {/* Group actions */}
      <section className="mt-6 space-y-1">
        {!isOwner && (
          <button
            type="button"
            disabled={!!pendingAction}
            onClick={leaveGroup}
            className="w-full text-left flex items-center justify-between py-3 cursor-pointer hover:opacity-70 disabled:opacity-60 disabled:cursor-default"
          >
            <span className="text-sm text-red-500">{translate('leave_group_2')}</span>
            {pendingAction === 'leave' && (
              <span className="text-xs text-[var(--muted-foreground)] inline-flex items-center gap-1">
                <Loader2 size={13} className="animate-spin" />{translate('processing')}</span>
            )}
          </button>
        )}
        {isOwner && (
          <button
            type="button"
            disabled={!!pendingAction}
            onClick={dissolveGroup}
            className="w-full text-left flex items-center justify-between py-3 cursor-pointer hover:opacity-70 disabled:opacity-60 disabled:cursor-default"
          >
            <span className="text-sm text-red-500">{translate('dissolve_group_2')}</span>
            {pendingAction === 'dissolve' && (
              <span className="text-xs text-[var(--muted-foreground)] inline-flex items-center gap-1">
                <Loader2 size={13} className="animate-spin" />{translate('processing')}</span>
            )}
          </button>
        )}
      </section>

      <InviteMembersDialog
        open={showInvite}
        groupId={groupId}
        onClose={() => setShowInvite(false)}
      />
      {profilePopover && (
        <UserProfilePopover
          userId={profilePopover.userId}
          position={profilePopover.pos}
          onClose={() => setProfilePopover(null)}
        />
      )}
      {avatarCropFile && (
        <AvatarCropDialog
          file={avatarCropFile}
          title={translate('adjust_group_avatar')}
          onCancel={() => setAvatarCropFile(null)}
          onConfirm={saveAvatar}
        />
      )}
      {confirmDialog}
    </div>
  )
}

function AgentDetailLoading() {
  return (
    <div className="max-w-3xl p-8 animate-pulse">
      <div className="flex items-start gap-4">
        <div className="w-16 h-16 rounded-full bg-[var(--muted)]" />
        <div className="flex-1 min-w-0">
          <div className="h-5 w-40 rounded bg-[var(--muted)]" />
          <div className="h-3 w-28 rounded bg-[var(--muted)] mt-2" />
          <div className="h-3 w-full max-w-xl rounded bg-[var(--muted)] mt-5" />
          <div className="h-3 w-2/3 rounded bg-[var(--muted)] mt-2" />
        </div>
      </div>
      <div className="mt-6 grid grid-cols-2 gap-3">
        <div className="h-16 rounded-lg bg-[var(--muted)]" />
        <div className="h-16 rounded-lg bg-[var(--muted)]" />
        <div className="h-16 rounded-lg bg-[var(--muted)]" />
        <div className="h-16 rounded-lg bg-[var(--muted)]" />
      </div>
    </div>
  )
}

const ensurePrivateConversation = async (userId: number): Promise<string | null> => {
  const myProfile = useUserStore.getState().myProfile
  if (!myProfile) return null
  const convId = encodePrivateConversationId(myProfile.user_id, userId).toString()
  const convStore = useConversationStore.getState()
  if (!convStore.conversations.find((c) => c.conversation_id === convId)) {
    const newConv: ConversationItem = {
      conversation_id: convId,
      conversation_type: ConversationType.PRIVATE,
      peer_id: userId,
      last_message_time: null,
      last_message_id: null,
      last_read_message_id: null,
      last_message_content: null,
      is_muted: 0,
      readonly: null,
      draft: null
    }
    convStore.upsertConversation(newConv)
    await window.api.db.conversations.upsert(newConv)
  }
  return convId
}

const startChat = async (userId: number) => {
  const convId = await ensurePrivateConversation(userId)
  if (!convId) return
  const convStore = useConversationStore.getState()
  convStore.selectConversation(convId)
  useNavStore.getState().setActivePage('chat')
}

export function AddContactModal({
  onClose,
  onToast
}: {
  onClose: () => void
  onToast: (msg: string) => void
}) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<
    Array<{ userId: number; nickname: string; avatarUrl: string; accountType: number }>
  >([])
  const contacts = useContactStore((s) => s.contacts)
  const [sent, setSent] = useState<Set<number>>(new Set())
  const [sending, setSending] = useState<Set<number>>(new Set())
  const [searching, setSearching] = useState(false)
  const [searched, setSearched] = useState(false)
  const [friendPromptUserId, setFriendPromptUserId] = useState<number | null>(null)
  const [friendMessage, setFriendMessage] = useState('')
  const dialogRef = useRef<HTMLDivElement>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)

  const doSearch = async () => {
    if (!query.trim()) return
    setSearching(true)
    setSearched(false)
    try {
      const res = await contactClient.searchUsers({
        query: query.trim(),
        accountType: SearchAccountType.UNSPECIFIED
      })
      setResults(
        res.items.map((u) => ({
          userId: u.userId,
          nickname: u.nickname || '',
          avatarUrl: u.avatarUrl || '',
          accountType: u.accountType || 0
        }))
      )
      setSearched(true)
    } catch (err) {
      logger.error('AddContact', 'Search failed', err)
      toastRpcError(err, translate('search_failed'))
      setSearched(true)
    } finally {
      setSearching(false)
    }
  }

  const sendRequest = async (userId: number, isAgent: boolean, message = '') => {
    setSending((s) => new Set(s).add(userId))
    try {
      if (isAgent) {
        await contactClient.addContact({ targetUserId: userId })
        onToast(translate('added'))
      } else {
        const res = await contactClient.sendFriendRequest({ targetUserId: userId, message })
        const myId = useUserStore.getState().myProfile?.user_id || 0
        const item = {
          request_id: Number(res.requestId),
          from_user_id: myId,
          to_user_id: userId,
          message: message || null,
          status: 0,
          created_at: Date.now()
        }
        useContactStore.getState().addPendingRequest(item)
        window.api.db.pendingRequests.upsert(item)
        onToast(translate('friend_request_sent'))
      }
      setSent((s) => new Set(s).add(userId))
    } catch (err) {
      logger.error('AddContact', 'Send request failed', err)
      toastRpcError(err, translate('failed_to_send_friend_request'))
    } finally {
      setSending((s) => {
        const next = new Set(s)
        next.delete(userId)
        return next
      })
    }
  }

  const handleFriendConfirm = () => {
    if (friendPromptUserId === null) return
    sendRequest(friendPromptUserId, false, friendMessage.trim())
    setFriendPromptUserId(null)
    setFriendMessage('')
  }

  // Focus trap handler
  const handleTabTrap = useCallback((e: KeyboardEvent) => {
    if (e.key !== 'Tab' || !dialogRef.current) return
    const focusable = dialogRef.current.querySelectorAll<HTMLElement>(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
    )
    if (focusable.length === 0) return
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (e.shiftKey) {
      if (document.activeElement === first) {
        e.preventDefault()
        last.focus()
      }
    } else {
      if (document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
  }, [])

  // Focus management
  useEffect(() => {
    previousFocusRef.current = document.activeElement as HTMLElement
    dialogRef.current?.focus()

    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      handleTabTrap(e)
    }
    window.addEventListener('keydown', handler)
    return () => {
      window.removeEventListener('keydown', handler)
      previousFocusRef.current?.focus()
    }
  }, [onClose, handleTabTrap])

  return (
    <div
      className="fixed inset-0 z-modal flex items-center justify-center bg-black/50"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Add contact"
        tabIndex={-1}
        className="bg-[var(--popover)] rounded-2xl w-[380px] max-h-[480px] flex flex-col shadow-popover border border-[var(--popover-border)] outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-4 border-b flex items-center justify-between shrink-0">
          <span className="text-sm font-medium">{translate('add_contact')}</span>
          <button onClick={onClose} className="p-1 rounded-lg hover:bg-[var(--muted)]">
            <X size={16} />
          </button>
        </div>
        <div className="p-4">
          <div className="relative">
            <Search
              size={16}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted-foreground)]"
            />
            <input
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setSearched(false)
                setResults([])
              }}
              onKeyDown={(e) => e.key === 'Enter' && doSearch()}
              aria-label={translate('search_contact')}
              spellCheck={false}
              className="w-full bg-[var(--muted)] rounded-xl pl-9 pr-3 py-2.5 text-sm outline-none border border-transparent focus:border-[var(--primary)]"
              placeholder={translate('search_by_name')}
            />
          </div>
        </div>
        <div className="flex-1 overflow-y-auto px-4 pb-4">
          {searching && (
            <div className="text-xs text-[var(--muted-foreground)] text-center py-6 flex items-center justify-center gap-2">
              <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24" fill="none">
                <circle
                  className="opacity-25"
                  cx="12"
                  cy="12"
                  r="10"
                  stroke="currentColor"
                  strokeWidth="3"
                />
                <path
                  className="opacity-75"
                  fill="currentColor"
                  d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
                />
              </svg>{translate('searching')}</div>
          )}
          {!searching && !searched && results.length === 0 && (
            <div className="text-xs text-[var(--muted-foreground)] text-center py-6">{translate('enter_keyword_press_enter')}</div>
          )}
          {!searching && searched && results.length === 0 && (
            <div className="text-xs text-[var(--muted-foreground)] text-center py-6">{translate('no_matching_users_found')}</div>
          )}
          {results.map((u) => (
            <div
              key={u.userId}
              className="flex items-center gap-3 p-3 rounded-xl hover:bg-[var(--muted)] mb-1"
            >
              <Avatar
                userId={u.userId}
                nickname={u.nickname}
                avatarUrl={u.avatarUrl || null}
                size="md"
              />
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium">{u.nickname}</div>
              </div>
              {contacts.some((contact) => contact.user_id === u.userId) ? (
                <button
                  className="px-3 py-1.5 text-[var(--primary)] text-xs"
                  onClick={() => {
                    onClose()
                    void startChat(u.userId)
                  }}
                >
                  {translate('message')}
                </button>
              ) : sent.has(u.userId) ? (
                <span className="text-xs text-[var(--muted-foreground)]">{translate('sent')}</span>
              ) : sending.has(u.userId) ? (
                <button
                  disabled
                  className="px-3 py-1.5 bg-[var(--primary)] text-[var(--primary-foreground)] rounded-lg text-xs opacity-50 flex items-center gap-1"
                >
                  <svg className="animate-spin h-3 w-3" viewBox="0 0 24 24" fill="none">
                    <circle
                      className="opacity-25"
                      cx="12"
                      cy="12"
                      r="10"
                      stroke="currentColor"
                      strokeWidth="3"
                    />
                    <path
                      className="opacity-75"
                      fill="currentColor"
                      d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
                    />
                  </svg>{translate('sending')}</button>
              ) : (
                <button
                  onClick={() => {
                    if (u.accountType === AccountType.AGENT) {
                      sendRequest(u.userId, true)
                    } else {
                      setFriendPromptUserId(u.userId)
                      setFriendMessage('')
                    }
                  }}
                  className="px-3 py-1.5 bg-[var(--primary)] text-[var(--primary-foreground)] rounded-lg text-xs hover:opacity-90"
                >
                  {u.accountType === AccountType.AGENT ? translate('add') : translate('add_friend_2')}
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      {friendPromptUserId !== null && (
        <div
          className="fixed inset-0 z-modal flex items-center justify-center bg-black/50"
          onClick={() => setFriendPromptUserId(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Friend request message"
            className="bg-[var(--popover)] rounded-xl shadow-popover border border-[var(--popover-border)] w-[340px] p-5 animate-in fade-in zoom-in-95 duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="text-sm font-medium mb-3">{translate('add_friend')}</p>
            <textarea
              autoFocus
              value={friendMessage}
              onChange={(e) => setFriendMessage(e.target.value.slice(0, 200))}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  handleFriendConfirm()
                }
              }}
              placeholder={translate('enter_a_reason_optional')}
              maxLength={200}
              rows={3}
              className="w-full bg-[var(--muted)] rounded-lg px-3 py-2 text-sm outline-none border border-transparent focus:border-[var(--primary)] resize-none"
            />
            <div className="text-xs text-[var(--muted-foreground)] text-right mt-1 mb-3">
              {friendMessage.length}/200
            </div>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setFriendPromptUserId(null)}
                className="px-4 py-1.5 text-sm rounded-lg border border-[var(--border)] text-[var(--muted-foreground)] hover:bg-[var(--muted)] transition-colors"
              >{translate('cancel')}</button>
              <button
                onClick={handleFriendConfirm}
                className="px-4 py-1.5 text-sm rounded-lg bg-[var(--primary)] text-[var(--primary-foreground)] hover:opacity-90 transition-colors"
              >{translate('send')}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
