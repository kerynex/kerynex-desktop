import { useEffect, useRef, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { useI18n } from '@/lib/i18n'

interface ConfirmDialogProps {
  message: string
  title?: string
  onConfirm: () => void
  onCancel: () => void
  confirmText?: string
  cancelText?: string
  danger?: boolean
}

export default function ConfirmDialog({
  message,
  title,
  onConfirm,
  onCancel,
  confirmText,
  cancelText,
  danger = false
}: ConfirmDialogProps) {
  const { t } = useI18n()
  const overlayRef = useRef<HTMLDivElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)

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

    // Focus the dialog panel
    dialogRef.current?.focus()

    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel()
      // Only trigger confirm on Enter if focus is not inside an input/textarea
      if (e.key === 'Enter') {
        const tag = (document.activeElement as HTMLElement)?.tagName
        if (tag !== 'INPUT' && tag !== 'TEXTAREA') onConfirm()
      }
      handleTabTrap(e)
    }
    window.addEventListener('keydown', handler)
    return () => {
      window.removeEventListener('keydown', handler)
      // Return focus to the element that opened the dialog
      previousFocusRef.current?.focus()
    }
  }, [onConfirm, onCancel, handleTabTrap])

  return createPortal(
    <div
      ref={overlayRef}
      className="fixed inset-0 z-critical-modal flex items-center justify-center bg-black/50"
      onClick={(e) => { if (e.target === overlayRef.current) onCancel() }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={title || t('confirm.defaultTitle')}
        tabIndex={-1}
        className="bg-[var(--popover)] rounded-2xl shadow-popover border border-[var(--popover-border)] w-[340px] p-6 animate-in fade-in zoom-in-95 duration-150 outline-none"
      >
        {title ? (
          <>
            <h3 className="text-[15px] font-semibold text-[var(--foreground)] mb-1.5">{title}</h3>
            <p className="text-[13px] text-[var(--muted-foreground)] leading-relaxed mb-6">{message}</p>
          </>
        ) : (
          <p className="text-[var(--foreground)] text-sm leading-relaxed mb-5">{message}</p>
        )}
        <div className="flex justify-end gap-2.5">
          <button
            onClick={onCancel}
            className="px-4 py-1.5 text-[13px] rounded-lg border border-[var(--border)] bg-[var(--background)] text-[var(--foreground)] hover:bg-[var(--muted)] transition-colors"
          >
            {cancelText ?? t('common.cancel')}
          </button>
          <button
            onClick={onConfirm}
            className={`px-4 py-1.5 text-[13px] rounded-lg text-white transition-colors ${
              danger
                ? 'bg-red-500 hover:bg-red-600'
                : 'bg-[var(--primary)] hover:opacity-90'
            }`}
          >
            {confirmText ?? t('common.confirm')}
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}
