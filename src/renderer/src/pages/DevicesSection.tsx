import { useCallback, useEffect, useRef, useState } from 'react'
import type { Device } from '@gen/api/v1/user_service_pb'
import { useConfirm } from '@/hooks/useConfirm'
import { deviceLabel, orderedDevices, stillRemovable } from '@/lib/devices'
import { useI18n } from '@/lib/i18n'
import { userClient } from '@/lib/network/rpc-client'
import { useAuthStore } from '@/lib/stores/auth-store'

function login(row: Device, fallback: string) {
  const date = new Date(Number(row.loginAt))
  return row.loginAt > 0n && Number.isFinite(date.getTime()) ? date.toLocaleString() : fallback
}

export default function DevicesSection() {
  const owner = useAuthStore((state) => state.userId)
  return owner ? <DeviceList key={owner} owner={owner} /> : null
}

function DeviceList({ owner }: { owner: number }) {
  const { t } = useI18n()
  const [confirm, dialog] = useConfirm()
  const [rows, setRows] = useState<Device[]>([])
  const [status, setStatus] = useState<'busy' | 'ready' | 'error' | 'changed'>('busy')
  const pending = useRef<AbortController | null>(null)

  const update = useCallback(async (selected?: Device) => {
    if (pending.current || useAuthStore.getState().userId !== owner) return
    const controller = new AbortController()
    pending.current = controller
    const { signal } = controller
    const active = () => !signal.aborted && useAuthStore.getState().userId === owner
    const load = async () =>
      orderedDevices((await userClient.listDevices({}, { signal, timeoutMs: 10000 })).devices)
    try {
      if (selected) {
        const name = deviceLabel(selected, t('settings.unknownDevice'))
        const time = login(selected, t('settings.unknownLogin'))
        const accepted = await confirm({
          title: t('settings.removeDevice'),
          message: t('settings.removeDevicePrompt', { name: name + ' (' + time + ')' }),
          confirmText: t('common.remove'),
          danger: true
        })
        if (!accepted || !active()) return
      }
      setStatus('busy')
      let list = await load()
      if (!active()) return
      if (selected) {
        if (!stillRemovable(list, selected)) {
          setRows(list)
          setStatus('changed')
          return
        }
        await userClient.removeDevice(
          { deviceId: selected.deviceId, sessionId: selected.sessionId },
          { signal, timeoutMs: 10000 }
        )
        if (!active()) return
        list = await load()
        if (!active()) return
      }
      setRows(list)
      setStatus('ready')
    } catch {
      if (active()) {
        setRows([])
        setStatus('error')
      }
    } finally {
      if (pending.current === controller) pending.current = null
    }
  }, [owner, confirm, t])

  useEffect(() => {
    void update()
    return () => {
      pending.current?.abort()
      pending.current = null
    }
  }, [update])

  return (
    <div className="mx-auto max-w-[520px] pt-8">
      <div className="flex items-center justify-between">
        <h3 className="text-[15px] font-semibold">{t('settings.devices')}</h3>
        <button type="button" className="cursor-pointer text-xs text-[var(--primary)] disabled:opacity-50"
          disabled={status === 'busy'} onClick={() => void update()}>
          {t('settings.refreshDevices')}
        </button>
      </div>
      <p className="mt-1 mb-4 text-xs text-[var(--muted-foreground)]">{t('settings.deviceHint')}</p>
      <div role="status" className="text-sm">
        {status === 'busy' && t('common.loading')}
        {status === 'error' && t('settings.deviceError')}
        {status === 'changed' && t('settings.deviceChanged')}
        {status === 'ready' && !rows.length && t('settings.noDevices')}
      </div>
      {rows.map((row) => (
        <div key={row.deviceId} className="flex items-center justify-between gap-3 border-b border-[var(--border)] py-3">
          <div className="min-w-0">
            <div className="truncate text-[13px] font-medium"><bdi>{deviceLabel(row, t('settings.unknownDevice'))}</bdi></div>
            <time className="text-xs text-[var(--muted-foreground)]">{login(row, t('settings.unknownLogin'))}</time>
          </div>
          {row.isCurrent ? (
            <span className="shrink-0 text-xs text-[var(--primary)]">{t('settings.thisDevice')}</span>
          ) : (
            <button type="button" className="shrink-0 cursor-pointer text-xs text-red-500 disabled:opacity-50"
              disabled={status === 'busy' || !stillRemovable(rows, row)}
              onClick={() => void update(row)}>
              {t('common.remove')}
            </button>
          )}
        </div>
      ))}
      {dialog}
    </div>
  )
}
