import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import ThreadPanel from './ThreadPanel'
import type { MessageItem } from '@/lib/stores/message-store'

const getThreadHistory = vi.hoisted(() => vi.fn())
vi.mock('@/lib/network/rpc-client', () => ({ messageClient: { getThreadHistory } }))
vi.mock('@/lib/i18n', () => ({ t: (key: string) => key }))
vi.mock('@/lib/message-envelope', () => ({ envelopeToMessageItem: (m: unknown) => m }))
vi.mock('./MessageReactions', () => ({ default: () => null }))
vi.mock('./MessageBubble', () => ({
  default: ({ msg }: { msg: MessageItem }) => <span>{msg.content}</span>
}))

const root = 9007199254740993n
function row(id: bigint, content: string, parent?: bigint, conv = 42n) {
  return {
    conversationId: conv,
    messageId: id,
    threadRootId: parent ? root : undefined,
    conversation_id: String(conv),
    message_id: String(id),
    sender_id: 7,
    thread_root_id: parent ? String(root) : null,
    reply_to_message_id: parent ? String(parent) : null,
    msg_type: 1,
    content,
    body: [],
    created_at: 1,
    client_message_id: null,
    reply_context: null,
    edited: null,
    updated_at: null
  }
}
const original = row(root, 'original')
const first = row(root + 1n, 'first', root)
const nested = row(root + 3n, 'nested', root + 1n)
const props = {
  conversation: '42',
  root: String(root),
  target: nested.message_id,
  readonly: false,
  messages: [nested, row(root + 2n, 'other'), row(root + 4n, 'foreign', root, 43n)],
  onClose: vi.fn(),
  onSend: vi.fn().mockResolvedValue(undefined),
  onContextMenu: vi.fn()
}
beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
  Element.prototype.animate = vi.fn()
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

it('pages by the oldest reply, merges a live echo and targets a nested message', async () => {
  getThreadHistory
    .mockResolvedValueOnce({ root: original, replies: [nested], hasMore: true })
    .mockResolvedValueOnce({ root: original, replies: [first], hasMore: false })
  render(<ThreadPanel {...props} />)
  fireEvent.click(await screen.findByText('thread_earlier'))
  await screen.findByText('first')
  expect(getThreadHistory.mock.calls[1][0].cursor).toEqual({
    case: 'beforeMessageId',
    value: root + 3n
  })
  expect(screen.queryByText('other')).toBeNull()
  expect(screen.queryByText('foreign')).toBeNull()
  const article = screen.getByText('nested').closest('article')!
  fireEvent.click(within(article).getByText('reply'))
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'hello' } })
  fireEvent.click(screen.getByLabelText('send'))
  await waitFor(() => expect(props.onSend).toHaveBeenCalledWith('hello', nested))
})

it('keeps a hidden root and recalled body out of the panel even with cached rows', async () => {
  getThreadHistory.mockResolvedValueOnce({ replies: [{ ...nested, msg_type: 11 }], hasMore: false })
  render(<ThreadPanel {...props} messages={[original, nested]} />)
  await screen.findByText('message_recalled')
  expect(screen.queryByText('original')).toBeNull()
  expect(screen.queryByText('nested')).toBeNull()
  expect(screen.getByLabelText('send')).toBeDisabled()
})
