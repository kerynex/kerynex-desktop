import { useEffect, useRef, useState } from 'react'
import { FloatingPortal } from '@floating-ui/react'
import { useFloatingPopover } from '@/hooks/useFloatingPopover'
import type { AgentCommandInfo } from '@gen/shared/v1/agent_pb'

interface Props {
  commands: AgentCommandInfo[]
  filter: string
  onSelect: (command: string) => void
  onClose: () => void
  anchorRef?: React.RefObject<HTMLElement | null>
}

export default function SlashCommandPicker({ commands, filter, onSelect, onClose, anchorRef }: Props) {
  const [selectedIndex, setSelectedIndex] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)

  const filtered = commands.filter((cmd) =>
    cmd.command.toLowerCase().includes(filter.toLowerCase()) ||
    cmd.description.toLowerCase().includes(filter.toLowerCase())
  )

  const { refs, floatingStyle } = useFloatingPopover({
    anchorRef,
    placement: 'top-start',
    distance: 4,
    open: filtered.length > 0,
  })

  // Keyboard navigation
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setSelectedIndex((i) => (i + 1) % filtered.length)
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        setSelectedIndex((i) => (i - 1 + filtered.length) % filtered.length)
      } else if (e.key === 'Enter' || e.key === 'Tab') {
        if (filtered.length > 0) {
          e.preventDefault()
          onSelect(filtered[selectedIndex].command)
        }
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
    const rows = listRef.current?.querySelectorAll('tr')
    rows?.[selectedIndex]?.scrollIntoView({ block: 'nearest' })
  }, [selectedIndex])

  if (filtered.length === 0) return null

  return (
    <FloatingPortal>
      <div
        ref={(node) => {
          if (node && refs.setFloating) refs.setFloating(node)
          ;(listRef as React.MutableRefObject<HTMLDivElement | null>).current = node
        }}
        style={floatingStyle}
        className="z-floating bg-[var(--popover)] border border-[var(--popover-border)] rounded-xl shadow-popover py-1 max-h-[200px] overflow-y-auto"
      >
        <table className="w-full text-xs">
          <tbody>
            {filtered.map((cmd, i) => (
              <tr
                key={cmd.command}
                onClick={() => onSelect(cmd.command)}
                onMouseEnter={() => setSelectedIndex(i)}
                className={`cursor-pointer transition-colors ${i === selectedIndex ? 'bg-[var(--muted)]' : ''}`}
              >
                <td className="text-[var(--primary)] font-mono pl-3 pr-3 py-2 align-top whitespace-nowrap">{cmd.command}</td>
                <td className="text-[var(--muted-foreground)] pr-3 py-2">{cmd.description}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </FloatingPortal>
  )
}
