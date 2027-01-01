import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import Safety, { MessageSafety } from './Safety'
import type { MessageItem } from '@/lib/stores/message-store'
import { MessageType } from '@gen/shared/v1/message_pb'

const rpc = vi.hoisted(() => ({
  getMessage: vi.fn(async ({ messageId, conversationId }) => ({
    message: { messageId, conversationId, senderId: 42, body: { type: 0 } }
  })),
  listCases: vi.fn(async () => ({
    cases: [{ caseId: 23n, reason: 'moderation_notice', status: 'restricted', response: '' }]
  })),
  contactSupport: vi.fn(async () => ({ receipt: { caseId: 24n } })),
  listAgentGrants: vi.fn(async () => ({ grants: [] })),
  requestAccountDeletion: vi.fn(async () => ({ challenge: 'ephemeral' })),
  deleteAccount: vi.fn(),
  getAgentInfo: vi.fn(async () => ({
    agent: { user: { userId: 27, nickname: 'Agent', username: 'recipient' } }
  })),
  grantAgentAccess: vi.fn(async () => ({ grant: { grantId: 77n } })),
  reportMessage: vi.fn(async () => ({ receipt: { caseId: 44n } }))
}))
vi.mock('@/lib/network/rpc-client', () => ({
  safetyClient: rpc,
  agentClient: rpc,
  messageClient: rpc,
  getApiBaseUrl: () => 'localhost'
}))
vi.mock('@/lib/i18n', () => ({ useI18n: () => ({ locale: 'en' }) }))
vi.mock('@/lib/stores/auth-store', () => ({
  useAuthStore: { getState: () => ({ logout: vi.fn() }) }
}))
const msg = {
  message_id: '9007199254740993',
  conversation_id: '14',
  sender_id: 42,
  msg_type: MessageType.FILE
} as MessageItem
beforeEach(() => {
  rpc.getMessage.mockImplementation(async ({ messageId, conversationId }) => ({
    message: { messageId, conversationId, senderId: 42, body: { type: MessageType.FILE } }
  }))
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
it('requires a code and confirmation and resets both on cancellation', async () => {
  render(<Safety />)
  const request = screen.getByText('Send deletion code')
  await waitFor(() => expect(request.hasAttribute('disabled')).toBe(false))
  fireEvent.click(request)
  const code = await screen.findByPlaceholderText('Verification code')
  fireEvent.change(code, { target: { value: '123456' } })
  fireEvent.click(screen.getByText('Permanently delete'))
  expect(rpc.deleteAccount).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(screen.getByText('Cancel'))
  expect(screen.queryByPlaceholderText('Verification code')).toBeNull()
  expect(rpc.deleteAccount).not.toHaveBeenCalled()
})
it('labels moderation decisions and confirms private submissions', async () => {
  render(<Safety />)
  await screen.findByText(/Moderation notice · Sending restricted/)
  fireEvent.change(screen.getByRole('textbox'), { target: { value: ' appeal ' } })
  fireEvent.click(screen.getByText('Send to operator'))
  await screen.findByText(/Case #24/)
  expect(rpc.contactSupport).toHaveBeenCalledWith({ detail: 'appeal' })
})
it('submits a report for the exact message', async () => {
  render(<MessageSafety msg={msg} own={false} onClose={vi.fn()} />)
  fireEvent.click(screen.getByText('Submit report'))
  await screen.findByText(/Case #44/)
  expect(rpc.reportMessage).toHaveBeenCalledWith(
    expect.objectContaining({ messageId: 9007199254740993n, conversationId: 14n, reason: 'spam' })
  )
})
it('requires attachment permission, verifies the recipient and resets when changed', async () => {
  render(<MessageSafety msg={msg} own onClose={vi.fn()} />)
  const agent = screen.getByRole('textbox')
  fireEvent.change(agent, { target: { value: '27' } })
  expect(screen.getByText('Verify recipient').hasAttribute('disabled')).toBe(true)
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(screen.getByText('Verify recipient'))
  await screen.findByText('Allow for 1 hour')
  expect(rpc.grantAgentAccess).not.toHaveBeenCalled()
  fireEvent.change(agent, { target: { value: '28' } })
  expect(screen.queryByText('Allow for 1 hour')).toBeNull()
  expect(screen.getByText('Verify recipient').hasAttribute('disabled')).toBe(true)
})

it('grants only checked files and omits unrelated accounts and conversations', async () => {
  const a = { ...msg, content: 'first.txt' }
  const b = { ...msg, message_id: '9007199254740994', content: 'second.txt' }
  const others = [
    { ...b, conversation_id: '23', content: 'foreign.txt' },
    { ...a, message_id: '10', sender_id: 13, content: 'someone.txt' }
  ]
  render(<MessageSafety msg={a} candidates={[a, b, ...others]} own onClose={vi.fn()} />)
  expect(screen.queryByText(/foreign.txt|someone.txt/)).toBeNull()
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '27' } })
  fireEvent.click(screen.getByLabelText(/first.txt/))
  fireEvent.click(screen.getByLabelText(/second.txt/))
  fireEvent.click(screen.getByLabelText(/Allow attachment/))
  fireEvent.click(screen.getByText('Verify recipient'))
  await screen.findByText('Allow for 1 hour')
  expect(screen.queryByText(/first.txt/)).toBeNull()
  expect(rpc.grantAgentAccess).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Allow for 1 hour'))
  await screen.findByText(/Shared for one hour/)
  expect(rpc.grantAgentAccess).toHaveBeenCalledTimes(1)
  expect(rpc.grantAgentAccess).toHaveBeenCalledWith({
    agentId: 27,
    conversationId: 14n,
    messageId: 9007199254740994n,
    includeAttachment: true,
    ttlSeconds: 3600
  })
})

it('stops on a changed source and lists only confirmed grants', async () => {
  const a = { ...msg, content: 'first.txt' }
  const b = { ...msg, message_id: '9007199254740994', content: 'other.txt' }
  rpc.getMessage.mockImplementation(async ({ messageId, conversationId }) => ({
    message: {
      messageId,
      conversationId,
      senderId: 42,
      body: { type: String(messageId) === a.message_id ? MessageType.FILE : MessageType.RECALLED }
    }
  }))
  render(<MessageSafety msg={a} candidates={[b]} own onClose={vi.fn()} />)
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '27' } })
  fireEvent.click(screen.getByLabelText(/Allow attachment/))
  fireEvent.click(screen.getByLabelText(/other.txt/))
  expect(screen.getByText('Verify recipient').hasAttribute('disabled')).toBe(true)
  fireEvent.click(screen.getByLabelText(/Allow attachment/))
  fireEvent.click(screen.getByText('Verify recipient'))
  fireEvent.click(await screen.findByText('Allow for 1 hour'))
  const status = await screen.findByText(/Stopped. Confirmed messages/)
  expect(status.textContent).toContain(a.message_id)
  expect(status.textContent).not.toContain(b.message_id)
  expect(rpc.grantAgentAccess).toHaveBeenCalledTimes(1)
})
