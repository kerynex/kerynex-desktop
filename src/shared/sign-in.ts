export type SignInInput<Device = unknown> = { deviceInfo?: Device } & (
  | { verifyToken: string; code: string }
  | { identityType: number; identityValue: string; password: string }
)
