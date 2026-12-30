import { mediaClient } from './rpc-client'
import { MediaPurpose } from '@gen/shared/v1/media_pb'
import type { MediaFileInfo } from '@gen/shared/v1/media_pb'

export const uploadImage = uploadFileWithProgress

export async function getDownloadURL(fileId: string): Promise<{ url: string; expiresAt: number }> {
  const res = await mediaClient.getDownloadURL({ fileId })
  return { url: res.url, expiresAt: Number(res.expiresAt) }
}

const MAX_BYTES = 100 * 1024 * 1024

class InterruptedDownload extends Error {
  constructor(readonly hint: string | null = null) {
    super('Attachment download interrupted')
  }
}

function storageDelay(attempt: number, hint: string | null, now: number): number {
  const value = hint?.trim() ?? ''
  const requested = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - now
  const ceiling = 250 * 2 ** Math.min(attempt, 5)
  return Math.ceil(Math.max(requested || 0, (ceiling * (1 + Math.random())) / 2))
}

export async function downloadFileAsBytes(
  url: string,
  onProgress?: (percent: number) => void,
  expectedSize?: number,
  expiresAt = 0
): Promise<Uint8Array<ArrayBuffer>> {
  const target = URL.canParse(url) ? new URL(url) : null
  if (!target || target.protocol !== 'https:' || target.username || target.password)
    throw new Error('Invalid storage URL')
  if (
    expectedSize !== undefined &&
    (!Number.isSafeInteger(expectedSize) || expectedSize < 1 || expectedSize > MAX_BYTES)
  )
    throw new Error('Invalid attachment size')
  const signal = AbortSignal.timeout(300_000)
  const deadline = Math.min(Date.now() + 60_000, expiresAt - 2_000)
  for (let attempt = 0; ; attempt++) {
    if (attempt > 0 && !(Date.now() < deadline)) throw new InterruptedDownload()
    try {
      return await readObject(url, signal, expectedSize, onProgress)
    } catch (error) {
      if (!(error instanceof InterruptedDownload) || attempt >= 3 || signal.aborted) throw error
      const now = Date.now()
      const wait = storageDelay(attempt, error.hint, now)
      if (!(now + wait < deadline)) throw error
      onProgress?.(0)
      await new Promise<void>((resolve) => setTimeout(resolve, wait))
    }
  }
}

async function readObject(
  url: string,
  signal: AbortSignal,
  expectedSize?: number,
  onProgress?: (percent: number) => void
): Promise<Uint8Array<ArrayBuffer>> {
  const response = await fetch(url, {
    credentials: 'omit',
    redirect: 'manual',
    referrerPolicy: 'no-referrer',
    cache: 'no-store',
    signal
  }).catch(() => {
    throw new InterruptedDownload()
  })
  const reader = response.body?.getReader()
  try {
    if ([408, 429, 502, 503, 504].includes(response.status))
      throw new InterruptedDownload(response.headers.get('retry-after'))
    if (response.status !== 200 || !reader) throw new Error('Attachment unavailable')
    const header = response.headers.get('content-length')
    const length = header === null ? expectedSize : Number(header)
    if (
      length !== undefined &&
      (!Number.isSafeInteger(length) ||
        length < 1 ||
        length > MAX_BYTES ||
        (expectedSize !== undefined && length !== expectedSize))
    )
      throw new Error('Attachment size mismatch')
    const buffer = length ? new Uint8Array(length) : null
    const chunks: Uint8Array[] = []
    let received = 0
    for (;;) {
      const { done, value } = await reader.read().catch(() => {
        throw new InterruptedDownload()
      })
      if (done) break
      if (received + value.byteLength > (length ?? MAX_BYTES))
        throw new Error('Oversized attachment')
      if (buffer) buffer.set(value, received)
      else chunks.push(value)
      received += value.byteLength
      if (length) onProgress?.(Math.min(99, Math.floor((received * 100) / length)))
    }
    if (received === 0 || (length && received !== length)) throw new InterruptedDownload()
    const result = buffer ?? new Uint8Array(received)
    let offset = 0
    for (const chunk of chunks) {
      result.set(chunk, offset)
      offset += chunk.byteLength
    }
    onProgress?.(100)
    return result
  } finally {
    await reader?.cancel().catch(() => {})
  }
}

export function getImageExtension(format: string): string {
  const map: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/gif': 'gif',
    'image/webp': 'webp',
    'image/heic': 'heic',
    'image/heif': 'heif'
  }
  return map[format] || 'jpg'
}

export async function saveImageToLocal(
  fileId: string,
  ext: string,
  convId: string,
  imageBytes: Uint8Array
): Promise<string> {
  const mediaDataPath = await window.api.getMediaDataPath()
  const dir = `${mediaDataPath}/conversations/${convId}/images`
  const filePath = `${dir}/${fileId}.${ext}`
  await window.api.fs.saveFile(filePath, imageBytes)
  return filePath
}

/** Generic file upload — same logic as uploadImage (the upload is content-type agnostic) */
export const uploadFile = uploadImage

/** Upload with progress callback. onProgress receives 0~100. */
export async function uploadFileWithProgress(
  file: File,
  purpose: MediaPurpose = MediaPurpose.MESSAGE,
  onProgress?: (percent: number) => void
): Promise<MediaFileInfo> {
  const contentType = file.type || 'application/octet-stream'
  const target = await mediaClient.prepareUpload({
    fileName: file.name,
    contentType,
    purpose,
    size: BigInt(file.size)
  })
  const url = URL.canParse(target.uploadUrl) ? new URL(target.uploadUrl) : null
  if (
    !target.sessionId ||
    !url ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    Object.keys(target.headers).some(
      (k) => !['content-type', 'x-oss-forbid-overwrite', 'if-none-match'].includes(k.toLowerCase())
    )
  ) {
    throw new Error('Invalid storage upload target')
  }
  onProgress?.(5)
  const retryUntil = Math.min(Date.now() + 60_000, Number(target.expiresAt) - 2_000)
  const signal = AbortSignal.timeout(300_000)
  const headers = new Headers(target.headers)
  const createOnly =
    headers.get('if-none-match') === '*' ||
    headers.get('x-oss-forbid-overwrite')?.toLowerCase() === 'true'
  let interruptions = 0
  for (let attempt = 0; ; attempt++) {
    if (attempt > 0 && !(Date.now() < retryUntil)) throw new Error('Storage retry window expired')
    let result: Response | undefined
    try {
      result = await fetch(target.uploadUrl, {
        method: 'PUT',
        body: file,
        headers: target.headers,
        credentials: 'omit',
        redirect: 'manual',
        referrerPolicy: 'no-referrer',
        signal
      })
    } catch (error) {
      if (!(error instanceof TypeError) || signal.aborted || !createOnly)
        throw new Error('Storage upload failed')
    }
    await result?.body?.cancel().catch(() => {})
    if (result?.ok) break
    const status = result?.status
    if (status !== 429) {
      if (
        !createOnly ||
        interruptions >= 3 ||
        (status !== undefined && ![408, 502, 503, 504].includes(status))
      )
        throw new Error(`Storage upload failed (${status ?? 'network'})`)
      interruptions++
    }
    if (attempt >= 8) throw new Error(`Storage upload failed (${status ?? 'network'})`)
    const now = Date.now()
    const wait = storageDelay(attempt, result?.headers.get('retry-after') ?? null, now)
    if (!(now + wait < retryUntil))
      throw new Error(`Storage upload failed (${status ?? 'network'}): retry window exhausted`)
    await new Promise<void>((resolve) => setTimeout(resolve, wait))
  }
  onProgress?.(95)
  const res = await mediaClient.completeUpload({ sessionId: target.sessionId })
  if (!res.file) throw new Error('Upload returned no file info')
  onProgress?.(100)
  return res.file
}

export function getFileExtension(filename: string): string {
  const dot = filename.lastIndexOf('.')
  const suffix = filename.slice(dot + 1).toLowerCase()
  return dot >= 0 && /^[a-z0-9]{1,16}$/.test(suffix) ? suffix : 'bin'
}

export async function saveFileToLocal(
  fileId: string,
  ext: string,
  convId: string,
  fileBytes: Uint8Array
): Promise<string> {
  const mediaDataPath = await window.api.getMediaDataPath()
  const dir = `${mediaDataPath}/conversations/${convId}/files`
  const filePath = `${dir}/${fileId}.${ext}`
  await window.api.fs.saveFile(filePath, fileBytes)
  return filePath
}

export { MediaPurpose }

/** Convert an absolute local path to a custom protocol URL for Electron renderer */
export function toLocalMediaURL(localPath: string): string {
  // Normalize backslashes to forward slashes and encode for URL
  const normalized = localPath.replace(/\\/g, '/')
  const encoded = encodeURI(normalized)
  // Use local-media:///<absolute-path> so pathname parses correctly
  return `local-media:///${encoded}`
}
