import { create, fromJsonString, toJsonString } from '@bufbuild/protobuf'
import {
  MessageReactionViewSchema,
  type MessageReactionsChangedEvent,
  type MessageReactionView
} from '../generated/shared/v1/reaction_pb'

export interface ReactionSnapshot {
  view: MessageReactionView
  ownRevision: bigint
}
export function emptyReactions(): ReactionSnapshot {
  return { view: create(MessageReactionViewSchema), ownRevision: 0n }
}
export function parseReactions(value?: string | null): MessageReactionView {
  return value
    ? fromJsonString(MessageReactionViewSchema, value)
    : create(MessageReactionViewSchema)
}
export function encodeReactions(view: MessageReactionView): string {
  return toJsonString(MessageReactionViewSchema, view)
}
export function mergeReactionView(
  old: ReactionSnapshot,
  incoming: MessageReactionView
): ReactionSnapshot {
  const revision = incoming.state?.revision ?? 0n
  return {
    view: create(MessageReactionViewSchema, {
      state: revision >= (old.view.state?.revision ?? 0n) ? incoming.state : old.view.state,
      selectedEmojis:
        revision >= old.ownRevision ? incoming.selectedEmojis : old.view.selectedEmojis
    }),
    ownRevision: revision > old.ownRevision ? revision : old.ownRevision
  }
}
export function applyReactionEvent(
  old: ReactionSnapshot,
  event: MessageReactionsChangedEvent,
  userId: number
): ReactionSnapshot {
  const revision = event.state?.revision ?? 0n
  let ownRevision = old.ownRevision
  const selected = new Set(old.view.selectedEmojis)
  if (revision > ownRevision && (event.actorId === userId || !event.emoji)) {
    selected.clear()
    for (const emoji of event.actorSelectedEmojis) selected.add(emoji)
    ownRevision = revision
  }
  return {
    ownRevision,
    view: create(MessageReactionViewSchema, {
      state: revision > (old.view.state?.revision ?? 0n) ? event.state : old.view.state,
      selectedEmojis: [...selected]
    })
  }
}
