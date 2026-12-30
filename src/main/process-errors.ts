import { app } from 'electron'
import { mainLogger } from './file-logger'

function isEpipe(err: unknown): boolean {
  return !!err && typeof err === 'object' && (err as { code?: string }).code === 'EPIPE'
}

export function installProcessErrorHandlers(): void {
  process.stdout?.on('error', (err) => {
    if (!isEpipe(err)) mainLogger.error('Process', 'stdout error', err)
  })

  process.stderr?.on('error', (err) => {
    if (!isEpipe(err)) mainLogger.error('Process', 'stderr error', err)
  })

  process.on('uncaughtException', (err) => {
    if (isEpipe(err)) {
      mainLogger.warn('Process', 'Ignored EPIPE while writing to closed stdio')
      return
    }
    mainLogger.error('Process', 'Uncaught exception', err)
    app.exit(1)
  })

  process.on('unhandledRejection', (reason) => {
    mainLogger.error('Process', 'Unhandled promise rejection', reason)
  })

  process.on('warning', (warning) => {
    mainLogger.warn('Process', 'Process warning', warning)
  })

  app.on('render-process-gone', (_event, webContents, details) => {
    mainLogger.error('App', 'Render process gone', {
      url: webContents.getURL(),
      details
    })
  })

  app.on('child-process-gone', (_event, details) => {
    mainLogger.error('App', 'Child process gone', details)
  })
}
