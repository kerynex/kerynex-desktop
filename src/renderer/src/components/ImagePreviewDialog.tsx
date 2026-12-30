import { useEffect, useMemo, useRef, useCallback } from 'react'
import { X } from 'lucide-react'
import { t as translate } from '@/lib/i18n'

interface ImagePreviewDialogProps {
  file: { name: string; data: Uint8Array; type: string }
  onConfirm: () => void
  onCancel: () => void
}

export default function ImagePreviewDialog({ file, onConfirm, onCancel }: ImagePreviewDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)

  const previewUrl = useMemo(() => {
    const blob = new Blob([file.data.buffer as ArrayBuffer], { type: file.type })
    return URL.createObjectURL(blob)
  }, [file])

  useEffect(() => {
    return () => URL.revokeObjectURL(previewUrl)
  }, [previewUrl])

  // Focus trap handler
  const handleTabTrap = useCallback((e: KeyboardEvent) => {
    if (e.key !== 'Tab' || !dialogRef.current) return
    const focusable = dialogRef.current.querySelectorAll<HTMLElement>(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
    )
    if (focusable.length === 0) return
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (e.shiftKey) {
      if (document.activeElement === first) {
        e.preventDefault()
        last.focus()
      }
    } else {
      if (document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
  }, [])

  useEffect(() => {
    previousFocusRef.current = document.activeElement as HTMLElement
    dialogRef.current?.focus()

    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel()
      handleTabTrap(e)
    }
    window.addEventListener('keydown', handler)
    return () => {
      window.removeEventListener('keydown', handler)
      previousFocusRef.current?.focus()
    }
  }, [onConfirm, onCancel, handleTabTrap])

  const sizeStr = file.data.byteLength < 1024 * 1024
    ? `${(file.data.byteLength / 1024).toFixed(1)} KB`
    : `${(file.data.byteLength / (1024 * 1024)).toFixed(1)} MB`

  return (
    <div className="fixed inset-0 z-modal bg-black/50 flex items-center justify-center" onClick={onCancel}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Preview image"
        tabIndex={-1}
        className="bg-[var(--popover)] rounded-2xl p-5 max-w-md w-full mx-4 shadow-popover border border-[var(--popover-border)] outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-sm font-medium">{translate('send_image')}</h3>
          <button onClick={onCancel} className="p-1 rounded-lg hover:bg-[var(--muted)]">
            <X size={16} />
          </button>
        </div>
        {previewUrl && (
          <img src={previewUrl} className="max-h-64 w-full object-contain rounded-xl mb-3" alt="" />
        )}
        <div className="text-xs text-[var(--muted-foreground)] mb-4">
          {file.name} · {sizeStr}
        </div>
        <div className="flex gap-2 justify-end">
          <button
            onClick={onCancel}
            className="px-4 py-2 text-sm rounded-xl hover:bg-[var(--muted)] transition-colors"
          >
            {translate('cancel')}
          </button>
          <button
            onClick={onConfirm}
            className="px-4 py-2 text-sm rounded-xl bg-[var(--primary)] text-[var(--primary-foreground)] hover:opacity-90 transition-opacity"
          >
            {translate('send')}
          </button>
        </div>
      </div>
    </div>
  )
}
