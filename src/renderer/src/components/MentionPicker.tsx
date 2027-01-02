import { useEffect, useRef, useState } from 'react'
import { FloatingPortal } from '@floating-ui/react'
import { AtSign } from 'lucide-react'
import { useFloatingPopover } from '@/hooks/useFloatingPopover'
import Avatar from '@/components/Avatar'
import { resolveUserBadge } from '@/lib/avatar-utils'
import { emojiText } from '@/lib/emoji'
import { t as translate } from '@/lib/i18n'

export interface MentionOption {
  userId: number
  nickname: string
  avatarUrl: string | null
  isAll?: boolean
}

interface Props {
  members: MentionOption[]
  filter: string
  onSelect: (member: MentionOption) => void
  onClose: () => void
  anchorRef?: React.RefObject<HTMLElement | null>
}

export default function MentionPicker({ members, filter, onSelect, onClose, anchorRef }: Props) {
  const [selectedIndex, setSelectedIndex] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)

  const filtered = members.filter(
    (m) => m.isAll || m.nickname.toLowerCase().includes(filter.toLowerCase())
  )

  // Reset selection when filter changes (React-recommended derived-state pattern)
  const [prevFilter, setPrevFilter] = useState(filter)
  if (filter !== prevFilter) {
    setPrevFilter(filter)
    setSelectedIndex(0)
  }

  const { refs, floatingStyle } = useFloatingPopover({
    anchorRef,
    placement: 'top-start',
    distance: 8,
    open: true
  })

  // Keyboard navigation
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (filtered.length === 0) {
        if (e.key === 'Escape') {
          e.preventDefault()
          onClose()
        }
        return
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setSelectedIndex((i) => (i + 1) % filtered.length)
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        setSelectedIndex((i) => (i - 1 + filtered.length) % filtered.length)
      } else if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        onSelect(filtered[selectedIndex])
      } else if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [filtered, selectedIndex, onSelect, onClose])

  // Scroll selected item into view
  useEffect(() => {
    const rows = listRef.current?.querySelectorAll('[data-mention-item]')
    rows?.[selectedIndex]?.scrollIntoView({ block: 'nearest' })
  }, [selectedIndex])

  // Empty state — still render positioned popover with "no match" message
  if (filtered.length === 0) {
    return (
      <FloatingPortal>
        <div
          ref={(node) => {
            if (node && refs.setFloating) refs.setFloating(node)
          }}
          style={floatingStyle}
          className="z-floating bg-[var(--popover)] border border-[var(--popover-border)] rounded-xl shadow-popover py-4 w-[280px] text-center"
        >
          <span className="text-[12px] text-[var(--muted-foreground)]">
            {translate('no_matching_members_2')}
          </span>
        </div>
      </FloatingPortal>
    )
  }

  return (
    <FloatingPortal>
      <div
        ref={(node) => {
          if (node && refs.setFloating) refs.setFloating(node)
          ;(listRef as React.MutableRefObject<HTMLDivElement | null>).current = node
        }}
        style={floatingStyle}
        className="z-floating bg-[var(--popover)] border border-[var(--popover-border)] rounded-xl shadow-popover py-1 max-h-[264px] overflow-y-auto w-[280px]"
      >
        {filtered.map((m, i) => {
          const badge = !m.isAll ? resolveUserBadge(m.userId) : undefined
          const isAgent = badge === 'agent' || badge === 'system-agent'
          return (
            <div
              key={m.isAll ? '__all__' : m.userId}
              data-mention-item
              onClick={() => onSelect(m)}
              onMouseEnter={() => setSelectedIndex(i)}
              className={`flex items-center gap-3 px-3 py-2.5 cursor-pointer transition-colors ${
                i === selectedIndex ? 'bg-[var(--primary)]/8' : 'hover:bg-[var(--muted)]/60'
              }`}
            >
              {m.isAll ? (
                <div className="w-8 h-8 rounded-lg bg-[var(--primary)]/10 flex items-center justify-center shrink-0">
                  <AtSign size={16} className="text-[var(--primary)]" />
                </div>
              ) : (
                <Avatar
                  userId={m.userId}
                  nickname={m.nickname}
                  avatarUrl={m.avatarUrl}
                  size="xs"
                  badge={badge}
                />
              )}
              <div className="flex-1 min-w-0 flex items-center gap-2">
                <span className="text-[13px] truncate">
                  {m.isAll ? translate('everyone') : emojiText(m.nickname) + ' #' + m.userId}
                </span>
                {m.isAll && (
                  <span className="text-[11px] text-[var(--muted-foreground)] shrink-0 truncate">
                    {translate('notify_all_members')}
                  </span>
                )}
                {isAgent && !m.isAll && (
                  <span className="text-[10px] text-[var(--primary)] bg-[var(--primary)]/10 px-1.5 py-0.5 rounded shrink-0 font-medium leading-none">
                    {badge === 'system-agent' ? translate('official') : 'Agent'}
                  </span>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </FloatingPortal>
  )
}
