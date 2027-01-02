// Keep the identity of a selected mention only while its original span survives.
export function moveMentions<T extends { label: string; offset: number }>(
  items: T[],
  before: string,
  after: string
): T[] {
  if (!items.length || before === after) return items
  let start = 0
  while (start < before.length && before[start] === after[start]) start++
  let end = before.length,
    next = after.length
  while (end > start && next > start && before[end - 1] === after[next - 1]) {
    end--
    next--
  }
  return items.flatMap((item) => {
    if (item.offset + item.label.length <= start) return [item]
    if (item.offset < end) return []
    const offset = item.offset + next - end
    return after.startsWith(item.label, offset) ? [{ ...item, offset }] : []
  })
}
