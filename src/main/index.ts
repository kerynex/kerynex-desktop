import { app, BrowserWindow, ipcMain, nativeImage, nativeTheme, net, Notification, protocol, screen, session, shell } from 'electron'
import { kerynexInstance } from './app-paths'
import { join } from 'path'
import { pathToFileURL } from 'url'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { openCommonDatabase } from './storage/database'
import { registerIpcHandlers } from './ipc-handlers'
import { isServiceBlocked } from './network-config'
import { getRefreshToken } from './secure-store'
import { clearSession, setSessionExpiredHandler } from './auth-session'
import { stopRealtime } from './realtime-service'
import { resetMainSyncState } from './sync-engine'
import { windowManager } from './window-manager'
import { mainLogger, startLogCleanupSchedule } from './file-logger'
import { createTray, destroyTray, refreshTrayMenu, updateTrayPendingCount } from './tray-manager'
import {
  registerMiniAppIpcHandlers,
  openMiniApp,
  closeMiniApp,
  closeAllMiniApps,
  focusMiniApp,
  openMiniAppDevTools,
  dockMiniApp,
  undockMiniApp,
  setMiniAppDockBounds,
  activateDockedMiniApp,
  hideDockedMiniApps,
  pushThemeToAllMiniApps,
  type MiniAppLaunchParams
} from './miniapp-manager'
import { installProcessErrorHandlers } from './process-errors'
import { getLocalePreference, setLocalePreference } from './app-preferences'
import { normalizeLocale, setCurrentLocale, type Locale } from '../shared/i18n'
import { setNotificationPreferences } from './notification-preferences'

installProcessErrorHandlers()

// Register custom protocol scheme before app is ready
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'local-media',
    privileges: { standard: false, secure: true, supportFetchAPI: true, stream: true }
  }
])

// Window name constants
const WIN_LOGIN = 'login'
const WIN_MAIN = 'main'
const WIN_IMAGE_PREVIEW = 'image-preview'

function getTrayCallbacks(): Parameters<typeof createTray>[0] {
  return {
    showWindow: showMainWindow
  }
}

// Resolve app icon path (dev vs production)
function getAppIconPath(): string {
  const iconFile = process.platform === 'win32' ? 'icon.ico' : 'icon.png'
  if (is.dev) {
    return join(__dirname, '../../build', iconFile)
  }
  return join(process.resourcesPath, 'build', iconFile)
}

function openLoginWindow(): void {
  windowManager.create(WIN_LOGIN, {
    hash: 'login',
    options: {
      width: 1160,
      height: 760,
      resizable: false,
      maximizable: false,
      fullscreenable: false
    }
  })
}

function openMainWindow(deferShow = false): void {
  const win = windowManager.create(WIN_MAIN, {
    hash: 'main',
    externalLinks: true,
    deferShow,
    options: {
      width: 1200,
      height: 800,
      minWidth: 900,
      minHeight: 600,
      webPreferences: {
        webviewTag: false
      }
    }
  })
  attachCloseToTray(win)
  // Create tray when main window appears (not during login)
  createTray(getTrayCallbacks())
}

/** Show the main window (or re-create it), used by tray icon */
function showMainWindow(): void {
  const existing = windowManager.get(WIN_MAIN)
  if (existing) {
    if (existing.isMinimized()) existing.restore()
    existing.show()
    existing.focus()
    // On Windows, other app windows (e.g., Mini App) may steal focus during
    // tray icon click. moveTop() ensures the main window is unconditionally
    // raised above all other windows in the z-order.
    existing.moveTop()
  } else {
    openMainWindow()
  }
}

let isQuitting = false
const mainWindowExtraWidth = new Map<number, number>()
const mainWindowExtraWidthAnimations = new Map<number, ReturnType<typeof setInterval>>()
const MAIN_EXTRA_WIDTH_ANIMATION_MS = 220
type AppThemeSource = 'light' | 'dark'

function applyAppTheme(themeSource: AppThemeSource): void {
  nativeTheme.themeSource = themeSource

  const backgroundColor = themeSource === 'dark' ? '#0a0a0a' : '#ffffff'
  for (const win of [windowManager.get(WIN_LOGIN), windowManager.get(WIN_MAIN)]) {
    if (win && !win.isDestroyed()) {
      win.setBackgroundColor(backgroundColor)
    }
  }
}

function setMainWindowExtraWidth(win: BrowserWindow, extraWidth: number): void {
  const bounds = win.getBounds()
  const currentExtra = mainWindowExtraWidth.get(win.id) ?? 0
  const baseWidth = Math.max(900, bounds.width - currentExtra)
  const display = screen.getDisplayMatching(bounds)
  const maxWidth = display.workArea.x + display.workArea.width - bounds.x
  const targetWidth = Math.max(900, Math.min(maxWidth, baseWidth + Math.max(0, extraWidth)))
  const targetExtra = Math.max(0, targetWidth - baseWidth)

  const existingAnimation = mainWindowExtraWidthAnimations.get(win.id)
  if (existingAnimation) {
    clearInterval(existingAnimation)
    mainWindowExtraWidthAnimations.delete(win.id)
  }

  if (Math.abs(targetWidth - bounds.width) <= 1) {
    mainWindowExtraWidth.set(win.id, targetExtra)
    return
  }

  const startWidth = bounds.width
  const startTime = Date.now()

  const timer = setInterval(() => {
    if (win.isDestroyed()) {
      clearInterval(timer)
      mainWindowExtraWidthAnimations.delete(win.id)
      return
    }

    const elapsed = Date.now() - startTime
    const progress = Math.min(1, elapsed / MAIN_EXTRA_WIDTH_ANIMATION_MS)
    const eased = 1 - Math.pow(1 - progress, 3)
    const width = Math.round(startWidth + (targetWidth - startWidth) * eased)

    win.setBounds({ ...win.getBounds(), width })
    mainWindowExtraWidth.set(win.id, Math.max(0, width - baseWidth))

    if (progress >= 1) {
      clearInterval(timer)
      mainWindowExtraWidthAnimations.delete(win.id)
      win.setBounds({ ...win.getBounds(), width: targetWidth })
      mainWindowExtraWidth.set(win.id, targetExtra)
    }
  }, 16)

  mainWindowExtraWidthAnimations.set(win.id, timer)
}

/** Attach close-to-tray behavior on the main window */
function attachCloseToTray(win: BrowserWindow): void {
  win.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault()
      win.hide()
    }
  })
  win.on('closed', () => {
    const animation = mainWindowExtraWidthAnimations.get(win.id)
    if (animation) clearInterval(animation)
    mainWindowExtraWidthAnimations.delete(win.id)
    mainWindowExtraWidth.delete(win.id)
  })
}

function openInitialWindow(): void {
  if (!isServiceBlocked() && getRefreshToken()) {
    openMainWindow(true) // defer show until auth confirmed
  } else {
    openLoginWindow()
  }
}

// In dev mode, quit when the parent process (electron-vite dev server) exits
if (!app.isPackaged) {
  process.on('SIGTERM', () => app.quit())
  process.on('SIGHUP', () => app.quit())
}

const instance = kerynexInstance

// In production, enforce single instance
if (app.isPackaged && !instance) {
  const gotLock = app.requestSingleInstanceLock()
  if (!gotLock) {
    app.quit()
  } else {
    app.on('second-instance', () => {
      // Focus existing window when user tries to open a second instance
      const win =
        windowManager.get(WIN_MAIN) ?? windowManager.get(WIN_LOGIN)
      if (win) {
        if (win.isMinimized()) win.restore()
        win.show()
        win.focus()
        win.moveTop()
      }
    })
  }
}

app.whenReady().then(() => {
  electronApp.setAppUserModelId('io.github.kerynex.desktop')
  setCurrentLocale(getLocalePreference())

  const userData = app.getPath('userData')
  mainLogger.info('App', `userData path: ${userData}`)

  // Clean up excess log files on startup and every 24 hours
  startLogCleanupSchedule()
  mainLogger.info('App', 'Kerynex Desktop started')

  // Serve local media files via custom protocol
  protocol.handle('local-media', (req) => {
    let filePath = decodeURIComponent(new URL(req.url).pathname)
    // On Windows, pathname starts with /C:/... — strip the leading slash
    if (process.platform === 'win32' && /^\/[A-Za-z]:/.test(filePath)) {
      filePath = filePath.slice(1)
    }
    // Normalize to OS path separators for consistent comparison
    filePath = join(filePath)
    const mediaRoot = join(userData, 'media')
    if (!filePath.startsWith(mediaRoot)) {
      return new Response('Forbidden', { status: 403 })
    }
    return net.fetch(pathToFileURL(filePath).toString())
  })

  // Init database and IPC
  let closeUserDb: (() => void) | undefined
  let db: ReturnType<typeof openCommonDatabase> | null = null
  try {
    const dbPath = join(userData, 'kerynex.db')
    db = openCommonDatabase(dbPath)
    closeUserDb = registerIpcHandlers(db)
  } catch (err) {
    mainLogger.error('App', 'Failed to initialize database:', err)
  }

  // Window transition IPC
  ipcMain.on('auth:login-success', (_, userId, isNewUser, expiresIn) => {
    const win = windowManager.create(WIN_MAIN, {
      hash: 'main-fresh',
      externalLinks: true,
      options: {
        width: 1200,
        height: 800,
        minWidth: 900,
        minHeight: 600,
        webPreferences: {
          webviewTag: false
        }
      }
    })
    attachCloseToTray(win)
    // Create tray when main window appears after login
    createTray(getTrayCallbacks())
    win.webContents.once('did-finish-load', () => {
      win.webContents.send('auth:ready', userId, isNewUser, expiresIn)
    })
    // The login window may retain one-time input. Retire it even if the OS skips show.
    windowManager.get(WIN_LOGIN)?.destroy()
  })

  function returnToLogin(): void {
    stopRealtime()
    closeAllMiniApps()
    windowManager.close(WIN_IMAGE_PREVIEW)
    resetMainSyncState()
    try {
      closeUserDb?.()
    } catch {
      mainLogger.warn('Auth', 'Could not close account storage')
    }
    app.setBadgeCount(0)
    updateTrayPendingCount(0, { messageUnread: 0, pendingContacts: 0 })
    destroyTray()
    openLoginWindow()
    // Remove close-to-tray intercept before closing main window
    const mainWin = windowManager.get(WIN_MAIN)
    if (mainWin) mainWin.removeAllListeners('close')
    windowManager.close(WIN_MAIN)
  }

  setSessionExpiredHandler(returnToLogin)
  ipcMain.on('auth:logout', () => {
    clearSession()
    returnToLogin()
  })

  // Image preview window
  ipcMain.on('image-preview:open', (_, data: {
    src: string
    fileId: string
    conversationId: string
    allFileIds?: string[]
    currentIndex?: number
  }) => {
    const existing = windowManager.get(WIN_IMAGE_PREVIEW)
    if (existing) {
      // Update image in existing window
      existing.webContents.send('image-preview:show', data)
      existing.focus()
      return
    }

    const mainWin = windowManager.get(WIN_MAIN)
    const mainBounds = mainWin?.getBounds()

    const win = windowManager.create(WIN_IMAGE_PREVIEW, {
      hash: 'image-preview',
      options: {
        width: 800,
        height: 600,
        minWidth: 400,
        minHeight: 300,
        ...(mainBounds ? {
          x: mainBounds.x + Math.round((mainBounds.width - 800) / 2),
          y: mainBounds.y + Math.round((mainBounds.height - 600) / 2)
        } : {}),
        backgroundColor: '#000000',
        frame: false,
        titleBarStyle: 'default'
      }
    })

    win.webContents.once('did-finish-load', () => {
      win.webContents.send('image-preview:show', data)
    })
  })

  ipcMain.on('image-preview:close', () => {
    windowManager.close(WIN_IMAGE_PREVIEW)
  })

  // Renderer requests to show its own window (used after deferred auth check)
  ipcMain.on('window:show', (event) => {
    BrowserWindow.fromWebContents(event.sender)?.show()
  })
  ipcMain.on('window:showMain', (_, conversationId?: string) => {
    showMainWindow()
    if (conversationId) {
      const mainWin = windowManager.get(WIN_MAIN)
      if (mainWin) mainWin.webContents.send('notification:navigate', conversationId)
    }
  })

  // Badge count and notification sound
  ipcMain.on('app:setBadgeCount', (_, count: number, summary?: { messageUnread: number; pendingContacts: number }) => {
    app.setBadgeCount(count)
    updateTrayPendingCount(count, summary)
  })
  ipcMain.on('app:beep', () => {
    shell.beep()
  })

  // Desktop notifications (Electron native — shows app icon and name on all platforms)
  ipcMain.on('app:notify', (_, title: string, body: string, conversationId?: string) => {
    const n = new Notification({ title, body, icon: nativeImage.createFromPath(getAppIconPath()) })
    n.on('click', () => {
      showMainWindow()
      if (conversationId) {
        const mainWin = windowManager.get(WIN_MAIN)
        if (mainWin) mainWin.webContents.send('notification:navigate', conversationId)
      }
    })
    n.show()
  })
  ipcMain.on('app:setNotificationPreferences', (_, preferences: { enabled?: boolean }) => {
    setNotificationPreferences(preferences)
  })

  // ── Mini App IPC ──
  registerMiniAppIpcHandlers()

  // Open a Mini App window (called from renderer)
  ipcMain.handle('miniapp:open', (_, params: MiniAppLaunchParams) => {
    const mainWin = windowManager.get(WIN_MAIN)
    openMiniApp(params, mainWin)
  })

  ipcMain.handle('miniapp:focus', (_, instanceId: string) => {
    focusMiniApp(instanceId)
  })

  ipcMain.handle('miniapp:openDevTools', (_, instanceId: string) => {
    openMiniAppDevTools(instanceId)
  })

  ipcMain.handle('miniapp:dock', (_, instanceId: string) => {
    const mainWin = windowManager.get(WIN_MAIN)
    dockMiniApp(instanceId, mainWin)
  })

  ipcMain.handle('miniapp:undock', (_, instanceId: string) => {
    const mainWin = windowManager.get(WIN_MAIN)
    undockMiniApp(instanceId, mainWin)
  })

  ipcMain.handle('miniapp:activateDocked', (_, instanceId: string) => {
    const mainWin = windowManager.get(WIN_MAIN)
    activateDockedMiniApp(instanceId, mainWin)
  })

  ipcMain.on(
    'miniapp:setDockBounds',
    (_, instanceId: string, bounds: { x: number; y: number; width: number; height: number }) => {
      setMiniAppDockBounds(instanceId, bounds)
    }
  )

  ipcMain.on('miniapp:hideDocked', () => {
    hideDockedMiniApps()
  })

  // Close a Mini App window
  ipcMain.on('miniapp:close', (_, instanceId: string) => {
    closeMiniApp(instanceId)
  })

  ipcMain.handle('window:setMainExtraWidth', (_, extraWidth: number) => {
    const mainWin = windowManager.get(WIN_MAIN)
    if (!mainWin || mainWin.isDestroyed()) return
    setMainWindowExtraWidth(mainWin, extraWidth)
  })

  ipcMain.on('window:setThemeSource', (_, themeSource: AppThemeSource) => {
    if (themeSource !== 'light' && themeSource !== 'dark') return
    applyAppTheme(themeSource)
  })

  ipcMain.handle('i18n:getLocale', () => getLocalePreference())

  ipcMain.handle('i18n:setLocale', (_, locale: Locale) => {
    const nextLocale = setLocalePreference(normalizeLocale(locale))
    setCurrentLocale(nextLocale)
    refreshTrayMenu(getTrayCallbacks())
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send('i18n:localeChanged', nextLocale)
      }
    }
    return nextLocale
  })

  // Push theme changes to all Mini App windows
  ipcMain.on('miniapp:pushTheme', (_, themeParams: Record<string, string>) => {
    pushThemeToAllMiniApps(themeParams)
  })

  // Remove Origin header from WebSocket upgrades to avoid 403 from gateway
  session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: ['ws://*/*', 'wss://*/*'] },
    (details, callback) => {
      delete details.requestHeaders['Origin']
      callback({ requestHeaders: details.requestHeaders })
    }
  )

  // Intercept CORS preflight locally — return synthetic 204 so OPTIONS never hits the server
  const handlePreflightOrPassthrough = async (request: GlobalRequest): Promise<GlobalResponse> => {
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
          'Access-Control-Allow-Headers': '*',
          'Access-Control-Max-Age': '86400'
        }
      })
    }
    return net.fetch(request, { bypassCustomProtocolHandlers: true })
  }
  session.defaultSession.protocol.handle('https', handlePreflightOrPassthrough)
  session.defaultSession.protocol.handle('http', handlePreflightOrPassthrough)

  // Inject CORS headers and CSP on actual responses
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const headers = details.responseHeaders || {}
    headers['access-control-allow-origin'] = ['*']
    if (details.method === 'PUT' && details.statusCode === 429) {
      const expose = Object.keys(headers).find((key) => key.toLowerCase() === 'access-control-expose-headers') ?? 'access-control-expose-headers'
      headers[expose] = [...(headers[expose] ?? []), 'Retry-After']
    }
    headers['access-control-allow-headers'] = ['*']
    headers['access-control-allow-methods'] = ['GET, POST, PUT, DELETE, OPTIONS']

    const scriptSrc = is.dev
      ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'"
      : "script-src 'self'"
    const connectSrc = is.dev
      ? "connect-src 'self' https: wss: ws: http://localhost:*"
      : "connect-src 'self' https: wss: ws:"
    headers['Content-Security-Policy'] = [
      [
        "default-src 'self'",
        scriptSrc,
        "style-src 'self' 'unsafe-inline'",
        is.dev
          ? "img-src 'self' data: blob: https: http://localhost:* local-media:"
          : "img-src 'self' data: blob: https: local-media:",
        "font-src 'self' data:",
        connectSrc,
        "media-src 'self' blob: local-media:",
        "object-src 'none'",
        "base-uri 'self'"
      ].join('; ')
    ]

    callback({ responseHeaders: headers })
  })

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  openInitialWindow()

  app.on('activate', () => {
    // macOS: clicking dock icon should show the hidden main window or re-create it
    const mainWin = windowManager.get(WIN_MAIN)
    if (mainWin) {
      mainWin.show()
      mainWin.focus()
    } else if (BrowserWindow.getAllWindows().length === 0) {
      openInitialWindow()
    }
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    // If main window is hidden to tray, don't quit
    const mainWin = windowManager.get(WIN_MAIN)
    if (!mainWin) app.quit()
  }
})

app.on('before-quit', () => {
  isQuitting = true
  destroyTray()
})
