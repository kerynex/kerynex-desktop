import { readFileSync } from 'node:fs'
import { resolve } from 'path'
import { FALLBACK_API_BASE_URL, isDesktopServiceAllowed } from './src/shared/service-config'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import { loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// The renderer loads only the PNGs it displays. Both dev and file:// builds use the same paths.
function emojiAssets(): Plugin {
  const directory = resolve('src/renderer/src/assets/emoji')
  const pack = readFileSync(resolve(directory, 'emoji.pack'))
  const images = new Map<string, Buffer>()
  const index = readFileSync(resolve(directory, 'index.tsv'), 'utf8')
  for (const row of index.trimEnd().split('\n')) {
    const [, start, length] = row.split('\t')
    const offset = Number(start)
    const png = pack.subarray(offset, offset + Number(length))
    if (!Number.isSafeInteger(offset) || png.length !== Number(length) || png.readUInt32BE() !== 0x89504e47) {
      throw new Error('Invalid emoji pack index')
    }
    images.set(`emoji/${start}.png`, png)
  }
  return {
    name: 'kerynex-emoji',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const png = images.get(req.url?.slice(1).split('?')[0] ?? '')
        if (!png) return next()
        res.setHeader('Content-Type', 'image/png')
        res.end(png)
      })
    },
    generateBundle() {
      for (const [fileName, source] of images) {
        this.emitFile({ type: 'asset', fileName, source })
      }
    }
  }
}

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
      plugins: [react(), tailwindcss(), emojiAssets()],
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
