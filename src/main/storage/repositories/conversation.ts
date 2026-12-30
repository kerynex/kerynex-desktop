import type { DatabaseSync } from 'node:sqlite'
import { sqlParams, sqlRow, sqlRows } from './sqlite-types'
import { nullableInt64ToString, int64ToString } from '../../int64'

export interface Conversation {
  conversation_id: string | number
  conversation_type: number
  peer_id: number | null
  last_message_time: number | null
  last_message_id: string | number | null
  last_read_message_id: string | number | null
  last_message_content: string | null
  is_muted: number
  readonly: number | null
  draft: string | null
}

export class ConversationRepository {
  constructor(private db: DatabaseSync) {}

  upsert(conv: Conversation): void {
    const params = {
      ...conv,
      conversation_id: int64ToString(conv.conversation_id),
      last_message_id: nullableInt64ToString(conv.last_message_id),
      last_read_message_id: nullableInt64ToString(conv.last_read_message_id)
    }
    this.db
      .prepare(
        `INSERT INTO conversations (conversation_id, conversation_type, peer_id, last_message_time, last_message_id, last_read_message_id, last_message_content, is_muted, readonly, draft)
         VALUES (@conversation_id, @conversation_type, @peer_id, @last_message_time, @last_message_id, @last_read_message_id, @last_message_content, @is_muted, @readonly, @draft)
         ON CONFLICT(conversation_id) DO UPDATE SET
           conversation_type = @conversation_type, peer_id = @peer_id,
           last_message_time = @last_message_time, last_message_id = @last_message_id,
           last_read_message_id = @last_read_message_id, last_message_content = @last_message_content, is_muted = @is_muted, readonly = @readonly`
      )
      .run(sqlParams(params))
  }

  // Drafts belong to this local account. A sync snapshot must not overwrite them.
  setDraft(conversationId: string, draft: string | null): void {
    this.db.prepare('UPDATE conversations SET draft = ? WHERE conversation_id = ?')
      .run(draft, int64ToString(conversationId))
  }

  getById(conversationId: string | number): Conversation | undefined {
    return sqlRow<Conversation>(
      this.db.prepare('SELECT * FROM conversations WHERE conversation_id = ?').get(int64ToString(conversationId))
    )
  }

  getAll(): Conversation[] {
    return sqlRows<Conversation>(
      this.db.prepare('SELECT * FROM conversations ORDER BY last_message_time DESC').all()
    )
  }

  delete(conversationId: string | number): void {
    this.db.prepare('DELETE FROM conversations WHERE conversation_id = ?').run(int64ToString(conversationId))
  }
}
