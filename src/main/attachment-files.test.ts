// @vitest-environment node
import { mkdtemp, readdir, rm, stat, truncate, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, it } from 'vitest'
import { readAttachmentFile, saveAttachmentFile, copyAttachmentFile } from './attachment-files'

it('keeps the previous export on failure and removes staging files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'attachment-'))
  try {
    const path = join(dir, 'saved')
    const data = new Uint8Array(1048577).fill(42)
    await saveAttachmentFile(path, data)
    await expect(copyAttachmentFile(join(dir, 'missing'), path)).rejects.toThrow()
    await expect(saveAttachmentFile(dir, [1])).rejects.toThrow()
    expect(await readdir(dir)).toEqual(['saved'])
    const saved = await readAttachmentFile(path)
    expect(saved?.byteLength).toBe(data.byteLength)
    expect(saved?.every((b) => b === 42)).toBe(true)
    expect((await stat(path)).size).toBe(data.byteLength)
    await saveAttachmentFile(path, [7, 9])
    expect(await readAttachmentFile(path)).toEqual(Uint8Array.of(7, 9))
    await writeFile(path, 'x')
    await truncate(path, 104857601)
    await expect(readAttachmentFile(path)).rejects.toThrow('100 MiB')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
