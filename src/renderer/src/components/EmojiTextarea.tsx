import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type RefObject
} from 'react'
import { emojiText } from '@/lib/emoji'

const mirroredInk =
  'text-transparent [-webkit-text-fill-color:transparent] caret-[var(--foreground)] ' +
  'selection:bg-[var(--primary)]/25 selection:text-transparent ' +
  'forced-colors:text-[color:CanvasText] forced-colors:[-webkit-text-fill-color:currentColor]'

type Props = Omit<ComponentPropsWithoutRef<'textarea'>, 'value'> & {
  ref: RefObject<HTMLTextAreaElement | null>
  value: string
}

export default function EmojiTextarea({
  ref,
  value,
  className = '',
  onCompositionStart,
  onCompositionEnd,
  ...props
}: Props) {
  const [composing, setComposing] = useState(false)
  const mirror = useRef<HTMLDivElement>(null)
  const content = useMemo(() => (composing ? value : emojiText(value, true)), [composing, value])
  const mirrored = typeof content !== 'string'
  const layout = `${className} whitespace-pre-wrap [overflow-wrap:break-word]`

  const align = useCallback(() => {
    const input = ref.current
    const layer = mirror.current
    if (!input || !layer) return
    // Match the writable width even when the native scrollbar takes up space.
    layer.style.width = `${input.clientWidth}px`
    layer.style.transform = `translate(${-input.scrollLeft}px, ${-input.scrollTop}px)`
  }, [ref])

  useLayoutEffect(align, [align, content])
  useLayoutEffect(() => {
    const input = ref.current
    if (!mirrored || !input) return
    const observer = new ResizeObserver(align)
    observer.observe(input)
    input.addEventListener('scroll', align)
    return () => {
      observer.disconnect()
      input.removeEventListener('scroll', align)
    }
  }, [align, mirrored, ref])

  return (
    <div className="relative">
      {mirrored && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 overflow-hidden select-none forced-colors:hidden"
        >
          <div ref={mirror} className={layout}>
            {content}
          </div>
        </div>
      )}
      <textarea
        {...props}
        ref={ref}
        value={value}
        className={`${layout} relative block ${mirrored ? mirroredInk : ''}`}
        onCompositionStart={(event) => {
          setComposing(true)
          onCompositionStart?.(event)
        }}
        onCompositionEnd={(event) => {
          setComposing(false)
          onCompositionEnd?.(event)
        }}
      />
    </div>
  )
}
