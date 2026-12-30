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

function playable(kind: 'audio' | 'video'): MessageItem {
  const type = kind === 'audio' ? MessageType.AUDIO : MessageType.VIDEO
  const value = { fileId: kind, durationMs: 61000, sizeBytes: 42n }
  const body = toBinary(
    MessageBodySchema,
    create(MessageBodySchema, {
      type,
      content: kind === 'audio' ? { case: 'audio', value } : { case: 'video', value }
    })
  )
  return { ...msg, msg_type: type, body: Array.from(body) }
}

describe('Media playback', () => {
  it.each(['audio', 'video'] as const)(
    'loads %s only on demand and releases the blob on unmount',
    async (kind) => {
      const view = render(<MessageBubble msg={playable(kind)} isSelf={false} />)
      expect(screen.queryByText('unsupported_message_type')).toBeNull()
      expect(media.getDownloadURL).not.toHaveBeenCalled()
      fireEvent.click(screen.getByText('1:01'))
      const player = await screen.findByLabelText(kind === 'audio' ? 'play_voice' : 'play_video')
      expect(player.tagName).toBe(kind.toUpperCase())
      expect(player.getAttribute('src')).toBe('blob:media')
      expect(media.downloadFileAsBytes).toHaveBeenCalledWith('signed', undefined, 42, 1000)
      view.unmount()
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:media')
    }
  )

  it('retries download and decoding failures without showing the signed URL', async () => {
    media.getDownloadURL.mockRejectedValueOnce(new Error('signed'))
    render(<MessageBubble msg={playable('audio')} isSelf={false} />)
    fireEvent.click(screen.getByRole('button'))
    fireEvent.click(await screen.findByText('failed_to_load_click_to'))
    fireEvent.error(await screen.findByLabelText('play_voice'))
    await screen.findByText('failed_to_load_click_to')
    expect(screen.queryByText('signed')).toBeNull()
    expect(revokeObjectURL).toHaveBeenCalledTimes(1)
  })

  it('ignores a pending download when the conversation changes', async () => {
    let finish!: (data: Uint8Array) => void
    const pending = new Promise<Uint8Array>((resolve) => {
      finish = resolve
    })
    media.downloadFileAsBytes.mockReturnValue(pending)
    const view = render(<MessageBubble msg={playable('audio')} isSelf={false} />)
    fireEvent.click(screen.getByRole('button'))
    await waitFor(() => expect(media.downloadFileAsBytes).toHaveBeenCalled())
    view.rerender(
      <MessageBubble msg={{ ...playable('audio'), conversation_id: '11' }} isSelf={false} />
    )
    finish(new Uint8Array(42))
    await pending
    expect(createObjectURL).not.toHaveBeenCalled()
    expect(screen.getByText('play_voice')).toBeTruthy()
  })
})
