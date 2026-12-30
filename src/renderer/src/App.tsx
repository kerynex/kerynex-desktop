import { useEffect } from 'react'
import appIcon from '@/assets/kerynex.svg'
import { Toaster } from 'sonner'
import { useAuthStore, startTokenRefreshTimer } from '@/lib/stores/auth-store'
import Layout from './components/Layout'
import Login from './pages/Login'
import ImagePreviewWindow from './components/ImagePreviewWindow'
import { isMac } from '@/lib/ui-utils'
import { useClientConfigStore } from '@/lib/stores/client-config-store'
import { setApiBaseUrl } from '@/lib/network/rpc-client'
import { useI18n } from '@/lib/i18n'

function getWindowMode(): 'login' | 'main' | 'main-fresh' | 'image-preview' {
  const hash = window.location.hash
  if (hash === '#login') return 'login'
  if (hash === '#main-fresh') return 'main-fresh'
  if (hash === '#image-preview') return 'image-preview'
  return 'main'
}

export default function App() {
  useI18n()
  const mode = getWindowMode()
  const refreshClientConfig = useClientConfigStore((s) => s.refreshClientConfig)

  useEffect(() => {
    let cancelled = false

    const loadClientConfig = async () => {
      try {
        const serviceConfig = await window.api.network.getConfig()
        if (cancelled) return
        if (serviceConfig.blocked) {
          useClientConfigStore.setState({ blocked: true, loaded: true, loading: false, loginConfig: null })
          return
        }
        setApiBaseUrl(serviceConfig.apiBaseUrl)
        await refreshClientConfig({ background: true })
      } catch {
        if (!cancelled) {
          await refreshClientConfig({ background: true })
        }
      }
    }

    void loadClientConfig()

    return () => {
      cancelled = true
    }
  }, [refreshClientConfig])

  if (mode === 'login') {
    return (
      <>
        {isMac() && <div className="titlebar-drag fixed top-0 left-0 right-0 h-8 z-titlebar" />}
        <Login />
      </>
    )
  }

  if (mode === 'image-preview') {
    return <ImagePreviewWindow />
  }

  return <MainApp isFresh={mode === 'main-fresh'} />
}

function MainApp({ isFresh }: { isFresh: boolean }) {
  const { isLoggedIn, isLoading } = useAuthStore()
  const dark = document.documentElement.classList.contains('dark')

  useEffect(() => {
    if (isFresh) {
      // Fresh login: wait for auth state from login window via IPC
      window.auth.onAuthReady(async (userId, isNewUser, expiresIn) => {
        startTokenRefreshTimer(expiresIn)
        useAuthStore.getState().setLoggedIn(userId, isNewUser)
      })
    } else {
      // Session restoration: verify tokens from secure store
      useAuthStore.getState().checkAuth()
    }
  }, [isFresh])

  // Session restoration: show window on success, go to login on failure
  useEffect(() => {
    if (isFresh || isLoading) return
    if (isLoggedIn) {
      window.auth.showWindow()
    } else {
      window.auth.logout()
    }
  }, [isFresh, isLoading, isLoggedIn])

  if (isLoading || !isLoggedIn) {
    return (
      <div className="flex items-center justify-center h-screen bg-[var(--background)]">
        {isMac() && <div className="titlebar-drag fixed top-0 left-0 right-0 h-8 z-titlebar" />}
        <img src={appIcon} width={64} height={64} className="animate-pulse" alt="Kerynex" />
      </div>
    )
  }

  return (
    <>
      <Layout />
      <Toaster position="top-center" richColors theme={dark ? 'dark' : 'light'} />
    </>
  )
}
