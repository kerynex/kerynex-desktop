/**
 * Mini App preload script.
 *
 * Injected into Mini App WebView instances via contextBridge.
 * Exposes window.KerynexBridge as a frozen, non-writable global object
 * with postEvent() and onEvent() methods for JS Bridge communication.
 */
import { contextBridge, ipcRenderer } from 'electron'

// Event callback registered by the Mini App
let eventCallback: ((eventType: string, eventData: unknown) => void) | null = null

const kerynexBridge = {
  /**
   * Send an event from the Mini App to the native client.
   * @param eventType - Event type identifier (e.g. 'kerynex_app_ready')
   * @param eventData - Optional event payload
   */
  postEvent(eventType: string, eventData?: unknown): void {
    ipcRenderer.send('miniapp:postEvent', eventType, eventData ?? null)
  },

  /**
   * Register a callback to receive events from the native client.
   * Only one callback can be registered at a time; subsequent calls replace the previous one.
   * @param callback - Function called with (eventType, eventData) when the client pushes an event
   */
  onEvent(callback: (eventType: string, eventData: unknown) => void): void {
    eventCallback = callback
  }
}

// Listen for events pushed from the main process to the Mini App
ipcRenderer.on('miniapp:pushEvent', (_event, eventType: string, eventData: unknown) => {
  if (eventCallback) {
    try {
      eventCallback(eventType, eventData)
    } catch {
      // Swallow errors from Mini App callback to prevent crashes
    }
  }
})

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('KerynexBridge', kerynexBridge)
  } catch (error) {
    ipcRenderer.send('log:write', 'ERROR', 'MiniAppPreload', 'Failed to expose KerynexBridge', error)
  }
} else {
  // Fallback for non-isolated contexts (should not happen in production)
  Object.defineProperty(window, 'KerynexBridge', {
    value: Object.freeze(kerynexBridge),
    writable: false,
    configurable: false
  })
}
