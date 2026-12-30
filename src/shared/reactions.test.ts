// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { create } from '@bufbuild/protobuf'
import {
  MessageReactionsChangedEventSchema,
  MessageReactionViewSchema
} from '../generated/shared/v1/reaction_pb'
import { applyReactionEvent, emptyReactions, mergeReactionView } from './reactions'

const event = (revision: bigint, actorId: number, emoji: string, selected: string[]) =>
  create(MessageReactionsChangedEventSchema, {
    state: {
      conversationId: 1n,
      messageId: 2n,
      revision,
      counts: selected.map((e) => ({ emoji: e, count: 1 }))
    },
    actorId,
    emoji,
    present: true,
    actorSelectedEmojis: selected
  })

describe('reaction snapshots', () => {
  it('keeps complete own selections when own events arrive in reverse order', () => {
    const newer = applyReactionEvent(emptyReactions(), event(2n, 7, '❤️', ['👍', '❤️']), 7)
    const old = applyReactionEvent(newer, event(1n, 7, '👍', ['👍']), 7)
    expect(old.view.selectedEmojis).toEqual(['👍', '❤️'])
    expect(old.view.state?.revision).toBe(2n)
  })
  it('accepts older own selection without rolling back a newer shared count', () => {
    const other = applyReactionEvent(emptyReactions(), event(3n, 8, '😂', ['😂']), 7)
    const mine = applyReactionEvent(other, event(2n, 7, '❤️', ['👍', '❤️']), 7)
    expect(mine.view.state?.revision).toBe(3n)
    expect(mine.view.selectedEmojis).toEqual(['👍', '❤️'])
    expect(mine.ownRevision).toBe(2n)
  })
  it('merges history and RPC responses without rolling back newer own state', () => {
    const mine = applyReactionEvent(emptyReactions(), event(4n, 7, '👍', ['👍']), 7)
    const stale = mergeReactionView(
      mine,
      create(MessageReactionViewSchema, { state: { revision: 3n }, selectedEmojis: ['😂'] })
    )
    expect(stale.view.selectedEmojis).toEqual(['👍'])
    const latest = mergeReactionView(
      stale,
      create(MessageReactionViewSchema, { state: { revision: 5n }, selectedEmojis: [] })
    )
    expect(latest.view.selectedEmojis).toEqual([])
  })
  it('clears selections on recall and ignores duplicate events', () => {
    const mine = applyReactionEvent(emptyReactions(), event(1n, 7, '👍', ['👍']), 7)
    const recalled = applyReactionEvent(mine, event(2n, 0, '', []), 7)
    expect(recalled.view.selectedEmojis).toEqual([])
    expect(applyReactionEvent(recalled, event(1n, 7, '👍', ['👍']), 7)).toEqual(recalled)
  })
})
