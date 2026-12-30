// Revisions reuse the original ID and timestamp. Distinct IDs can share a millisecond.
export function isPreviewMessage(
  conv: { last_message_id: string | number | null; last_message_time: number | null },
  id: string,
  createdAt: number
): boolean {
  const latest = conv.last_message_id
  if (!latest || String(latest) === id) return true
  const time = conv.last_message_time ?? 0
  return createdAt > time || (createdAt === time && BigInt(id) > BigInt(latest))
}
