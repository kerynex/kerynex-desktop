import { useState, useEffect, useRef } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { groupClient, workspaceClient } from '@/lib/network/rpc-client'
import { useConversationStore } from '@/lib/stores/conversation-store'
import { fetchGroupInfo, useGroupStore } from '@/lib/stores/group-store'
import { useUserStore } from '@/lib/stores/user-store'
import type { SourceHit } from '@gen/api/v1/workspace_service_pb'

type T = (en: string, zh: string) => string
const btn = 'rounded-lg border px-3 py-1.5 hover:bg-[var(--muted)] disabled:opacity-50'
const field = 'min-w-0 rounded-lg border px-2 py-1.5 bg-transparent'
export function ChatTools({ chat, t }: { chat: string; t: T }) {
  const conv = useConversationStore((s) => s.conversations.find((c) => c.conversation_id === chat))
  const [keywords, setKeywords] = useState('')
  const [share, setShare] = useState(false)
  const [ready, setReady] = useState(false)
  const [status, setStatus] = useState('')
  const [user, setUser] = useState('')
  const [link, setLink] = useState('')
  const [join, setJoin] = useState('')
  const [busy, setBusy] = useState(false)
  const groupId = conv?.conversation_type === 2 ? conv.peer_id : 0
  const peer = conv?.conversation_type === 1 ? conv.peer_id : 0
  const unavailable = t('Unavailable', '暂时无法加载')
  const ctl = useRef<AbortController | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    ctl.current = controller
    workspaceClient
      .inboxSettings({}, { signal: controller.signal })
      .then((r) => {
        if (controller.signal.aborted) return
        setShare(r.sharePresence)
        setKeywords(r.keywords)
        setReady(true)
      })
      .catch(() => {
        if (!controller.signal.aborted) setStatus(unavailable)
      })
    return () => controller.abort()
  }, [unavailable])
  async function act(fn: (signal: AbortSignal) => Promise<string | void>) {
    const signal = ctl.current?.signal
    if (!signal || busy) return
    setBusy(true)
    setStatus('')
    try {
      const result = await fn(signal)
      if (!signal.aborted) setStatus(result || t('Done', '已完成'))
    } catch {
      if (!signal.aborted)
        setStatus(t('Check your permissions and try again', '请检查权限或输入后重试'))
    } finally {
      if (!signal.aborted) setBusy(false)
    }
  }
  return (
    <fieldset disabled={busy} className="space-y-3">
      <label className="block">
        {t('Inbox keywords, separated by commas', '通知中心关键词，用逗号分隔')}
        <input
          className={field + ' w-full'}
          disabled={!ready}
          value={keywords}
          onChange={(e) => setKeywords(e.target.value)}
          maxLength={256}
        />
      </label>
      <label className="block">
        <input
          type="checkbox"
          checked={share}
          disabled={!ready}
          onChange={(e) => setShare(e.target.checked)}
        />{' '}
        {t(
          'Show presence and last activity to mutual contacts',
          '向双向联系人显示在线状态及最后活跃时间'
        )}
      </label>
      <button
        disabled={!ready}
        className={btn}
        onClick={() =>
          void act(async (signal) => {
            await workspaceClient.inboxSettings({ keywords, sharePresence: share }, { signal })
          })
        }
      >
        {t('Save preferences', '保存偏好')}
      </button>
      {!!peer && (
        <button
          className={btn}
          onClick={() =>
            void act(async (signal) => {
              const r = await workspaceClient.getPresence({ userId: peer }, { signal })
              return !r.visible
                ? t('Not shared', '未共享')
                : r.online
                  ? t('Online', '在线')
                  : r.lastActiveAt
                    ? t('Last active ', '最后活跃 ') +
                      new Date(Number(r.lastActiveAt)).toLocaleString()
                    : t('Offline', '离线')
            })
          }
        >
          {t('Check presence', '查看在线状态')}
        </button>
      )}
      {!!groupId && (
        <>
          <div className="flex flex-wrap gap-2">
            <input
              className={field}
              placeholder={t('Member ID', '成员 ID')}
              value={user}
              onChange={(e) => setUser(e.target.value.replace(/\D/g, ''))}
            />
            {[true, false].map((admin) => (
              <button
                className={btn}
                key={String(admin)}
                disabled={!Number(user)}
                onClick={() =>
                  void act(async (signal) => {
                    await groupClient.setGroupAdmin(
                      { groupId, userId: Number(user), admin },
                      { signal }
                    )
                    if (!signal.aborted) await fetchGroupInfo(groupId)
                  })
                }
              >
                {admin ? t('Make admin', '设为管理员') : t('Dismiss admin', '撤销管理员')}
              </button>
            ))}
          </div>
          <p>
            {t(
              'Creating a link replaces the previous link. Anyone with it can join for 24 hours.',
              '新链接会替换旧链接。持有链接的人可在 24 小时内加入。'
            )}
          </p>
          {[false, true].map((revoke) => (
            <button
              className={btn}
              key={String(revoke)}
              onClick={() =>
                void act(async (signal) => {
                  const r = await groupClient.groupInvite({ groupId, revoke }, { signal })
                  if (!signal.aborted) setLink(revoke ? '' : 'kerynex://join/' + r.token)
                })
              }
            >
              {revoke ? t('Revoke link', '撤销链接') : t('Create invite', '生成邀请')}
            </button>
          ))}
          {link && (
            <div className="break-all select-text">
              <QRCodeSVG value={link} marginSize={4} size={176} />
              {link}
            </div>
          )}
        </>
      )}
      <div className="flex gap-2">
        <input
          className={field + ' flex-1'}
          value={join}
          placeholder="kerynex://join/…"
          onChange={(e) => setJoin(e.target.value.trim())}
        />
        <button
          className={btn}
          disabled={!/^kerynex:\/\/join\/[\w-]{43}$/.test(join)}
          onClick={() =>
            void act(async (signal) => {
              const r = await groupClient.joinByInvite(
                { token: join.slice('kerynex://join/'.length) },
                { signal }
              )
              if (!signal.aborted) setJoin('')
              return t('Joined group #', '已加入群聊 #') + r.groupId
            })
          }
        >
          {t('Join group', '加入群聊')}
        </button>
      </div>
      <p role="status">{status}</p>
    </fieldset>
  )
}

export function SourceActions({
  rows,
  view,
  t,
  refresh
}: {
  rows: SourceHit[]
  view: string
  t: T
  refresh: () => void
}) {
  const [selected, setSelected] = useState<bigint[]>([])
  const [source, setSource] = useState(0n)
  const [dest, setDest] = useState('')
  const [merge, setMerge] = useState(false)
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [])
  const batch = useRef({ key: '', id: 0n })
  const chats = useConversationStore((s) => s.conversations)
  const chosen = rows.filter((r) => r.conversationId === source && selected.includes(r.messageId))
  const allowed = chosen.length > 0 && chosen.length === selected.length
  useEffect(() => {
    // A poll can remove a recalled message while the selection is open.
    setSelected((prev) =>
      prev.filter((id) => rows.some((r) => r.conversationId === source && r.messageId === id))
    )
  }, [rows, source])
  async function run(kind: string) {
    if (!allowed || busy) return
    const controller = new AbortController()
    pending.current = controller
    const { signal } = controller
    setBusy(true)
    setStatus('')
    try {
      if (kind === 'forward') {
        const key = [source, selected.join(','), dest, merge].join('/')
        if (batch.current.key !== key)
          batch.current = {
            key,
            id:
              BigInt(Date.now()) * 1000000n +
              BigInt(crypto.getRandomValues(new Uint32Array(1))[0] % 999980)
          }
        await workspaceClient.forwardMessages(
          {
            conversationId: source,
            destinationId: BigInt(dest),
            messageIds: selected,
            batchId: batch.current.id,
            merge
          },
          { signal }
        )
        batch.current.key = ''
      } else {
        for (const messageId of selected) {
          if (signal.aborted) return
          await workspaceClient.setMessageMark(
            {
              kind,
              enabled: view !== kind,
              conversationId: source,
              messageId
            },
            { signal }
          )
        }
      }
      if (signal.aborted) return
      setSelected([])
      refresh()
      setStatus(t('Done', '已完成'))
    } catch {
      setStatus(
        kind !== 'forward'
          ? t('Could not update all marks. Refresh and retry.', '部分标记未更新，请刷新后重试。')
          : t(
              'Could not finish. Only text and Markdown may be forwarded.',
              '未能完成。仅支持转发文本和 Markdown。'
            )
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      {rows.map((r) => (
        <label key={r.conversationId + '/' + r.messageId} className="flex gap-2 p-2">
          <input
            type="checkbox"
            disabled={
              busy ||
              (selected.length > 0 && source !== r.conversationId) ||
              (selected.length >= 20 && !selected.includes(r.messageId))
            }
            checked={source === r.conversationId && selected.includes(r.messageId)}
            onChange={(e) => {
              setSource(r.conversationId)
              setSelected(
                e.target.checked
                  ? [...selected, r.messageId]
                  : selected.filter((i) => i !== r.messageId)
              )
            }}
          />
          <span className="truncate">
            #{String(r.messageId)} · {r.excerpt}
          </span>
        </label>
      ))}
      <fieldset
        className="sticky bottom-0 flex flex-wrap gap-2 bg-[var(--background)] p-2"
        disabled={busy || !allowed}
      >
        {['saved', 'pin', 'later'].map((k, i) => (
          <button key={k} className={btn} onClick={() => void run(k)}>
            {view === k
              ? [
                  t('Unsave', '取消收藏'),
                  t('Unpin', '取消置顶'),
                  t('Remove from later', '移出稍后处理')
                ][i]
              : [t('Save', '收藏'), t('Pin for me', '个人置顶'), t('Later', '稍后处理')][i]}
          </button>
        ))}
        <select
          className={field + ' max-w-48'}
          value={dest}
          onChange={(e) => setDest(e.target.value)}
        >
          <option value="">{t('Forward to…', '转发至…')}</option>
          {chats.map((c) => (
            <option key={c.conversation_id} value={c.conversation_id}>
              {c.peer_id
                ? c.conversation_type === 2
                  ? useGroupStore.getState().getGroupDisplay(c.peer_id).name
                  : useUserStore.getState().getUserDisplay(c.peer_id).nickname
                : ''}{' '}
              #{c.conversation_id}
            </option>
          ))}
        </select>
        <label>
          <input type="checkbox" checked={merge} onChange={(e) => setMerge(e.target.checked)} />{' '}
          {t('Merge', '合并')}
        </label>
        <button disabled={!dest} className={btn} onClick={() => void run('forward')}>
          {t('Forward', '转发')} ({selected.length})
        </button>
      </fieldset>
      <p role="status">{status}</p>
    </>
  )
}
