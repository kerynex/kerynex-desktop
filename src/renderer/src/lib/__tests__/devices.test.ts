// @vitest-environment node
import { expect, it } from 'vitest'
import { create } from '@bufbuild/protobuf'
import { DeviceSchema } from '@gen/api/v1/user_service_pb'
import { deviceLabel, orderedDevices, stillRemovable } from '../devices'

const other = create(DeviceSchema, { deviceId: 'other', sessionId: 'login', loginAt: 2n })
const current = create(DeviceSchema, { deviceId: 'self', isCurrent: true, loginAt: 1n })

it('pins this device and sorts the rest by sign-in without mutating the input', () => {
  const recent = { ...other, loginAt: 4n }
  const list = [other, recent, current]
  expect(orderedDevices(list)).toEqual([current, recent, other])
  expect(list[0]).toBe(other)
})
it('only accepts a single matching remote session', () => {
  expect(stillRemovable([other, current], other)).toBe(true)
  expect(stillRemovable([current], current)).toBe(false)
  expect(stillRemovable([other, other], other)).toBe(false)
  expect(stillRemovable([{ ...other, sessionId: 'new' }], other)).toBe(false)
  expect(stillRemovable([other], { ...other, sessionId: '' })).toBe(false)
  expect(stillRemovable([], other)).toBe(false)
  expect(stillRemovable([{ ...other, isCurrent: true }], other)).toBe(false)
  expect(stillRemovable([{ ...other, loginAt: 3n }], other)).toBe(false)
})
it('bounds untrusted names and never falls back to IP or device ID', () => {
  expect(deviceLabel({ ...other, loginIp: 'private' }, 'unknown')).toBe('unknown')
  expect(deviceLabel({ ...other, deviceName: 'A\r\n\u202eB' }, '')).toBe('A B')
  expect(deviceLabel({ ...other, deviceModel: 'x'.repeat(72) }, '')).toHaveLength(32)
})
