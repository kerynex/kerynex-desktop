import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Code, ConnectError } from '@connectrpc/connect'
import { isRetryableBackgroundRpcError, runBackgroundRpcWithRetry } from '@/lib/network/rpc-client'

vi.mock('@/lib/logger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn()
  }
}))

describe('background RPC retry', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
  })

  it('retries network failures until a response is received', async () => {
    const call = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce('ok')

    const promise = runBackgroundRpcWithRetry('TestService.Test', call)
    expect(call).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(500)

    await expect(promise).resolves.toBe('ok')
    expect(call).toHaveBeenCalledTimes(2)
    expect(call).toHaveBeenLastCalledWith({ timeoutMs: 15_000 })
  })

  it('does not retry structured RPC errors', async () => {
    const err = new ConnectError('invalid', Code.InvalidArgument)
    const call = vi.fn().mockRejectedValueOnce(err)

    await expect(runBackgroundRpcWithRetry('TestService.Test', call)).rejects.toBe(err)
    expect(call).toHaveBeenCalledTimes(1)
  })

  it('treats client-side deadline exceeded as retryable', () => {
    expect(isRetryableBackgroundRpcError(new ConnectError('timeout', Code.DeadlineExceeded))).toBe(
      true
    )
  })
})
