const AVATAR_COLORS = ['#4f46e5', '#06b6d4', '#f97316', '#a855f7', '#ec4899', '#22c55e', '#ef4444', '#0ea5e9']

export function getAvatarColor(id: number): string {
  return AVATAR_COLORS[Math.abs(id) % AVATAR_COLORS.length]
}

/** Detect macOS via Electron's process or user agent. */
export function isMac(): boolean {
  if (typeof navigator === 'undefined') return false
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } }
  if (nav.userAgentData?.platform) {
    return nav.userAgentData.platform === 'macOS'
  }
  return nav.userAgent.includes('Mac')
}
