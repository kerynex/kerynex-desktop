import { useState, useCallback, type ReactNode } from 'react'
import ConfirmDialog from '@/components/ConfirmDialog'

interface ConfirmOptions {
  message: string
  title?: string
  confirmText?: string
  cancelText?: string
  danger?: boolean
}

type ConfirmFn = (options: ConfirmOptions | string) => Promise<boolean>

export function useConfirm(): [ConfirmFn, ReactNode] {
  const [state, setState] = useState<{
    options: ConfirmOptions
    resolve: (value: boolean) => void
  } | null>(null)

  const confirm: ConfirmFn = useCallback((opts) => {
    const options = typeof opts === 'string' ? { message: opts } : opts
    return new Promise<boolean>((resolve) => {
      setState({ options, resolve })
    })
  }, [])

  const dialog = state ? (
    <ConfirmDialog
      title={state.options.title}
      message={state.options.message}
      confirmText={state.options.confirmText}
      cancelText={state.options.cancelText}
      danger={state.options.danger}
      onConfirm={() => { state.resolve(true); setState(null) }}
      onCancel={() => { state.resolve(false); setState(null) }}
    />
  ) : null

  return [confirm, dialog]
}
