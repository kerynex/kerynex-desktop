import { afterEach, it, vi, expect } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import Workspace from './Workspace'
import { MessageType } from '@gen/shared/v1/message_pb'

const rpc = vi.hoisted(() => ({
  findSources: vi.fn(),
  getMessage: vi.fn(),
  listMemories: vi.fn(),
  setMemory: vi.fn()
}))
vi.mock('@/lib/network/rpc-client', () => ({
  messageClient: rpc,
  workspaceClient: rpc,
  taskClient: {}
}))
vi.mock('@/lib/i18n', () => ({ useI18n: () => ({ locale: 'en' }) }))
afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})

it('revalidates a citation on navigation and removes a recalled excerpt', async () => {
  const locate = vi.fn()
  const id = 9007199254740993n
  rpc.findSources.mockResolvedValue({
    hits: [{ conversationId: id, messageId: 3n, excerpt: 'probe', createdAt: 10n }]
  })
  rpc.getMessage.mockResolvedValue({ message: { body: { type: MessageType.RECALLED } } })
  render(<Workspace chat="7" locate={locate} />)
  fireEvent.click(screen.getByLabelText('Workspace'))
  fireEvent.click(await screen.findByText('probe'))
  await screen.findByRole('alert')
  expect(rpc.getMessage.mock.calls[0][0].conversationId).toBe(id)
  expect(screen.queryByText('probe')).toBeNull()
  expect(locate).not.toHaveBeenCalled()
})

it('binds erasure to the saved chat, agent and version and reports a conflict', async () => {
  const memory = { conversationId: 9n, agentId: 20, text: 'bullets', version: 2n }
  rpc.listMemories.mockResolvedValue({ memories: [memory] })
  rpc.setMemory.mockResolvedValue({ applied: false })
  render(<Workspace chat="7" locate={vi.fn()} />)
  fireEvent.click(screen.getByLabelText('Workspace'))
  fireEvent.click(screen.getByText('Memory'))
  fireEvent.click(await screen.findByText('Forget'))
  await waitFor(() => expect(rpc.setMemory.mock.calls[0][0]).toEqual({ ...memory, text: '' }))
  expect(await screen.findByRole('alert')).toBeTruthy()
})

it('offers the unread digest before opening any conversation', async () => {
  rpc.findSources.mockResolvedValue({ hits: [] })
  render(<Workspace chat="" locate={vi.fn()} />)
  fireEvent.click(screen.getByLabelText('Workspace'))
  expect(screen.queryByText('Drafts')).toBeNull()
  fireEvent.click(screen.getByText('Unread'))
  await screen.findByText('No matches')
  expect(rpc.findSources.mock.calls.at(-1)?.[0]).toMatchObject({
    conversationId: 0n,
    unreadOnly: true
  })
})
