// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { create } from '@bufbuild/protobuf'
import { openUserDatabase } from '../database'
import { ReactionRepository } from '../repositories/reaction'
import {
  MessageReactionsChangedEventSchema,
  MessageReactionViewSchema
} from '../../../generated/shared/v1/reaction_pb'
import { encodeReactions } from '../../../shared/reactions'

describe('reaction persistence', () => {
  it('persists independent aggregate and own revisions without creating conversation activity', () => {
    const db = openUserDatabase(':memory:')
    try {
      const repo = new ReactionRepository(db)
      repo.apply(
        create(MessageReactionsChangedEventSchema, {
          state: { conversationId: 1n, messageId: 2n, revision: 4n },
          actorId: 8,
          emoji: '😂',
          present: true
        }),
        7
      )
      repo.merge(
        encodeReactions(
          create(MessageReactionViewSchema, {
            state: { conversationId: 1n, messageId: 2n, revision: 3n },
            selectedEmojis: ['👍']
          })
        )
      )
      const loaded = new ReactionRepository(db).get('1', '2')
      expect(loaded.view.state?.revision).toBe(4n)
      expect(loaded.ownRevision).toBe(3n)
      expect(loaded.view.selectedEmojis).toEqual(['👍'])
      expect(db.prepare('SELECT COUNT(*) AS n FROM conversations').get()?.n).toBe(0)
      expect(db.prepare('SELECT COUNT(*) AS n FROM messages').get()?.n).toBe(0)
      expect(repo.all('9')).toEqual({})
    } finally {
      db.close()
    }
  })
})
