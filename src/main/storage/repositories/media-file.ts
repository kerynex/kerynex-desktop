import type { DatabaseSync } from 'node:sqlite'
import { sqlParams, sqlRows } from './sqlite-types'
import { int64ToString } from '../../int64'

export interface MediaFile {
  file_id: string
  conversation_id: string | number
  message_id: string | number
  file_name: string | null
  file_size: number | null
  mime_type: string | null
  url: string | null
  local_path: string | null
  width: number | null
  height: number | null
  duration: number | null
  thumbnail_url: string | null
  thumbnail_path: string | null
  created_at: number
}

export class MediaFileRepository {
  constructor(private db: DatabaseSync) {}

  upsert(file: MediaFile): void {
    const params = {
      ...file,
      conversation_id: int64ToString(file.conversation_id),
      message_id: int64ToString(file.message_id)
    }
    this.db
      .prepare(
        `INSERT INTO media_files (file_id, conversation_id, message_id, file_name, file_size, mime_type, url, local_path, width, height, duration, thumbnail_url, thumbnail_path, created_at)
         VALUES (@file_id, @conversation_id, @message_id, @file_name, @file_size, @mime_type, @url, @local_path, @width, @height, @duration, @thumbnail_url, @thumbnail_path, @created_at)
         ON CONFLICT(file_id) DO UPDATE SET
           local_path = COALESCE(@local_path, local_path),
           thumbnail_path = COALESCE(@thumbnail_path, thumbnail_path)`
      )
      .run(sqlParams(params))
  }

  getByConversation(conversationId: string | number): MediaFile[] {
    return sqlRows<MediaFile>(
      this.db
        .prepare('SELECT * FROM media_files WHERE conversation_id = ? ORDER BY created_at DESC')
        .all(int64ToString(conversationId))
    )
  }

  getByMessage(conversationId: string | number, messageId: string | number): MediaFile[] {
    return sqlRows<MediaFile>(
      this.db
        .prepare('SELECT * FROM media_files WHERE conversation_id = ? AND message_id = ?')
        .all(int64ToString(conversationId), int64ToString(messageId))
    )
  }

  updateLocalPath(fileId: string, localPath: string): void {
    this.db.prepare('UPDATE media_files SET local_path = ? WHERE file_id = ?').run(localPath, fileId)
  }

  delete(fileId: string): void {
    this.db.prepare('DELETE FROM media_files WHERE file_id = ?').run(fileId)
  }
}
