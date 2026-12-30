import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { create, toBinary } from '@bufbuild/protobuf'
import { MessageBodySchema, MessageType } from '@gen/shared/v1/message_pb'
import type { MessageItem } from '@/lib/stores/message-store'
import MessageBubble from '../MessageBubble'

const media = vi.hoisted(() => ({
  getDownloadURL: vi.fn(),
  downloadFileAsBytes: vi.fn(),
  toLocalMediaURL: (path: string) => 'local-media:///' + path
}))
const messageClient = vi.hoisted(() => ({ getMessage: vi.fn() }))
vi.mock('@/lib/network/rpc-client', () => ({ messageClient }))
vi.mock('@/lib/network/media-client', () => media)
vi.mock('@/lib/i18n', () => ({ t: (key: string) => key }))

const getByMessage = vi.fn()
const createObjectURL = vi.fn()
const revokeObjectURL = vi.fn()
const msg: MessageItem = {
  conversation_id: '10',
  message_id: '20',
  sender_id: 7,
  msg_type: MessageType.IMAGE,
  body: [],
  content: null,
  created_at: 1000,
  updated_at: null,
  edited: null,
  client_message_id: '5',
  reply_to_message_id: null,
  reply_context: null
}

beforeEach(() => {
  vi.resetAllMocks()
  getByMessage.mockResolvedValue([])
  media.getDownloadURL.mockResolvedValue({ url: 'signed', expiresAt: 1000 })
  media.downloadFileAsBytes.mockResolvedValue(new Uint8Array(42))
  createObjectURL.mockReturnValue('blob:media')
  vi.stubGlobal('URL', { createObjectURL, revokeObjectURL })
  vi.stubGlobal('api', {
    db: { mediaFiles: { getByMessage } },
    fs: { fileExists: vi.fn().mockResolvedValue(true) }
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('Sent attachments', () => {
  it('opens a cached image with an empty body and no recorded dimensions offline', async () => {
    getByMessage.mockResolvedValue([
      {
        file_id: 'img',
        local_path: 'cache',
        file_size: 42,
        mime_type: 'image/png',
        width: 0,
        height: 0
      }
    ])
    render(<MessageBubble msg={msg} isSelf />)
    const image = await screen.findByAltText('')
    expect(image.getAttribute('src')).toBe('local-media:///cache')
    expect(getByMessage).toHaveBeenCalledWith('10', '20')
    expect(messageClient.getMessage).not.toHaveBeenCalled()
    expect(media.getDownloadURL).not.toHaveBeenCalled()
    fireEvent.error(image)
    fireEvent.click(await screen.findByText('failed_to_load_click_to'))
    expect((await screen.findByAltText('')).getAttribute('src')).toBe('signed')
    expect(media.getDownloadURL).toHaveBeenCalledWith('img')
  })

  it('recovers a document from the matching server message only', async () => {
    const type = MessageType.FILE
    const message = {
      conversationId: 10n,
      messageId: 20n,
      senderId: 7,
      body: create(MessageBodySchema, {
        type,
        content: { case: 'file', value: { fileId: 'doc', filename: 'sample.pdf', sizeBytes: 42n } }
      })
    }
    messageClient.getMessage
      .mockResolvedValueOnce({ message: { ...message, messageId: 21n } })
      .mockResolvedValueOnce({ message: { ...message, body: { type: MessageType.RECALLED } } })
      .mockResolvedValueOnce({ message })
    render(<MessageBubble msg={{ ...msg, msg_type: type }} isSelf />)
    for (let i = 0; i < 2; i++) {
      const retry = await screen.findByText('failed_to_load_click_to')
      expect(screen.queryByText('sample.pdf')).toBeNull()
      fireEvent.click(retry)
    }
    await screen.findByText('sample.pdf')
    expect(messageClient.getMessage).toHaveBeenCalledWith({ conversationId: 10n, messageId: 20n })
  })
})
