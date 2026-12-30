import { useRef, useEffect } from 'react'
import { FloatingPortal } from '@floating-ui/react'
import { useFloatingPopover } from '@/hooks/useFloatingPopover'
import UserProfileCard from '@/components/UserProfileCard'

interface Props {
  userId: number
  position: { x: number; y: number }
  onClose: () => void
}

export default function UserProfilePopover({ userId, position, onClose }: Props) {
  const popoverRef = useRef<HTMLDivElement>(null)

  const { refs, floatingStyle } = useFloatingPopover({
    anchorCoords: position,
    placement: 'right-start',
    distance: 2,
    open: true
  })

  // Close on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        onClose()
      }
    }
    document.addEventListener('mousedown', handler, true)
    return () => document.removeEventListener('mousedown', handler, true)
  }, [onClose])

  return (
    <FloatingPortal>
      <div
        ref={(node) => {
          if (node && refs.setFloating) refs.setFloating(node)
          ;(popoverRef as React.MutableRefObject<HTMLDivElement | null>).current = node
        }}
        style={{ ...floatingStyle, width: 360 }}
        className="z-floating bg-[var(--popover)] border border-[var(--popover-border)] rounded-xl shadow-popover px-6 py-5"
      >
        <UserProfileCard userId={userId} onAction={onClose} compact />
      </div>
    </FloatingPortal>
  )
}
