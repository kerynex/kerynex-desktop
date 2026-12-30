import { Bot, ShieldCheck } from 'lucide-react'
import { t as translate } from '@/lib/i18n'

interface AgentBadgeProps {
  /** Whether this is a system/official agent */
  isSystem?: boolean
  /** Badge size variant */
  size?: 'sm' | 'md'
}

/**
 * Small badge overlay for agent avatars.
 * Place inside a `relative` container (the avatar wrapper).
 */
export default function AgentBadge({ isSystem, size = 'sm' }: AgentBadgeProps) {
  const dim = size === 'md' ? 'w-5 h-5' : 'w-4 h-4'
  const iconSize = size === 'md' ? 12 : 10
  const pos = 'absolute -bottom-0.5 -right-0.5'

  if (isSystem) {
    return (
      <div
        className={`${pos} ${dim} rounded-full bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center ring-2 ring-[var(--background)]`}
        title={translate('official_agent')}
      >
        <ShieldCheck size={iconSize} className="text-white" />
      </div>
    )
  }

  return (
    <div
      className={`${pos} ${dim} rounded-full bg-[var(--primary)] flex items-center justify-center ring-2 ring-[var(--background)]`}
      title="Agent"
    >
      <Bot size={iconSize} className="text-white" />
    </div>
  )
}
