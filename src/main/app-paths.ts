import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'

const APP_NAME = 'Kerynex'
const trimmedInstance = process.env.KERYNEX_INSTANCE?.trim()

export const kerynexInstance = trimmedInstance || undefined

let configured = false

export function configureAppIdentityAndPaths(): void {
  if (configured) return
  configured = true

  app.setName(APP_NAME)
  const directory = join(app.getPath('appData'), APP_NAME)
  const profile = kerynexInstance ? `${directory}-${kerynexInstance}` : directory
  mkdirSync(profile, { recursive: true })
  app.setPath('userData', profile)
}

configureAppIdentityAndPaths()
