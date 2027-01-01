import { useEffect, useRef, useState } from 'react'
import { ListChecks, ChevronDown } from 'lucide-react'
import { useI18n } from '@/lib/i18n'
import { messageClient, safetyClient, taskClient } from '@/lib/network/rpc-client'
import { envelopeToMessageItem } from '@/lib/message-envelope'
import type { MessageItem } from '@/lib/stores/message-store'
import type { AgentGrant } from '@gen/api/v1/safety_service_pb'
import { TaskAction, TaskState, type TaskSnapshot } from '@gen/api/v1/task_service_pb'
import { MessageType } from '@gen/shared/v1/message_pb'

const states: Record<number, [string, string]> = {
  [TaskState.QUEUED]: ['Queued', '排队中'],
  [TaskState.RUNNING]: ['Drafting', '生成草稿中'],
  [TaskState.PENDING]: ['Review on Android', '等待手机审批'],
  [TaskState.APPROVED]: ['Approved · delivering', '已批准，正在交付'],
  [TaskState.SUCCEEDED]: ['Delivered', '已交付'],
  [TaskState.REJECTED]: ['Rejected', '已拒绝'],
  [TaskState.EXPIRED]: ['Expired', '已过期'],
  [TaskState.CANCELLED]: ['Cancelled', '已停止'],
  [TaskState.FAILED]: ['Failed', '执行失败'],
  [TaskState.REVOKED]: ['Access revoked', '授权失效']
}
const button = 'rounded-md bg-[var(--muted)] px-2 py-1 hover:opacity-75 disabled:opacity-40'

export default function TaskPanel({
  conversation,
  owner,
  open
}: {
  conversation: string
  owner: number
  open: (m: MessageItem) => void
}) {
  const { locale } = useI18n()
  const tr = (en: string, zh: string) => (locale === 'en' ? en : zh)
  const [tasks, setTasks] = useState<TaskSnapshot[]>([])
  const [grants, setGrants] = useState<AgentGrant[]>([])
  const [expanded, setExpanded] = useState(false)
  const [error, setError] = useState(false)
  const [offline, setOffline] = useState(false)
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  const alive = useRef(false)
  useEffect(() => {
    alive.current = true
    const refresh = () => setRevision((n) => n + 1)
    window.addEventListener('kerynex:grants-changed', refresh)
    let ignore = false
    let refreshGrantsAt = 0
    let sources: AgentGrant[] = []
    const controller = new AbortController()
    const options = { signal: controller.signal, timeoutMs: 15000 }
    let timer: ReturnType<typeof setTimeout>
    async function load() {
      if (!owner || !/^\d+$/.test(conversation)) return
      try {
        const conversationId = BigInt(conversation)
        const list: TaskSnapshot[] = []
        let beforeId = 0n
        do {
          const page = await taskClient.listTasks({ conversationId, beforeId }, options)
          if (ignore) return
          list.push(
            ...page.tasks.filter((t) => t.ownerId === owner && t.conversationId === conversationId)
          )
          if (page.nextBeforeId < 0n || (beforeId && page.nextBeforeId >= beforeId)) throw Error()
          beforeId = page.nextBeforeId
        } while (beforeId)
        setTasks(list)
        // Active tasks refresh frequently. Fetch account-wide grants less often.
        if (Date.now() >= refreshGrantsAt) {
          beforeId = 0n
          sources = []
          for (;;) {
            const page = await safetyClient.listAgentGrants({ beforeId }, options)
            if (ignore) return
            sources.push(
              ...page.grants.filter(
                (g) => g.ownerId === owner && g.conversationId === conversationId
              )
            )
            if (page.grants.length < 50) break
            const next = page.grants[49].grantId
            if (next <= 0n || (beforeId && next >= beforeId)) throw Error()
            beforeId = next
          }
          refreshGrantsAt = Date.now() + 12000
        }
        const started = new Set(list.map((t) => t.taskId))
        setGrants(sources.filter((g) => !started.has(g.grantId)))
        setOffline(false)
        if (!ignore)
          timer = setTimeout(load, list.some((t) => t.state <= TaskState.APPROVED) ? 2500 : 12000)
      } catch {
        if (!ignore) {
          setOffline(true)
          timer = setTimeout(load, 10000)
        }
      }
    }
    void load()
    return () => {
      alive.current = false
      ignore = true
      controller.abort()
      window.removeEventListener('kerynex:grants-changed', refresh)
      clearTimeout(timer)
    }
  }, [conversation, owner, revision])

  async function perform(fn: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError(false)
    try {
      await fn()
    } catch {
      setError(true)
    } finally {
      setBusy(false)
      setRevision((n) => n + 1)
    }
  }
  const source = (row: AgentGrant | TaskSnapshot) =>
    perform(async () => {
      const { message } = await messageClient.getMessage({
        conversationId: row.conversationId,
        messageId: row.messageId
      })
      if (
        !message?.body ||
        message.body.type === MessageType.RECALLED ||
        message.conversationId !== row.conversationId ||
        message.messageId !== row.messageId ||
        message.senderId !== owner
      )
        throw Error()
      if (alive.current) open(envelopeToMessageItem(message))
    })
  const act = (t: TaskSnapshot, action: TaskAction) =>
    perform(async () => {
      const res = await taskClient.updateTask({
        taskId: t.taskId,
        run: t.run,
        version: t.version,
        action
      })
      if (!res.applied) throw Error()
    })
  if (!tasks.length && !grants.length) return null
  const current = tasks.find((t) => t.state <= TaskState.APPROVED) ?? tasks[0]
  const label = (t: TaskSnapshot) =>
    tr(...(states[t.state] ?? (['Unknown', '未知'] as [string, string])))
  return (
    <section className="border-b text-xs shrink-0">
      <button
        onClick={() => setExpanded(!expanded)}
        aria-expanded={expanded}
        className="px-5 py-2 flex gap-2 items-center w-full hover:bg-[var(--muted)]"
      >
        <ListChecks size={16} />
        {tr('Agent tasks', 'Agent 任务')}
        <span aria-live="polite">
          {offline
            ? tr('Offline · last known state', '离线，显示上次状态')
            : current
              ? label(current)
              : tr('Start from shared messages', '从已授权消息发起')}
        </span>
        <ChevronDown size={14} className="ml-auto" />
      </button>
      {expanded && (
        <div className="max-h-[32vh] overflow-auto space-y-2 px-5 pb-3">
          {error && (
            <p role="alert">
              {tr(
                'Unavailable or changed. Check the latest state.',
                '操作失败或状态已变化，请核对最新状态。'
              )}
            </p>
          )}
          {grants.map((g) => (
            <div key={String(g.grantId)} className="flex items-center gap-2">
              Agent #{g.agentId}
              <button className={button} disabled={busy} onClick={() => void source(g)}>
                {tr('Source', '来源')} #{String(g.messageId)}
              </button>
              <button
                className={button}
                disabled={busy || offline}
                onClick={() =>
                  void perform(async () => {
                    await taskClient.createTask({ grantId: g.grantId })
                  })
                }
              >
                {tr('Draft action item', '起草行动项')}
              </button>
            </div>
          ))}
          {tasks.map((t) => (
            <article key={String(t.taskId)} className="rounded-lg border p-3 space-y-2">
              <strong>
                #{String(t.taskId)} · {tr('Run', '轮次')} {t.run} · {label(t)}
              </strong>
              {t.proposal && (
                <>
                  <p>
                    {t.proposal.target} · {new Date(Number(t.expiresAt)).toLocaleString()}
                  </p>
                  <p className="whitespace-pre-wrap break-words" dir="auto">
                    {t.proposal.content}
                  </p>
                </>
              )}
              {t.failure && <p className="break-words">{t.failure}</p>}
              {t.resultId && (
                <p>
                  {tr('Receipt', '结果编号')} <code>{t.resultId}</code>
                </p>
              )}
              <div className="flex gap-2">
                <button className={button} disabled={busy} onClick={() => void source(t)}>
                  {tr('Open source thread', '查看来源话题')}
                </button>
                {t.state <= TaskState.APPROVED && (
                  <button
                    className={button}
                    disabled={busy || offline}
                    onClick={() => void act(t, TaskAction.CANCEL)}
                  >
                    {tr('Stop', '停止')}
                  </button>
                )}
                {t.state === TaskState.FAILED && (
                  <button
                    className={button}
                    disabled={busy || offline}
                    onClick={() => void act(t, TaskAction.RETRY)}
                  >
                    {tr('Retry', '重试')}
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  )
}
