// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { openUserDatabase } from '../database'

it('preserves the preview, draft and read position when reopening the database', () => {
  const dir = mkdtempSync(join(tmpdir(), 'preview-'))
  const path = join(dir, 'test.db')
  let db = openUserDatabase(path)
  try {
    db.exec(`INSERT INTO conversations(conversation_id, conversation_type, last_message_id,
      last_message_content, last_read_message_id, draft) VALUES ('1', 1, '9', 'preview', '7', 'keep')`)
    db.close()
    db = openUserDatabase(path)
    expect(db.prepare('SELECT * FROM conversations').get()).toMatchObject({
      last_message_content: 'preview', draft: 'keep', last_read_message_id: '7'
    })
  } finally {
    db.close()
    rmSync(dir, { recursive: true })
  }
})
