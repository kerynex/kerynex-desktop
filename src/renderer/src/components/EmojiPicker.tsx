import { useState, useRef, useEffect } from 'react'
import { Smile } from 'lucide-react'
import EmojiPicker, { Theme } from 'emoji-picker-react'
import { FloatingPortal } from '@floating-ui/react'
import { useFloatingPopover } from '@/hooks/useFloatingPopover'
import { emojiURL } from '@/lib/emoji'
import { t as translate } from '@/lib/i18n'

const pickerStyle = { '--epr-emoji-size': '32px' } as React.CSSProperties

interface EmojiPickerProps {
  onSelect: (emoji: string) => void
  inputRef?: React.RefObject<HTMLInputElement | HTMLTextAreaElement | null>
}

export default function EmojiPickerWrapper({ onSelect, inputRef }: EmojiPickerProps) {
  const [open, setOpen] = useState(false)
  const [mounted, setMounted] = useState(false)
  const anchorRef = useRef<HTMLDivElement>(null)
  const floatingRef = useRef<HTMLDivElement>(null)

  const { refs, floatingStyle } = useFloatingPopover({
    anchorRef,
    placement: 'top-start',
    distance: 8,
    open
  })

  useEffect(() => {
    if (!open) return
    const handler = (e: MouseEvent) => {
      const target = e.target as Node
      if (anchorRef.current?.contains(target) || floatingRef.current?.contains(target)) return
      setOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [open])

  const isDark =
    document.documentElement.classList.contains('dark') ||
    window.matchMedia('(prefers-color-scheme: dark)').matches

  return (
    <div ref={anchorRef}>
      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          if (!mounted) setMounted(true)
          setOpen(!open)
        }}
        aria-label={translate('emoji_picker')}
        className="cursor-pointer p-1.5 rounded-lg hover:bg-[var(--muted)] transition-colors text-[var(--muted-foreground)]"
      >
        <Smile size={20} />
      </button>
      {mounted && (
        <FloatingPortal>
          <div
            ref={(node) => {
              floatingRef.current = node
              refs.setFloating(node)
            }}
            style={{ ...floatingStyle, display: open ? undefined : 'none' }}
            className="z-floating"
            onMouseDown={(e) => {
              const target = e.target as HTMLElement
              if (target.tagName !== 'INPUT' && target.tagName !== 'TEXTAREA') {
                e.preventDefault()
              }
            }}
          >
            <EmojiPicker
              getEmojiUrl={emojiURL}
              style={pickerStyle}
              onEmojiClick={(emojiObject) => {
                onSelect(emojiObject.emoji)
                setOpen(false)
                requestAnimationFrame(() => inputRef?.current?.focus())
              }}
              theme={isDark ? Theme.DARK : Theme.LIGHT}
              autoFocusSearch={false}
              previewConfig={{ showPreview: false }}
              skinTonesDisabled
              lazyLoadEmojis
            />
          </div>
        </FloatingPortal>
      )}
    </div>
  )
}
