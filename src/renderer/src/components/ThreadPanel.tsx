import DraftSync from './DraftSync'
import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { ArrowUp, MessagesSquare, Paperclip, Reply, Send, X } from 'lucide-react'
import { MessageType } from '@gen/shared/v1/message_pb'
import { emojiText } from '@/lib/emoji'
import { t } from '@/lib/i18n'
import { messageClient } from '@/lib/network/rpc-client'
import { envelopeToMessageItem } from '@/lib/message-envelope'
import { mergeHistory } from '@/lib/history-page'
import { useUserStore } from '@/lib/stores/user-store'
import type { MessageItem } from '@/lib/stores/message-store'
import { Receipt, useActivity } from './Activity'
import MessageBubble from './MessageBubble'
import MessageReactions from './MessageReactions'

interface Props {
  draftClear?: React.RefObject<(() => void) | null>
  conversation: string
  root: string
  target: string
  messages: MessageItem[]
  readonly: boolean
  onClose: () => void
  onSend: (text: string, parent: MessageItem) => Promise<void>
  onAttach?: (parent: MessageItem) => void
  onContextMenu: (event: MouseEvent, msg: MessageItem) => void
}

export default function ThreadPanel({
  conversation,
  root,
  target,
  messages,
  readonly,
  onClose,
  onSend,
  draftClear,
  onAttach,
  onContextMenu
}: Props) {
  const [rows, setRows] = useState<MessageItem[]>([])
  const [page, setPage] = useState<{ before?: string }>({})
  const [cursor, setCursor] = useState<string>()
  const [error, setError] = useState(false)
  const [rootVisible, setRootVisible] = useState(false)
  const [busy, setBusy] = useState(true)
  const [sending, setSending] = useState(false)
  const [text, setText] = useState('')
  const [parentId, setParentId] = useState(root)
  const [jump, setJump] = useState<string | null>(target)
  const list = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const getUser = useUserStore((s) => s.getUserDisplay)
  const myId = useUserStore((s) => s.myProfile?.user_id)
  const follow = useRef(false)

  useEffect(() => {
    setJump(target)
  }, [target])
  useEffect(() => {
    const controller = new AbortController()
    setBusy(true)
    setError(false)
    messageClient
      .getThreadHistory(
        {
          conversationId: BigInt(conversation),
          threadRootId: BigInt(root),
          limit: 50,
          cursor: page.before ? { case: 'beforeMessageId', value: BigInt(page.before) } : undefined
        },
        { signal: controller.signal, timeoutMs: 10000 }
      )
      .then((result) => {
        if (controller.signal.aborted) return
        const replies = result.replies.filter(
          (m) => String(m.conversationId) === conversation && String(m.threadRootId) === root
        )
        const original = result.root
        setRootVisible(
          !!original &&
            String(original.messageId) === root &&
            String(original.conversationId) === conversation
        )
        const batch = replies.map(envelopeToMessageItem)
        if (
          original &&
          String(original.messageId) === root &&
          String(original.conversationId) === conversation
        )
          batch.push(envelopeToMessageItem(original))
        setRows((prev) =>
          mergeHistory(
            prev.filter((m) => m.message_id !== root),
            batch
          )
        )
        const oldest = replies.at(-1)?.messageId.toString()
        setCursor(
          result.hasMore && oldest && (!page.before || BigInt(oldest) < BigInt(page.before))
            ? oldest
            : undefined
        )
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true)
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false)
      })
    return () => controller.abort()
  }, [conversation, root, page])

  const timeline = useMemo(() => {
    if (error) return []
    const live = messages.filter(
      (m) =>
        m.conversation_id === conversation &&
        (m.thread_root_id === root || (rootVisible && m.message_id === root))
    )
    // A cached main-timeline row must never override a withdrawn message.
    const byId = new Map(rows.map((m) => [m.message_id, m]))
    return mergeHistory(
      rows,
      live.filter((m) => {
        const old = byId.get(m.message_id)
        return (
          old == null ||
          m.msg_type === MessageType.RECALLED ||
          (old.msg_type !== MessageType.RECALLED && (old.updated_at ?? 0) <= (m.updated_at ?? 0))
        )
      })
    )
  }, [messages, rows, conversation, root, rootVisible, error])
  const activity = useActivity(conversation, root, myId, timeline)
  const original = timeline.find((m) => m.message_id === root)
  const parent = timeline.find(
    (m) => m.message_id === parentId && m.msg_type !== MessageType.RECALLED
  )
  const replies = timeline.filter((m) => m.message_id !== root)
  const [missing, setMissing] = useState(false)
  useEffect(() => {
    if (!list.current || busy || error) return
    if (jump) {
      const node = list.current.querySelector<HTMLElement>(`[data-thread-id="${CSS.escape(jump)}"]`)
      if (node) {
        node.scrollIntoView({ block: 'center' })
        node.animate([{ backgroundColor: 'var(--muted)' }, { backgroundColor: 'transparent' }], {
          duration: 1200
        })
        setMissing(false)
      } else if (jump !== root && cursor && BigInt(jump) < BigInt(cursor)) {
        setBusy(true)
        setPage({ before: cursor })
        return
      } else setMissing(true)
      setJump(null)
    } else if (follow.current) {
      list.current.scrollTop = list.current.scrollHeight
    }
  }, [timeline, busy, error, jump, cursor, root])

  const submit = async () => {
    if (!parent || sending || !text.trim() || readonly) return
    setSending(true)
    try {
      follow.current = true
      await onSend(text, parent)
      activity.edit(false)
      setText('')
      setParentId(root)
    } finally {
      setSending(false)
    }
  }
  const render = (m: MessageItem) => (
    <article key={m.message_id} data-thread-id={m.message_id} className="min-w-0 rounded-lg py-2">
      <div className="flex items-center gap-2 mb-1 text-xs text-[var(--muted-foreground)]">
        <strong className="truncate text-[var(--foreground)]">
          {emojiText(getUser(m.sender_id).nickname)}
        </strong>
        <time className="ml-auto shrink-0">
          {new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </time>
        {!readonly && m.msg_type !== MessageType.RECALLED && (
          <button
            className="inline-flex items-center gap-1 text-[var(--primary)]"
            onClick={() => {
              setParentId(m.message_id)
              input.current?.focus()
            }}
          >
            <Reply size={14} />
            {t('reply')}
          </button>
        )}
      </div>
      {m.reply_to_message_id && (
        <button
          className="block mb-1 text-xs text-[var(--muted-foreground)] hover:underline"
          onClick={() => setJump(m.reply_to_message_id)}
        >
          ↪ {t('thread_jump')} #{m.reply_to_message_id}
        </button>
      )}
      {m.msg_type === MessageType.RECALLED ? (
        <p className="text-sm italic">{t('message_recalled')}</p>
      ) : (
        <>
          <MessageBubble
            msg={m}
            isSelf={m.sender_id === myId}
            onContextMenu={(e) => onContextMenu(e, m)}
          />
          <MessageReactions msg={m} />
          {m.sender_id === myId && (
            <Receipt chat={conversation} value={activity.receipt(m.message_id)} />
          )}
        </>
      )}
    </article>
  )
  return (
    <aside
      aria-label={t('thread_title')}
      className="flex w-[min(390px,45%)] min-w-[280px] flex-col border-l bg-[var(--background)] max-[800px]:absolute max-[800px]:inset-0 max-[800px]:z-20 max-[800px]:w-full"
    >
      <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4 font-semibold">
        <MessagesSquare size={18} className="text-[var(--primary)]" />
        {activity.typing || t('thread_title')}
        <button
          aria-label={t('close')}
          className="ml-auto rounded-lg p-2 hover:bg-[var(--muted)]"
          onClick={onClose}
        >
          <X size={17} />
        </button>
      </header>
      <div
        className="min-h-0 flex-1 overflow-y-auto px-4"
        ref={list}
        onScroll={(e) => {
          const el = e.currentTarget
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48
        }}
      >
        {original
          ? render(original)
          : !busy && !error && <p className="py-3 text-sm">{t('thread_missing')}</p>}
        <div className="border-t text-center text-xs text-[var(--muted-foreground)] py-3">
          {busy ? (
            t('loading')
          ) : error ? (
            <button onClick={() => setPage({ ...page })}>{t('thread_retry')}</button>
          ) : cursor ? (
            <button
              className="inline-flex items-center gap-1"
              onClick={() => {
                follow.current = false
                setPage({ before: cursor })
              }}
            >
              <ArrowUp size={14} />
              {t('thread_earlier')}
            </button>
          ) : (
            !replies.length && t('thread_empty')
          )}
          {missing && original && <p>{t('thread_missing')}</p>}
        </div>
        {replies.map(render)}
      </div>
      {!readonly && (
        <div className="m-3 p-3 border rounded-2xl bg-[var(--muted)]/40 focus-within:border-[var(--primary)]">
          <div className="flex text-xs text-[var(--muted-foreground)]">
            <span className="truncate">
              {parent
                ? emojiText(
                    t('reply') + ' ' + getUser(parent.sender_id).nickname + ' · #' + parentId
                  )
                : t('thread_missing')}
            </span>
            {draftClear && (
              <DraftSync
                chat={conversation}
                root={root}
                text={text}
                applyText={setText}
                list={list}
                jump={setJump}
                clear={draftClear}
              />
            )}
            {parentId !== root && (
              <button aria-label={t('close')} className="ml-auto" onClick={() => setParentId(root)}>
                <X size={14} />
              </button>
            )}
          </div>
          <textarea
            ref={input}
            className="w-full resize-none py-2 text-sm outline-none"
            value={text}
            placeholder={t('thread_compose')}
            disabled={sending}
            onBlur={() => activity.edit(false)}
            onChange={(e) => {
              activity.edit(!!e.target.value.trim())
              setText(e.target.value)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                void submit()
              }
            }}
          />
          <div className="flex items-center">
            {onAttach && (
              <button
                aria-label={t('thread_attach')}
                disabled={!parent || sending}
                onClick={() => parent && onAttach(parent)}
              >
                <Paperclip size={17} />
              </button>
            )}
            <button
              aria-label={t('send')}
              disabled={!parent || !text.trim() || sending}
              className="ml-auto p-2 rounded-full bg-[var(--primary)] text-[var(--primary-foreground)] disabled:opacity-40"
              onClick={() => void submit()}
            >
              <Send size={16} />
            </button>
          </div>
        </div>
      )}
    </aside>
  )
}
