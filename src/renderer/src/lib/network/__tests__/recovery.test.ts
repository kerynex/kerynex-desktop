// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { finishRecovery, requestRecovery, validNewPassword, verifyRecovery } from '../recovery'

const rpc = vi.hoisted(() => ({
  resetPasswordRequest: vi.fn(),
  resetPasswordVerify: vi.fn(),
  resetPasswordConfirm: vi.fn()
}))
vi.mock('../rpc-client', () => ({ authClient: rpc }))

it('binds each recovery step to the preceding server response', async () => {
  rpc.resetPasswordRequest.mockResolvedValue({ verifyToken: 'request' })
  rpc.resetPasswordVerify.mockResolvedValue({ resetToken: 'verified' })
  const id = await requestRecovery(' person@example.org ')
  const confirmed = await verifyRecovery(id, 'digits')
  await finishRecovery(confirmed, 'SampleValue1')
  expect(rpc.resetPasswordRequest).toHaveBeenCalledWith({
    identityType: 1,
    identityValue: 'person@example.org'
  })
  expect(rpc.resetPasswordVerify).toHaveBeenCalledWith({ verifyToken: 'request', code: 'digits' })
  expect(rpc.resetPasswordConfirm).toHaveBeenCalledWith({
    resetToken: 'verified',
    newPassword: 'SampleValue1'
  })
})

it('counts characters for the minimum and UTF-8 bytes for the maximum', () => {
  expect(validNewPassword('Aa1' + '界'.repeat(23))).toBe(true)
  for (const value of ['Short1', 'lowercase1', 'UPPERCASE1', 'NoDigits', 'Aa1' + '界'.repeat(24)]) {
    expect(validNewPassword(value)).toBe(false)
  }
})
