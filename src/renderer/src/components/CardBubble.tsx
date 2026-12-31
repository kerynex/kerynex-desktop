import { useRef, useEffect, useMemo, type MouseEventHandler } from 'react'
import { AdaptiveCard, SubmitAction, OpenUrlAction, type Action } from 'adaptivecards'
import { getCardContent } from '@/lib/card-utils'
import { emojiText } from '@/lib/emoji'
import { useCardAction } from '@/hooks/useCardAction'
import { sanitizeCardPayload } from '@/lib/sanitize'
import { logger } from '@/lib/logger'
import { useMiniAppManagerStore } from '@/lib/stores/miniapp-manager-store'
import type { MessageItem } from '@/lib/stores/message-store'
import { t as translate } from '@/lib/i18n'

interface CardBubbleProps {
  msg: MessageItem
  isSelf: boolean
  /** Agent user ID for the conversation (needed for OpenMiniApp actions) */
  agentUserId?: number
  onContextMenu?: MouseEventHandler
}

export default function CardBubble({ msg, isSelf, agentUserId, onContextMenu }: CardBubbleProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const { handleSubmit } = useCardAction()
  const openMiniAppSession = useMiniAppManagerStore((s) => s.openSession)

  const { fallback, renderedCard } = useMemo(() => {
    const cardContent = getCardContent(msg)
    const fallbackText = cardContent?.fallbackText || translate('card_message')

    if (!cardContent?.cardJson) {
      return { fallback: fallbackText, renderedCard: null as HTMLElement | null }
    }

    try {
      const cardPayload = sanitizeCardPayload(JSON.parse(cardContent.cardJson)) as Record<
        string,
        unknown
      >
      const adaptiveCard = new AdaptiveCard()

      // Register action callbacks
      adaptiveCard.onExecuteAction = (action: Action) => {
        if (action instanceof SubmitAction) {
          const data = (action.data ?? {}) as Record<string, unknown>
          const verb = typeof data.verb === 'string' ? data.verb : ''

          // Handle Action.OpenMiniApp: verb === 'open_mini_app'
          if (verb === 'open_mini_app' && agentUserId) {
            const startParam = typeof data.start_param === 'string' ? data.start_param : ''
            openMiniAppSession(agentUserId, msg.conversation_id, startParam).catch((err) => {
              logger.error('CardBubble', 'Failed to open Mini App from card action', err)
            })
            return
          }

          handleSubmit(msg.conversation_id, msg.message_id, data, verb)
        } else if (action instanceof OpenUrlAction) {
          // Open external URL in system browser
          const url = action.url
          if (url) window.open(url, '_blank')
        }
        // ShowCard, ToggleVisibility: no-op for now
      }

      adaptiveCard.parse(cardPayload)
      const element = adaptiveCard.render()
      if (!element) {
        return { fallback: fallbackText, renderedCard: null as HTMLElement | null }
      }

      return { fallback: null, renderedCard: element }
    } catch (err) {
      logger.error('CardBubble', 'Failed to parse/render card', err)
      return { fallback: fallbackText, renderedCard: null as HTMLElement | null }
    }
  }, [msg, handleSubmit, agentUserId, openMiniAppSession])

  useEffect(() => {
    if (!renderedCard || !containerRef.current) return

    containerRef.current.innerHTML = ''
    containerRef.current.appendChild(renderedCard)
  }, [renderedCard])

  const bubbleClass = `max-w-[80%] min-w-[240px] px-2 py-2 text-sm leading-relaxed rounded-2xl break-words select-text ${
    isSelf ? 'bg-[var(--bubble-self)] rounded-tr-sm' : 'bg-[var(--bubble-other)] rounded-tl-sm'
  }`

  if (fallback !== null) {
    return (
      <div className={bubbleClass} onContextMenu={onContextMenu}>
        {emojiText(fallback)}
      </div>
    )
  }

  return <div ref={containerRef} className={bubbleClass} onContextMenu={onContextMenu} />
}
