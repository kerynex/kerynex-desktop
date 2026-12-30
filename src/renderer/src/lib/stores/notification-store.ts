import { create } from 'zustand'

const STORAGE_KEY_ENABLED = 'kerynex:notification:enabled'
const STORAGE_KEY_SOUND = 'kerynex:notification:sound'

function readBool(key: string, fallback: boolean): boolean {
  const v = localStorage.getItem(key)
  if (v === null) return fallback
  return v === 'true'
}

interface NotificationState {
  enabled: boolean
  soundEnabled: boolean
  setEnabled: (v: boolean) => void
  setSoundEnabled: (v: boolean) => void
}

export const useNotificationStore = create<NotificationState>((set) => ({
  enabled: readBool(STORAGE_KEY_ENABLED, true),
  soundEnabled: readBool(STORAGE_KEY_SOUND, true),

  setEnabled: (v) => {
    localStorage.setItem(STORAGE_KEY_ENABLED, String(v))
    window.api.notify.setPreferences({ enabled: v })
    set({ enabled: v })
  },

  setSoundEnabled: (v) => {
    localStorage.setItem(STORAGE_KEY_SOUND, String(v))
    set({ soundEnabled: v })
  }
}))
