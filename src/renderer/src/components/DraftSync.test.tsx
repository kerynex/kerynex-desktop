import { act, cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import DraftSync from './DraftSync'

const chatState = vi.hoisted(() => vi.fn())
vi.mock('@/lib/network/rpc-client', () => ({ workspaceClient: { chatState } }))
vi.mock('@shared/i18n', () => ({ getCurrentLocale: () => 'en' }))
afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})

it('keeps local work on conflict and only clears the adopted thread version', async () => {
  const clear: { current: (() => void) | null } = { current: null }
  const applyText = vi.fn()
  const jump = vi.fn()
  chatState
    .mockResolvedValueOnce({ draft: 'first', version: 1n, anchorId: 5n })
    .mockResolvedValueOnce({ draft: 'remote', version: 2n, anchorId: 6n, conflict: true })
    .mockResolvedValueOnce({ version: 3n, draft: '' })
  render(
    <DraftSync
      chat="27"
      root="4"
      list={{ current: null }}
      text="mine"
      applyText={applyText}
      jump={jump}
      clear={clear}
    />
  )
  fireEvent.click(screen.getByTitle('Draft and reading position'))
  fireEvent.click(await screen.findByText('Save text and position'))
  await screen.findByText(/Changed elsewhere/)
  expect(clear.current).toBeNull()
  expect(applyText).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Use synced text'))
  expect(applyText).toHaveBeenCalledWith('remote')
  act(() => {
    clear.current?.()
  })
  expect(chatState.mock.calls[2][0]).toMatchObject({
    draft: '',
    version: 2n,
    anchorId: 6n,
    threadRootId: 4n
  })
  await waitFor(() => expect(chatState.mock.calls.length).toBe(3))
  expect(chatState.mock.calls[1][0]).toMatchObject({
    draft: 'mine',
    threadRootId: 4n,
    conversationId: 27n,
    version: 1n
  })
})
