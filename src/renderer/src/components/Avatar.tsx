import { Bot, Crown, ShieldCheck, Users } from 'lucide-react'
import { getAvatarColor } from '@/lib/ui-utils'
import { sizeConfig } from '@/lib/avatar-utils'
import type { AvatarSize } from '@/lib/avatar-utils'
import { t as translate } from '@/lib/i18n'

interface AvatarProps {
  userId: number
  nickname?: string | null
  avatarUrl?: string | null
  size?: AvatarSize
  shape?: 'rounded' | 'circle'
  /** 'agent' shows bot icon, 'system-agent' shows shield icon, 'group' shows group icon */
  badge?: 'agent' | 'system-agent' | 'group'
  indicator?: 'owner'
  onClick?: (e: React.MouseEvent<HTMLDivElement>) => void
  className?: string
}

export default function Avatar({
  userId,
  nickname,
  avatarUrl,
  size = 'sm',
  shape = 'rounded',
  badge,
  indicator,
  onClick,
  className
}: AvatarProps) {
  const cfg = sizeConfig[size]
  const initial = nickname?.charAt(0) || '?'
  const cursor = onClick ? 'cursor-pointer hover:opacity-80 transition-opacity' : ''
  const radius = shape === 'circle' ? 'rounded-full' : cfg.radius

  return (
    <div className={`relative shrink-0 ${cfg.outer} ${cursor} ${className || ''}`} onClick={onClick}>
      <div
        className={`${cfg.outer} ${radius} overflow-hidden flex items-center justify-center text-white ${cfg.text} font-bold`}
        style={{ background: avatarUrl ? 'transparent' : getAvatarColor(userId) }}
      >
        {avatarUrl ? (
          <img src={avatarUrl} alt="" className="w-full h-full object-cover" />
        ) : (
          initial
        )}
      </div>

      {badge && <AvatarBadge type={badge} dim={cfg.badgeDim} iconSize={cfg.badgeIcon} />}
      {indicator === 'owner' && <AvatarIndicator type={indicator} dim={cfg.badgeDim} iconSize={cfg.badgeIcon} />}
    </div>
  )
}

function AvatarBadge({ type, dim, iconSize }: { type: 'agent' | 'system-agent' | 'group'; dim: string; iconSize: number }) {
  const pos = 'absolute -bottom-0.5 -right-0.5'
  const ring = 'ring-2 ring-[var(--background)]'

  if (type === 'system-agent') {
    return (
      <div className={`${pos} ${dim} rounded-full bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center ${ring}`} title={translate('official_agent')}>
        <ShieldCheck size={iconSize} className="text-white" />
      </div>
    )
  }

  if (type === 'agent') {
    return (
      <div className={`${pos} ${dim} rounded-full bg-[var(--primary)] flex items-center justify-center ${ring}`} title="Agent">
        <Bot size={iconSize} className="text-white" />
      </div>
    )
  }

  // group
  return (
    <div className={`${pos} ${dim} rounded-full bg-[var(--primary)] flex items-center justify-center ${ring}`} title={translate('group_chat')}>
      <Users size={iconSize} className="text-white" />
    </div>
  )
}

function AvatarIndicator({ type, dim, iconSize }: { type: 'owner'; dim: string; iconSize: number }) {
  if (type === 'owner') {
    return (
      <div
        className={`absolute -top-1 -right-1 ${dim} rounded-full bg-amber-500 flex items-center justify-center ring-2 ring-[var(--background)]`}
        title={translate('group_owner')}
      >
        <Crown size={iconSize} className="text-white" />
      </div>
    )
  }

  return null
}
