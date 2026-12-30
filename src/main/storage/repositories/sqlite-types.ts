import type { SQLInputValue, SQLOutputValue } from 'node:sqlite'

export function sqlParams<T extends object>(value: T): Record<string, SQLInputValue> {
  return value as unknown as Record<string, SQLInputValue>
}

export function sqlRow<T>(value: Record<string, SQLOutputValue> | undefined): T | undefined {
  return value as unknown as T | undefined
}

export function sqlRows<T>(value: Record<string, SQLOutputValue>[]): T[] {
  return value as unknown as T[]
}
