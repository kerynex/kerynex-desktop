import Safety from '@/components/Safety'
import ServiceNotices from '@/components/ServiceNotices'
import { useEffect, useState } from 'react'
import appIcon from '@/assets/kerynex.svg'
import {
  ShieldCheck,
  Ban,
  MonitorSmartphone,
  Bell,
  Info,
  RefreshCw,
  Download,
  Bug,
  FolderOpen,
  Languages,
  ServerCog
} from 'lucide-react'
import { useNotificationStore } from '@/lib/stores/notification-store'
import { useUpdateStore, checkForUpdates } from '@/lib/stores/update-store'
import { useContactStore } from '@/lib/stores/contact-store'
import { useUserStore } from '@/lib/stores/user-store'
import { contactClient } from '@/lib/network/rpc-client'
import { logger } from '@/lib/logger'
import { toastRpcError } from '@/lib/rpc-error'
import ToggleSwitch from '@/components/ToggleSwitch'
import Avatar from '@/components/Avatar'
import { useI18n } from '@/lib/i18n'
import ServiceConfigEditor from '@/components/ServiceConfigEditor'

import DevicesSection from './DevicesSection'

type Section = 'safety' | 'devices' | 'notification' | 'blocked' | 'language' | 'server' | 'debug' | 'about'

export default function Settings() {
  const { t } = useI18n()
  const [section, setSection] = useState<Section>('notification')

  const navItems = [
    { icon: Bell, label: t('settings.notifications'), section: 'notification' as Section },
    { icon: MonitorSmartphone, label: t('settings.devices'), section: 'devices' as Section },
    { icon: ShieldCheck, label: t('safety'), section: 'safety' as Section },
    { icon: Ban, label: t('settings.blocked'), section: 'blocked' as Section },
    { icon: Languages, label: t('language.label'), section: 'language' as Section },
    { icon: ServerCog, label: t('serverConfig.nav'), section: 'server' as Section },
    { icon: Bug, label: t('settings.debug'), section: 'debug' as Section },
    { icon: Info, label: t('settings.about'), section: 'about' as Section }
  ]

  return (
    <div className="flex-1 flex min-w-0 h-full">
      <aside className="w-[280px] bg-[var(--background)] flex flex-col shrink-0 border-r border-[var(--border)]">
        <div className="p-3 text-sm font-medium">{t('common.settings')}</div>
        <div className="flex-1 overflow-y-auto">
          {navItems.map(({ icon: Icon, label, section: s }) => (
            <button
              type="button"
              key={s}
              onClick={() => setSection(s)}
              className={`flex items-center gap-2.5 px-4 py-2.5 text-[13px] cursor-pointer transition-colors w-full text-left ${
                section === s
                  ? 'bg-[var(--primary)]/8 text-[var(--primary)]'
                  : 'hover:bg-[var(--muted)]/50'
              }`}
            >
              <Icon size={18} />
              {label}
            </button>
          ))}
        </div>
      </aside>

      <main className="flex-1 overflow-y-auto bg-[var(--background)] p-6">
        {section === 'notification' && <NotificationSection />}
        {section === 'safety' && <Safety />}
        {section === 'devices' && <DevicesSection />}
        {section === 'blocked' && <BlockedUsersSection />}
        {section === 'language' && <LanguageSection />}
        {section === 'server' && <ServerSection />}
        {section === 'debug' && <DebugSection />}
        {section === 'about' && <AboutSection />}
      </main>
    </div>
  )
}

function ServerSection() {
  const { t } = useI18n()
  return (
    <div className="mx-auto max-w-[520px] pt-8">
      <h3 className="mb-1 text-[15px] font-semibold">{t('serverConfig.title')}</h3>
      <p className="mb-5 text-xs text-[var(--muted-foreground)]">
        {t('serverConfig.settingsDescription')}
      </p>
      <ServiceConfigEditor sessionActive />
    </div>
  )
}

function BlockedUsersSection() {
  const { t } = useI18n()
  const blockedUsers = useContactStore((s) => s.blockedUsers)
  const getUserDisplay = useUserStore((s) => s.getUserDisplay)
  const [unblocking, setUnblocking] = useState<Set<number>>(new Set())

  const handleUnblock = async (userId: number) => {
    setUnblocking((s) => new Set(s).add(userId))
    try {
      await contactClient.unblockUser({ targetUserId: userId })
      useContactStore.getState().removeBlockedUser(userId)
      await window.api.db.blockedUsers.delete(userId)
    } catch (err) {
      logger.error('Settings', 'Unblock failed', err)
      toastRpcError(err, t('settings.unblockFailed'))
    } finally {
      setUnblocking((s) => {
        const next = new Set(s)
        next.delete(userId)
        return next
      })
    }
  }

  return (
    <div className="max-w-[420px] mx-auto pt-8">
      <h3 className="text-[15px] font-semibold mb-4">
        {t('settings.blockedTitle', { count: blockedUsers.length })}
      </h3>
      {blockedUsers.length === 0 ? (
        <div className="text-sm text-[var(--muted-foreground)] text-center py-8">
          {t('settings.blockedEmpty')}
        </div>
      ) : (
        <div className="space-y-2">
          {blockedUsers.map((b) => {
            const d = getUserDisplay(b.user_id)
            return (
              <div
                key={b.user_id}
                className="flex items-center gap-3 p-3 rounded-xl bg-[var(--muted)]"
              >
                <Avatar
                  userId={b.user_id}
                  nickname={d.nickname}
                  avatarUrl={d.avatar_url}
                  size="md"
                />
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium">{d.nickname}</div>
                </div>
                <button
                  onClick={() => handleUnblock(b.user_id)}
                  disabled={unblocking.has(b.user_id)}
                  className="px-3 py-1.5 bg-[var(--muted)] border rounded-lg text-xs hover:opacity-80 disabled:opacity-50"
                >
                  {unblocking.has(b.user_id) ? t('common.removing') : t('common.remove')}
                </button>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

function DebugSection() {
  const { t } = useI18n()
  const handleOpenLogFolder = async () => {
    const userDataPath = await window.api.getUserDataPath()
    await window.api.shell.openPath(`${userDataPath}/logs`)
  }

  return (
    <div className="max-w-[420px] mx-auto pt-8">
      <h3 className="text-[15px] font-semibold mb-4">{t('settings.debug')}</h3>
      <div className="flex items-center justify-between py-3 border-b border-[var(--border)]">
        <div>
          <div className="text-[13px]">{t('settings.logs')}</div>
          <div className="text-xs text-[var(--muted-foreground)]">{t('settings.logsDesc')}</div>
        </div>
        <button
          onClick={handleOpenLogFolder}
          className="flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-md bg-[var(--muted)]/50 hover:bg-[var(--muted)] transition-colors"
        >
          <FolderOpen size={14} />
          {t('settings.openLogFolder')}
        </button>
      </div>
    </div>
  )
}

function NotificationSection() {
  const { t } = useI18n()
  const enabled = useNotificationStore((s) => s.enabled)
  const soundEnabled = useNotificationStore((s) => s.soundEnabled)
  const setEnabled = useNotificationStore((s) => s.setEnabled)
  const setSoundEnabled = useNotificationStore((s) => s.setSoundEnabled)

  return (
    <div className="max-w-[420px] mx-auto pt-8">
      <h3 className="text-[15px] font-semibold mb-4">{t('settings.notifications')}</h3>
      <div className="flex items-center justify-between py-3 border-b border-[var(--border)]">
        <div>
          <div className="text-[13px]">{t('settings.newMessageNotification')}</div>
          <div className="text-xs text-[var(--muted-foreground)]">
            {t('settings.newMessageNotificationDesc')}
          </div>
        </div>
        <ToggleSwitch
          checked={enabled}
          onChange={() => setEnabled(!enabled)}
          ariaLabel={t('settings.newMessageNotification')}
        />
      </div>
      <div className="flex items-center justify-between py-3 border-b border-[var(--border)]">
        <div>
          <div className="text-[13px]">{t('settings.messageSound')}</div>
          <div className="text-xs text-[var(--muted-foreground)]">
            {t('settings.messageSoundDesc')}
          </div>
        </div>
        <ToggleSwitch
          checked={soundEnabled}
          onChange={() => setSoundEnabled(!soundEnabled)}
          ariaLabel={t('settings.messageSound')}
        />
      </div>
    </div>
  )
}

function LanguageSection() {
  const { locale, supportedLocales, getLocaleLabel, setLocale, t } = useI18n()

  return (
    <div className="max-w-[420px] mx-auto pt-8">
      <h3 className="text-[15px] font-semibold mb-4">{t('language.label')}</h3>
      <div className="flex items-center justify-between py-3 border-b border-[var(--border)]">
        <div>
          <div className="text-[13px]">{t('language.label')}</div>
          <div className="text-xs text-[var(--muted-foreground)]">{t('settings.languageDesc')}</div>
        </div>
        <select
          value={locale}
          onChange={(event) => void setLocale(event.target.value as typeof locale)}
          className="h-8 rounded-md border border-[var(--border)] bg-[var(--background)] px-2 text-xs outline-none"
        >
          {supportedLocales.map((item) => (
            <option key={item} value={item}>
              {getLocaleLabel(item)}
            </option>
          ))}
        </select>
      </div>
    </div>
  )
}

function AboutSection() {
  const { t } = useI18n()
  const [appVersion, setAppVersion] = useState('')
  const updateInfo = useUpdateStore((s) => s.info)
  const checking = useUpdateStore((s) => s.checking)

  useEffect(() => {
    window.api
      .getVersion()
      .then(setAppVersion)
      .catch(() => {})
  }, [])

  const handleDownload = () => {
    if (updateInfo?.downloadUrl) {
      window.open(updateInfo.downloadUrl, '_blank')
    }
  }

  return (
    <div className="max-w-[420px] mx-auto pt-8">
      <div className="flex flex-col items-center py-8">
        <img src={appIcon} width={64} height={64} className="mb-4 select-none" alt="" />
        <div className="text-lg font-semibold">Kerynex IM</div>
        <div className="text-sm text-[var(--muted-foreground)] mt-1">
          {t('common.version', { version: appVersion })}
        </div>

        <ServiceNotices />
        {/* Update status */}
        <div className="mt-3 flex flex-col items-center gap-2">
          {updateInfo?.hasUpdate ? (
            <button
              onClick={handleDownload}
              className="flex items-center gap-1.5 text-xs text-[var(--primary)] hover:opacity-80 transition-opacity"
            >
              <Download size={13} />
              {t('settings.updateAvailable', { version: updateInfo.latestVersion })}
            </button>
          ) : updateInfo?.latestVersion ? (
            <div className="text-xs text-[var(--muted-foreground)]">{t('settings.upToDate')}</div>
          ) : null}
          {updateInfo?.latestVersion === '' ? (
            <div className="text-xs text-[var(--muted-foreground)]">{t('settings.updatesDisabled')}</div>
          ) : (
            <button
              onClick={checkForUpdates}
              disabled={checking}
              className="flex items-center gap-1.5 text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors disabled:opacity-50"
            >
              <RefreshCw size={12} className={checking ? 'animate-spin' : ''} />
              {checking ? t('settings.checking') : t('settings.checkUpdates')}
            </button>
          )}
        </div>

        <div className="text-xs text-[var(--muted-foreground)] mt-4">{t('settings.slogan')}</div>
        <div className="text-xs text-[var(--muted-foreground)] mt-1">Kerynex</div>
      </div>
    </div>
  )
}
