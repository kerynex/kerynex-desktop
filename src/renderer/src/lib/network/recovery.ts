import { authClient } from './rpc-client'

export function validNewPassword(value: string): boolean {
  return (
    Array.from(value).length >= 8 &&
    new TextEncoder().encode(value).length <= 72 &&
    /\p{Lu}/u.test(value) &&
    /\p{Ll}/u.test(value) &&
    /\p{Nd}/u.test(value)
  )
}

export async function requestRecovery(email: string): Promise<string> {
  const result = await authClient.resetPasswordRequest({
    identityType: 1,
    identityValue: email.trim()
  })
  return result.verifyToken
}

export async function verifyRecovery(verifyToken: string, code: string): Promise<string> {
  const result = await authClient.resetPasswordVerify({ verifyToken, code })
  return result.resetToken
}

export async function finishRecovery(resetToken: string, newPassword: string): Promise<void> {
  await authClient.resetPasswordConfirm({ resetToken, newPassword })
}
