import { useEffect, useRef, useState } from 'react'
import type { MessageItem } from '@/lib/stores/message-store'
import { activityClient } from '@/lib/network/rpc-client'
import { getCurrentLocale } from '@shared/i18n/runtime'
import type { MessageReceipt, ReceiptReader } from '@gen/api/v1/activity_service_pb'
import type { NonSnUpdate, TypingEvent } from '@gen/shared/v1/updates_pb'

let sequence = 0n
function nextSequence() {
  const clock = BigInt(Date.now()) * 1000n
  sequence = clock > sequence ? clock : sequence + 1n
  return sequence
}

export function useActivity(
  chat: string | null | undefined,
  root: string,
  me: number | undefined,
  rows: MessageItem[],
  latest?: string | null
) {
  const [typing, setTyping] = useState('')
  const [snap, setSnap] = useState<{ key: string; values: Map<string, MessageReceipt> }>()
  const scope = me + ':' + chat + ':' + root
  const emit = useRef<(active: boolean) => void>(() => {})
  const ids = [
    ...new Set(
      rows
        .filter((m) => m.sender_id === me && m.conversation_id === chat && m.message_id !== '0')
        .map((m) => m.message_id)
    )
  ].join(',')
  const bound = useRef({ scope, ids, latest })
  bound.current = { scope, ids, latest }

  useEffect(() => {
    setTyping('')
    if (!chat || !me) return
    const conversationId = BigInt(chat),
      threadRootId = BigInt(root)
    const peers = new Map<number, TypingEvent>()
    let last = 0,
      confirmed = 0n,
      request = 0,
      disposed = false
    const focused = () => document.visibilityState !== 'hidden' && document.hasFocus()
    const send = (active: boolean) => {
      if (disposed || (active ? !focused() || Date.now() - last < 3000 : !last)) return
      last = active ? Date.now() : 0
      void activityClient
        .setTyping(
          { conversationId, threadRootId, active, sequence: nextSequence() },
          { timeoutMs: 2500 }
        )
        .catch(() => {})
    }
    emit.current = send
    function refresh() {
      const page = bound.current
      if (disposed || page.scope !== scope || !focused()) return
      const through = BigInt(page.latest || 0)
      if (!threadRootId && through > confirmed) {
        confirmed = through
        void activityClient
          .confirmActivity({ conversationId, readThrough: through }, { timeoutMs: 5000 })
          .catch(() => {
            if (confirmed === through) confirmed = 0n
          })
      }
      const version = ++request
      if (!page.ids) {
        setSnap(undefined)
        return
      }
      const pending = page.ids.split(',').map(BigInt)
      async function load() {
        const values = new Map<string, MessageReceipt>()
        while (pending.length) {
          if (disposed || version !== request || !focused()) return
          const data = await activityClient.getReceipts(
            { conversationId, messageIds: pending.splice(-50) },
            { timeoutMs: 5000 }
          )
          for (const row of data.receipts) values.set(String(row.messageId), row)
        }
        if (version === request && !disposed) setSnap({ key: scope, values })
      }
      void load().catch(() => {
        if (version === request && !disposed) setSnap(undefined)
      })
    }
    const expire = () => {
      const now = BigInt(Date.now())
      const active: string[] = []
      peers.forEach((e, id) => {
        if (e.expiresAt > now) active.push(e.name)
        else if (e.revision / 1000n + 30000n < now) peers.delete(id)
      })
      const zh = getCurrentLocale() !== 'en'
      setTyping(
        active.length
          ? active.slice(0, 2).join(zh ? '、' : ', ') +
              (active.length > 2 ? ' +' + (active.length - 2) : '') +
              (zh ? ' 正在输入…' : ' typing…')
          : ''
      )
    }
    let timer: number | undefined
    function schedule() {
      if (timer === undefined)
        timer = window.setTimeout(() => {
          timer = undefined
          refresh()
        }, 220)
    }
    function receive(event: Event) {
      const u = (event as CustomEvent<NonSnUpdate>).detail.update
      if (u.case === 'receiptsChanged' && u.value.conversationId === conversationId) schedule()
      if (u.case !== 'typing') return
      const e = u.value
      if (e.conversationId !== conversationId || e.threadRootId !== threadRootId || e.userId === me)
        return
      if ((peers.get(e.userId)?.revision ?? 0n) < e.revision) {
        peers.set(e.userId, e)
        expire()
      }
    }
    const blur = () => send(false)
    const visibility = () => (focused() ? schedule() : blur())
    window.addEventListener('kx-activity', receive)
    window.addEventListener('kx-receipts', schedule)
    window.addEventListener('blur', blur)
    window.addEventListener('focus', schedule)
    document.addEventListener('visibilitychange', visibility)
    const clock = window.setInterval(expire, 500)
    const poll = window.setInterval(refresh, conversationId >> 32n ? 20000 : 6000)
    return () => {
      blur()
      disposed = true
      emit.current = () => {}
      window.clearTimeout(timer)
      window.clearInterval(clock)
      window.clearInterval(poll)
      window.removeEventListener('kx-activity', receive)
      window.removeEventListener('kx-receipts', schedule)
      window.removeEventListener('blur', blur)
      window.removeEventListener('focus', schedule)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [chat, me, root, scope])
  useEffect(() => {
    window.dispatchEvent(new Event('kx-receipts'))
  }, [ids, latest, scope])
  return {
    typing,
    edit: (active: boolean) => emit.current(active),
    receipt: (id: string) => (snap?.key === scope ? snap.values.get(id) : undefined)
  }
}

export function Receipt({ chat, value }: { chat: string; value?: MessageReceipt }) {
  const [readers, setReaders] = useState<ReceiptReader[]>()
  const [next, setNext] = useState(0)
  const zh = getCurrentLocale() !== 'en'
  const id = value?.messageId
  const generation = useRef(0)
  useEffect(() => {
    setReaders(undefined)
    setNext(0)
    return () => {
      generation.current++
    }
  }, [chat, id, value?.readCount])
  if (!value) return null
  if (BigInt(chat) >> 32n) {
    const read = value.readCount > 0
    return read || value.delivered ? (
      <span
        className="ml-1"
        aria-label={read ? (zh ? '已读' : 'Read') : zh ? '已送达' : 'Delivered'}
      >
        {read ? '✓✓' : '✓'}
      </span>
    ) : null
  }
  if (!value.readCount) return null
  async function list(afterUserId: number) {
    if (!id) return
    const version = ++generation.current
    try {
      const page = await activityClient.getReceipts({
        conversationId: BigInt(chat),
        messageIds: [id],
        listForId: id,
        afterUserId
      })
      if (version !== generation.current) return
      setReaders((old) => [...(afterUserId ? (old ?? []) : []), ...page.readers])
      setNext(page.nextUserId)
    } catch {
      if (version === generation.current) setReaders(undefined)
    }
  }
  return (
    <span className="ml-1 text-xs">
      <button
        className="hover:underline"
        onClick={() => (readers ? setReaders(undefined) : void list(0))}
      >
        {value.readCount}
        {zh ? ' 人已读' : ' read'}
      </button>
      {readers && (
        <span className="block max-w-64 break-words">
          {readers.map((x) => x.name).join(zh ? '、' : ', ')}
          {!!next && <button onClick={() => void list(next)}>{zh ? '更多' : 'More'}</button>}
        </span>
      )}
    </span>
  )
}

export function ActivitySettings() {
  const [state, setState] = useState<{ shareTyping: boolean; shareRead: boolean }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const zh = getCurrentLocale() !== 'en'
  async function apply(update: { shareTyping?: boolean; shareRead?: boolean }) {
    setBusy(true)
    try {
      setState(await activityClient.activitySettings(update))
      setError(false)
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    void apply({})
  }, [])
  return (
    <fieldset disabled={busy} className="flex flex-wrap gap-3">
      {state &&
        (['shareTyping', 'shareRead'] as const).map((k) => (
          <label key={k} className="inline-flex gap-2 items-center">
            <input
              type="checkbox"
              checked={state[k]}
              onChange={(e) => void apply({ [k]: e.target.checked })}
            />
            {k === 'shareTyping'
              ? zh
                ? '分享输入状态'
                : 'Share typing'
              : zh
                ? '分享已读回执'
                : 'Share read receipts'}
          </label>
        ))}
      {error && (
        <button onClick={() => void apply({})}>
          {zh ? '重新加载活动设置' : 'Reload activity settings'}
        </button>
      )}
    </fieldset>
  )
}
