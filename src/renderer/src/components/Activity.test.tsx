import { act, cleanup, render, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { MessageItem } from '@/lib/stores/message-store'
import type { MessageReceipt } from '@gen/api/v1/activity_service_pb'
import { Receipt, useActivity } from './Activity'

const rpc = vi.hoisted(() => ({
  getReceipts: vi.fn(),
  setTyping: vi.fn(),
  confirmActivity: vi.fn()
}))
vi.mock('@/lib/network/rpc-client', () => ({ activityClient: rpc }))

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  rpc.confirmActivity.mockResolvedValue({})
  rpc.setTyping.mockResolvedValue({})
  rpc.getReceipts.mockImplementation(async ({ messageIds }: { messageIds: bigint[] }) => ({
    receipts: messageIds.map((messageId) => ({ messageId, readCount: 1 }))
  }))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.useRealTimers()
})
const advance = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
it('requires foreground entry and paginates outgoing history without advancing read again', async () => {
  vi.mocked(document.hasFocus).mockReturnValue(false)
  const rows = Array.from(
    { length: 51 },
    (_, i) => ({ message_id: String(i + 1), conversation_id: '5', sender_id: 8 }) as MessageItem
  )
  const { result } = renderHook(() => useActivity('5', '0', 8, rows, '51'))
  await advance(300)
  expect(rpc.confirmActivity).not.toHaveBeenCalled()
  vi.mocked(document.hasFocus).mockReturnValue(true)
  window.dispatchEvent(new Event('focus'))
  await advance(300)
  expect(rpc.confirmActivity).toHaveBeenCalledTimes(1)
  expect(rpc.getReceipts).toHaveBeenCalledTimes(2)
  expect(result.current.receipt('1')?.readCount).toBe(1)
  await advance(6200)
  expect(rpc.confirmActivity).toHaveBeenCalledTimes(1)
  expect(rpc.setTyping).not.toHaveBeenCalled()
})
it('renews real edits only and stops on blur without confirming a thread query', async () => {
  const { result } = renderHook(() => useActivity('5', '7', 8, [], '12'))
  result.current.edit(true)
  result.current.edit(true)
  await advance(3000)
  result.current.edit(true)
  window.dispatchEvent(new Event('blur'))
  expect(rpc.setTyping.mock.calls.map(([q]) => q.active)).toEqual([true, true, false])
  expect(rpc.setTyping.mock.calls[0][0].threadRootId).toBe(7n)
  expect(rpc.confirmActivity).not.toHaveBeenCalled()
})
it('ignores other threads and stale input, expires without a stop', async () => {
  const { result } = renderHook(() => useActivity('5', '7', 8, []))
  function emit(threadRootId: bigint, revision: bigint, expiresAt: bigint) {
    const value = { conversationId: 5n, threadRootId, revision, expiresAt, name: 'A', userId: 2 }
    act(() => {
      window.dispatchEvent(
        new CustomEvent('kx-activity', { detail: { update: { case: 'typing', value } } })
      )
    })
  }
  const rev = BigInt(Date.now()) * 1000n,
    expiry = BigInt(Date.now() + 6000)
  emit(0n, rev, expiry)
  expect(result.current.typing).toBe('')
  emit(7n, rev, expiry)
  emit(7n, rev - 1n, 0n)
  expect(result.current.typing).toContain('A')
  await advance(6100)
  expect(result.current.typing).toBe('')
})
it('reserves ticks for confirmed delivery and read', () => {
  const element = (delivered: boolean, readCount: number) => (
    <Receipt chat="8589934593" value={{ messageId: 3n, delivered, readCount } as MessageReceipt} />
  )
  const { container, rerender } = render(element(false, 0))
  expect(container.textContent).toBe('')
  rerender(element(true, 0))
  expect(container.textContent).toBe('✓')
  rerender(element(true, 1))
  expect(container.textContent).toBe('✓✓')
})
