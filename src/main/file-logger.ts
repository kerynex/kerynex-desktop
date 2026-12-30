import { app } from 'electron'
import { join } from 'path'
import { appendFileSync, mkdirSync, readdirSync, unlinkSync, statSync } from 'fs'

const MAX_FILES = 30
const CLEANUP_INTERVAL = 24 * 60 * 60 * 1000 // 24 hours
let logDir: string | null = null
let logUserData: string | null = null

function getLogDir(): string {
  const userData = app.getPath('userData')
  if (!logDir || logUserData !== userData) {
    logUserData = userData
    logDir = join(userData, 'logs')
    mkdirSync(logDir, { recursive: true })
  }
  return logDir
}

function getLogFilePath(): string {
  const date = new Date().toISOString().slice(0, 10) // YYYY-MM-DD
  return join(getLogDir(), `${date}.log`)
}

export function serializeLogValue(value: unknown, seen = new WeakSet<object>()): unknown {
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

export function writeLogLine(level: string, tag: string, ...args: unknown[]): void {
  const ts = new Date().toISOString()
  const msg = args
    .map((a) =>
      typeof a === 'string'
        ? a
        : JSON.stringify(serializeLogValue(a))
    )
    .join(' ')
  const line = `[${ts}] [${level}] [${tag}] ${msg}\n`
  try {
    appendFileSync(getLogFilePath(), line, 'utf-8')
  } catch {
    // Silently ignore write errors to avoid infinite loops
  }
}

export function cleanOldLogs(): void {
  try {
    const dir = getLogDir()
    const files = readdirSync(dir)
      .filter((f) => f.endsWith('.log'))
      .map((f) => ({ name: f, mtimeMs: statSync(join(dir, f)).mtimeMs }))
      .sort((a, b) => b.mtimeMs - a.mtimeMs) // newest first

    // Keep only the most recent MAX_FILES files
    for (const file of files.slice(MAX_FILES)) {
      unlinkSync(join(dir, file.name))
    }
  } catch {
    // Ignore cleanup errors
  }
}

/** Run cleanup now and schedule it to repeat every 24 hours */
export function startLogCleanupSchedule(): void {
  cleanOldLogs()
  setInterval(cleanOldLogs, CLEANUP_INTERVAL)
}

// Main process logger (for use within main process code)
export const mainLogger = {
  debug: (tag: string, ...args: unknown[]) => writeLogLine('DEBUG', tag, ...args),
  info: (tag: string, ...args: unknown[]) => writeLogLine('INFO', tag, ...args),
  warn: (tag: string, ...args: unknown[]) => writeLogLine('WARN', tag, ...args),
  error: (tag: string, ...args: unknown[]) => writeLogLine('ERROR', tag, ...args)
}
