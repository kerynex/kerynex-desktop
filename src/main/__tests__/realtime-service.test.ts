// @vitest-environment node
import { expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  connect: vi.fn(),
  disconnect: vi.fn(),
  load: vi.fn()
}))
vi.mock('../file-logger', () => ({ mainLogger: { error: vi.fn() } }))
vi.mock('../network-config', () => ({ getApiBaseUrl: () => 'https://example.test' }))
vi.mock('../rpc-client', () => ({ mainAuthClient: {}, runMainBackgroundRpcWithRetry: mocks.load }))
vi.mock('../sync-engine', () => ({ fetchDifference: async () => {} }))
vi.mock('../ws-client', () => ({ mainWsClient: mocks }))
import { startRealtime, stopRealtime } from '../realtime-service'

it('cannot reconnect after logout during sync or config loading', async () => {
  const early = startRealtime()
  stopRealtime()
  expect((await early).ok).toBe(false)
  expect(mocks.load).not.toHaveBeenCalled()

  mocks.load.mockResolvedValue({ gateway: { wsUrl: 'wss://example.test/ws' } })
  const late = startRealtime()
  await Promise.resolve()
  expect(mocks.load).toHaveBeenCalledOnce()
  stopRealtime()
  expect((await late).ok).toBe(false)
  expect(mocks.connect).not.toHaveBeenCalled()
  expect((await startRealtime()).ok).toBe(true)
  expect(mocks.connect).toHaveBeenCalledOnce()
  stopRealtime()
})
