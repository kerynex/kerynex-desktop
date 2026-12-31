import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import Safety, { MessageSafety } from './Safety'
import type { MessageItem } from '@/lib/stores/message-store'
import { MessageType } from '@gen/shared/v1/message_pb'

const rpc = vi.hoisted(() => ({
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
  getApiBaseUrl: () => 'localhost'
}))
vi.mock('@/lib/i18n', () => ({ useI18n: () => ({ locale: 'en' }) }))
vi.mock('@/lib/stores/auth-store', () => ({
  useAuthStore: { getState: () => ({ logout: vi.fn() }) }
}))
const msg = {
  message_id: '9007199254740993',
  conversation_id: '14',
  msg_type: MessageType.FILE
} as MessageItem
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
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
