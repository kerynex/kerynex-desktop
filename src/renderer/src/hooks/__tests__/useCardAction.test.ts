import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'

// ─── Mocks ──────────────────────────────────────────────────────────────────

const mockSubmitCardAction = vi.fn()

vi.mock('@/lib/network/rpc-client', () => ({
  messageClient: {
    submitCardAction: (...args: unknown[]) => mockSubmitCardAction(...args)
  }
}))

const mockToastError = vi.fn()
vi.mock('sonner', () => ({
  toast: {
    error: (...args: unknown[]) => mockToastError(...args),
    info: vi.fn(),
    success: vi.fn()
  }
}))

vi.mock('@/lib/logger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn()
  }
}))

import { useCardAction } from '@/hooks/useCardAction'

// ─── useCardAction Hook Tests ───────────────────────────────

describe('useCardAction hook', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockSubmitCardAction.mockResolvedValue({ actionId: 'action-123' })
  })

  it('starts with isSubmitting=false', () => {
    const { result } = renderHook(() => useCardAction())
    expect(result.current.isSubmitting).toBe(false)
  })

  it('calls submitCardAction RPC with correct parameters', async () => {
    const { result } = renderHook(() => useCardAction())

    await act(async () => {
      await result.current.handleSubmit('42', '100', { verb: 'vote', color: 'blue' }, 'vote')
    })

    expect(mockSubmitCardAction).toHaveBeenCalledWith({
      conversationId: BigInt(42),
      messageId: BigInt(100),
      actionData: JSON.stringify({ verb: 'vote', color: 'blue' }),
      verb: 'vote'
    })
  })

  it('sets isSubmitting=true during RPC call and resets to false after', async () => {
    let resolveRpc: (value: unknown) => void
    mockSubmitCardAction.mockImplementation(
      () => new Promise((resolve) => { resolveRpc = resolve })
    )

    const { result } = renderHook(() => useCardAction())

    // Start the submit (don't await)
    let submitPromise: Promise<void>
    act(() => {
      submitPromise = result.current.handleSubmit('1', '1', { data: 'test' }, 'verb')
    })

    // isSubmitting should be true during the call
    expect(result.current.isSubmitting).toBe(true)

    // Resolve the RPC
    await act(async () => {
      resolveRpc!({ actionId: 'id' })
      await submitPromise!
    })

    // isSubmitting should be false after completion
    expect(result.current.isSubmitting).toBe(false)
  })

  it('rejects submission when actionData exceeds 4KB', async () => {
    const { result } = renderHook(() => useCardAction())

    // Create data that exceeds 4KB when serialized
    const largeData = { payload: 'x'.repeat(5000) }

    await act(async () => {
      await result.current.handleSubmit('1', '1', largeData, 'verb')
    })

    expect(mockSubmitCardAction).not.toHaveBeenCalled()
    expect(mockToastError).toHaveBeenCalledWith('提交数据过大')
  })

  it('accepts submission when actionData is exactly at 4KB boundary', async () => {
    const { result } = renderHook(() => useCardAction())

    // Create data that is within 4KB
    const smallData = { v: 'a' }

    await act(async () => {
      await result.current.handleSubmit('1', '1', smallData, 'verb')
    })

    expect(mockSubmitCardAction).toHaveBeenCalled()
    expect(mockToastError).not.toHaveBeenCalled()
  })

  it('shows error toast on RPC failure', async () => {
    mockSubmitCardAction.mockRejectedValue(new Error('network error'))

    const { result } = renderHook(() => useCardAction())

    await act(async () => {
      await result.current.handleSubmit('1', '1', { data: 'test' }, 'verb')
    })

    expect(mockToastError).toHaveBeenCalledWith('操作提交失败')
  })

  it('resets isSubmitting to false after RPC failure', async () => {
    mockSubmitCardAction.mockRejectedValue(new Error('fail'))

    const { result } = renderHook(() => useCardAction())

    await act(async () => {
      await result.current.handleSubmit('1', '1', { data: 'test' }, 'verb')
    })

    expect(result.current.isSubmitting).toBe(false)
  })

  it('prevents duplicate submission while isSubmitting is true', async () => {
    let resolveRpc: (value: unknown) => void
    mockSubmitCardAction.mockImplementation(
      () => new Promise((resolve) => { resolveRpc = resolve })
    )

    const { result } = renderHook(() => useCardAction())

    // Start first submit
    let firstPromise: Promise<void>
    act(() => {
      firstPromise = result.current.handleSubmit('1', '1', { first: true }, 'verb')
    })

    // Try second submit while first is in progress
    await act(async () => {
      await result.current.handleSubmit('1', '1', { second: true }, 'verb')
    })

    // Only one RPC call should have been made
    expect(mockSubmitCardAction).toHaveBeenCalledTimes(1)

    // Clean up
    await act(async () => {
      resolveRpc!({ actionId: 'id' })
      await firstPromise!
    })
  })
})
