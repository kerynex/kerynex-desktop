import { useState, useEffect, useRef, useCallback } from 'react'
import { Check, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { t as translate } from '@/lib/i18n'

interface Props {
  creating: boolean
  onClose: () => void
  onCreate: (data: { username: string; name: string; signature: string }) => void
}

export default function CreateAgentDialog({ creating, onClose, onCreate }: Props) {
  const [username, setUsername] = useState('')
  const [name, setName] = useState('')
  const [signature, setSignature] = useState('')
  const dialogRef = useRef<HTMLDivElement>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)

  const submit = () => {
    if (!username.trim() || !name.trim()) {
      toast.error(translate('enter_username_and_name'))
      return
    }
    onCreate({ username: username.trim(), name: name.trim(), signature: signature.trim() })
  }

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

  // Focus management and keyboard handling
  useEffect(() => {
    previousFocusRef.current = document.activeElement as HTMLElement
    dialogRef.current?.focus()

    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      handleTabTrap(e)
    }
    window.addEventListener('keydown', handler)
    return () => {
      window.removeEventListener('keydown', handler)
      previousFocusRef.current?.focus()
    }
  }, [onClose, handleTabTrap])

  return (
    <div className="fixed inset-0 z-modal flex items-center justify-center bg-black/50" onClick={onClose}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={translate('create_agent')}
        tabIndex={-1}
        className="w-[420px] rounded-xl bg-[var(--popover)] border border-[var(--popover-border)] shadow-popover outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-4 border-b flex items-center justify-between">
          <div className="text-sm font-medium">{translate('create_agent')}</div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-[var(--muted)]">×</button>
        </div>
        <div className="p-4 space-y-3">
          <Field label={translate('username')} value={username} onChange={setUsername} placeholder="agent_name" />
          <Field label={translate('name')} value={name} onChange={setName} placeholder={translate('agent_display_name')} />
          <label className="block">
            <span className="text-xs text-[var(--muted-foreground)]">{translate('description')}</span>
            <textarea
              value={signature}
              onChange={(e) => setSignature(e.target.value)}
              rows={3}
              className="mt-1 w-full rounded-lg bg-[var(--muted)] px-3 py-2 text-sm outline-none resize-none"
              placeholder={translate('what_this_agent_can_do')}
            />
          </label>
        </div>
        <div className="p-4 border-t flex justify-end gap-2">
          <button onClick={onClose} className="h-9 px-4 rounded-lg border text-xs hover:bg-[var(--muted)]">{translate('cancel')}</button>
          <button
            onClick={submit}
            disabled={creating}
            className="h-9 px-4 rounded-lg bg-[var(--primary)] text-[var(--primary-foreground)] text-xs font-medium flex items-center gap-1.5 disabled:opacity-50"
          >
            {creating ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
            {translate('create')}
          </button>
        </div>
      </div>
    </div>
  )
}

function Field({ label, value, onChange, placeholder }: {
  label: string
  value: string
  onChange: (value: string) => void
  placeholder: string
}) {
  return (
    <label className="block">
      <span className="text-xs text-[var(--muted-foreground)]">{label}</span>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 w-full h-9 rounded-lg bg-[var(--muted)] px-3 text-sm outline-none"
        placeholder={placeholder}
      />
    </label>
  )
}
