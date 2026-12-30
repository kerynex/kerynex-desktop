import { BrowserWindow } from 'electron'

export interface SyncChangedSummary {
  reactions?: boolean
  conversations?: boolean
  messages?: boolean
  contacts?: boolean
  pendingRequests?: boolean
  blockedUsers?: boolean
  users?: boolean
  groups?: boolean
  agents?: boolean
  mediaFiles?: boolean
}

export interface SyncAppliedEvent {
  isPush: boolean
  changed: SyncChangedSummary
}

export function sendToRenderers(channel: string, payload?: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(channel, payload)
  }
}

export function emitRealtimeStatus(status: 'online' | 'offline' | 'reconnecting'): void {
  sendToRenderers('realtime:statusChanged', status)
}

export function emitSyncApplied(event: SyncAppliedEvent): void {
  sendToRenderers('sync:applied', event)
}

export function emitColdStartRequired(): void {
  sendToRenderers('sync:coldStartRequired')
}

export function emitNonSnUiEvent(payload: unknown): void {
  sendToRenderers('sync:nonSnUiEvent', payload)
}
