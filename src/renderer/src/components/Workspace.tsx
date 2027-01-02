import { workspaceSignal } from '@/lib/network/workspace-session'
import { FollowUps, AddFollow } from './FollowUps'
import { ChatTools, SourceActions } from './ChatTools'
import { useEffect, useRef, useState } from 'react'
import { Layers, X } from 'lucide-react'
import { useI18n } from '@/lib/i18n'
import { workspaceClient, messageClient, taskClient } from '@/lib/network/rpc-client'
import { useConversationStore } from '@/lib/stores/conversation-store'
import { envelopeToMessageItem } from '@/lib/message-envelope'
import { useMessageStore, type MessageItem } from '@/lib/stores/message-store'
import { MessageType } from '@gen/shared/v1/message_pb'
import type {
  FindSourcesResponse,
  ListRevisionsResponse,
  ScopedMemory
} from '@gen/api/v1/workspace_service_pb'

const field = 'min-w-0 rounded-lg border bg-transparent px-3 py-2'
const action = 'rounded-lg px-3 py-2 hover:bg-[var(--muted)] border disabled:opacity-50'
type Page = 'find' | 'unread' | 'follow' | 'drafts' | 'memory'
export default function Workspace({
  chat,
  locate
}: {
  chat: string
  locate: (m: MessageItem) => void
}) {
  const { locale } = useI18n()
  const t = (en: string, zh: string) => (locale === 'en' ? en : zh)
  const title = t('Workspace', '工作区')
  const [page, setPage] = useState<Page | null>(null)
  useEffect(() => {
    if (!page) return
    const account = workspaceSignal()
    const close = () => setPage(null)
    account.addEventListener('abort', close, { once: true })
    return () => account.removeEventListener('abort', close)
  }, [page])
  return (
    <>
      <button
        title={title}
        aria-label={title}
        className={
          chat
            ? 'p-2 rounded-lg hover:bg-[var(--muted)]'
            : 'mt-5 inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-sm hover:bg-[var(--muted)]'
        }
        onClick={() => setPage('find')}
      >
        <Layers size={16} />
        {!chat && t('Search and unread excerpts', '跨会话检索与未读摘要')}
      </button>
      {page && (
        <div
          className="fixed inset-0 z-50 bg-black/30 flex items-center justify-center"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setPage(null)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setPage(null)
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-label={title}
            className="bg-[var(--background)] text-[var(--foreground)] text-sm w-[min(620px,90vw)] max-h-[78vh] overflow-auto rounded-2xl shadow-xl p-5 space-y-4"
          >
            <header className="flex items-center justify-between">
              <strong>{title}</strong>
              <button aria-label={t('Close', '关闭')} onClick={() => setPage(null)}>
                <X size={18} />
              </button>
            </header>
            <nav className="flex gap-1">
              {(['find', 'unread', 'follow', 'drafts', 'memory'] as const)
                .slice(0, chat ? 5 : 3)
                .map((key, i) => (
                  <button
                    key={key}
                    aria-pressed={page === key}
                    className="rounded-lg px-3 py-2 aria-pressed:bg-[var(--primary)] aria-pressed:text-white"
                    onClick={() => setPage(key)}
                  >
                    {
                      [
                        t('Search', '跨会话检索'),
                        t('Unread', '未读摘要'),
                        t('Follow-ups', '个人跟进'),
                        t('Drafts', '成果版本'),
                        t('Memory', '记忆')
                      ][i]
                    }
                  </button>
                ))}
            </nav>
            <Panel
              key={page}
              page={page}
              t={t}
              chat={chat}
              locate={(m) => {
                setPage(null)
                locate(m)
              }}
            />
          </section>
        </div>
      )}
    </>
  )
}

function Panel({
  page,
  t,
  chat,
  locate
}: {
  page: Page
  t: (en: string, zh: string) => string
  chat: string
  locate: (m: MessageItem) => void
}) {
  const visibility = useMessageStore((s) => (page === 'memory' ? 0 : s.visibilityRevision))
  const [query, setQuery] = useState('')
  const [sender, setSender] = useState('')
  const [thread, setThread] = useState('')
  const [reminders, setReminders] = useState(false)
  const [tools, setTools] = useState(false)
  const [organize, setOrganize] = useState(false)
  const [local, setLocal] = useState(false)
  const [view, setView] = useState('')
  const [from, setFrom] = useState('')
  const [until, setUntil] = useState('')
  const [before, setBefore] = useState(0n)
  const [files, setFiles] = useState(false)
  const [agent, setAgent] = useState('')
  const [note, setNote] = useState('')
  const [saved, setSaved] = useState<ScopedMemory[]>([])
  const [hits, setHits] = useState<FindSourcesResponse>()
  const [revisions, setRevisions] = useState<ListRevisionsResponse>()
  const [tasks, setTasks] = useState<bigint[]>([])
  const [task, setTask] = useState(0n)
  const [failed, setFailed] = useState(false)
  const [revision, setRevision] = useState(0)
  const [conflict, setConflict] = useState(false)
  const [busy, setBusy] = useState(false)
  const current = useRef<AbortController | null>(null)
  const [edit, setEdit] = useState<ScopedMemory>()
  const conversations = useConversationStore((s) => s.conversations)
  useEffect(() => {
    const c = new AbortController()
    current.current = c
    const opts = { signal: c.signal, timeoutMs: 8000 }
    let timer: ReturnType<typeof setTimeout>
    setHits(undefined)
    setRevisions(undefined)
    async function load() {
      try {
        if (page === 'memory') {
          const list = await workspaceClient.listMemories({}, opts)
          if (!c.signal.aborted) {
            setSaved(list.memories)
            if (edit && !list.memories.some((row) => row.version === edit.version)) {
              setNote('')
              setEdit(undefined)
              setAgent('')
              setConflict(true)
            }
          }
        } else if (page === 'drafts') {
          const list = await taskClient.listTasks({ conversationId: BigInt(chat) }, opts)
          const ids = list.tasks.map((row) => row.taskId)
          if (c.signal.aborted) return
          setTasks(ids)
          const id = task || ids[0]
          const drafts =
            id && ids.includes(id)
              ? await workspaceClient.listRevisions({ taskId: id }, opts)
              : undefined
          if (!c.signal.aborted) setRevisions(drafts)
        } else {
          const result = await workspaceClient.findSources(
            {
              query,
              senderId: Number(sender),
              filesOnly: files,
              threadRootId: BigInt(thread || '0'),
              conversationId: thread || local ? BigInt(chat) : 0n,
              view,
              fromAt: BigInt(from ? new Date(from).getTime() : 0),
              untilAt: BigInt(until ? new Date(until).getTime() : 0),
              beforeId: before,
              unreadOnly: page === 'unread'
            },
            opts
          )
          if (!c.signal.aborted) setHits(result)
        }
        if (!c.signal.aborted) {
          setFailed(false)
          timer = setTimeout(load, 4000)
        }
      } catch {
        if (!c.signal.aborted) {
          setHits(undefined)
          setSaved([])
          setRevisions(undefined)
          setFailed(true)
        }
      }
    }
    if (page !== 'follow') timer = setTimeout(load, 220)
    return () => {
      c.abort()
      clearTimeout(timer)
    }
  }, [
    chat,
    page,
    query,
    sender,
    thread,
    local,
    view,
    from,
    until,
    before,
    files,
    task,
    revision,
    visibility,
    edit
  ])
  async function open(row: { conversationId: bigint; messageId: bigint; threadRootId?: bigint }) {
    const c = current.current
    try {
      const { message } = await messageClient.getMessage(
        { conversationId: row.conversationId, messageId: row.messageId },
        { signal: c?.signal }
      )
      if (
        !message?.body ||
        message.body.type === MessageType.RECALLED ||
        message.conversationId !== row.conversationId ||
        message.messageId !== row.messageId ||
        (!!row.threadRootId && (message.threadRootId || message.messageId) !== row.threadRootId) ||
        !conversations.some((x) => x.conversation_id === String(row.conversationId))
      )
        throw Error()
      if (c && !c.signal.aborted) locate(envelopeToMessageItem(message))
    } catch {
      if (c && !c.signal.aborted) {
        setHits(undefined)
        setRevisions(undefined)
        setFailed(true)
        if (page === 'follow') setRevision((v) => v + 1)
      }
    }
  }
  async function change(row?: ScopedMemory, clear = false) {
    const c = current.current
    if (!c || busy) return
    setBusy(true)
    try {
      const res = await workspaceClient.setMemory(
        {
          conversationId: row?.conversationId ?? BigInt(chat),
          agentId: row?.agentId ?? Number(agent),
          version: row?.version ?? 0n,
          text: clear ? '' : note.trim()
        },
        { signal: c.signal }
      )
      if (!res.applied) {
        if (!c.signal.aborted) {
          setConflict(true)
          setRevision((v) => v + 1)
        }
        return
      }
      if (!c.signal.aborted) {
        setConflict(false)
        setSaved([])
        setEdit(undefined)
        setAgent('')
        setNote('')
        setRevision((i) => i + 1)
      }
    } catch {
      if (!c.signal.aborted) setFailed(true)
    } finally {
      if (!c.signal.aborted) setBusy(false)
    }
  }
  return (
    <div className="space-y-3">
      {page === 'follow' && (
        <FollowUps key={chat + '/' + visibility + '/' + revision} chat={chat} open={open} t={t} />
      )}
      {failed && (
        <p role="alert">
          {t(
            'Access or version changed. Refresh before trying again.',
            '访问失败或版本已变化，请刷新后重试。'
          )}{' '}
          <button
            className={action}
            onClick={() => {
              setFailed(false)
              setRevision((v) => v + 1)
            }}
          >
            {t('Refresh', '刷新')}
          </button>
        </p>
      )}
      {page === 'find' && (
        <>
          {view === 'inbox' && (
            <details onToggle={(e) => setReminders(e.currentTarget.open)}>
              <summary className="cursor-pointer">{t('Personal reminders', '个人提醒')}</summary>
              {reminders && (
                <FollowUps
                  key={(local ? chat : '') + '/' + visibility}
                  initialView="inbox"
                  chat={local ? chat : ''}
                  t={t}
                  open={open}
                />
              )}
            </details>
          )}
          <div className="flex flex-wrap gap-2 items-center" onChange={() => setBefore(0n)}>
            <select
              className={field}
              value={view}
              aria-label={t('Filter', '筛选')}
              onChange={(e) => setView(e.target.value)}
            >
              {Object.entries({
                '': t('All messages', '全部消息'),
                inbox: t('Inbox', '通知中心'),
                mentions: t('Mentions', '提及我的'),
                threads: t('My threads', '我参与的话题'),
                saved: t('Saved', '收藏'),
                pin: t('Pinned for me', '个人置顶'),
                later: t('Later', '稍后处理'),
                media: t('Media', '媒体'),
                image: t('Images', '图片'),
                video: t('Video', '视频'),
                audio: t('Audio', '音频'),
                file: t('Documents', '文件')
              }).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
            {chat && (
              <label>
                <input
                  type="checkbox"
                  checked={local}
                  onChange={(e) => setLocal(e.target.checked)}
                />{' '}
                {t('This chat', '当前会话')}
              </label>
            )}
            <button
              className={action}
              aria-pressed={organize}
              onClick={() => setOrganize(!organize)}
            >
              {organize ? t('Finish selection', '结束多选') : t('Select & forward', '多选与转发')}
            </button>
            <button className={action} aria-expanded={tools} onClick={() => setTools(!tools)}>
              {t('Preferences & groups', '偏好与群管理')}
            </button>
            <label>
              {t('From', '起始')}{' '}
              <input
                className={field}
                type="datetime-local"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
            </label>
            <label>
              {t('Before', '截止（不含）')}{' '}
              <input
                className={field}
                type="datetime-local"
                value={until}
                onChange={(e) => setUntil(e.target.value)}
              />
            </label>
          </div>
          {tools && <ChatTools chat={chat} t={t} />}
          <div onChange={() => setBefore(0n)}>
            <input
              autoFocus
              className={field + ' w-full'}
              value={query}
              placeholder={t('Text or file name', '正文或文件名')}
              onChange={(e) => setQuery(e.target.value)}
              maxLength={128}
            />
            <div className="flex items-center gap-2">
              <input
                className={field + ' flex-1'}
                placeholder={t('Sender ID', '发送人 ID')}
                value={sender}
                onChange={(e) => setSender(e.target.value.replace(/\D/g, ''))}
              />
              {chat && (
                <input
                  className={field + ' flex-1'}
                  placeholder={t('Thread in this chat', '本会话话题 ID')}
                  value={thread}
                  onChange={(e) => setThread(e.target.value.replace(/\D/g, ''))}
                />
              )}
              <label>
                <input
                  type="checkbox"
                  checked={files}
                  onChange={(e) => setFiles(e.target.checked)}
                />{' '}
                {t('Files', '仅文件')}
              </label>
            </div>
          </div>
        </>
      )}
      {page === 'unread' && (
        <p>
          {t(
            'Unread excerpts. Select a citation to open its thread.',
            '按时间摘录未读消息，点击引用打开来源话题。'
          )}
        </p>
      )}
      {hits && (
        <>
          <p className="text-xs opacity-70">
            {t('Up to 100 messages in each of 12 recent chats', '最近 12 个会话，每个最多 100 条')}{' '}
            {hits.truncated && t('· Partial results', '· 结果已截断')}
          </p>
          {!hits.hits.length && <p>{t('No matches', '没有匹配项')}</p>}
          {organize ? (
            <SourceActions
              rows={hits.hits}
              view={view}
              t={t}
              refresh={() => setRevision((v) => v + 1)}
            />
          ) : (
            hits.hits.map((h) => (
              <div
                className="flex gap-2 items-center"
                key={String(h.conversationId) + '/' + h.messageId}
              >
                <button
                  className="block w-full rounded-lg border px-3 py-2 text-left hover:bg-[var(--muted)] break-words"
                  onClick={() => void open(h)}
                >
                  <span className="block text-xs opacity-70">
                    #{h.senderId} · {String(h.conversationId)} / {String(h.messageId)} ·{' '}
                    {new Date(Number(h.createdAt)).toLocaleString()}
                  </span>
                  <bdi>{h.excerpt}</bdi>
                </button>
                <AddFollow t={t} source={h} />
              </div>
            ))
          )}
          {!!before && (
            <button className={action} onClick={() => setBefore(0n)}>
              {t('Newest', '最新')}
            </button>
          )}
          {!!hits.nextBeforeId && (
            <button className={action} onClick={() => setBefore(hits.nextBeforeId)}>
              {t('Older messages', '更早消息')}
            </button>
          )}
        </>
      )}
      {page === 'drafts' && (
        <>
          {!tasks.length ? (
            <p>{t('No tasks in this conversation', '当前会话没有任务')}</p>
          ) : (
            <select
              className={field}
              value={String(task || tasks[0])}
              onChange={(e) => setTask(BigInt(e.target.value))}
            >
              {tasks.map((id) => (
                <option key={String(id)} value={String(id)}>
                  #{String(id)}
                </option>
              ))}
            </select>
          )}
          {revisions && (
            <>
              <button className={action} onClick={() => void open(revisions)}>
                {t('Source', '来源')} #{String(revisions.messageId)}
              </button>
              <p>
                {t('Visible to you and the authorized agent', '仅自己和当前获授权的 Agent 可见')} #
                {revisions.agentId}
              </p>
              {revisions.revisions.map((d, index) => (
                <article
                  key={String(d.version)}
                  className="rounded-lg border p-3 whitespace-pre-wrap break-words"
                >
                  <strong>
                    R{d.run} · v{String(d.version)}
                  </strong>
                  <p>{d.content}</p>
                  {d.removed && <del className="text-red-500">{d.removed}</del>}{' '}
                  {index > 0 && d.added && <ins className="text-emerald-600">{d.added}</ins>}
                </article>
              ))}
            </>
          )}
        </>
      )}
      {page === 'memory' && (
        <>
          <p>
            {t(
              'Saving explicitly shares this preference with the specified agent for authorized tasks in this chat only.',
              '保存即授权指定 Agent 在此会话的有效任务中读取该偏好。'
            )}{' '}
            #{String(edit?.conversationId ?? chat)}
          </p>
          {conflict && (
            <p role="alert">
              {t(
                'Saved preferences changed. Check the latest version before editing.',
                '偏好已变化，请核对最新版本后编辑。'
              )}
            </p>
          )}
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              void change(edit)
            }}
          >
            <input
              required
              className={field}
              placeholder="Agent ID"
              disabled={!!edit}
              value={agent}
              onChange={(e) => setAgent(e.target.value.replace(/\D/g, ''))}
            />
            <input
              className={field}
              value={note}
              maxLength={512}
              placeholder={t('Preference', '偏好内容')}
              onChange={(e) => setNote(e.target.value)}
            />
            {edit && (
              <button
                type="button"
                className={action}
                disabled={busy}
                onClick={() => {
                  setNote('')
                  setEdit(undefined)
                  setAgent('')
                }}
              >
                {t('Cancel edit', '取消编辑')}
              </button>
            )}
            <button className={action} disabled={busy || !note.trim() || !Number(agent)}>
              {t('Save and authorize', '保存并授权')}
            </button>
          </form>
          {saved.map((m) => (
            <div className="border-t pt-2 break-words" key={String(m.version)}>
              <div>
                #{String(m.conversationId)} · Agent #{m.agentId} · v{String(m.version)}
              </div>
              <p>{m.text}</p>
              <button
                className={action}
                disabled={busy}
                onClick={() => {
                  setConflict(false)
                  setAgent(String(m.agentId))
                  setNote(m.text)
                  setEdit(m)
                }}
              >
                {t('Edit', '编辑')}
              </button>
              <button className={action} disabled={busy} onClick={() => void change(m, true)}>
                {t('Forget', '清除')}
              </button>
            </div>
          ))}
        </>
      )}
    </div>
  )
}
