/**
 * Mini App manager for the main process.
 *
 * Mini App content is owned by WebContentsView so the same WebContents can move
 * between the docked side panel and an independent host window without reload.
 */
import { BrowserWindow, WebContentsView, ipcMain, nativeImage, net, type Rectangle } from 'electron'
import { join } from 'path'
import { is } from '@electron-toolkit/utils'
import { mainLogger } from './file-logger'

const miniappPreload = join(__dirname, '../preload/miniapp.js')

function getAppIconPath(): string {
  const iconFile = process.platform === 'win32' ? 'icon.ico' : 'icon.png'
  if (is.dev) {
    return join(__dirname, '../../build', iconFile)
  }
  return join(process.resourcesPath, 'build', iconFile)
}

const READY_TIMEOUT_MS = 10_000
const WINDOW_WIDTH = 430
const WINDOW_HEIGHT = 760

function setAppIconFallback(win: BrowserWindow): void {
  const img = nativeImage.createFromPath(getAppIconPath())
  if (!img.isEmpty() && !win.isDestroyed()) win.setIcon(img)
}

export interface MiniAppLaunchParams {
  instanceId: string
  agentUserId: number
  agentName: string
  agentAvatarUrl: string
  miniAppUrl: string
  initData: string
  startParam: string
  platform: string
  allowedOrigins: string[]
  permissions: number
  themeParams: string
  conversationId: string
  mode?: MiniAppHostMode
}

export type MiniAppHostMode = 'docked' | 'windowed'

interface MiniAppInstance {
  instanceId: string
  view: WebContentsView
  window: BrowserWindow | null
  mainWindow: BrowserWindow | null
  hostMode: MiniAppHostMode | 'hidden'
  dockBounds: Rectangle | null
  agentUserId: number
  agentName: string
  agentAvatarUrl: string
  startParam: string
  allowedOrigins: string[]
  permissions: number
  ready: boolean
  readyTimer: ReturnType<typeof setTimeout> | null
  closingWindowForDock: boolean
  destroying: boolean
}

const instances = new Map<string, MiniAppInstance>()

export function buildMiniAppUrl(params: Pick<
  MiniAppLaunchParams,
  'miniAppUrl' | 'initData' | 'platform' | 'themeParams'
>): string {
  const hashParams = new URLSearchParams()
  hashParams.set('kerynexAppData', params.initData)
  hashParams.set('kerynexAppVersion', '1.0')
  hashParams.set('kerynexAppPlatform', params.platform)
  hashParams.set('kerynexAppThemeParams', params.themeParams)
  return `${params.miniAppUrl}#${hashParams.toString()}`
}

export function openMiniApp(params: MiniAppLaunchParams, parentWindow?: BrowserWindow | null): void {
  const existing = getMiniAppInstance(params.instanceId)
  if (existing) {
    if (params.mode === 'windowed') {
      undockMiniApp(params.instanceId, parentWindow)
    } else {
      dockMiniApp(params.instanceId, parentWindow)
    }
    return
  }

  const view = new WebContentsView({
    webPreferences: {
      preload: miniappPreload,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false
    }
  })
  view.setBackgroundColor('#ffffff')
  view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

  const instance: MiniAppInstance = {
    instanceId: params.instanceId,
    view,
    window: null,
    mainWindow: parentWindow ?? null,
    hostMode: 'hidden',
    dockBounds: null,
    agentUserId: params.agentUserId,
    agentName: params.agentName,
    agentAvatarUrl: params.agentAvatarUrl,
    startParam: params.startParam,
    allowedOrigins: params.allowedOrigins,
    permissions: params.permissions,
    ready: false,
    readyTimer: null,
    closingWindowForDock: false,
    destroying: false
  }

  instance.readyTimer = setTimeout(() => {
    if (!instance.ready && !instance.view.webContents.isDestroyed()) {
      instance.view.webContents.send('miniapp:pushEvent', 'load_timeout', null)
    }
  }, READY_TIMEOUT_MS)

  instances.set(params.instanceId, instance)
  view.webContents.on('destroyed', () => {
    cleanupInstance(params.instanceId)
  })

  const fullUrl = buildMiniAppUrl(params)
  view.webContents.loadURL(fullUrl)

  if (params.mode === 'windowed') {
    undockMiniApp(params.instanceId, parentWindow)
  } else {
    dockMiniApp(params.instanceId, parentWindow)
  }
}

export function dockMiniApp(instanceId: string, parentWindow?: BrowserWindow | null): void {
  const instance = getMiniAppInstance(instanceId)
  if (!instance) return

  const mainWindow = parentWindow ?? instance.mainWindow ?? getMainWindow(instance.window?.id)
  if (!mainWindow || mainWindow.isDestroyed()) return

  instance.mainWindow = mainWindow
  detachFromCurrentHost(instance)
  mainWindow.contentView.addChildView(instance.view)
  instance.hostMode = 'docked'
  instance.window = null
  instance.view.setVisible(true)
  if (instance.dockBounds) instance.view.setBounds(instance.dockBounds)
  hideOtherDockedViews(instanceId)
}

export function undockMiniApp(instanceId: string, parentWindow?: BrowserWindow | null): void {
  const instance = getMiniAppInstance(instanceId)
  if (!instance) return

  if (instance.window && !instance.window.isDestroyed()) {
    focusWindow(instance.window)
    return
  }

  const parentBounds = parentWindow?.getBounds() ?? instance.mainWindow?.getBounds()
  const win = new BrowserWindow({
    width: WINDOW_WIDTH,
    height: WINDOW_HEIGHT,
    resizable: false,
    title: instance.agentName,
    ...(parentBounds
      ? {
          x: parentBounds.x + Math.round((parentBounds.width - WINDOW_WIDTH) / 2),
          y: parentBounds.y + Math.round((parentBounds.height - WINDOW_HEIGHT) / 2)
        }
      : {}),
    show: false,
    backgroundColor: '#ffffff',
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false
    }
  })

  win.setMenuBarVisibility(false)
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  setMiniAppWindowIcon(win, instance)

  detachFromCurrentHost(instance)
  win.contentView.addChildView(instance.view)
  instance.view.setVisible(true)
  instance.view.setBounds({ x: 0, y: 0, width: WINDOW_WIDTH, height: WINDOW_HEIGHT })
  instance.window = win
  instance.hostMode = 'windowed'

  win.on('resize', () => {
    if (win.isDestroyed() || instance.hostMode !== 'windowed') return
    const [width, height] = win.getContentSize()
    instance.view.setBounds({ x: 0, y: 0, width, height })
  })

  win.on('close', () => {
    if (instance.hostMode === 'windowed') {
      win.contentView.removeChildView(instance.view)
    }
  })

  win.on('closed', () => {
    instance.window = null
    if (instance.closingWindowForDock || instance.destroying) {
      instance.closingWindowForDock = false
      return
    }
    instance.hostMode = 'hidden'
    const mainWin = instance.mainWindow ?? getMainWindow(win.id)
    if (mainWin && !mainWin.isDestroyed()) {
      mainWin.webContents.send('miniapp:windowClosed', instance.instanceId)
    }
  })

  win.show()
  focusWindow(win)
}

export function setMiniAppDockBounds(instanceId: string, bounds: Rectangle): void {
  const instance = getMiniAppInstance(instanceId)
  if (!instance) return
  instance.dockBounds = bounds
  if (instance.hostMode === 'docked') {
    instance.view.setBounds(bounds)
    instance.view.setVisible(bounds.width > 0 && bounds.height > 0)
  }
}

export function activateDockedMiniApp(instanceId: string, parentWindow?: BrowserWindow | null): void {
  const instance = getMiniAppInstance(instanceId)
  if (!instance) return
  if (instance.hostMode !== 'docked') {
    dockMiniApp(instanceId, parentWindow)
  }
  hideOtherDockedViews(instanceId)
  instance.view.setVisible(true)
}

export function hideDockedMiniApps(): void {
  for (const instance of instances.values()) {
    if (instance.hostMode === 'docked') {
      instance.view.setVisible(false)
    }
  }
}

export function closeAllMiniApps(): void {
  for (const id of [...instances.keys()]) closeMiniApp(id)
}

export function closeMiniApp(instanceId: string): void {
  const instance = getMiniAppInstance(instanceId)
  if (!instance) return
  cleanupInstance(instanceId)
  if (!instance.view.webContents.isDestroyed()) {
    instance.view.webContents.close()
  }
}

export function focusMiniApp(instanceId: string): void {
  const instance = getMiniAppInstance(instanceId)
  if (instance?.window && !instance.window.isDestroyed()) {
    focusWindow(instance.window)
  }
}

export function openMiniAppDevTools(instanceId: string): void {
  const instance = getMiniAppInstance(instanceId)
  if (!instance || instance.view.webContents.isDestroyed()) return
  instance.view.webContents.openDevTools({ mode: 'detach', activate: true })
}

export function getMiniAppInstance(instanceId: string): MiniAppInstance | undefined {
  const inst = instances.get(instanceId)
  if (inst && !inst.view.webContents.isDestroyed()) return inst
  instances.delete(instanceId)
  return undefined
}

function detachFromCurrentHost(instance: MiniAppInstance): void {
  if (instance.hostMode === 'docked' && instance.mainWindow && !instance.mainWindow.isDestroyed()) {
    instance.mainWindow.contentView.removeChildView(instance.view)
  }
  if (instance.hostMode === 'windowed' && instance.window && !instance.window.isDestroyed()) {
    const win = instance.window
    instance.closingWindowForDock = true
    win.contentView.removeChildView(instance.view)
    win.close()
  }
  instance.hostMode = 'hidden'
}

function cleanupInstance(instanceId: string): void {
  const instance = instances.get(instanceId)
  if (!instance) return
  if (instance.readyTimer) clearTimeout(instance.readyTimer)
  if (instance.hostMode === 'docked' && instance.mainWindow && !instance.mainWindow.isDestroyed()) {
    instance.mainWindow.contentView.removeChildView(instance.view)
  }
  if (instance.hostMode === 'windowed' && instance.window && !instance.window.isDestroyed()) {
    instance.window.contentView.removeChildView(instance.view)
    instance.destroying = true
    instance.window.close()
  }
  instances.delete(instanceId)
}

function hideOtherDockedViews(activeInstanceId: string): void {
  for (const [instanceId, instance] of instances) {
    if (instanceId !== activeInstanceId && instance.hostMode === 'docked') {
      instance.view.setVisible(false)
    }
  }
}

function setMiniAppWindowIcon(win: BrowserWindow, instance: MiniAppInstance): void {
  if (instance.agentAvatarUrl) {
    net.fetch(instance.agentAvatarUrl)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        return res.arrayBuffer()
      })
      .then((buf) => {
        const img = nativeImage.createFromBuffer(Buffer.from(buf))
        if (!img.isEmpty() && !win.isDestroyed()) win.setIcon(img)
      })
      .catch(() => {
        setAppIconFallback(win)
      })
  } else {
    setAppIconFallback(win)
  }
}

function getMainWindow(excludingWindowId?: number): BrowserWindow | null {
  return BrowserWindow.getAllWindows().find(
    (w) => !w.isDestroyed() && w.id !== excludingWindowId && w.webContents.getURL().includes('#main')
  ) ?? null
}

function isOriginAllowed(url: string, allowedOrigins: string[]): boolean {
  if (allowedOrigins.length === 0) return true
  try {
    const origin = new URL(url).origin
    return allowedOrigins.some((allowed) => {
      try {
        return new URL(allowed).origin === origin
      } catch {
        return allowed === origin
      }
    })
  } catch {
    return false
  }
}

function focusWindow(win: BrowserWindow): void {
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

export function registerMiniAppIpcHandlers(): void {
  ipcMain.on('miniapp:postEvent', (event, eventType: string, eventData: unknown) => {
    const instance = Array.from(instances.values()).find((inst) => inst.view.webContents === event.sender)
    if (!instance) return

    const currentUrl = event.sender.getURL()
    if (instance.allowedOrigins.length > 0 && !isOriginAllowed(currentUrl, instance.allowedOrigins)) {
      mainLogger.warn('MiniApp', `Origin not allowed: ${currentUrl}`)
      return
    }

    handleMiniAppEvent(instance, eventType, eventData)
  })
}

function handleMiniAppEvent(instance: MiniAppInstance, eventType: string, eventData: unknown): void {
  const webContents = instance.view.webContents
  if (webContents.isDestroyed()) return

  switch (eventType) {
    case 'kerynex_app_ready':
      instance.ready = true
      if (instance.readyTimer) {
        clearTimeout(instance.readyTimer)
        instance.readyTimer = null
      }
      break

    case 'kerynex_app_close':
      closeMiniApp(instance.instanceId)
      break

    case 'kerynex_app_expand': {
      if (instance.window && !instance.window.isDestroyed()) {
        const [curW] = instance.window.getSize()
        instance.window.setResizable(true)
        instance.window.setSize(curW < 560 ? 560 : WINDOW_WIDTH, curW < 560 ? 900 : WINDOW_HEIGHT)
        instance.window.setResizable(false)
        instance.window.center()
      }
      break
    }

    case 'kerynex_app_request_theme':
      webContents.send('miniapp:pushEvent', 'theme_data', eventData)
      break

    case 'kerynex_app_request_user_info':
      ipcMain.emit('miniapp:requestUserInfo', instance.agentUserId)
      break

    case 'kerynex_app_open_link':
    case 'kerynex_app_haptic_feedback':
      break

    case 'kerynex_app_setup_back_button':
      webContents.send('miniapp:pushEvent', 'back_button_updated', eventData)
      break

    case 'kerynex_app_setup_main_button':
      webContents.send('miniapp:pushEvent', 'main_button_updated', eventData)
      break

    case 'kerynex_app_share': {
      const mainWin = instance.mainWindow ?? getMainWindow(instance.window?.id)
      if (mainWin) {
        mainWin.webContents.send('miniapp:shareRequest', {
          agentUserId: instance.agentUserId,
          ...(eventData as object)
        })
      }
      break
    }

    case 'kerynex_app_read_clipboard': {
      if (!(instance.permissions & 1)) {
        webContents.send('miniapp:pushEvent', 'clipboard_result', {
          error: 'permission_not_declared'
        })
        return
      }
      try {
        const { clipboard } = require('electron') // eslint-disable-line @typescript-eslint/no-require-imports
        webContents.send('miniapp:pushEvent', 'clipboard_result', { text: clipboard.readText() })
      } catch {
        webContents.send('miniapp:pushEvent', 'clipboard_result', {
          error: 'clipboard_read_failed'
        })
      }
      break
    }

    case 'kerynex_app_scan_qr':
      if (!(instance.permissions & 2)) {
        webContents.send('miniapp:pushEvent', 'qr_result', {
          error: 'permission_not_declared'
        })
        return
      }
      webContents.send('miniapp:pushEvent', 'qr_result', {
        error: 'not_supported_on_desktop'
      })
      break

    default:
      break
  }
}

export function pushThemeToAllMiniApps(themeParams: Record<string, string>): void {
  for (const instance of instances.values()) {
    if (!instance.view.webContents.isDestroyed()) {
      instance.view.webContents.send('miniapp:pushEvent', 'theme_changed', themeParams)
    }
  }
}
