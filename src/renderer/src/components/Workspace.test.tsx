import { afterEach, it, vi, expect } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import Workspace from './Workspace'
import { TaskState } from '@gen/api/v1/task_service_pb'
import { MessageType } from '@gen/shared/v1/message_pb'

const rpc = vi.hoisted(() => ({
  listFollowUps: vi.fn(),
  getTask: vi.fn(),
  changeFollowUp: vi.fn(),
  setMessageMark: vi.fn(),
  findSources: vi.fn(),
  getMessage: vi.fn(),
  listMemories: vi.fn(),
  setMemory: vi.fn()
}))
vi.mock('@/lib/network/rpc-client', () => ({
  messageClient: rpc,
  workspaceClient: rpc,
  taskClient: rpc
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

it('scopes paging, marks and resets the cursor on filter changes', async () => {
  const chat = 9007199254740993n
  const hit = { conversationId: chat, messageId: 42n, excerpt: 'selected', createdAt: 10n }
  rpc.findSources.mockResolvedValue({ hits: [hit], nextBeforeId: 42n })
  rpc.setMessageMark.mockResolvedValue({})
  render(<Workspace chat={String(chat)} locate={vi.fn()} />)
  fireEvent.click(screen.getByLabelText('Workspace'))
  fireEvent.click(screen.getByLabelText('This chat'))
  fireEvent.change(screen.getByLabelText('Filter'), { target: { value: 'saved' } })
  fireEvent.click(await screen.findByText('Older messages'))
  await waitFor(() =>
    expect(rpc.findSources.mock.calls.at(-1)?.[0]).toMatchObject({
      view: 'saved',
      conversationId: chat,
      beforeId: 42n
    })
  )
  fireEvent.change(screen.getByPlaceholderText('Sender ID'), { target: { value: '7' } })
  await waitFor(() =>
    expect(rpc.findSources.mock.calls.at(-1)?.[0]).toMatchObject({ senderId: 7, beforeId: 0n })
  )
  fireEvent.click(screen.getByText('Select & forward'))
  fireEvent.click(await screen.findByText(/#42 · selected/))
  fireEvent.click(screen.getByText('Unsave'))
  await waitFor(() =>
    expect(rpc.setMessageMark).toHaveBeenCalledWith(
      {
        kind: 'saved',
        enabled: false,
        conversationId: chat,
        messageId: 42n
      },
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
  )
})

it('keeps a local reminder edit on conflict and removes a lost source on refresh', async () => {
  const source = { conversationId: 7n, messageId: 9n, excerpt: 'reserve seats' }
  const item = { id: 51n, version: 5n, source }
  rpc.listFollowUps
    .mockResolvedValueOnce({ items: [item] })
    .mockResolvedValueOnce({ items: [{ ...item, version: 6n }] })
    .mockResolvedValue({ items: [] })
  rpc.changeFollowUp.mockResolvedValue({ conflict: true })
  render(<Workspace chat="7" locate={vi.fn()} />)
  fireEvent.click(screen.getByLabelText('Workspace'))
  fireEvent.click(screen.getByText('Follow-ups'))
  await screen.findByText('reserve seats')
  const time = '2099-02-01T09:30'
  fireEvent.change(screen.getByLabelText('Local time'), { target: { value: time } })
  fireEvent.click(screen.getByText('Set reminder'))
  await screen.findByRole('alert')
  expect(rpc.changeFollowUp.mock.calls[0][0]).toMatchObject({
    version: 5n,
    messageId: 9n,
    conversationId: 7n,
    action: 'reschedule',
    dueAt: BigInt(new Date(time).getTime())
  })
  await screen.findByDisplayValue(time)
  fireEvent.click(screen.getByText('Refresh'))
  await screen.findByText('No follow-ups on this page')
  expect(screen.queryByText('reserve seats')).toBeNull()
})

it('recovers reminders online and clears a pending reply on account switch', async () => {
  const { resetWorkspaceSession } = await import('@/lib/network/workspace-session')
  const source = { conversationId: 7n, messageId: 9n, threadRootId: 8n, excerpt: 'review this' }
  rpc.listFollowUps.mockRejectedValueOnce(new TypeError()).mockResolvedValue({
    items: [{ id: 1n, version: 3n, source, taskId: 2n, publicationPending: true }]
  })
  render(<Workspace chat="7" locate={vi.fn()} />)
  fireEvent.click(screen.getByLabelText('Workspace'))
  fireEvent.click(screen.getByText('Follow-ups'))
  await screen.findByRole('alert')
  fireEvent(window, new Event('online'))
  await screen.findByText('Checking delivery automatically')
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.queryByText('Confirm and send to thread')).toBeNull()
  resetWorkspaceSession()
  await waitFor(() => expect(screen.queryByText('review this')).toBeNull())
})

it('rejects a mismatched reply target before navigating from a reminder', async () => {
  const locate = vi.fn()
  const source = { conversationId: 7n, messageId: 9n, threadRootId: 8n, excerpt: 'open this' }
  rpc.listFollowUps
    .mockResolvedValueOnce({ items: [{ id: 1n, version: 3n, source }] })
    .mockResolvedValue({ items: [] })
  rpc.getMessage.mockResolvedValue({
    message: { ...source, threadRootId: 6n, body: { type: MessageType.TEXT } }
  })
  render(<Workspace chat="7" locate={locate} />)
  fireEvent.click(screen.getByLabelText('Workspace'))
  fireEvent.click(screen.getByText('Follow-ups'))
  fireEvent.click(await screen.findByText('open this'))
  await screen.findByRole('alert')
  expect(locate).not.toHaveBeenCalled()
  expect(screen.queryByText('open this')).toBeNull()
})

it('refreshes an opened task after mobile approval and drops a mismatched preview', async () => {
  const source = { conversationId: 7n, messageId: 9n, excerpt: 'Review this' }
  const row = { id: 1n, version: 6n, source, taskId: 3n }
  const task = {
    taskId: 3n,
    conversationId: 7n,
    messageId: 9n,
    state: TaskState.SUCCEEDED,
    proposal: { content: 'Ready to share' }
  }
  rpc.listFollowUps.mockImplementation(async () => ({ items: [{ ...row }] }))
  rpc.getTask
    .mockResolvedValueOnce({ task: { ...task, state: TaskState.PENDING } })
    .mockResolvedValueOnce({ task })
    .mockResolvedValue({ task: { ...task, messageId: 8n } })
  render(<Workspace chat="7" locate={vi.fn()} />)
  fireEvent.click(screen.getByLabelText('Workspace'))
  fireEvent.click(screen.getByText('Follow-ups'))
  fireEvent.click(await screen.findByText('Task #3'))
  await screen.findByText('Review on Android')
  expect(screen.queryByText('Ready to share')).toBeNull()
  fireEvent(window, new Event('online'))
  await screen.findByText('Confirm and send to thread')
  expect(screen.queryByText('Review on Android')).toBeNull()
  fireEvent(window, new Event('focus'))
  await screen.findByText('Task unavailable')
  expect(screen.queryByText('Ready to share')).toBeNull()
  expect(screen.queryByText('Confirm and send to thread')).toBeNull()
})

it('does not reopen a dismissed task preview on refresh', async () => {
  const source = { conversationId: 7n, messageId: 9n, excerpt: 'Review this' }
  rpc.listFollowUps.mockImplementation(async () => ({
    items: [{ id: 1n, version: 6n, source, taskId: 3n }]
  }))
  rpc.getTask.mockResolvedValue({
    task: {
      taskId: 3n,
      conversationId: 7n,
      messageId: 9n,
      state: TaskState.SUCCEEDED,
      proposal: { content: 'Preview' }
    }
  })
  render(<Workspace chat="7" locate={vi.fn()} />)
  fireEvent.click(screen.getByLabelText('Workspace'))
  fireEvent.click(screen.getByText('Follow-ups'))
  fireEvent.click(await screen.findByText('Task #3'))
  fireEvent.click(await screen.findByText('Cancel'))
  fireEvent(window, new Event('online'))
  await waitFor(() => expect(rpc.listFollowUps).toHaveBeenCalledTimes(2))
  expect(rpc.getTask).toHaveBeenCalledTimes(1)
  expect(screen.queryByText('Confirm and send to thread')).toBeNull()
})
