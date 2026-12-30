import { useEffect, useMemo, type CSSProperties } from 'react'
import { useFloating, autoUpdate, offset, flip, shift } from '@floating-ui/react'
import type { Placement, VirtualElement } from '@floating-ui/react'

interface UseFloatingPopoverOptions {
  /** Anchor element ref — used for ref-based anchoring (popovers anchored to a button/avatar) */
  anchorRef?: React.RefObject<HTMLElement | null>
  /** Anchor coordinates — used for virtual anchoring (right-click menus at mouse position) */
  anchorCoords?: { x: number; y: number }
  /** Preferred placement — defaults to 'bottom-start' */
  placement?: Placement
  /** Distance from anchor in px — defaults to 4 */
  distance?: number
  /** Whether the popover is currently open — controls autoUpdate lifecycle */
  open: boolean
}

interface UseFloatingPopoverReturn {
  refs: {
    setReference: (node: HTMLElement | null) => void
    setPositionReference: (node: VirtualElement | null) => void
    setFloating: (node: HTMLElement | null) => void
  }
  floatingStyle: CSSProperties
}

export function useFloatingPopover({
  anchorRef,
  anchorCoords,
  placement = 'bottom-start',
  distance = 4,
  open,
}: UseFloatingPopoverOptions): UseFloatingPopoverReturn {
  const isRefBased = anchorRef != null && anchorCoords == null

  const virtualElement: VirtualElement = useMemo(() => ({
    getBoundingClientRect() {
      const x = anchorCoords?.x ?? 0
      const y = anchorCoords?.y ?? 0
      return { x, y, width: 0, height: 0, top: y, bottom: y, left: x, right: x }
    },
  }), [anchorCoords])

  const { refs, floatingStyles } = useFloating({
    placement,
    middleware: [offset(distance), flip(), shift({ padding: 8 })],
    whileElementsMounted: isRefBased && open ? autoUpdate : undefined,
  })

  // Set reference element via refs API (not the `elements` option)
  // to support both real DOM elements and virtual elements
  useEffect(() => {
    if (isRefBased) {
      const el = anchorRef?.current
      if (el) refs.setReference(el)
    } else {
      refs.setPositionReference(virtualElement)
    }
  }, [isRefBased, anchorRef, refs, virtualElement])

  // Floating UI returns `position: absolute` by default; we need `fixed` for portal rendering
  const floatingStyle: CSSProperties = {
    ...floatingStyles,
    position: 'fixed',
  }

  return { refs, floatingStyle }
}
