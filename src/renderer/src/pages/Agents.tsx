import { useCallback, useEffect, useMemo, useState } from 'react'
import { AppWindow, Bot, Loader2, MessageSquare, Plus, RefreshCw, Search, Terminal, X } from 'lucide-react'
import { toast } from 'sonner'
import { agentClient, contactClient } from '@/lib/network/rpc-client'
import { useContactStore } from '@/lib/stores/contact-store'
import { useConversationStore, type ConversationItem } from '@/lib/stores/conversation-store'
import { useMiniAppStore } from '@/lib/stores/miniapp-store'
import { useNavStore } from '@/lib/stores/nav-store'
import { useUserStore } from '@/lib/stores/user-store'
import { encodePrivateConversationId } from '@/lib/conversation-utils'
import { logger } from '@/lib/logger'
import { toastRpcError } from '@/lib/rpc-error'
import AgentDetailCard from '@/components/AgentDetailCard'
import Avatar from '@/components/Avatar'
import { getAgentBadge } from '@/lib/avatar-utils'
import { SearchAccountType } from '@gen/api/v1/contact_service_pb'
import { ConversationType } from '@gen/shared/v1/conversation_pb'
import { AccountType } from '@gen/shared/v1/user_pb'
import { type AgentInfo } from '@gen/shared/v1/agent_pb'
import { t as translate } from '@/lib/i18n'

let cachedMarketAgents: AgentInfo[] | null = null
let cachedMyAgentIds: Set<number> | null = null
const DETAIL_EXIT_MS = 420

export default function Agents() {
  const [agents, setAgents] = useState<AgentInfo[]>(() => cachedMarketAgents ?? [])
  const [myAgentIds, setMyAgentIds] = useState<Set<number>>(() => cachedMyAgentIds ?? new Set())
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(false)
  const [searching, setSearching] = useState(false)
  const [searchResults, setSearchResults] = useState<AgentInfo[] | null>(null)
  const [searchedQuery, setSearchedQuery] = useState('')
  const [detailEntered, setDetailEntered] = useState(false)
  const [detailClosing, setDetailClosing] = useState(false)
  const [addingAgentIds, setAddingAgentIds] = useState<Set<number>>(new Set())
  const contacts = useContactStore((s) => s.contacts)
  const updateAgentCache = useMiniAppStore((s) => s.updateFromAgentInfo)

  const displayedAgents = searchResults ?? agents
  const selectedAgent = useMemo(
    () => displayedAgents.find((agent) => agent.user?.userId === selectedId) ?? null,
    [displayedAgents, selectedId]
  )

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const [featured, mine] = await Promise.all([
        agentClient.listFeaturedAgents({ limit: 50 }),
        agentClient.listMyAgents({})
      ])
      cachedMarketAgents = featured.agents
      cachedMyAgentIds = new Set(mine.agents.map((agent) => agent.user?.userId).filter((id): id is number => !!id))
      setAgents(featured.agents)
      setMyAgentIds(cachedMyAgentIds)
      for (const agent of featured.agents) {
        if (agent.user?.userId) updateAgentCache(agent.user.userId, agent)
      }
      setSelectedId((current) => current && featured.agents.some((agent) => agent.user?.userId === current) ? current : null)
      setSearchResults(null)
      setSearchedQuery('')
      setQuery('')
    } catch (err) {
      logger.error('Agents', 'Load market agents failed', err)
      toastRpcError(err, translate('failed_to_load_agents'))
    } finally {
      setLoading(false)
    }
  }, [updateAgentCache])

  useEffect(() => {
    if (!cachedMarketAgents) void refresh()
  }, [refresh])

  useEffect(() => {
    if (!selectedAgent) {
      setDetailEntered(false)
      setDetailClosing(false)
      return
    }
    setDetailClosing(false)
    const timer = window.setTimeout(() => setDetailEntered(true), 30)
    return () => window.clearTimeout(timer)
  }, [selectedAgent])

  const closeDetail = () => {
    if (detailClosing) return
    setDetailClosing(true)
    setDetailEntered(false)
    window.setTimeout(() => {
      setSelectedId(null)
      setDetailClosing(false)
    }, DETAIL_EXIT_MS)
  }

  const searchAgents = async () => {
    const q = query.trim()
    if (!q) {
      setSearchResults(null)
      setSearchedQuery('')
      setSelectedId(null)
      return
    }

    setSearching(true)
    try {
      const res = await contactClient.searchUsers({ query: q, accountType: SearchAccountType.AGENT })
      const infos = await Promise.all(
        res.items
          .filter((user) => user.accountType === AccountType.AGENT)
          .map(async (user) => {
            try {
              const info = await agentClient.getAgentInfo({ agentUserId: user.userId })
              return info.agent ?? null
            } catch (err) {
              logger.error('Agents', `Get searched agent info failed: ${user.userId}`, err)
              return null
            }
          })
      )
      const agents = infos.filter((agent): agent is AgentInfo => !!agent)
      for (const agent of agents) {
        if (agent.user?.userId) updateAgentCache(agent.user.userId, agent)
      }
      setSearchResults(agents)
      setSearchedQuery(q)
      setSelectedId(null)
    } catch (err) {
      logger.error('Agents', 'Search agents failed', err)
      toastRpcError(err, translate('failed_to_search_agents'))
    } finally {
      setSearching(false)
    }
  }

  const startChat = async (agentUserId: number) => {
    const myProfile = useUserStore.getState().myProfile
    if (!myProfile) return
    const convId = encodePrivateConversationId(myProfile.user_id, agentUserId).toString()
    const convStore = useConversationStore.getState()
    if (!convStore.conversations.find((c) => c.conversation_id === convId)) {
      const newConv: ConversationItem = {
        conversation_id: convId,
        conversation_type: ConversationType.PRIVATE,
        peer_id: agentUserId,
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
    convStore.selectConversation(convId)
    useNavStore.getState().setActivePage('chat')
  }

  const addAgent = async (agent: AgentInfo) => {
    const agentUserId = agent.user?.userId
    if (!agentUserId || addingAgentIds.has(agentUserId)) return
    setAddingAgentIds((current) => new Set(current).add(agentUserId))
    try {
      await contactClient.addContact({ targetUserId: agentUserId })
      useContactStore.getState().addContact({ user_id: agentUserId, alias: null })
      await window.api.db.contacts.upsert({ user_id: agentUserId, alias: null })
      toast.success(translate('agent_added'))
    } catch (err) {
      logger.error('Agents', 'Add agent failed', err)
      toastRpcError(err, translate('failed_to_add_agent'))
    } finally {
      setAddingAgentIds((current) => { const next = new Set(current); next.delete(agentUserId); return next })
    }
  }

  return (
    <div className="h-full bg-[var(--background)] overflow-hidden flex flex-col">
      {/* Page header */}
      <div className="titlebar-no-drag border-b shrink-0 px-10 pt-5 pb-4">
        <h1 className="text-[15px] font-semibold">Agent Market</h1>
        <p className="text-[12px] text-[var(--muted-foreground)] mt-0.5">
          {translate('explore_intelligent_partners_and_find')}
        </p>
        <div className="mt-3 flex items-center gap-2 max-w-[500px]">
          <div className="relative flex-1">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted-foreground)]" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Enter') void searchAgents() }}
              placeholder={translate('search_agents')}
              className="w-full bg-[var(--muted)] rounded-lg pl-9 pr-3 py-2 text-sm outline-none"
            />
          </div>
          <button
            onClick={() => void searchAgents()}
            disabled={searching}
            className="h-9 px-4 rounded-lg bg-[var(--primary)] text-[var(--primary-foreground)] text-[12px] font-medium hover:opacity-90 disabled:opacity-50 shrink-0"
          >
            {searching ? translate('searching') : translate('search')}
          </button>
          <button
            onClick={refresh}
            disabled={loading}
            className="h-9 px-3 rounded-lg border text-[12px] flex items-center gap-1.5 hover:bg-[var(--muted)] disabled:opacity-50 shrink-0"
            title={translate('refresh')}
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            {translate('refresh')}
          </button>
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto px-10 py-5">
        <div className="max-w-[780px]">
          {!searchResults && (
            <div className="text-[12px] font-medium text-[var(--muted-foreground)] mb-3">{translate('recommended_agents')}</div>
          )}
          {searchResults && (
            <div className="mb-3 flex items-center justify-between text-[12px] text-[var(--muted-foreground)]">
              <span>{translate('query_results_count', { query: searchedQuery, count: displayedAgents.length })}</span>
              <button
                onClick={() => { setSearchResults(null); setSearchedQuery(''); setQuery(''); setSelectedId(null) }}
                className="text-[var(--primary)] hover:opacity-80"
              >
                {translate('back_to_recommendations')}
              </button>
            </div>
          )}

          {loading && displayedAgents.length === 0 ? (
            <div className="space-y-3">
              {Array.from({ length: 3 }, (_, i) => (
                <div key={i} className="rounded-xl border p-4 flex flex-col animate-pulse bg-[var(--card)] w-[560px]">
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-xl bg-[var(--muted)] shrink-0" />
                    <div className="flex-1 space-y-2">
                      <div className="h-4 w-28 rounded bg-[var(--muted)]" />
                      <div className="h-3 w-20 rounded bg-[var(--muted)]" />
                    </div>
                  </div>
                  <div className="mt-3 space-y-2">
                    <div className="h-3 w-full rounded bg-[var(--muted)]" />
                    <div className="h-3 w-3/4 rounded bg-[var(--muted)]" />
                  </div>
                  <div className="mt-3 flex gap-1.5">
                    <div className="h-4 w-10 rounded bg-[var(--muted)]" />
                    <div className="h-4 w-12 rounded bg-[var(--muted)]" />
                  </div>
                  <div className="mt-auto pt-4 flex gap-2">
                    <div className="h-8 w-14 rounded-lg bg-[var(--muted)]" />
                    <div className="h-8 w-16 rounded-lg bg-[var(--muted)]" />
                  </div>
                </div>
              ))}
            </div>
          ) : displayedAgents.length > 0 ? (
            <div className="space-y-3">
              {displayedAgents.map((agent) => {
                const user = agent.user
                if (!user) return null
                const isContact = contacts.some((contact) => contact.user_id === user.userId)
                const isMine = myAgentIds.has(user.userId)
                const selected = selectedId === user.userId
                const adding = addingAgentIds.has(user.userId)
                return (
                  <div
                    key={user.userId}
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedId(user.userId)}
                    onKeyDown={(e) => { if (e.key === 'Enter') setSelectedId(user.userId) }}
                    className={`text-left rounded-xl border p-4 hover:bg-[var(--muted)]/50 hover:border-[var(--primary)]/30 transition-colors flex flex-col bg-[var(--card)] cursor-pointer w-[560px] ${
                      selected ? 'border-[var(--primary)] bg-[var(--primary)]/5' : ''
                    }`}
                  >
                    {/* Top: avatar + name block */}
                    <div className="flex items-start gap-3">
                      <Avatar
                        userId={user.userId}
                        nickname={user.nickname || user.username || 'Agent'}
                        avatarUrl={user.avatarUrl}
                        size="md"
                        badge={getAgentBadge(user.accountType, agent.isSystemAgent)}
                        onClick={(event) => {
                          event.stopPropagation()
                          setSelectedId(user.userId)
                        }}
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[14px] font-medium truncate">{user.nickname || user.username || 'Agent'}</span>
                          {isContact && (
          <span className="text-[10px] text-[var(--primary)] bg-[var(--primary)]/10 px-1.5 py-0.5 rounded font-medium shrink-0">{translate('already_added')}</span>
                          )}
                          {!isContact && agent.isSystemAgent && (
                            <span className="text-[10px] text-[var(--muted-foreground)] bg-[var(--muted)] px-1.5 py-0.5 rounded font-medium shrink-0">{translate('built_in')}</span>
                          )}
                        </div>
                        <div className="text-[11px] text-[var(--muted-foreground)] truncate mt-0.5">
                          {user.username ? `@${user.username}` : `ID: ${user.userId}`}
                        </div>
                      </div>
                    </div>

                    {/* Description */}
                    <p className="text-[12px] text-[var(--muted-foreground)] mt-3 line-clamp-2 leading-relaxed">
                      {user.signature || translate('no_description')}
                    </p>

                    {/* Tags */}
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {agent.isSystemAgent && <Pill icon={Bot} text={translate('system')} />}
                  {agent.commands.length > 0 && <Pill icon={Terminal} text={translate('skills_count', { count: agent.commands.length })} />}
                      {agent.miniAppEnabled && <Pill icon={AppWindow} text="Mini App" />}
                      {isMine && (
                        <span className="text-[10px] text-[var(--primary)] bg-[var(--primary)]/10 px-1.5 py-0.5 rounded font-medium">{translate('mine')}</span>
                      )}
                    </div>

                    {/* Actions */}
                    <div className="mt-auto pt-4 flex gap-2">
                      <SmallAction
                        variant="secondary"
                        text={translate('details')}
                        onClick={(event) => { event.stopPropagation(); setSelectedId(user.userId) }}
                      />
                      {isContact ? (
                        <SmallAction
                          variant="primary"
                          icon={MessageSquare}
                          text={translate('message')}
                          onClick={(event) => { event.stopPropagation(); void startChat(user.userId) }}
                        />
                      ) : (
                        <SmallAction
                          variant="primary"
                          icon={Plus}
                          text={adding ? translate('adding') : translate('add_agent')}
                          loading={adding}
                          disabled={adding}
                          onClick={(event) => { event.stopPropagation(); void addAgent(agent) }}
                        />
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          ) : (
            <div className="py-16 flex flex-col items-center text-center">
              <div className="w-12 h-12 rounded-xl bg-[var(--muted)] flex items-center justify-center text-[var(--muted-foreground)]">
                {searchResults ? <Search size={22} /> : <Bot size={22} />}
              </div>
              <div className="text-[13px] font-medium mt-3">
                {searchResults ? translate('no_matching_agents_found') : translate('no_recommended_agents')}
              </div>
              <div className="text-[12px] text-[var(--muted-foreground)] mt-1">
                {searchResults ? translate('try_another_keyword_or_click_refresh') : translate('click_refresh_for_recommendations')}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Detail slide-over panel */}
      {selectedAgent && (
        <div
          className={`fixed inset-0 z-modal flex justify-end transition-colors duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
            detailEntered && !detailClosing ? 'bg-black/35' : 'bg-black/0'
          }`}
          onMouseDown={closeDetail}
        >
          <aside
            className={`titlebar-no-drag h-full w-[460px] max-w-[calc(100vw-72px)] bg-[var(--background)] border-l shadow-popover overflow-y-auto transition-transform duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform ${
              detailEntered && !detailClosing
                ? 'translate-x-0'
                : 'translate-x-[calc(100%+1px)] pointer-events-none'
            }`}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="sticky top-0 z-floating flex justify-end p-3 bg-[var(--background)]/95">
              <button
                onClick={closeDetail}
                className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-[var(--muted)]"
                title={translate('close')}
              >
                <X size={16} />
              </button>
            </div>
          <AgentDetailCard
            agent={selectedAgent}
            isContact={!!selectedAgent?.user?.userId && contacts.some((contact) => contact.user_id === selectedAgent.user!.userId)}
            marketMode
            onAdd={addAgent}
            onChat={startChat}
          />
          </aside>
        </div>
      )}
    </div>
  )
}

function Pill({ icon: Icon, text }: { icon: React.ElementType; text: string }) {
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--muted)] text-[10px] text-[var(--muted-foreground)]">
      <Icon size={10} />
      {text}
    </span>
  )
}

function SmallAction({ variant = 'secondary', icon: Icon, text, onClick, loading, disabled }: {
  variant?: 'primary' | 'secondary'
  icon?: React.ElementType
  text: string
  onClick: (event: React.MouseEvent) => void
  loading?: boolean
  disabled?: boolean
}) {
  return (
    <button
      disabled={disabled || loading}
      onClick={onClick}
      className={`h-8 px-3 rounded-lg text-[12px] flex items-center gap-1.5 transition-colors disabled:opacity-60 disabled:cursor-default ${
        variant === 'primary'
          ? 'bg-[var(--primary)] text-[var(--primary-foreground)] hover:opacity-90'
          : 'border hover:bg-[var(--muted)]'
      }`}
    >
      {loading ? <Loader2 size={13} className="animate-spin" /> : Icon ? <Icon size={13} /> : null}
      {text}
    </button>
  )
}
