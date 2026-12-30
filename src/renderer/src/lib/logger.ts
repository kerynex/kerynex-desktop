const enum Level {
  DEBUG = 0,
  INFO = 1,
  WARN = 2,
  ERROR = 3
}

const LEVEL_NAMES = ['DEBUG', 'INFO', 'WARN', 'ERROR'] as const
const currentLevel = import.meta.env.DEV ? Level.DEBUG : Level.INFO
let globalHandlersInstalled = false

function serializeLogValue(value: unknown, seen = new WeakSet<object>()): unknown {
  if (typeof value === 'bigint') return value.toString()
  if (value instanceof Uint8Array) return `<${value.byteLength} bytes>`
  if (value instanceof Error) {
    const record = value as Error & { code?: number | string; status?: number }
    return { name: record.name, code: record.code, status: record.status }
  }
  if (!value || typeof value !== 'object') return value
  if (seen.has(value)) return '[Circular]'
  seen.add(value)
  if (Array.isArray(value)) return value.map((item) => serializeLogValue(item, seen))
  const out: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value)) {
    out[key] = /password|token|authorization|cookie|secret|verify_?code/i.test(key)
      ? '<redacted>'
      : serializeLogValue(item, seen)
  }
  return out
}

function installGlobalHandlers(): void {
  if (globalHandlersInstalled || typeof window === 'undefined') return
  globalHandlersInstalled = true
  window.addEventListener('error', (event) => {
    logger.error('Global', 'Unhandled window error', {
      message: event.message,
      filename: event.filename,
      lineno: event.lineno,
      colno: event.colno,
      error: event.error
    })
  })
  window.addEventListener('unhandledrejection', (event) => {
    logger.error('Global', 'Unhandled promise rejection', event.reason)
  })
}

function log(level: Level, tag: string, ...args: unknown[]): void {
  if (level < currentLevel) return
  const serialized = args.map((arg) => serializeLogValue(arg))
  const ts = new Date().toISOString().slice(11, 23)
  const prefix = `[${ts}] [${LEVEL_NAMES[level]}] [${tag}]`
  switch (level) {
    case Level.ERROR:
      console.error(prefix, ...serialized)
      break
    case Level.WARN:
      console.warn(prefix, ...serialized)
      break
    default:
      console.log(prefix, ...serialized)
  }
  // Write to file via main process
  window.api?.log?.write(LEVEL_NAMES[level], tag, ...serialized)
}

export const logger = {
  debug: (tag: string, ...args: unknown[]) => log(Level.DEBUG, tag, ...args),
  info: (tag: string, ...args: unknown[]) => log(Level.INFO, tag, ...args),
  warn: (tag: string, ...args: unknown[]) => log(Level.WARN, tag, ...args),
  error: (tag: string, ...args: unknown[]) => log(Level.ERROR, tag, ...args)
}

installGlobalHandlers()
