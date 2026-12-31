import { useEffect, useState } from 'react'
import { emojiText } from '@/lib/emoji'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { t as translate } from '@/lib/i18n'
import type { MessageItem } from '@/lib/stores/message-store'
import { useUserStore } from '@/lib/stores/user-store'

type Match = Pick<MessageItem, 'message_id' | 'sender_id' | 'content' | 'created_at'>

interface Props {
  conversationId: string
  messages: MessageItem[]
  onClose: () => void
  onLocate: (id: string) => boolean
}

export function HistorySearch({ conversationId, messages, onClose, onLocate }: Props) {
  const [query, setQuery] = useState('')
  const [offset, setOffset] = useState(0)
  const [response, setResponse] = useState<{
    conversationId: string
    text: string
    offset: number
    messages: MessageItem[]
    rows: Match[] | null
  }>()
  const [expanded, setExpanded] = useState<string | null>(null)
  const getUserDisplay = useUserStore((state) => state.getUserDisplay)
  const text = query.trim()
  const current =
    response?.conversationId === conversationId &&
    response.text === text &&
    response.offset === offset &&
    response.messages === messages
  const results = current ? response.rows ?? [] : []
  const status = !current ? 'loading' : response.rows === null ? 'failed' : 'ready'

  useEffect(() => {
    if (!text) return
    let active = true
    const timer = setTimeout(async () => {
      try {
        const rows = await window.api.db.messages.searchText(conversationId, text, offset)
        if (active) setResponse({ conversationId, text, offset, messages, rows })
      } catch {
        if (active) setResponse({ conversationId, text, offset, messages, rows: null })
      }
    }, 200)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [conversationId, text, offset, messages])

  return (
    <section
      aria-label={translate('search_chat_history')}
      className="max-h-[45%] shrink-0 overflow-y-auto border-b border-[var(--border)] bg-[var(--background)] text-sm"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
          event.stopPropagation()
          onClose()
        }
      }}
    >
      <div className="sticky top-0 flex items-center gap-2 px-4 py-2 bg-[var(--background)]">
        <input
          autoFocus
          type="search"
          maxLength={256}
          className="min-w-0 flex-1 rounded-lg bg-[var(--muted)] px-3 py-2"
          aria-label={translate('search_chat_history')}
          placeholder={translate('history_local_hint')}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            setExpanded(null)
            setOffset(0)
          }}
        />
        {text && (offset > 0 || results.length > 20) && (
          <>
            <button type="button" aria-label={translate('history_previous')} disabled={!offset || status === 'loading'}
              onClick={() => setOffset(offset - 20)} className="p-1 disabled:opacity-30"><ChevronLeft size={17} /></button>
            <span>{offset / 20 + 1}</span>
            <button type="button" aria-label={translate('history_next')} disabled={results.length <= 20 || status !== 'ready'}
              onClick={() => setOffset(offset + 20)} className="p-1 disabled:opacity-30"><ChevronRight size={17} /></button>
          </>
        )}
        <button type="button" aria-label={translate('close')} onClick={onClose} className="p-2"><X size={16} /></button>
      </div>
      {text && (status !== 'ready' || results.length === 0) && (
        <p className="px-5 pb-3 text-[var(--muted-foreground)]" role="status">
          {status === 'loading' ? translate('searching') : status === 'failed' ? translate('search_failed') : translate('history_empty')}
        </p>
      )}
      {text && status === 'ready' && results.slice(0, 20).map((row) => (
        <button
          type="button"
          key={row.message_id}
          className="block w-full text-left px-5 py-2 hover:bg-[var(--muted)]"
          onClick={() => {
            if (!onLocate(row.message_id)) {
              setExpanded(expanded === row.message_id ? null : row.message_id)
            }
          }}
        >
          <span className="block text-xs text-[var(--muted-foreground)]">
            {emojiText(getUserDisplay(row.sender_id).nickname)} ·{' '}
            {new Date(row.created_at).toLocaleString()}
          </span>
          <span className={expanded === row.message_id ? 'whitespace-pre-wrap break-words' : 'line-clamp-2 break-words'}>
            {emojiText(row.content ?? '')}
          </span>
        </button>
      ))}
    </section>
  )
}
