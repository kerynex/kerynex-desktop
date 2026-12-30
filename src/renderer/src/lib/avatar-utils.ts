import { useUserStore } from '@/lib/stores/user-store'
import { useMiniAppStore } from '@/lib/stores/miniapp-store'

type AvatarSize = 'xxs' | 'xs' | 'sm' | 'md' | 'lg' | 'xl'

export type { AvatarSize }

export const sizeConfig: Record<AvatarSize, { outer: string; text: string; radius: string; badgeDim: string; badgeIcon: number }> = {
  xxs: { outer: 'w-6 h-6',     text: 'text-[10px]', radius: 'rounded-lg',  badgeDim: 'w-3 h-3',     badgeIcon: 7 },
  xs:  { outer: 'w-7 h-7',     text: 'text-[10px]', radius: 'rounded-lg',  badgeDim: 'w-3.5 h-3.5', badgeIcon: 8 },
  sm:  { outer: 'w-9 h-9',     text: 'text-xs',      radius: 'rounded-xl',  badgeDim: 'w-4 h-4',     badgeIcon: 10 },
  md:  { outer: 'w-10 h-10',   text: 'text-sm',      radius: 'rounded-xl',  badgeDim: 'w-4 h-4',     badgeIcon: 10 },
  lg:  { outer: 'w-16 h-16',   text: 'text-2xl',     radius: 'rounded-2xl', badgeDim: 'w-5 h-5',     badgeIcon: 12 },
  xl:  { outer: 'w-20 h-20',   text: 'text-3xl',     radius: 'rounded-2xl', badgeDim: 'w-6 h-6',     badgeIcon: 14 },
}

/** Derive badge type from account_type and isSystemAgent flag */
export function getAgentBadge(accountType: number | null | undefined, isSystemAgent?: boolean): 'agent' | 'system-agent' | undefined {
  if (accountType !== 2) return undefined
  return isSystemAgent ? 'system-agent' : 'agent'
}

/** Resolve badge type for a user by reading from stores synchronously */
export function resolveUserBadge(userId: number): 'agent' | 'system-agent' | undefined {
  const u = useUserStore.getState().usersCache.get(userId)
  if (u?.account_type !== 2) return undefined
  const info = useMiniAppStore.getState().agentMiniAppInfo.get(userId)
  return info?.isSystemAgent ? 'system-agent' : 'agent'
}
