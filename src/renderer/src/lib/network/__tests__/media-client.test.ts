// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest'
import { uploadFile, downloadFileAsBytes, getFileExtension } from '../media-client'

const rpc = vi.hoisted(() => ({
  prepareUpload: vi.fn(),
  completeUpload: vi.fn()
}))
vi.mock('../rpc-client', () => ({ mediaClient: rpc }))

const file = new File(['hello'], 'hello.txt', { type: 'text/plain' })
const target = {
  sessionId: 'session',
  uploadUrl: 'https://storage.example.org/staging/object',
  headers: { 'Content-Type': file.type, 'x-oss-forbid-overwrite': 'true' }
}

afterEach(() => {
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})

it('sends the original body to storage without RPC credentials', async () => {
  const put = vi.fn().mockResolvedValue({ ok: true })
  vi.stubGlobal('fetch', put)
  rpc.prepareUpload.mockResolvedValue(target)
  rpc.completeUpload.mockResolvedValue({ file: { fileId: 'saved' } })
  expect((await uploadFile(file)).fileId).toBe('saved')
  expect(put).toHaveBeenCalledWith(
    target.uploadUrl,
    expect.objectContaining({
      method: 'PUT',
      body: file,
      headers: target.headers,
      credentials: 'omit',
      redirect: 'manual'
    })
  )
  expect(rpc.completeUpload).toHaveBeenCalledWith({ sessionId: target.sessionId })
})

it('does not finalize when storage rejects a PUT', async () => {
  rpc.prepareUpload.mockResolvedValue(target)
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 403 }))
  await expect(uploadFile(file)).rejects.toThrow('403')
  expect(rpc.completeUpload).not.toHaveBeenCalled()
})

it('passes the signed S3 create-only condition and lets the browser set length', async () => {
  const put = vi.fn().mockResolvedValue({ ok: true })
  const headers = { 'Content-Type': file.type, 'If-None-Match': '*' }
  vi.stubGlobal('fetch', put)
  rpc.prepareUpload.mockResolvedValue({ ...target, headers })
  rpc.completeUpload.mockResolvedValue({ file: { fileId: 'saved' } })
  await uploadFile(file)
  expect(put).toHaveBeenCalledWith(target.uploadUrl, expect.objectContaining({ headers }))
})

it('rejects unexpected authorization headers before sending the body', async () => {
  const put = vi.fn()
  vi.stubGlobal('fetch', put)
  rpc.prepareUpload.mockResolvedValue({ ...target, headers: { Authorization: 'unexpected' } })
  await expect(uploadFile(file)).rejects.toThrow('Invalid storage upload target')
  expect(put).not.toHaveBeenCalled()
})

it('waits for Retry-After, reuses the same signed body and completes once', async () => {
  vi.useFakeTimers()
  try {
    const put = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '2' } }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
    vi.stubGlobal('fetch', put)
    rpc.prepareUpload.mockResolvedValue({ ...target, expiresAt: BigInt(Date.now() + 300_000) })
    rpc.completeUpload.mockResolvedValue({ file: { fileId: 'sent' } })
    const upload = uploadFile(file)
    await vi.advanceTimersByTimeAsync(1999)
    expect(put).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect((await upload).fileId).toBe('sent')
    expect(put).toHaveBeenCalledTimes(2)
    expect(put.mock.calls[0]).toEqual(put.mock.calls[1])
    expect(rpc.prepareUpload).toHaveBeenCalledTimes(1)
    expect(rpc.completeUpload).toHaveBeenCalledTimes(1)
  } finally {
    vi.useRealTimers()
  }
})

it('bounds repeated throttles without requesting another signature', async () => {
  vi.useFakeTimers()
  try {
    const put = vi.fn().mockResolvedValue(new Response(null, { status: 429 }))
    vi.stubGlobal('fetch', put)
    rpc.prepareUpload.mockResolvedValue({ ...target, expiresAt: BigInt(Date.now() + 300_000) })
    const result = expect(uploadFile(file)).rejects.toThrow('429')
    await vi.advanceTimersByTimeAsync(60_000)
    await result
    expect(put).toHaveBeenCalledTimes(9)
    expect(rpc.prepareUpload).toHaveBeenCalledTimes(1)
    expect(rpc.completeUpload).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})

it('stops when Retry-After would outlast the signature', async () => {
  const put = vi.fn().mockResolvedValue(
    new Response(null, {
      status: 429,
      headers: { 'Retry-After': new Date(Date.now() + 10000).toUTCString() }
    })
  )
  vi.stubGlobal('fetch', put)
  rpc.prepareUpload.mockResolvedValue({ ...target, expiresAt: BigInt(Date.now() + 5000) })
  await expect(uploadFile(file)).rejects.toThrow('429')
  expect(put).toHaveBeenCalledTimes(1)
  expect(rpc.completeUpload).not.toHaveBeenCalled()
})

it('restarts interrupted GETs and ignores partial bytes after throttling', async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 429 }))
    .mockResolvedValueOnce(new Response('bad'))
    .mockResolvedValueOnce(new Response('whole'))
  vi.stubGlobal('fetch', fetcher)
  const progress = vi.fn()
  const bytes = await downloadFileAsBytes(target.uploadUrl, progress, 5, Date.now() + 60000)
  expect(new TextDecoder().decode(bytes)).toBe('whole')
  expect(fetcher).toHaveBeenCalledTimes(3)
  for (const [url, options] of fetcher.mock.calls) {
    expect(url).toBe(target.uploadUrl)
    expect(options).toMatchObject({
      credentials: 'omit',
      redirect: 'manual',
      referrerPolicy: 'no-referrer'
    })
  }
  expect(progress.mock.calls.filter(([p]) => p === 100)).toHaveLength(1)
})

it('rejects redirects, expired windows, excess size, invalid targets and long waits', async () => {
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  await expect(downloadFileAsBytes('http://example.org')).rejects.toThrow()
  await expect(downloadFileAsBytes('https://user@example.org')).rejects.toThrow()
  expect(fetcher).not.toHaveBeenCalled()
  for (const response of [
    new Response(null, { status: 302 }),
    new Response(null, { status: 403 }),
    new Response(null, { status: 206 }),
    new Response(null, { status: 503, headers: { 'Retry-After': '80' } }),
    new Response('abc', { headers: { 'content-length': '104857601' } }),
    new Response('oversized')
  ]) {
    fetcher.mockClear().mockResolvedValueOnce(response)
    await expect(
      downloadFileAsBytes(target.uploadUrl, undefined, 3, Date.now() + 60000)
    ).rejects.toThrow()
    expect(fetcher).toHaveBeenCalledTimes(1)
  }
  fetcher.mockClear().mockRejectedValue(new TypeError('private'))
  await expect(
    downloadFileAsBytes(target.uploadUrl, undefined, 3, Date.now() + 1000)
  ).rejects.toThrow('interrupted')
  expect(fetcher).toHaveBeenCalledTimes(1)
  expect(getFileExtension('a.jpg/subdir')).toBe('bin')
})

it('replays guarded PUTs only and refuses to finalize a conflict after interruption', async () => {
  vi.useFakeTimers()
  try {
    for (const guarded of [false, true]) {
      const put = vi
        .fn()
        .mockRejectedValueOnce(new TypeError('connection lost'))
        .mockResolvedValue(new Response(null, { status: 412 }))
      vi.stubGlobal('fetch', put)
      rpc.prepareUpload.mockResolvedValue({
        ...target,
        headers: guarded ? target.headers : {},
        expiresAt: BigInt(Date.now() + 300000)
      })
      const failure = expect(uploadFile(file)).rejects.toThrow(
        guarded ? '412' : 'Storage upload failed'
      )
      await vi.advanceTimersByTimeAsync(1000)
      await failure
      expect(put).toHaveBeenCalledTimes(guarded ? 2 : 1)
      expect(rpc.completeUpload).not.toHaveBeenCalled()
    }
  } finally {
    vi.useRealTimers()
  }
})

it('bounds guarded gateway retries and never follows redirects', async () => {
  vi.useFakeTimers()
  try {
    for (const status of [503, 307, 403, 409, 412]) {
      const put = vi.fn().mockResolvedValue(new Response(null, { status }))
      vi.stubGlobal('fetch', put)
      rpc.prepareUpload.mockResolvedValue({ ...target, expiresAt: BigInt(Date.now() + 300000) })
      const failure = expect(uploadFile(file)).rejects.toThrow(String(status))
      await vi.advanceTimersByTimeAsync(10000)
      await failure
      expect(put).toHaveBeenCalledTimes(status === 503 ? 4 : 1)
    }
    expect(rpc.completeUpload).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})
