import { expect, it, vi, afterEach } from 'vitest'
import { resetWorkspaceSession, workspaceRequest, workspaceSignal } from './workspace-session'
afterEach(() => {
  vi.useRealTimers()
  resetWorkspaceSession()
})

it('retries only transient failures with an unchanged request', async () => {
  vi.useFakeTimers()
  const send = vi.fn().mockRejectedValueOnce(new TypeError()).mockResolvedValue('receipt')
  const result = workspaceRequest(workspaceSignal(), send, (e) => e instanceof TypeError)
  await vi.advanceTimersByTimeAsync(301)
  expect(await result).toBe('receipt')
  expect(send).toHaveBeenCalledTimes(2)
  const denied = vi.fn().mockRejectedValue(new Error('denied'))
  await expect(workspaceRequest(workspaceSignal(), denied, () => false)).rejects.toThrow('denied')
  expect(denied).toHaveBeenCalledTimes(1)
})
it('stops delayed writes and discards late reads on account switch', async () => {
  vi.useFakeTimers()
  const send = vi.fn().mockRejectedValue(new TypeError())
  const result = workspaceRequest(workspaceSignal(), send, () => true)
  const rejected = expect(result).rejects.toMatchObject({ name: 'AbortError' })
  await vi.advanceTimersByTimeAsync(10)
  resetWorkspaceSession()
  await rejected
  await vi.advanceTimersByTimeAsync(1000)
  expect(send).toHaveBeenCalledTimes(1)
  const read = workspaceRequest(
    workspaceSignal(),
    async () => {
      resetWorkspaceSession()
      return 'old'
    },
    () => false
  )
  await expect(read).rejects.toMatchObject({ name: 'AbortError' })
})
