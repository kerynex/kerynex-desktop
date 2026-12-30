import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { create, toBinary } from '@bufbuild/protobuf'
import { MessageBodySchema } from '@gen/shared/v1/message_pb'
import type { MessageItem } from '@/lib/stores/message-store'
import FileBubble from '../FileBubble'

const media = vi.hoisted(() => ({
  getDownloadURL: vi.fn(),
  downloadFileAsBytes: vi.fn(),
  saveFileToLocal: vi.fn(),
  getFileExtension: vi.fn()
}))
vi.mock('@/lib/network/media-client', () => media)
vi.mock('@/lib/i18n', () => ({ t: (key: string) => key }))

const msg = {
  conversation_id: '1',
  message_id: '2',
  body: toBinary(
    MessageBodySchema,
    create(MessageBodySchema, {
      content: { case: 'file', value: { fileId: 'test-id', filename: 'file.bin', sizeBytes: 1n } }
    })
  )
} as unknown as MessageItem

const files = { getByMessage: vi.fn(), upsert: vi.fn() }
const fs = { fileExists: vi.fn(), copyFile: vi.fn() }
const dialog = { saveFile: vi.fn() }

describe('File attachment failure feedback', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.stubGlobal('api', { db: { mediaFiles: files }, fs, dialog })
    files.getByMessage.mockResolvedValue([])
    fs.fileExists.mockResolvedValue(true)
    dialog.saveFile.mockResolvedValue({ canceled: false, filePath: 'private-target' })
    media.getDownloadURL.mockResolvedValue({ url: 'private-url', expiresAt: 1 })
    media.downloadFileAsBytes.mockResolvedValue(new Uint8Array([1]))
    media.saveFileToLocal.mockResolvedValue('cache')
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('distinguishes a disk failure from download errors and retries only on demand', async () => {
    media.saveFileToLocal.mockRejectedValueOnce(new Error('IPC error: ENOSPC: private-path'))
    render(<FileBubble msg={msg} isSelf={false} />)
    fireEvent.click(screen.getByTitle('download'))
    expect((await screen.findByRole('alert')).textContent).toBe('attachment_disk_full')
    expect(media.getDownloadURL).toHaveBeenCalledTimes(1)
    expect(files.upsert).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTitle('retry_download'))
    await screen.findByTitle('save_as')
    expect(files.upsert).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('alert')).toBeNull()
  })
  it('keeps the cached file and save action after a quota error', async () => {
    files.getByMessage.mockResolvedValue([{ file_id: 'test-id', local_path: 'cache' }])
    fs.copyFile.mockRejectedValueOnce({ code: 'EDQUOT' })
    render(<FileBubble msg={msg} isSelf={false} />)
    fireEvent.click(await screen.findByTitle('save_as'))
    expect((await screen.findByRole('alert')).textContent).toBe('attachment_disk_full')
    fireEvent.click(screen.getByTitle('save_as'))
    await waitFor(() => expect(fs.copyFile).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    expect(media.getDownloadURL).not.toHaveBeenCalled()
  })
  it('shows a generic export error without exposing the path and handles cancellation', async () => {
    files.getByMessage.mockResolvedValue([{ file_id: 'test-id', local_path: 'cache' }])
    dialog.saveFile.mockResolvedValueOnce({ canceled: true })
    fs.copyFile.mockRejectedValueOnce(new Error('EACCES: private-target'))
    render(<FileBubble msg={msg} isSelf={false} />)
    fireEvent.click(await screen.findByTitle('save_as'))
    fireEvent.click(await screen.findByTitle('save_as'))
    expect((await screen.findByRole('alert')).textContent).toBe('attachment_save_failed')
    expect(fs.copyFile).toHaveBeenCalledTimes(1)
  })
  it('does not expose a signed URL on network failure', async () => {
    media.downloadFileAsBytes.mockRejectedValueOnce(new Error('fetch failed: private-url'))
    render(<FileBubble msg={msg} isSelf={false} />)
    fireEvent.click(screen.getByTitle('download'))
    expect((await screen.findByRole('alert')).textContent).toBe('attachment_download_failed')
  })
})
