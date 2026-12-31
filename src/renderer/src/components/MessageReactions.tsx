import { useEffect, useRef, useState } from 'react'
import { SmilePlus, Users } from 'lucide-react'
import { toast } from 'sonner'
import type { UserInfo } from '@gen/shared/v1/user_pb'
import { encodeReactions, parseReactions } from '@shared/reactions'
import { useClientConfigStore } from '@/lib/stores/client-config-store'
import { useAuthStore } from '@/lib/stores/auth-store'
import { useMessageStore, type MessageItem } from '@/lib/stores/message-store'
import { messageClient } from '@/lib/network/rpc-client'
import { emojiText } from '@/lib/emoji'
import { t } from '@/lib/i18n'
import Avatar from './Avatar'

export default function MessageReactions({ msg }: { msg: MessageItem }) {
  const config = useClientConfigStore((s) => s.reactionConfig)
  const [pending, setPending] = useState<{ emoji: string; present: boolean } | null>(null)
  const busy = useRef(false)
  const [picker, setPicker] = useState(false)
  const [details, setDetails] = useState<string | null>(null)
  const [users, setUsers] = useState<UserInfo[]>([])
  const [cursor, setCursor] = useState(0)
  const [more, setMore] = useState(false)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const generation = useRef(0)
  const pageBusy = useRef(false)
  const view = parseReactions(msg.reactions)
  const selected = new Set(view.selectedEmojis)
  const counts = new Map(view.state?.counts.map((c) => [c.emoji, c.count]) ?? [])
  if (pending) {
    const delta = Number(pending.present) - Number(selected.has(pending.emoji))
    counts.set(pending.emoji, (counts.get(pending.emoji) ?? 0) + delta)
    if (pending.present) selected.add(pending.emoji)
    else selected.delete(pending.emoji)
  }

  useEffect(() => {
    const version = generation
    if (!useClientConfigStore.getState().reactionConfig) {
      void useClientConfigStore.getState().refreshClientConfig({ background: true })
    }
    return () => {
      version.current++
    }
  }, [])

  useEffect(() => {
    if (picker || details) dialog.current?.showModal()
    else dialog.current?.close()
  }, [picker, details])

  function close() {
    generation.current++
    pageBusy.current = false
    setPicker(false)
    setDetails(null)
  }

  async function toggle(emoji: string) {
    if (busy.current || !config?.enabled) return
    const present = !selected.has(emoji)
    if (present && selected.size >= config.maxPerUser) {
      toast.error(t('reaction.limit', { count: config.maxPerUser }))
      return
    }
    const owner = useAuthStore.getState().userId
    busy.current = true
    setPending({ emoji, present })
    close()
    try {
      const request = {
        conversationId: BigInt(msg.conversation_id),
        messageId: BigInt(msg.message_id),
        emoji
      }
      const response = present
        ? await messageClient.setMessageReaction(request)
        : await messageClient.removeMessageReaction(request)
      if (owner !== useAuthStore.getState().userId || !response.reactions) return
      if (owner == null) return
      await window.api.db.messages.mergeReactions(encodeReactions(response.reactions), owner)
      const snapshots = await window.api.db.messages.getReactions(msg.conversation_id)
      if (owner !== useAuthStore.getState().userId) return
      useMessageStore
        .getState()
        .updateMessage(msg.conversation_id, msg.message_id, {
          reactions: snapshots[msg.message_id]
        })
    } catch {
      if (owner === useAuthStore.getState().userId) toast.error(t('common.failed'))
    } finally {
      busy.current = false
      setPending(null)
    }
  }

  async function load(emoji: string, after: number) {
    if (pageBusy.current) return
    pageBusy.current = true
    const version = generation.current
    const owner = useAuthStore.getState().userId
    setLoading(true)
    setFailed(false)
    try {
      const response = await messageClient.listMessageReactors({
        conversationId: BigInt(msg.conversation_id),
        messageId: BigInt(msg.message_id),
        emoji,
        afterUserId: after,
        limit: 30
      })
      if (version !== generation.current || owner !== useAuthStore.getState().userId) return
      setUsers((old) => [
        ...(after ? old : []),
        ...response.users.filter((u) => !after || !old.some((v) => v.userId === u.userId))
      ])
      setCursor(response.nextUserId)
      setMore(response.hasMore)
    } catch {
      if (version === generation.current) setFailed(true)
    } finally {
      if (version === generation.current) {
        setLoading(false)
        pageBusy.current = false
      }
    }
  }

  function showPeople(emoji: string) {
    generation.current++
    pageBusy.current = false
    setPicker(false)
    setDetails(emoji)
    setUsers([])
    setCursor(0)
    setMore(false)
    void load(emoji, 0)
  }

  return (
    <div className="flex flex-wrap items-center gap-1 mt-1" aria-label={t('reaction.add')}>
      {[...counts]
        .filter(([, count]) => count > 0)
        .map(([emoji, count]) => (
          <span
            key={emoji}
            className={`inline-flex rounded-full border text-xs ${selected.has(emoji) ? 'bg-blue-500/15 border-blue-500 text-blue-600' : 'border-[var(--border)]'}`}
          >
            <button
              type="button"
              className="px-2 py-1 rounded-full"
              aria-label={`${emoji} ${count}`}
              aria-pressed={selected.has(emoji)}
              disabled={!!pending}
              onClick={() => (config?.enabled ? void toggle(emoji) : showPeople(emoji))}
            >
              {emojiText(emoji)} {count}
            </button>
            <button
              type="button"
              className="pr-2"
              aria-label={`${t('reaction.people')} ${emoji}`}
              onClick={() => showPeople(emoji)}
            >
              <Users size={12} />
            </button>
          </span>
        ))}
      {config?.enabled && (
        <button
          type="button"
          className="p-1 rounded-full text-[var(--muted-foreground)] hover:bg-[var(--muted)]"
          aria-label={t('reaction.add')}
          disabled={!!pending}
          onClick={() => setPicker(true)}
        >
          <SmilePlus size={15} />
        </button>
      )}
      <dialog
        ref={dialog}
        onCancel={close}
        onClick={(e) => {
          if (e.target === e.currentTarget) close()
        }}
        className="m-auto rounded-2xl p-5 w-80 max-h-[70vh] bg-[var(--background)] text-[var(--foreground)] shadow-xl backdrop:bg-black/30"
      >
        <div className="flex justify-between items-center mb-4">
          <h2>{details ? emojiText(`${details} · ${t('reaction.people')}`) : t('reaction.add')}</h2>
          <button type="button" onClick={close} aria-label={t('common.close')}>
            ×
          </button>
        </div>
        {picker && (
          <div className="flex flex-wrap gap-2">
            {config?.emojis.map((emoji) => (
              <button
                type="button"
                key={emoji}
                aria-label={emoji}
                aria-pressed={selected.has(emoji)}
                className={`text-2xl p-2 rounded-lg ${selected.has(emoji) ? 'bg-blue-500/20' : 'hover:bg-[var(--muted)]'}`}
                onClick={() => void toggle(emoji)}
              >
                {emojiText(emoji)}
              </button>
            ))}
          </div>
        )}
        {details && (
          <div className="space-y-3">
            {users.map((user) => (
              <div key={user.userId} className="flex items-center gap-2">
                <Avatar userId={user.userId} nickname={user.nickname} avatarUrl={user.avatarUrl} />
                <span>{emojiText(user.nickname || user.username || String(user.userId))}</span>
              </div>
            ))}
            {loading ? (
              <p role="status">{t('common.loading')}</p>
            ) : failed || more ? (
              <button type="button" onClick={() => void load(details, cursor)}>
                {failed ? t('common.failed') : t('reaction.more')}
              </button>
            ) : !users.length ? (
              <p>{t('common.empty')}</p>
            ) : null}
          </div>
        )}
      </dialog>
    </div>
  )
}
