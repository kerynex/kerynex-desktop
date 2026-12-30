import type { DatabaseSync } from 'node:sqlite'
import type { MessageReactionsChangedEvent } from '../../../generated/shared/v1/reaction_pb'
import {
  applyReactionEvent,
  emptyReactions,
  encodeReactions,
  mergeReactionView,
  parseReactions,
  type ReactionSnapshot
} from '../../../shared/reactions'

export class ReactionRepository {
  constructor(private db: DatabaseSync) {}
  get(conversationId: string, messageId: string): ReactionSnapshot {
    const row = this.db
      .prepare(
        'SELECT payload, own_revision FROM reaction_snapshots WHERE conversation_id=? AND message_id=?'
      )
      .get(conversationId, messageId) as { payload: string; own_revision: string } | undefined
    return row
      ? { view: parseReactions(row.payload), ownRevision: BigInt(row.own_revision) }
      : emptyReactions()
  }
  all(conversationId: string): Record<string, string> {
    const rows = this.db
      .prepare('SELECT message_id, payload FROM reaction_snapshots WHERE conversation_id=?')
      .all(conversationId) as { message_id: string; payload: string }[]
    return Object.fromEntries(rows.map((r) => [r.message_id, r.payload]))
  }
  merge(payload: string): void {
    const view = parseReactions(payload)
    if (!view.state) return
    this.save(
      mergeReactionView(
        this.get(String(view.state.conversationId), String(view.state.messageId)),
        view
      )
    )
  }
  apply(event: MessageReactionsChangedEvent, userId: number): void {
    if (!event.state) return
    this.save(
      applyReactionEvent(
        this.get(String(event.state.conversationId), String(event.state.messageId)),
        event,
        userId
      )
    )
  }
  private save(snapshot: ReactionSnapshot): void {
    const state = snapshot.view.state
    if (!state) return
    this.db
      .prepare(
        'INSERT INTO reaction_snapshots(conversation_id,message_id,own_revision,payload) VALUES(?,?,?,?) ON CONFLICT(conversation_id,message_id) DO UPDATE SET own_revision=excluded.own_revision,payload=excluded.payload'
      )
      .run(
        String(state.conversationId),
        String(state.messageId),
        String(snapshot.ownRevision),
        encodeReactions(snapshot.view)
      )
  }
}
