import { app, Menu, Tray, nativeImage, type NativeImage } from 'electron'
import { join } from 'path'
import { is } from '@electron-toolkit/utils'
import { translate } from '../shared/i18n'

let tray: Tray | null = null
let trayPendingCount = 0
let trayMessageUnread = 0
let trayPendingContacts = 0
let trayCallbacks: TrayCallbacks | null = null
let trayBaseIcon: NativeImage | null = null
let trayIconHasDot = false

function getTrayIcon(): NativeImage {
  const basePath = is.dev
    ? join(app.getAppPath(), 'build')
    : join(process.resourcesPath, 'build')

  if (process.platform === 'darwin') {
    // macOS: use dedicated template icon (black + alpha, named *Template*)
    const iconPath = join(basePath, 'trayTemplate.png')
    let icon = nativeImage.createFromPath(iconPath)
    if (icon.isEmpty()) {
      // Fallback to generic icon if template not found
      icon = nativeImage.createFromPath(join(basePath, 'icon.png'))
      icon = icon.resize({ width: 16, height: 16 })
    }
    icon.setTemplateImage(true)
    return icon
  }

  const iconName = process.platform === 'win32' ? 'icon.ico' : 'icon.png'
  const iconPath = join(basePath, iconName)
  let icon = nativeImage.createFromPath(iconPath)

  if (icon.isEmpty()) {
    const fallback = join(app.getAppPath(), 'build', iconName)
    icon = nativeImage.createFromPath(fallback)
  }

  icon = icon.resize({ width: 16, height: 16 })
  return icon
}

function getTrayDotIcon(baseIcon: NativeImage): NativeImage {
  if (process.platform === 'darwin') return baseIcon

  const size = 32
  const bitmap = Buffer.from(baseIcon.resize({ width: size, height: size }).toBitmap())
  const centerX = 24
  const centerY = 8
  const outerRadius = 7
  const innerRadius = 5.5

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const distance = Math.hypot(x - centerX, y - centerY)
      if (distance > outerRadius) continue

      const offset = (y * size + x) * 4
      if (distance <= innerRadius) {
        bitmap[offset] = 68
        bitmap[offset + 1] = 68
        bitmap[offset + 2] = 239
        bitmap[offset + 3] = 255
      } else {
        bitmap[offset] = 255
        bitmap[offset + 1] = 255
        bitmap[offset + 2] = 255
        bitmap[offset + 3] = 245
      }
    }
  }

  const icon = nativeImage.createFromBitmap(bitmap, { width: size, height: size, scaleFactor: 1 })
  return icon.isEmpty() ? baseIcon : icon.resize({ width: 16, height: 16 })
}

function refreshTrayIcon(): void {
  if (!tray || tray.isDestroyed() || !trayBaseIcon || process.platform === 'darwin') return

  const shouldShowDot = trayPendingCount > 0
  if (shouldShowDot === trayIconHasDot) return

  tray.setImage(shouldShowDot ? getTrayDotIcon(trayBaseIcon) : trayBaseIcon)
  trayIconHasDot = shouldShowDot
}

interface TrayCallbacks {
  showWindow: () => void
}

function buildTrayMenu(callbacks: TrayCallbacks): void {
  if (!tray || tray.isDestroyed()) return

  // macOS: no context menu — single click opens the app directly
  if (process.platform === 'darwin') {
    tray.setContextMenu(null)
    return
  }

  const contextMenu = Menu.buildFromTemplate([
    {
      label: translate('tray.open'),
      click: callbacks.showWindow
    },
    { type: 'separator' },
    {
      label: translate('tray.quit'),
      click: () => {
        app.quit()
      }
    }
  ])

  tray.setContextMenu(contextMenu)
}

function refreshTrayTooltip(): void {
  if (!tray || tray.isDestroyed()) return
  if (trayMessageUnread > 0 && trayPendingContacts > 0) {
    tray.setToolTip(
      translate('tray.pendingTooltipMixed', {
        messages: trayMessageUnread,
        contacts: trayPendingContacts
      })
    )
    return
  }
  if (trayMessageUnread > 0) {
    tray.setToolTip(translate('tray.pendingTooltipMessages', { count: trayMessageUnread }))
    return
  }
  if (trayPendingContacts > 0) {
    tray.setToolTip(translate('tray.pendingTooltipContacts', { count: trayPendingContacts }))
    return
  }
  tray.setToolTip('Kerynex')
}

export function createTray(callbacks: TrayCallbacks): Tray {
  trayCallbacks = callbacks
  if (tray && !tray.isDestroyed()) return tray

  trayBaseIcon = getTrayIcon()
  trayIconHasDot = false
  tray = new Tray(trayBaseIcon)
  refreshTrayIcon()
  refreshTrayTooltip()
  buildTrayMenu(callbacks)

  // Single-click tray icon to show window
  tray.on('click', callbacks.showWindow)

  return tray
}

export function refreshTrayMenu(callbacks: TrayCallbacks): void {
  trayCallbacks = callbacks
  buildTrayMenu(callbacks)
  refreshTrayTooltip()
}

export function updateTrayPendingCount(
  count: number,
  summary?: { messageUnread: number; pendingContacts: number }
): void {
  trayPendingCount = Math.max(0, Math.floor(count))
  trayMessageUnread = Math.max(0, Math.floor(summary?.messageUnread ?? count))
  trayPendingContacts = Math.max(0, Math.floor(summary?.pendingContacts ?? 0))
  refreshTrayIcon()
  if (trayCallbacks) buildTrayMenu(trayCallbacks)
  refreshTrayTooltip()
}

export function destroyTray(): void {
  if (tray && !tray.isDestroyed()) {
    tray.destroy()
    tray = null
  }
  trayCallbacks = null
  trayBaseIcon = null
  trayIconHasDot = false
  trayPendingCount = 0
  trayMessageUnread = 0
  trayPendingContacts = 0
}
