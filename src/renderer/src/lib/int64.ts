export type Int64String = string

export function int64ToString(value: bigint | number | string): Int64String {
  return value.toString()
}

export function nullableInt64ToString(
  value: bigint | number | string | null | undefined
): Int64String | null {
  if (value === null || value === undefined) return null
  const text = value.toString()
  return text === '0' ? null : text
}

export function isPositiveInt64(value: bigint | number | string | null | undefined): boolean {
  if (value === null || value === undefined) return false
  return BigInt(value) > 0n
}

export function compareInt64(a: bigint | number | string, b: bigint | number | string): number {
  const left = BigInt(a)
  const right = BigInt(b)
  if (left === right) return 0
  return left > right ? 1 : -1
}

export function previousInt64(value: bigint | number | string): Int64String {
  const current = BigInt(value)
  return current > 0n ? (current - 1n).toString() : '0'
}
