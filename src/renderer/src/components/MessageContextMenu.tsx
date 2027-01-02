import { useEffect, useRef, useState } from 'react'
import { BellPlus, ShieldCheck, MessagesSquare, Copy, Reply, Undo2, Pencil, Trash2 } from 'lucide-react'
import { FloatingPortal } from '@floating-ui/react'
import { useFloatingPopover } from '@/hooks/useFloatingPopover'
import type { MessageItem } from '@/lib/stores/message-store'
import { t as translate } from '@/lib/i18n'

export interface ContextMenuAction {
  onFollow?: (msg: MessageItem) => void
  onSafety?: (msg: MessageItem) => void
  onCopy: (msg: MessageItem) => void
  onThread: (msg: MessageItem) => void
  onReply: (msg: MessageItem) => void
  onRecall: (msg: MessageItem) => void
  onEdit: (msg: MessageItem) => void
  onDelete: (msg: MessageItem) => void
}

interface Props {
  msg: MessageItem
  isSelf: boolean
  position: { x: number; y: number }
  actions: ContextMenuAction
  pending?: boolean
  onClose: () => void
}

const RECALL_WINDOW_MS = 24 * 60 * 60 * 1000

export default function MessageContextMenu({ msg, isSelf, position, actions, pending, onClose }: Props) {
  const menuRef = useRef<HTMLDivElement>(null)
  const [now] = useState(() => Date.now())

  const { refs, floatingStyle } = useFloatingPopover({
    anchorCoords: position,
    placement: 'right-start',
    distance: 2,
    open: true,
  })

  // Close on click outside or Escape
  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) onClose()
    }
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('mousedown', handleClick)
    document.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('mousedown', handleClick)
      document.removeEventListener('keydown', handleKey)
    }
  }, [onClose])

  const canRecall = isSelf && now - msg.created_at < RECALL_WINDOW_MS
  const canEdit = isSelf && msg.msg_type === 1 && now - msg.created_at < RECALL_WINDOW_MS
  const isTextMsg = msg.msg_type === 1

  const items = [
    { icon: Copy, label: translate('copy'), show: isTextMsg, action: () => actions.onCopy(msg), disabled: pending },
    { icon: MessagesSquare, label: translate('view_thread'), show: !!msg.thread_root_id || !msg.reply_to_message_id, action: () => actions.onThread(msg), disabled: pending },
    { icon: Reply, label: translate('reply'), show: true, action: () => actions.onReply(msg), disabled: pending },
    { icon: BellPlus, label: translate('follow_up'), show: !!actions.onFollow && /^[1-9]\d*$/.test(msg.message_id), action: () => actions.onFollow?.(msg), disabled: pending },
    { icon: Pencil, label: translate('edit'), show: canEdit, action: () => actions.onEdit(msg), disabled: pending },
    { icon: Undo2, label: pending ? translate('recalling') : translate('recall'), show: canRecall, action: () => actions.onRecall(msg), disabled: pending },
    { icon: ShieldCheck, label: translate(isSelf ? 'grant_agent' : 'report_message'), show: !!actions.onSafety && msg.sender_id>0, action: () => actions.onSafety?.(msg), disabled: pending },
    { icon: Trash2, label: pending ? translate('deleting') : translate('delete'), show: true, action: () => actions.onDelete(msg), danger: true, disabled: pending },
  ].filter((i) => i.show)

  return (
    <FloatingPortal>
      <div
        ref={(node) => {
          if (node && refs.setFloating) refs.setFloating(node)
          ;(menuRef as React.MutableRefObject<HTMLDivElement | null>).current = node
        }}
        style={floatingStyle}
        className="z-floating min-w-[140px] py-1.5 bg-[var(--popover)] border border-[var(--popover-border)] rounded-xl shadow-popover"
      >
        {items.map((item) => (
          <button
            key={item.label}
            disabled={item.disabled}
            onClick={() => { item.action(); onClose() }}
            className={`w-full flex items-center gap-2.5 px-3.5 py-2 text-sm transition-colors hover:bg-[var(--muted)] disabled:opacity-50 disabled:cursor-default ${
              'danger' in item && item.danger ? 'text-red-500' : ''
            }`}
          >
            <item.icon size={15} />
            {item.label}
          </button>
        ))}
      </div>
    </FloatingPortal>
  )
}
