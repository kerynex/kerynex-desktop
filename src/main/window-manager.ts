import { BrowserWindow, BrowserWindowConstructorOptions, shell } from 'electron'
import { join } from 'path'
import { is } from '@electron-toolkit/utils'
import { mainLogger } from './file-logger'

export interface WindowConfig {
  /** BrowserWindow constructor options (width, height, resizable, etc.) */
  options: BrowserWindowConstructorOptions
  /** Hash fragment appended to renderer URL, used for client-side routing */
  hash?: string
  /** If true, external link clicks open in system browser */
  externalLinks?: boolean
  /** If true, window will NOT auto-show on ready-to-show; renderer must call window:show IPC */
  deferShow?: boolean
}

const preload = join(__dirname, '../preload/index.js')

// Resolve app icon path (dev vs production)
function getAppIconPath(): string {
  const iconFile = process.platform === 'win32' ? 'icon.ico' : 'icon.png'
  if (is.dev) {
    return join(__dirname, '../../build', iconFile)
  }
  return join(process.resourcesPath, 'build', iconFile)
}

// Shared defaults for all windows
const baseOptions: BrowserWindowConstructorOptions = {
  show: false,
  icon: getAppIconPath(),
  // macOS: use hidden inset title bar with vibrancy
  // Windows/Linux: use default frame for proper window chrome
  ...(process.platform === 'darwin'
    ? {
        titleBarStyle: 'hiddenInset',
        trafficLightPosition: { x: 8, y: 12 },
        vibrancy: 'under-window'
      }
    : {}),
  webPreferences: {
    preload,
    sandbox: false,
    contextIsolation: true,
    nodeIntegration: false
  }
}

class WindowManager {
  private windows = new Map<string, BrowserWindow>()

  /** Get a living window by name, or null */
  get(name: string): BrowserWindow | null {
    const win = this.windows.get(name)
    if (win && !win.isDestroyed()) return win
    this.windows.delete(name)
    return null
  }

  /** Create (or focus existing) a named window */
  create(name: string, config: WindowConfig): BrowserWindow {
    const existing = this.get(name)
    if (existing) {
      existing.focus()
      return existing
    }

    const win = new BrowserWindow({
      ...baseOptions,
      ...config.options,
      webPreferences: {
        ...baseOptions.webPreferences,
        ...config.options.webPreferences
      }
    })

    win.setMenuBarVisibility(false)

    if (!config.deferShow) {
      win.on('ready-to-show', () => {
        if (!win.isDestroyed()) win.show()
      })
    }

    // Safety net: if renderer fails to load, show window anyway so user sees the error
    // instead of a silent background process
    win.webContents.on('did-fail-load', (_event, errorCode, errorDescription) => {
      mainLogger.error('WindowManager', `Failed to load renderer: ${errorCode} ${errorDescription}`)
      if (!win.isDestroyed() && !win.isVisible()) {
        win.show()
      }
    })

    if (config.externalLinks) {
      win.webContents.setWindowOpenHandler((details) => {
        shell.openExternal(details.url)
        return { action: 'deny' }
      })

      // Prevent in-window navigation for external-link windows (e.g., main window).
      // Only allow the renderer's own dev server URL or local file.
      win.webContents.on('will-navigate', (event, url) => {
        if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
          if (!url.startsWith(process.env['ELECTRON_RENDERER_URL'])) {
            event.preventDefault()
          }
        } else {
          if (!url.startsWith('file://') || !url.includes('renderer/index.html')) {
            event.preventDefault()
          }
        }
      })
    }

    win.on('closed', () => {
      this.windows.delete(name)
    })

    this.loadRenderer(win, config.hash)
    this.windows.set(name, win)
    return win
  }

  /** Close and remove a named window */
  close(name: string): void {
    const win = this.get(name)
    if (win) win.close()
  }

  /** Close all managed windows */
  closeAll(): void {
    for (const [, win] of this.windows) {
      if (!win.isDestroyed()) win.close()
    }
  }

  private loadRenderer(win: BrowserWindow, hash?: string): void {
    if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
      const url = hash
        ? `${process.env['ELECTRON_RENDERER_URL']}#${hash}`
        : process.env['ELECTRON_RENDERER_URL']
      win.loadURL(url)
    } else {
      const filePath = join(__dirname, '../renderer/index.html')
      mainLogger.info('WindowManager', `Loading renderer from: ${filePath}`)
      win.loadFile(filePath, hash ? { hash } : undefined).catch((err) => {
        mainLogger.error('WindowManager', 'loadFile failed', err)
        if (!win.isDestroyed() && !win.isVisible()) {
          win.show()
        }
      })
    }
  }
}

export const windowManager = new WindowManager()
