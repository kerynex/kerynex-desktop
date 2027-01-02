import { useState, useEffect, useRef, type RefObject } from 'react'
import { Cloud } from 'lucide-react'
import { getCurrentLocale } from '@shared/i18n'
import { workspaceClient } from '@/lib/network/rpc-client'
import type { ChatStateResponse } from '@gen/api/v1/workspace_service_pb'

type Props = {
  chat: string
  root?: string
  text: string
  applyText: (text: string) => void
  jump: (id: string) => void
  list: RefObject<HTMLDivElement | null>
  clear: RefObject<(() => void) | null>
}

export default function DraftSync({ chat, root = '0', text, applyText, jump, list, clear }: Props) {
  const t = (en: string, zh: string) => (getCurrentLocale() === 'en' ? en : zh)
  const title = t('Draft and reading position', '草稿与阅读位置')
  const [open, setOpen] = useState(false)
  const [saved, setSaved] = useState<ChatStateResponse>()
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const request = useRef<AbortController | null>(null)
  useEffect(
    () => () => {
      request.current?.abort()
      clear.current = null
    },
    [clear]
  )
  const scope = { conversationId: BigInt(chat), threadRootId: BigInt(root) }
  function anchor() {
    const node = list.current
    if (!node) return 0n
    const rect = node.getBoundingClientRect()
    const id = [
      ...node.querySelectorAll<HTMLElement>(root === '0' ? '[data-history-id]' : '[data-thread-id]')
    ].find((el) => {
      const box = el.getBoundingClientRect()
      return box.bottom > rect.top && box.top < rect.bottom
    })?.dataset
    const value = id?.threadId || id?.historyId || ''
    return /^\d+$/.test(value) ? BigInt(value) : 0n
  }
  function bind(state: ChatStateResponse) {
    const clearSent = () => {
      if (clear.current !== clearSent) return
      clear.current = null
      setOpen(false)
      setSaved(undefined)
      void workspaceClient
        .chatState({ ...scope, draft: '', version: state.version, anchorId: state.anchorId })
        .catch(() => setStatus(t('Could not clear draft', '未能清空草稿')))
    }
    clear.current = state.draft ? clearSent : null
  }
  async function sync(draft?: string) {
    const controller = new AbortController()
    request.current?.abort()
    request.current = controller
    setBusy(true)
    setStatus('')
    try {
      const result = await workspaceClient.chatState(
        {
          ...scope,
          ...(draft === undefined
            ? {}
            : { draft, anchorId: anchor(), version: saved?.version ?? 0n })
        },
        { signal: controller.signal }
      )
      if (controller.signal.aborted) return
      setSaved(result)
      if (result.conflict)
        setStatus(
          t('Changed elsewhere. Review before saving again.', '其他设备已修改，请核对后再保存。')
        )
      else if (draft !== undefined) {
        bind(result)
        setStatus(t('Saved', '已保存'))
      }
    } catch {
      if (!controller.signal.aborted) {
        setSaved(undefined)
        setStatus(t('Unavailable. Reopen to retry.', '无法同步，请重新打开后重试。'))
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false)
    }
  }
  const button = 'rounded-lg border px-2 py-1 hover:bg-[var(--muted)]'
  return (
    <div className="relative">
      <button
        className="rounded-lg p-2 hover:bg-[var(--muted)]"
        title={title}
        aria-expanded={open}
        onClick={() => {
          if (!open) {
            setSaved(undefined)
            void sync()
          }
          setOpen(!open)
        }}
      >
        <Cloud size={16} />
      </button>
      {open && (
        <fieldset
          disabled={busy}
          className={
            'absolute right-0 z-40 w-72 space-y-2 rounded-xl border bg-[var(--background)] p-3 text-xs shadow-xl ' +
            (root === '0' ? 'top-full' : 'bottom-full')
          }
        >
          <p>{t('Synced plain text (no mentions)', '已同步的纯文本（不含提及效果）')}</p>
          {saved && (
            <>
              <pre className="max-h-28 overflow-y-auto whitespace-pre-wrap break-words">
                {saved.draft}
              </pre>
              <div className="flex flex-wrap gap-2">
                <button className={button} onClick={() => void sync(text)}>
                  {t('Save text and position', '保存文字与位置')}
                </button>
                {saved.draft && (
                  <>
                    <button
                      className={button}
                      onClick={() => {
                        bind(saved)
                        applyText(saved.draft)
                        setOpen(false)
                      }}
                    >
                      {t('Use synced text', '使用同步文本')}
                    </button>
                    <button className={button} onClick={() => void sync('')}>
                      {t('Clear', '清空')}
                    </button>
                  </>
                )}
                {!!saved.anchorId && (
                  <button
                    className={button}
                    onClick={() => {
                      jump(String(saved.anchorId))
                      setOpen(false)
                    }}
                  >
                    {t('Resume', '回到上次位置')}
                  </button>
                )}
              </div>
            </>
          )}
          <p role="status">{busy ? '…' : status}</p>
        </fieldset>
      )}
    </div>
  )
}
