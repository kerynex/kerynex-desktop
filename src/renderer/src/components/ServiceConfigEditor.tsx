import { useEffect, useState } from 'react'
import { Loader2, RotateCcw, Server, Wifi } from 'lucide-react'
import { isDesktopServiceAllowed, type ResolvedServiceConfig } from '@shared/service-config'
import { setApiBaseUrl } from '@/lib/network/rpc-client'
import { useClientConfigStore } from '@/lib/stores/client-config-store'
import { useConfirm } from '@/hooks/useConfirm'
import { useI18n } from '@/lib/i18n'
import { logger } from '@/lib/logger'

interface ServiceConfigEditorProps {
  sessionActive?: boolean
  onApplied?: () => void
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export default function ServiceConfigEditor({
  sessionActive = false,
  onApplied
}: ServiceConfigEditorProps) {
  const { t } = useI18n()
  const [confirm, confirmDialog] = useConfirm()
  const applyResolvedConfig = useClientConfigStore((state) => state.applyResolvedConfig)
  const discoveredWsUrl = useClientConfigStore((state) => state.gatewayWsUrl)
  const loginConfig = useClientConfigStore((state) => state.loginConfig)
  const [currentApiBaseUrl, setCurrentApiBaseUrl] = useState('')
  const [defaultApiBaseUrl, setDefaultApiBaseUrl] = useState('')
  const [apiBaseUrl, setApiBaseUrlInput] = useState('')
  const [result, setResult] = useState<ResolvedServiceConfig | null>(null)
  const [blocked, setBlocked] = useState(false)
  const [loading, setLoading] = useState(true)
  const [testing, setTesting] = useState(false)
  const [applying, setApplying] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    window.api.network
      .getConfig()
      .then((config) => {
        if (cancelled) return
        setBlocked(config.blocked)
        setCurrentApiBaseUrl(config.apiBaseUrl)
        setDefaultApiBaseUrl(config.defaultApiBaseUrl)
        setApiBaseUrlInput(config.apiBaseUrl)
      })
      .catch((err) => {
        if (!cancelled) setError(getErrorMessage(err))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const testConnection = async (): Promise<ResolvedServiceConfig | null> => {
    if (!isDesktopServiceAllowed(apiBaseUrl, import.meta.env.DEV)) {
      setError(t('serverConfig.invalidAddress'))
      setResult(null)
      return null
    }
    setTesting(true)
    setError('')
    try {
      const resolved = await window.api.network.testConfig(apiBaseUrl)
      setApiBaseUrlInput(resolved.apiBaseUrl)
      setResult(resolved)
      return resolved
    } catch (err) {
      logger.warn('ServiceConfig', 'Service configuration test failed', err)
      setResult(null)
      setError(`${t('serverConfig.testFailed')}: ${getErrorMessage(err)}`)
      return null
    } finally {
      setTesting(false)
    }
  }

  const applyConfig = async () => {
    const resolved = await testConnection()
    if (!resolved) return

    const willSwitchServer = resolved.apiBaseUrl !== currentApiBaseUrl
    if (blocked || (sessionActive && willSwitchServer)) {
      const accepted = await confirm({
        title: t('serverConfig.switchTitle'),
        message: t('serverConfig.switchMessage'),
        confirmText: t('serverConfig.switchConfirm')
      })
      if (!accepted) return
    }

    setApplying(true)
    setError('')
    try {
      const applied = await window.api.network.applyConfig({
        apiBaseUrl: resolved.apiBaseUrl,
        resetSession: blocked || (sessionActive && willSwitchServer)
      })
      setApiBaseUrl(applied.apiBaseUrl)
      applyResolvedConfig(applied)
      setBlocked(false)
      setCurrentApiBaseUrl(applied.apiBaseUrl)
      setDefaultApiBaseUrl(applied.defaultApiBaseUrl)
      setResult(applied)
      logger.info('ServiceConfig', `API base URL applied: ${applied.apiBaseUrl}`)
      onApplied?.()
      if (applied.sessionReset) window.auth.logout()
    } catch (err) {
      logger.error('ServiceConfig', 'Failed to apply service configuration', err)
      setError(`${t('serverConfig.applyFailed')}: ${getErrorMessage(err)}`)
    } finally {
      setApplying(false)
    }
  }

  const effectiveWsUrl = result?.gatewayWsUrl ?? discoveredWsUrl
  const effectiveLogin = result?.login ?? loginConfig
  const loginMethods = [
    effectiveLogin?.emailEnabled ? t('serverConfig.email') : null,
    effectiveLogin?.phoneEnabled ? t('serverConfig.phone') : null
  ].filter(Boolean)

  if (loading) {
    return (
      <div className="flex items-center justify-center py-10 text-[var(--muted-foreground)]">
        <Loader2 size={18} className="animate-spin" />
      </div>
    )
  }

  return (
    <div className="space-y-5">
      <div>
        <label htmlFor="api-base-url" className="text-[13px] font-medium">
          {t('serverConfig.apiLabel')}
        </label>
        <p className="mt-1 text-xs leading-relaxed text-[var(--muted-foreground)]">
          {t('serverConfig.apiDescription')}
        </p>
        <input
          id="api-base-url"
          type="url"
          value={apiBaseUrl}
          onChange={(event) => {
            setApiBaseUrlInput(event.target.value)
            setResult(null)
            setError('')
          }}
          className="mt-2 h-9 w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 font-mono text-xs outline-none focus:border-[var(--primary)]"
          placeholder="https://api.example.com"
          spellCheck={false}
          autoCapitalize="none"
        />
        <div className="mt-2 flex items-center justify-between gap-3 text-[11px] text-[var(--muted-foreground)]">
          <span className="truncate">
            {t('serverConfig.defaultAddress', { server: defaultApiBaseUrl })}
          </span>
          <button
            type="button"
            onClick={() => {
              setApiBaseUrlInput(defaultApiBaseUrl)
              setResult(null)
              setError('')
            }}
            className="flex shrink-0 items-center gap-1 hover:text-[var(--foreground)]"
          >
            <RotateCcw size={12} />
            {t('serverConfig.useDefault')}
          </button>
        </div>
      </div>

      <div className="rounded-xl border border-[var(--border)] bg-[var(--muted)]/30 p-3.5">
        <div className="flex items-start gap-2.5">
          <Server size={16} className="mt-0.5 shrink-0 text-[var(--primary)]" />
          <div className="min-w-0 flex-1">
            <div className="text-xs font-medium">{t('serverConfig.discoveredConfig')}</div>
            <div className="mt-1 text-[11px] leading-relaxed text-[var(--muted-foreground)]">
              {t('serverConfig.discoveryHint')}
            </div>
            <dl className="mt-3 space-y-2 text-xs">
              <div className="grid grid-cols-[100px_minmax(0,1fr)] gap-2">
                <dt className="text-[var(--muted-foreground)]">{t('serverConfig.wsLabel')}</dt>
                <dd className="break-all font-mono">{effectiveWsUrl || t('common.unset')}</dd>
              </div>
              <div className="grid grid-cols-[100px_minmax(0,1fr)] gap-2">
                <dt className="text-[var(--muted-foreground)]">{t('serverConfig.loginMethods')}</dt>
                <dd>{loginMethods.length ? loginMethods.join(' / ') : t('serverConfig.none')}</dd>
              </div>
            </dl>
          </div>
        </div>
      </div>

      {result && (
        <div className="flex items-center gap-2 text-xs text-emerald-600 dark:text-emerald-400">
          <Wifi size={14} />
          {t('serverConfig.connectionSuccess')}
        </div>
      )}
      {error && <p className="break-words text-xs text-red-500 dark:text-red-400">{error}</p>}

      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={() => void testConnection()}
          disabled={testing || applying || !apiBaseUrl.trim()}
          className="flex items-center gap-1.5 rounded-lg border border-[var(--border)] px-3.5 py-2 text-xs hover:bg-[var(--muted)] disabled:opacity-50"
        >
          {testing && <Loader2 size={13} className="animate-spin" />}
          {testing ? t('serverConfig.testing') : t('serverConfig.test')}
        </button>
        <button
          type="button"
          onClick={() => void applyConfig()}
          disabled={testing || applying || !apiBaseUrl.trim()}
          className="flex items-center gap-1.5 rounded-lg bg-[var(--primary)] px-3.5 py-2 text-xs font-medium text-[var(--primary-foreground)] hover:opacity-90 disabled:opacity-50"
        >
          {applying && <Loader2 size={13} className="animate-spin" />}
          {applying ? t('serverConfig.applying') : t('serverConfig.apply')}
        </button>
      </div>
      {confirmDialog}
    </div>
  )
}

export function ServiceConfigDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n()
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  return (
    <div
      className="fixed inset-0 z-modal flex items-center justify-center bg-black/50"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="service-config-title"
        className="w-[500px] rounded-2xl border border-[var(--border)] bg-[var(--popover)] p-6 shadow-xl"
      >
        <div className="mb-5 flex items-center justify-between">
          <h3 id="service-config-title" className="text-[15px] font-semibold">
            {t('serverConfig.title')}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md px-2 py-1 text-xs text-[var(--muted-foreground)] hover:bg-[var(--muted)]"
          >
            {t('common.close')}
          </button>
        </div>
        <ServiceConfigEditor onApplied={onClose} />
      </div>
    </div>
  )
}
