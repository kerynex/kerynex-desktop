import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { TaskState, TaskAction } from '@gen/api/v1/task_service_pb'
import TaskPanel from './TaskPanel'

const rpc = vi.hoisted(() => ({
  listTasks: vi.fn(),
  listAgentGrants: vi.fn(async () => ({ grants: [] })),
  updateTask: vi.fn(async () => ({ applied: true }))
}))
vi.mock('@/lib/network/rpc-client', () => ({
  taskClient: rpc,
  safetyClient: rpc,
  messageClient: {}
}))
vi.mock('@/lib/i18n', () => ({ useI18n: () => ({ locale: 'en' }) }))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

it('keeps a single card across retry and submits only the displayed version', async () => {
  const row = { ownerId: 42, conversationId: 7n, taskId: 99n, run: 1, version: 3n }
  rpc.listTasks
    .mockResolvedValueOnce({
      tasks: [
        { ...row, state: TaskState.FAILED, failure: 'Timeout' },
        { ...row, ownerId: 8, failure: 'private' }
      ]
    })
    .mockResolvedValue({ tasks: [{ ...row, run: 2, version: 4n, state: TaskState.QUEUED }] })
  render(<TaskPanel owner={42} conversation="7" open={vi.fn()} />)
  fireEvent.click(await screen.findByText('Agent tasks'))
  expect(screen.queryByText('private')).toBeNull()
  expect(screen.getByText('Timeout')).toBeTruthy()
  fireEvent.click(screen.getByText('Retry'))
  await waitFor(() => expect(screen.queryByText('Timeout')).toBeNull())
  expect(rpc.updateTask).toHaveBeenCalledWith({
    taskId: 99n,
    run: 1,
    version: 3n,
    action: TaskAction.RETRY
  })
  expect(screen.getAllByRole('article')).toHaveLength(1)
  fireEvent.click(screen.getByText('Stop'))
  expect(rpc.updateTask).toHaveBeenLastCalledWith({
    taskId: 99n,
    run: 2,
    version: 4n,
    action: TaskAction.CANCEL
  })
})

it('reloads assignments immediately after sharing and cancels stale requests', async () => {
  rpc.listTasks.mockResolvedValueOnce({ tasks: [], nextBeforeId: 0n }).mockResolvedValue({
    tasks: [
      {
        taskId: 42n,
        run: 1,
        version: 3n,
        ownerId: 42,
        conversationId: 7n,
        state: TaskState.PENDING
      }
    ],
    nextBeforeId: 0n
  })
  const panel = render(<TaskPanel owner={42} conversation="7" open={vi.fn()} />)
  await waitFor(() => expect(rpc.listAgentGrants).toHaveBeenCalled())
  const first = rpc.listTasks.mock.calls[0][1].signal
  fireEvent(window, new Event('kerynex:grants-changed'))
  expect(await screen.findByText('Review on Android')).toBeTruthy()
  expect(first.aborted).toBe(true)
  panel.unmount()
  expect(rpc.listTasks.mock.calls[1][1].signal.aborted).toBe(true)
})
