import { resolve } from 'path'
import { FALLBACK_API_BASE_URL, isDesktopServiceAllowed } from './src/shared/service-config'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import { loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig(({ mode, command }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')

  if (env.VITE_API_BASE_URL && !isDesktopServiceAllowed(env.VITE_API_BASE_URL, command === 'serve')) {
    throw new Error('Use an HTTPS API base URL. HTTP localhost is available only in development.')
  }

  return {
    main: {
      plugins: [externalizeDepsPlugin()],
      define: {
        'process.env.VITE_API_BASE_URL': JSON.stringify(env.VITE_API_BASE_URL || ''),
        'process.env.VITE_RELEASES_BASE_URL': JSON.stringify(
          env.VITE_RELEASES_BASE_URL ??
            (env.VITE_API_BASE_URL ? '' : 'https://kerynex.codectn.com/releases')
        ),
        'process.env.VITE_RELEASE_CHANNEL': JSON.stringify(env.VITE_RELEASE_CHANNEL || 'stable')
      }
    },
    preload: {
      plugins: [externalizeDepsPlugin()],
      build: {
        rollupOptions: {
          input: {
            index: resolve('src/preload/index.ts'),
            miniapp: resolve('src/preload/miniapp.ts')
          }
        }
      }
    },
    renderer: {
      resolve: {
        alias: {
          '@': resolve('src/renderer/src'),
          '@shared': resolve('src/shared'),
          '@gen': resolve('src/generated')
        }
      },
      plugins: [react(), tailwindcss()],
      server: {
        proxy: {
          '/api.v1.': {
            target: env.VITE_API_BASE_URL || FALLBACK_API_BASE_URL,
            changeOrigin: true
          }
        }
      }
    }
  }
})
