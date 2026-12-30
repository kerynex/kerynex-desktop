import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { create } from '@bufbuild/protobuf'
import { DeviceSchema } from '@gen/api/v1/user_service_pb'
import DevicesSection from '../DevicesSection'

const state = vi.hoisted(() => ({
  owner: 1,
  listDevices: vi.fn(),
  removeDevice: vi.fn(),
  confirm: vi.fn(),
  t: (key: string) => key
}))
vi.mock('@/lib/network/rpc-client', () => ({ userClient: state }))
vi.mock('@/lib/stores/auth-store', () => ({
  useAuthStore: Object.assign(() => state.owner, { getState: () => ({ userId: state.owner }) })
}))
vi.mock('@/lib/i18n', () => ({ useI18n: () => state }))
vi.mock('@/hooks/useConfirm', () => ({ useConfirm: () => [state.confirm, null] }))

const device = create(DeviceSchema, { deviceName: 'Other', deviceId: 'other', sessionId: 'login', loginAt: 2n })
beforeEach(() => {
  vi.resetAllMocks()
  state.owner = 1
  state.confirm.mockResolvedValue(true)
  state.listDevices.mockResolvedValue({ devices: [device] })
})
afterEach(cleanup)

it('discards an in-flight confirmation after the account changes', async () => {
  let accept!: (value: boolean) => void
  state.confirm.mockReturnValueOnce(new Promise<boolean>((resolve) => { accept = resolve }))
  const view = render(<DevicesSection />)
  fireEvent.click(await screen.findByText('common.remove'))
  state.owner = 2
  state.listDevices.mockResolvedValue({ devices: [] })
  view.rerender(<DevicesSection />)
  accept(true)
  await screen.findByText('settings.noDevices')
  expect(state.listDevices).toHaveBeenCalledTimes(2)
  expect(state.removeDevice).not.toHaveBeenCalled()
  expect(screen.queryByText('Other')).toBeNull()
})
it('clears stale entries on failure and allows a manual retry', async () => {
  render(<DevicesSection />)
  await screen.findByText('Other')
  state.listDevices.mockRejectedValueOnce(new Error('private details'))
  fireEvent.click(screen.getByText('settings.refreshDevices'))
  await screen.findByText('settings.deviceError')
  expect(screen.queryByText('Other')).toBeNull()
  expect(screen.queryByText('private details')).toBeNull()
  fireEvent.click(screen.getByText('settings.refreshDevices'))
  await screen.findByText('Other')
})
it('revalidates before removal and refreshes after success', async () => {
  render(<DevicesSection />)
  await screen.findByText('Other')
  state.listDevices.mockResolvedValueOnce({ devices: [device] }).mockResolvedValueOnce({ devices: [] })
  fireEvent.click(screen.getByText('common.remove'))
  await waitFor(() => expect(state.removeDevice).toHaveBeenCalledTimes(1))
  await screen.findByText('settings.noDevices')
  expect(state.removeDevice.mock.calls[0][0]).toEqual({ deviceId: 'other', sessionId: 'login' })
  expect(state.listDevices).toHaveBeenCalledTimes(3)
})
