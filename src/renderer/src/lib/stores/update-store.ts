import { create } from 'zustand'

export interface UpdateInfo {
  hasUpdate: boolean
  currentVersion: string
  latestVersion: string
  releaseDate: string
  downloadUrl: string
}

interface UpdateState {
  info: UpdateInfo | null
  checking: boolean
  setInfo: (info: UpdateInfo) => void
  setChecking: (v: boolean) => void
}

export const useUpdateStore = create<UpdateState>((set) => ({
  info: null,
  checking: false,
  setInfo: (info) => set({ info }),
  setChecking: (checking) => set({ checking })
}))

export async function checkForUpdates(): Promise<void> {
  const store = useUpdateStore.getState()
  if (store.checking) return
  store.setChecking(true)
  try {
    const result = await window.api.checkForUpdates()
    store.setInfo(result as UpdateInfo)
  } catch {
    // silent fail
  } finally {
    store.setChecking(false)
  }
}
