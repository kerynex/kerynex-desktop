import { randomUUID } from 'node:crypto'
import { copyFile, mkdir, open, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

const MAX_BYTES = 100 * 1024 * 1024

// Publish only complete files, including when replacing an existing export.
async function publish(path: string, write: (temp: string) => Promise<void>): Promise<void> {
  const dir = dirname(path)
  await mkdir(dir, { recursive: true })
  const temp = join(dir, '.' + randomUUID() + '.part')
  try {
    await write(temp)
    // Delayed allocation can surface disk errors only when flushing the file.
    const pending = await open(temp, 'r+')
    try {
      await pending.sync()
    } finally {
      await pending.close()
    }
    await rename(temp, path)
  } finally {
    await rm(temp, { force: true })
  }
}

export async function saveAttachmentFile(
  path: string,
  bytes: Uint8Array | number[]
): Promise<void> {
  if (!bytes.length || bytes.length > MAX_BYTES) throw new Error('Invalid attachment size')
  await publish(path, (temp) =>
    writeFile(temp, Array.isArray(bytes) ? Uint8Array.from(bytes) : bytes, {
      flag: 'wx',
      mode: 0o600
    })
  )
}

export function copyAttachmentFile(src: string, dest: string): Promise<void> {
  return publish(dest, (temp) => copyFile(src, temp))
}

export async function readAttachmentFile(path: string): Promise<Uint8Array | null> {
  const handle = await open(path, 'r').catch(() => null)
  if (!handle) return null
  try {
    const stat = await handle.stat()
    if (!stat.isFile() || !stat.size) return null
    if (stat.size > MAX_BYTES) throw new Error('Attachment exceeds 100 MiB')
    const bytes = new Uint8Array(stat.size)
    let offset = 0
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset)
      if (!bytesRead) throw new Error('File changed while reading')
      offset += bytesRead
    }
    if ((await handle.stat()).size !== bytes.length) throw new Error('File changed while reading')
    return bytes
  } finally {
    await handle.close()
  }
}
