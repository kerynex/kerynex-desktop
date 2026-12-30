// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

const mocks = vi.hoisted(() => {
  let userDataPath = ''
  return {
    getPath: vi.fn((name: string) => {
      if (name !== 'userData') throw new Error(`Unexpected app path: ${name}`)
      return userDataPath
    }),
    setUserDataPath: (path: string) => {
      userDataPath = path
    }
  }
})

vi.mock('electron', () => ({
  app: {
    getPath: mocks.getPath
  }
}))

import { writeLogLine } from '../file-logger'

describe('main file-logger', () => {
  let tempRoot: string

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'kerynex-file-logger-'))
  })

  afterEach(() => {
    rmSync(tempRoot, { recursive: true, force: true })
    vi.clearAllMocks()
  })

  it('switches log directory when userData changes', () => {
    const firstUserData = join(tempRoot, 'Kerynex')
    const secondUserData = join(tempRoot, 'Kerynex-2')
    const logFileName = `${new Date().toISOString().slice(0, 10)}.log`

    mocks.setUserDataPath(firstUserData)
    writeLogLine('INFO', 'Test', 'first')

    mocks.setUserDataPath(secondUserData)
    writeLogLine('INFO', 'Test', 'second')

    const firstLogPath = join(firstUserData, 'logs', logFileName)
    const secondLogPath = join(secondUserData, 'logs', logFileName)

    expect(existsSync(firstLogPath)).toBe(true)
    expect(existsSync(secondLogPath)).toBe(true)
    expect(readFileSync(firstLogPath, 'utf-8')).toContain('first')
    expect(readFileSync(secondLogPath, 'utf-8')).toContain('second')
  })
})
