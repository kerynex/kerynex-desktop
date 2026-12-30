import { useEffect, useMemo, useRef, useState } from 'react'
import { Bug, ExternalLink, LoaderCircle, PanelRightOpen, X } from 'lucide-react'
import { useMiniAppManagerStore } from '@/lib/stores/miniapp-manager-store'
import Avatar from '@/components/Avatar'
import { t as translate } from '@/lib/i18n'

function MiniAppIcon({
  userId,
  title,
  iconUrl,
  size = 28
}: {
  userId: number
  title: string
  iconUrl: string
  size?: number
}) {
  return (
    <div className="shrink-0" style={{ width: size, height: size }}>
      <Avatar
        userId={userId}
        nickname={title}
        avatarUrl={iconUrl || null}
        size={size >= 30 ? 'sm' : 'xs'}
      />
    </div>
  )
}

function MiniAppViewport({
  instanceId,
  title
}: {
  instanceId: string
  title: string
}) {
  const slotRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const slot = slotRef.current
    if (!slot) return

    const updateBounds = () => {
      const rect = slot.getBoundingClientRect()
      window.miniApp.setDockBounds(instanceId, {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height)
      })
    }

    void window.miniApp.activateDocked(instanceId)
    updateBounds()

    const resizeObserver = new ResizeObserver(updateBounds)
    resizeObserver.observe(slot)
    window.addEventListener('resize', updateBounds)

    return () => {
      resizeObserver.disconnect()
      window.removeEventListener('resize', updateBounds)
    }
  }, [instanceId])

  return (
    <div ref={slotRef} className="relative flex-1 min-h-0 overflow-hidden bg-white">
      <div className="absolute inset-0 flex items-center justify-center bg-[var(--background)]">
        <div className="flex items-center gap-2 text-sm text-[var(--muted-foreground)]">
          <LoaderCircle size={16} className="animate-spin" />
          <span>{translate('opening_named', { title })}</span>
        </div>
      </div>
    </div>
  )
}

function WindowedSessionState({
  title,
  onFocus,
  onDock
}: {
  title: string
  onFocus: () => void
  onDock: () => void
}) {
  return (
    <div className="flex-1 flex items-center justify-center p-8 bg-[var(--background)]">
      <div className="w-full max-w-[320px] rounded-3xl border bg-[var(--muted)]/40 p-6 space-y-3">
        <div className="text-lg font-medium">{title}</div>
        <p className="text-sm text-[var(--muted-foreground)]">{translate('this_app_is_currently_running')}</p>
        <div className="flex gap-2">
          <button
            onClick={onFocus}
            className="flex-1 flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-sm hover:bg-[var(--muted)] border"
          >
            <ExternalLink size={14} />
              {translate('focus_window')}
          </button>
          <button
            onClick={onDock}
            className="flex-1 flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-sm bg-[var(--primary)] text-[var(--primary-foreground)]"
          >
            <PanelRightOpen size={14} />
              {translate('dock_back')}
          </button>
        </div>
      </div>
    </div>
  )
}

export default function MiniAppManager({ closing = false }: { closing?: boolean }) {
  const sessions = useMiniAppManagerStore((s) => s.sessions)
  const closingSessions = useMiniAppManagerStore((s) => s.closingSessions)
  const activeSessionId = useMiniAppManagerStore((s) => s.activeSessionId)
  const isOpening = useMiniAppManagerStore((s) => s.isOpening)
  const panelWidth = useMiniAppManagerStore((s) => s.panelWidth)
  const activateSession = useMiniAppManagerStore((s) => s.activateSession)
  const closeSession = useMiniAppManagerStore((s) => s.closeSession)
  const undockSession = useMiniAppManagerStore((s) => s.undockSession)
  const dockSession = useMiniAppManagerStore((s) => s.dockSession)
  const focusSessionWindow = useMiniAppManagerStore((s) => s.focusSessionWindow)
  const markWindowClosed = useMiniAppManagerStore((s) => s.markWindowClosed)
  const canInspectMiniApp = import.meta.env.DEV
  const [switcherOpen, setSwitcherOpen] = useState(false)
  const [entered, setEntered] = useState(false)
  const switcherRef = useRef<HTMLDivElement>(null)
  const visibleSessions = sessions.length > 0 ? sessions : closingSessions

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      setEntered(true)
    })
    return () => window.cancelAnimationFrame(frame)
  }, [])

  useEffect(() => {
    const onClosed = (instanceId: string) => markWindowClosed(instanceId)
    return window.miniApp.onWindowClosed(onClosed)
  }, [markWindowClosed])

  useEffect(() => {
    if (!switcherOpen) return
    const handleClick = (event: MouseEvent) => {
      if (switcherRef.current && !switcherRef.current.contains(event.target as Node)) {
        setSwitcherOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [switcherOpen])

  const activeSession = useMemo(
    () => visibleSessions.find((session) => session.instanceId === activeSessionId) ?? visibleSessions[0],
    [visibleSessions, activeSessionId]
  )
  const inactiveSessions = useMemo(
    () => visibleSessions.filter((session) => session.instanceId !== activeSession?.instanceId),
    [visibleSessions, activeSession]
  )

  useEffect(() => {
    if (activeSession?.mode !== 'docked') {
      window.miniApp.hideDocked()
    }
  }, [activeSession?.mode, activeSession?.instanceId])

  if (visibleSessions.length === 0 || !activeSession) return null

  return (
    <aside
      style={{ width: panelWidth, minWidth: panelWidth }}
      className={`border-l bg-[var(--background)] flex flex-col shrink-0 min-w-0 transition-[opacity,transform] duration-200 ease-out ${
        closing || !entered ? 'opacity-0 translate-x-3 pointer-events-none' : 'opacity-100 translate-x-0'
      }`}
    >
      <div className="h-[68px] px-4 border-b flex items-center gap-3 titlebar-no-drag relative z-titlebar-content">
        <div className="relative min-w-0 flex-1" ref={switcherRef}>
          <div className="max-w-full flex items-center rounded-2xl border border-[var(--border)] bg-[var(--background)] shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden">
            <div className="min-w-0 flex flex-1 items-center">
              <button
                onClick={() => setSwitcherOpen((value) => !value)}
                className={`min-w-0 flex flex-1 items-center gap-3 px-3 py-2.5 transition-colors ${
                  switcherOpen ? 'bg-[var(--muted)]/55' : 'hover:bg-[var(--muted)]/60'
                }`}
              >
                <MiniAppIcon
                  userId={activeSession.agentUserId}
                  title={activeSession.title}
                  iconUrl={activeSession.iconUrl}
                  size={30}
                />
                <div className="min-w-0 flex-1 text-left">
                  <div className="truncate text-sm font-medium">{activeSession.title}</div>
                </div>
                <div className="flex items-center ml-1 shrink-0">
                  {inactiveSessions.slice(0, 3).map((session, index) => (
                    <div
                      key={session.instanceId}
                      className="border-2 border-[var(--background)] rounded-xl"
                      style={{ marginLeft: index === 0 ? 0 : -10, zIndex: 10 - index }}
                    >
                      <MiniAppIcon
                        userId={session.agentUserId}
                        title={session.title}
                        iconUrl={session.iconUrl}
                        size={22}
                      />
                    </div>
                  ))}
                </div>
              </button>
              <button
                onClick={() => closeSession(activeSession.instanceId)}
                className="mr-2 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--muted-foreground)] transition-colors hover:bg-[var(--background)] hover:text-[var(--foreground)]"
                title={translate('close_current_app')}
              >
                <X size={14} />
              </button>
            </div>

            <div className="mr-1 flex items-center gap-1 rounded-xl border border-transparent bg-[var(--muted)]/35 px-1 py-1">
              {canInspectMiniApp && (
                <button
                  onClick={() => void window.miniApp.openDevTools(activeSession.instanceId)}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--muted-foreground)] transition-colors hover:bg-[var(--background)] hover:text-[var(--foreground)]"
                  title={translate('open_mini_app_devtools')}
                >
                  <Bug size={15} />
                </button>
              )}
              {activeSession.mode === 'docked' && (
                <button
                  onClick={() => void undockSession(activeSession.instanceId)}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--muted-foreground)] transition-colors hover:bg-[var(--background)] hover:text-[var(--foreground)]"
                  title={translate('open_in_separate_window')}
                >
                  <ExternalLink size={15} />
                </button>
              )}
            </div>
          </div>

          {switcherOpen && (
            <div className="absolute left-0 top-full mt-2 w-[320px] max-w-full rounded-2xl border bg-[var(--background)] shadow-popover p-2">
              {visibleSessions.map((session) => {
                const active = session.instanceId === activeSession.instanceId
                return (
                  <button
                    key={session.instanceId}
                    onClick={() => {
                      activateSession(session.instanceId)
                      setSwitcherOpen(false)
                    }}
                    className={`w-full flex items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors ${
                      active ? 'bg-[var(--primary)]/8' : 'hover:bg-[var(--muted)]'
                    }`}
                  >
                    <MiniAppIcon
                      userId={session.agentUserId}
                      title={session.title}
                      iconUrl={session.iconUrl}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium">{session.title}</div>
                      {session.mode === 'windowed' && (
                        <div className="truncate text-xs text-[var(--muted-foreground)]">{translate('in_separate_window')}</div>
                      )}
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </div>
      </div>

      {activeSession.mode === 'docked' ? (
        <MiniAppViewport
          key={activeSession.instanceId}
          instanceId={activeSession.instanceId}
          title={activeSession.title}
        />
      ) : (
        <WindowedSessionState
          title={activeSession.title}
          onFocus={() => {
            void focusSessionWindow(activeSession.instanceId)
          }}
          onDock={() => dockSession(activeSession.instanceId)}
        />
      )}

      {isOpening && (
        <div className="absolute left-4 bottom-4 rounded-xl border bg-[var(--background)] px-3 py-2 text-sm text-[var(--muted-foreground)] shadow-popover flex items-center gap-2">
          <LoaderCircle size={14} className="animate-spin" />
              {translate('initializing_app')}
        </div>
      )}
    </aside>
  )
}
