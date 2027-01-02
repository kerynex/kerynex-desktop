import { useState, useEffect, useRef } from 'react'
import { workspaceClient, safetyClient, taskClient } from '@/lib/network/rpc-client'
import type { FollowUp, SourceHit, ListFollowUpsResponse } from '@gen/api/v1/workspace_service_pb'
import type { AgentGrant } from '@gen/api/v1/safety_service_pb'
import { TaskState, type TaskSnapshot } from '@gen/api/v1/task_service_pb'

import { workspaceSignal } from '@/lib/network/workspace-session'
import { states } from './task-states'

type T = (en: string, zh: string) => string
const btn = 'rounded-lg border px-3 py-1.5 hover:bg-[var(--muted)] disabled:opacity-50'
export function AddFollow({ source, t }: { source: SourceHit; t: T }) {
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  async function add() {
    setBusy(true)
    try {
      const r = await workspaceClient.changeFollowUp({
        conversationId: source.conversationId,
        messageId: source.messageId,
        action: 'create',
        requestId: crypto.randomUUID()
      })
      setStatus(
        r.conflict ? t('Already tracked', '跟进已存在') : t('Added to follow-ups', '已添加跟进')
      )
    } catch {
      setStatus(t('Unable to add', '添加失败'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <button disabled={busy} className={btn} onClick={() => void add()}>
      {status || t('Follow up', '添加跟进')}
    </button>
  )
}

export function FollowUps({
  chat,
  t,
  open,
  initialView = 'open'
}: {
  initialView?: 'open' | 'inbox'
  chat: string
  t: T
  open: (s: SourceHit) => void
}) {
  const [view, setView] = useState<string>(initialView)
  const [before, setBefore] = useState(0n)
  const [revision, refresh] = useState(0)
  const [page, setPage] = useState<ListFollowUpsResponse>()
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const times = useRef(new Map<string, string>())
  const control = useRef<AbortController | null>(null)
  const failure = t(
    'Access or version changed. Refresh and try again.',
    '访问失败或版本已变化，请刷新后重试。'
  )
  useEffect(() => {
    const c = new AbortController()
    control.current = c
    const account = workspaceSignal()
    const clear = () => {
      c.abort()
      clearTimeout(timer)
      times.current.clear()
      setPage(undefined)
      setNotice('')
      setBusy(false)
    }
    account.addEventListener('abort', clear, { once: true })
    setPage(undefined)
    setBusy(true)
    let timer: ReturnType<typeof setTimeout>
    let loading = false
    let unavailable = false
    function load(initial = false) {
      if (loading || c.signal.aborted) return
      loading = true
      clearTimeout(timer)
      workspaceClient
        .listFollowUps(
          { conversationId: BigInt(chat || '0'), view, beforeId: before },
          { signal: c.signal, timeoutMs: 8000 }
        )
        .then((r) => {
          if (!c.signal.aborted) {
            if (unavailable) setNotice('')
            unavailable = false
            setPage(r)
            timer = setTimeout(() => load(), 10000)
          }
        })
        .catch(() => {
          if (!c.signal.aborted) {
            unavailable = true
            setPage(undefined)
            setNotice(failure)
            timer = setTimeout(() => load(), 10000)
          }
        })
        .finally(() => {
          loading = false
          if (initial && !c.signal.aborted) setBusy(false)
        })
    }
    const resume = () => load()
    window.addEventListener('online', resume)
    window.addEventListener('focus', resume)
    load(true)
    return () => {
      account.removeEventListener('abort', clear)
      window.removeEventListener('online', resume)
      window.removeEventListener('focus', resume)
      c.abort()
      clearTimeout(timer)
    }
  }, [chat, view, before, revision, failure])
  async function change(row: FollowUp, action: string, dueAt = 0n, grantId = 0n) {
    const s = row.source,
      signal = control.current?.signal
    if (!s || !signal || signal.aborted || busy) return
    setBusy(true)
    setNotice('')
    try {
      const res = await workspaceClient.changeFollowUp(
        {
          action,
          conversationId: s.conversationId,
          messageId: s.messageId,
          version: row.version,
          dueAt,
          grantId,
          requestId: crypto.randomUUID()
        },
        { signal, timeoutMs: 8000 }
      )
      if (!signal.aborted) {
        if (res.conflict) setNotice(failure)
        else times.current.delete(String(row.id))
        if (action === 'delegate') window.dispatchEvent(new Event('kerynex:grants-changed'))
        refresh((v) => v + 1)
      }
    } catch {
      if (!signal.aborted) setNotice(failure)
    } finally {
      if (!signal.aborted) setBusy(false)
    }
  }
  return (
    <fieldset disabled={busy} className="space-y-3">
      <div className="flex gap-2 flex-wrap">
        {Object.entries({
          open: t('Pending', '待处理'),
          due: t('Due', '已到期'),
          inbox: t('Reminders', '站内提醒'),
          completed: t('Completed', '已完成')
        }).map(([k, label]) => (
          <button
            className={btn + ' aria-pressed:bg-[var(--muted)]'}
            key={k}
            aria-pressed={view === k}
            onClick={() => {
              setNotice('')
              setBefore(0n)
              setView(k)
            }}
          >
            {label}
          </button>
        ))}
        <button
          className={btn}
          onClick={() => {
            setNotice('')
            refresh((v) => v + 1)
          }}
        >
          {t('Refresh', '刷新')}
        </button>
      </div>
      {notice && <p role="alert">{notice}</p>}
      {page && !page.items.length && <p>{t('No follow-ups on this page', '本页没有跟进')}</p>}
      {page?.items.map((row) => (
        <FollowRow
          key={[row.id, row.version, row.publicationPending, row.publishedMessageId].join('/')}
          row={row}
          t={t}
          open={open}
          refresh={() => refresh((v) => v + 1)}
          change={change}
          times={times.current}
        />
      ))}
      {!!before && (
        <button className={btn} onClick={() => setBefore(0n)}>
          {t('Newest', '最新')}
        </button>
      )}
      {!!page?.nextBeforeId && (
        <button className={btn} onClick={() => setBefore(page.nextBeforeId)}>
          {t('Older', '更早')}
        </button>
      )}
    </fieldset>
  )
}
function FollowRow({
  row,
  t,
  open,
  times,
  refresh,
  change
}: {
  row: FollowUp
  t: T
  open: (s: SourceHit) => void
  refresh: () => void
  times: Map<string, string>
  change: (row: FollowUp, action: string, due?: bigint, grant?: bigint) => Promise<void>
}) {
  const [time, setTime] = useState(times.get(String(row.id)) ?? '')
  const [grants, setGrants] = useState<AgentGrant[]>()
  const [status, setStatus] = useState('')
  const [review, setReview] = useState<TaskSnapshot>()
  const [posting, setPosting] = useState(false)
  const [remove, setRemove] = useState(false)
  const s = row.source
  const [reviewRequest, setReviewRequest] = useState(0)
  const [unavailable, setUnavailable] = useState(false)
  // Task updates do not change the follow-up version. Recheck the open
  // preview with each fresh list response, including reconnects.
  useEffect(() => {
    if (!reviewRequest || !row.taskId || !row.source) return
    const controller = new AbortController()
    const signal = workspaceSignal(controller.signal)
    taskClient
      .getTask({ taskId: row.taskId }, { signal, timeoutMs: 8000 })
      .then(({ task }) => {
        if (signal.aborted) return
        if (
          !task ||
          task.taskId !== row.taskId ||
          task.conversationId !== row.source?.conversationId ||
          task.messageId !== row.source?.messageId
        )
          throw Error()
        setReview(task)
        setUnavailable(false)
      })
      .catch(() => {
        if (signal.aborted) return
        setReview(undefined)
        setUnavailable(true)
      })
    return () => controller.abort()
  }, [row, reviewRequest])
  if (!s) return null
  async function options() {
    setGrants(undefined)
    setStatus('')
    try {
      let beforeId = 0n
      const list: AgentGrant[] = []
      do {
        const page = await safetyClient.listAgentGrants({ beforeId })
        list.push(
          ...page.grants.filter(
            (g) =>
              g.conversationId === s?.conversationId &&
              g.messageId === s.messageId &&
              Number(g.expiresAt) > Date.now()
          )
        )
        const next = page.grants.length === 50 ? page.grants[49].grantId : 0n
        if (beforeId && next >= beforeId) throw Error()
        beforeId = next
      } while (beforeId)
      setGrants(list)
    } catch {
      setStatus(t('Access unavailable', '无法读取授权'))
    }
  }
  async function publish(task: TaskSnapshot) {
    if (!s || posting || row.publicationPending || row.publishedMessageId) return
    setPosting(true)
    try {
      const result = await workspaceClient.publishFollowUp({
        conversationId: s.conversationId,
        messageId: s.messageId,
        version: row.version,
        taskId: task.taskId,
        taskVersion: task.version,
        confirm: true
      })
      setStatus(
        result.messageId
          ? t('Reply #', '回复 #') + result.messageId
          : t('Check the thread before retrying.', '请回到话题核对发送结果。')
      )
      setReview(undefined)
    } catch {
      setReview(undefined)
      setStatus(
        t('Unable to confirm delivery. Check the source.', '无法确认发送结果，请核对来源。')
      )
    } finally {
      setPosting(false)
      refresh()
    }
  }
  function schedule() {
    const date = new Date(time)
    if (
      !time ||
      !(date.getTime() > Date.now()) ||
      date.getHours() !== Number(time.slice(11, 13)) ||
      date.getMinutes() !== Number(time.slice(14, 16))
    ) {
      setStatus(t('Choose a future local time', '请选择本地未来时间'))
      return
    }
    void change(row, 'reschedule', BigInt(date.getTime()))
  }
  return (
    <article className="rounded-xl border p-3 space-y-2">
      <button className="block break-words text-left" onClick={() => open(s)}>
        <span className="block text-xs opacity-70">
          #{String(s.conversationId)}/{String(s.messageId)} ·{' '}
          {row.dueAt ? new Date(Number(row.dueAt)).toLocaleString() : t('No reminder', '无提醒')}
        </span>
        <bdi>{s.excerpt}</bdi>
      </button>
      <div className="flex gap-2 flex-wrap">
        <button
          className={btn}
          onClick={() => void change(row, row.completed ? 'reopen' : 'complete')}
        >
          {row.completed ? t('Reopen', '重新打开') : t('Complete', '完成')}
        </button>
        {!row.completed && (
          <>
            <input
              type="datetime-local"
              className={btn}
              aria-label={t('Local time', '本地时间')}
              value={time}
              onChange={(e) => {
                times.set(String(row.id), e.target.value)
                setTime(e.target.value)
              }}
            />
            <button className={btn} disabled={!time} onClick={schedule}>
              {t('Set reminder', '设置提醒')}
            </button>
            {!!row.dueAt && (
              <button className={btn} onClick={() => void change(row, 'reschedule')}>
                {t('Cancel reminder', '取消提醒')}
              </button>
            )}
            {!row.taskId && (
              <button className={btn} onClick={() => void options()}>
                {t('Delegate', '委托 Agent')}
              </button>
            )}
          </>
        )}
        {!!row.taskId && (
          <button
            className={btn}
            onClick={() => {
              setStatus('')
              setReviewRequest((n) => n + 1)
            }}
          >
            {t('Task', '任务')} #{String(row.taskId)}
          </button>
        )}
        <button className={btn} onClick={() => setRemove((v) => !v)}>
          {t('Remove', '移除')}
        </button>
      </div>
      {!!row.publishedMessageId && (
        <p role="status">
          {t('Sent to thread #', '已回复话题 #')}
          {String(row.publishedMessageId)}
        </p>
      )}
      {row.publicationPending && (
        <p role="status">{t('Checking delivery automatically', '正在自动核对发送结果')}</p>
      )}
      {!row.publicationPending &&
        !row.publishedMessageId &&
        review?.state === TaskState.SUCCEEDED &&
        review.proposal &&
        !row.completed && (
          <div className="rounded-lg border p-3">
            <p>
              {t('Reply as yourself to everyone in', '以本人身份向会话全体成员回复')} #
              {String(s.conversationId)}/{String(s.messageId)}
            </p>
            <pre className="whitespace-pre-wrap break-words">
              <bdi>{review.proposal.content}</bdi>
            </pre>
            <button className={btn} disabled={posting} onClick={() => void publish(review)}>
              {t('Confirm and send to thread', '确认发送到原话题')}
            </button>
            <button
              className={btn}
              onClick={() => {
                setReviewRequest(0)
                setReview(undefined)
                setUnavailable(false)
              }}
            >
              {t('Cancel', '取消')}
            </button>
          </div>
        )}
      {remove && (
        <p>
          {t('Tasks and grants remain active.', '关联任务与授权仍有效。')}{' '}
          <button className={btn} onClick={() => void change(row, 'delete')}>
            {t('Confirm removal', '确认移除')}
          </button>
        </p>
      )}
      {grants && !grants.length && (
        <p>{t('Grant access to your message first.', '请先为自己的原消息授权。')}</p>
      )}
      {grants?.map((g) => (
        <div key={String(g.grantId)}>
          Agent #{g.agentId} · {new Date(Number(g.expiresAt)).toLocaleString()}{' '}
          {g.includeAttachment && t('With file', '含附件')} ·{' '}
          {t('Publishing requires separate approval.', '发布需另行审批。')}{' '}
          <button className={btn} onClick={() => void change(row, 'delegate', 0n, g.grantId)}>
            {t('Confirm delegation', '确认委托')}
          </button>
        </div>
      ))}
      {unavailable && <p role="status">{t('Task unavailable', '任务不可用')}</p>}
      {review && (
        <p role="status">
          {t(...(states[review.state] ?? (['Unknown', '未知'] as [string, string])))}
        </p>
      )}
      {status && <p role="status">{status}</p>}
    </article>
  )
}
