import type { DatabaseSync } from 'node:sqlite'
import { sqlParams, sqlRow, sqlRows } from './sqlite-types'
import { int64ToString, nullableInt64ToString } from '../../int64'
import { ReactionRepository } from './reaction'

export interface Message {
  reactions?: string
  conversation_id: string | number
  message_id: string | number
  client_message_id: string | number | null
  sender_id: number
  msg_type: number
  content: string | null
  body: Uint8Array
  reply_to_message_id: string | number | null
  thread_root_id?: string | null
  reply_context: string | null
  edited: number | null
  updated_at: number | null
  created_at: number
}

export interface LocalMessage {
  client_message_id: string | number
  conversation_id: string | number
  message_id: string | number
  msg_type: number
  content: string | null
  body: Uint8Array
  reply_to_message_id: string | number | null
  send_state: number
  created_at: number
}

export class MessageRepository {
  constructor(private db: DatabaseSync) {}

  upsert(msg: Message): void {
    const { reactions, ...stored } = msg
    if (reactions) new ReactionRepository(this.db).merge(reactions)
    const params = {
      ...stored,
      conversation_id: int64ToString(msg.conversation_id),
      message_id: int64ToString(msg.message_id),
      client_message_id: nullableInt64ToString(msg.client_message_id),
      thread_root_id: nullableInt64ToString(msg.thread_root_id),
      reply_to_message_id: nullableInt64ToString(msg.reply_to_message_id)
    }
    this.db
      .prepare(
        `INSERT INTO messages (conversation_id, message_id, client_message_id, sender_id, msg_type, content, body, thread_root_id, reply_to_message_id, reply_context, edited, updated_at, created_at)
         VALUES (@conversation_id, @message_id, @client_message_id, @sender_id, @msg_type, @content, @body, @thread_root_id, @reply_to_message_id, @reply_context, @edited, @updated_at, @created_at)
         ON CONFLICT(conversation_id, message_id) DO UPDATE SET
           client_message_id = COALESCE(@client_message_id, client_message_id), msg_type = @msg_type, content = @content, body = @body, reply_context = @reply_context,
           thread_root_id = COALESCE(@thread_root_id, thread_root_id), reply_to_message_id = COALESCE(@reply_to_message_id, reply_to_message_id),
           edited = @edited, updated_at = @updated_at
         WHERE (messages.msg_type != 11 OR @msg_type = 11)
           AND (@msg_type = 11 OR COALESCE(@updated_at, 0) >= COALESCE(messages.updated_at, 0))`
      )
      .run(sqlParams(params))
  }

  getByConversation(conversationId: string | number, limit = 50, beforeMessageId?: string): Message[] {
    const convId = int64ToString(conversationId)
    if (beforeMessageId !== undefined) {
      const rows = this.db
        .prepare(
          `SELECT * FROM messages WHERE conversation_id = ? AND CAST(message_id AS INTEGER) < CAST(? AS INTEGER)
           ORDER BY CAST(message_id AS INTEGER) DESC LIMIT ?`
        )
        .all(convId, beforeMessageId, limit)
      return this.attachReactions(sqlRows<Message>(rows), convId)
    }
    const rows = this.db
      .prepare(
        'SELECT * FROM messages WHERE conversation_id = ? ORDER BY CAST(message_id AS INTEGER) DESC LIMIT ?'
      )
      .all(convId, limit)
    return this.attachReactions(sqlRows<Message>(rows), convId)
  }

  searchText(conversationId: string, query: string, offset = 0) {
    const text = query.trim()
    if (!text || text.length > 256 || !Number.isSafeInteger(offset) || offset < 0) return []
    // Fetch one additional row to indicate whether the next page exists.
    const rows = this.db.prepare(
      `SELECT message_id, sender_id, content, created_at FROM messages
       WHERE conversation_id = ? AND msg_type IN (1, 6)
         AND instr(lower(content), lower(?)) > 0
       ORDER BY created_at DESC, CAST(message_id AS INTEGER) DESC LIMIT 21 OFFSET ?`
    ).all(int64ToString(conversationId), text, offset)
    return sqlRows<Pick<Message, 'message_id' | 'sender_id' | 'content' | 'created_at'>>(rows)
  }

  getById(conversationId: string | number, messageId: string | number): Message | undefined {
    const row = sqlRow<Message>(
      this.db
        .prepare('SELECT * FROM messages WHERE conversation_id = ? AND message_id = ?')
        .get(int64ToString(conversationId), int64ToString(messageId))
    )
    return row ? this.attachReactions([row], int64ToString(conversationId))[0] : undefined
  }

  private attachReactions(rows: Message[], conversationId: string): Message[] {
    const views = new ReactionRepository(this.db).all(conversationId)
    return rows.map((row) => views[String(row.message_id)] ? { ...row, reactions: views[String(row.message_id)] } : row)
  }

  delete(conversationId: string | number, messageId: string | number): void {
    this.db
      .prepare('DELETE FROM messages WHERE conversation_id = ? AND message_id = ?')
      .run(int64ToString(conversationId), int64ToString(messageId))
  }

  deleteByConversation(conversationId: string | number): void {
    this.db.prepare('DELETE FROM messages WHERE conversation_id = ?').run(int64ToString(conversationId))
  }

  deleteUpTo(conversationId: string | number, upToMessageId: string | number): void {
    this.db
      .prepare('DELETE FROM messages WHERE conversation_id = ? AND CAST(message_id AS INTEGER) <= CAST(? AS INTEGER)')
      .run(int64ToString(conversationId), int64ToString(upToMessageId))
  }
}

export class LocalMessageRepository {
  constructor(private db: DatabaseSync) {}

  insert(msg: LocalMessage): void {
    const params = {
      ...msg,
      client_message_id: int64ToString(msg.client_message_id),
      conversation_id: int64ToString(msg.conversation_id),
      message_id: int64ToString(msg.message_id),
      reply_to_message_id: nullableInt64ToString(msg.reply_to_message_id)
    }
    this.db
      .prepare(
        `INSERT INTO local_messages (client_message_id, conversation_id, message_id, msg_type, content, body, reply_to_message_id, send_state, created_at)
         VALUES (@client_message_id, @conversation_id, @message_id, @msg_type, @content, @body, @reply_to_message_id, @send_state, @created_at)`
      )
      .run(sqlParams(params))
  }

  getByConversation(conversationId: string | number): LocalMessage[] {
    return sqlRows<LocalMessage>(
      this.db
        .prepare('SELECT * FROM local_messages WHERE conversation_id = ? ORDER BY created_at ASC')
        .all(int64ToString(conversationId))
    )
  }

  updateSendState(clientMessageId: string | number, sendState: number): void {
    this.db
      .prepare('UPDATE local_messages SET send_state = ? WHERE client_message_id = ?')
      .run(sendState, int64ToString(clientMessageId))
  }

  delete(clientMessageId: string | number): void {
    this.db.prepare('DELETE FROM local_messages WHERE client_message_id = ?').run(int64ToString(clientMessageId))
  }

  updateMessageId(clientMessageId: string | number, messageId: string | number): void {
    this.db
      .prepare('UPDATE local_messages SET message_id = ? WHERE client_message_id = ?')
      .run(int64ToString(messageId), int64ToString(clientMessageId))
  }

  markSent(clientMessageId: string | number, messageId: string | number): void {
    this.db
      .prepare('UPDATE local_messages SET message_id = ?, send_state = 2 WHERE client_message_id = ?')
      .run(int64ToString(messageId), int64ToString(clientMessageId))
  }

  findByConversationAndMessageId(conversationId: string | number, messageId: string | number): LocalMessage | undefined {
    return sqlRow<LocalMessage>(
      this.db
        .prepare('SELECT * FROM local_messages WHERE conversation_id = ? AND message_id = ?')
        .get(int64ToString(conversationId), int64ToString(messageId))
    )
  }

  findByConversationAndClientMessageId(
    conversationId: string | number,
    clientMessageId: string | number
  ): LocalMessage | undefined {
    return sqlRow<LocalMessage>(
      this.db
        .prepare('SELECT * FROM local_messages WHERE conversation_id = ? AND client_message_id = ?')
        .get(int64ToString(conversationId), int64ToString(clientMessageId))
    )
  }
}
