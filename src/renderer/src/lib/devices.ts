import type { Device } from '@gen/api/v1/user_service_pb'
import { DeviceType } from '@gen/shared/v1/user_pb'

export function deviceLabel(device: Device, fallback: string): string {
  const platform = DeviceType[device.deviceType]
  const names = [device.deviceName, device.deviceModel].map((value) =>
    Array.from(value.replace(/[\p{C}\p{Z}]+/gu, ' ').trim()).slice(0, 32).join('')
  )
  return names.find(Boolean) || (device.deviceType && platform) || fallback
}

export function orderedDevices(rows: Device[]): Device[] {
  return [...rows].sort((a, b) =>
    Number(b.isCurrent) - Number(a.isCurrent) || Number(b.loginAt - a.loginAt)
  )
}

export function stillRemovable(rows: Device[], selected: Device): boolean {
  if (!selected.sessionId || !selected.deviceId || selected.isCurrent || selected.loginAt <= 0n) return false
  const matches = rows.filter((row) => row.deviceId === selected.deviceId)
  return (
    matches.length === 1 &&
    !matches[0].isCurrent &&
    matches[0].sessionId === selected.sessionId &&
    matches[0].loginAt === selected.loginAt
  )
}
