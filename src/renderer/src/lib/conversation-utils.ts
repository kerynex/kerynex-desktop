// conversation_id encoding
// PRIVATE: int64(max(a,b)) << 32 | int64(min(a,b))
// GROUP: int64(group_id)

export function encodePrivateConversationId(userA: number, userB: number): bigint {
  const max = Math.max(userA, userB)
  const min = Math.min(userA, userB)
  return (BigInt(max) << 32n) | BigInt(min)
}

export function encodeGroupConversationId(groupId: number): bigint {
  return BigInt(groupId)
}

export function isGroupConversation(conversationId: bigint): boolean {
  // Group conversations have group_id which fits in 32 bits, so high 32 bits are 0
  return (conversationId >> 32n) === 0n
}

export function getPeerIdFromPrivateConversation(
  conversationId: bigint,
  myUserId: number
): number {
  const high = Number(conversationId >> 32n)
  const low = Number(conversationId & 0xffffffffn)
  return high === myUserId ? low : high
}
