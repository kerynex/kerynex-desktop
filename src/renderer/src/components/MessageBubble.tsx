import { lazy, Suspense, type ComponentPropsWithoutRef, type MouseEventHandler } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { MessageType } from '@gen/shared/v1/message_pb'
import RecoveredAttachment from './RecoveredAttachment'
import MediaBubble from './MediaBubble'
import ImageBubble from './ImageBubble'
import FileBubble from './FileBubble'
import RichText from './RichText'
import { safeUrlTransform } from '@/lib/sanitize'
import { useMessageStore } from '@/lib/stores/message-store'
import type { MessageItem } from '@/lib/stores/message-store'
import { extractEntities } from '@/lib/message-entities'
import { t as translate } from '@/lib/i18n'

const REMARK_PLUGINS = [remarkGfm]

// Intercept <a> clicks in Markdown: open external URLs in system browser.
// window.open(url, '_blank') is caught by setWindowOpenHandler in the main process.
const markdownComponents = {
  a: ({ href, children, ...rest }: ComponentPropsWithoutRef<'a'>) => {
    const handleClick: MouseEventHandler<HTMLAnchorElement> = (e) => {
      e.preventDefault()
      if (href) window.open(href, '_blank')
    }
    return (
      <a {...rest} href={href} onClick={handleClick}>
        {children}
      </a>
    )
  }
}

const CardBubble = lazy(() => import('./CardBubble'))

interface MessageBubbleProps {
  msg: MessageItem
  isSelf: boolean
  /** Agent user ID for the conversation (needed for Mini App card actions) */
  agentUserId?: number
  imageInitialSrc?: string
  imageInitialSize?: { width: number; height: number }
  onMentionClick?: (userId: number, e: React.MouseEvent) => void
  onContextMenu?: MouseEventHandler
}

/**
 * Subscribe to the accumulated text of a specific stream buffer.
 * Returns null when not streaming (buffer removed after END/ERROR).
 */
function useStreamText(msgId: string): string | null {
  return useMessageStore((s) => s.streamBuffers.get(msgId)?.accumulatedText ?? null)
}

function StreamableBubble({
  msg,
  bubbleClass,
  onContextMenu
}: {
  msg: MessageItem
  bubbleClass: string
  onContextMenu?: MouseEventHandler
}) {
  const streamText = useStreamText(msg.message_id)
  const isStreaming = streamText !== null
  // During streaming, use buffer text directly; after END, use msg.content (final persisted value)
  const content = isStreaming ? streamText : msg.content
  const isWaitingForStreamText = isStreaming && !content
  return (
    <div
      className={`${bubbleClass} markdown-body${isStreaming ? ' streaming' : ''}${isWaitingForStreamText ? ' stream-waiting' : ''}`}
      onContextMenu={onContextMenu}
    >
      {isWaitingForStreamText ? (
        <span className="stream-thinking" aria-label="Thinking">
          <span />
          <span />
          <span />
        </span>
      ) : (
        <Markdown
          remarkPlugins={REMARK_PLUGINS}
          urlTransform={safeUrlTransform}
          components={markdownComponents}
        >
          {content || ''}
        </Markdown>
      )}
    </div>
  )
}

export default function MessageBubble({
  msg,
  isSelf,
  agentUserId,
  imageInitialSrc,
  imageInitialSize,
  onMentionClick,
  onContextMenu
}: MessageBubbleProps) {
  if (
    (msg.msg_type === MessageType.IMAGE || msg.msg_type === MessageType.FILE) &&
    msg.message_id !== '0' &&
    !msg.body.length
  ) {
    return (
      <RecoveredAttachment
        key={`${msg.conversation_id}:${msg.message_id}:${msg.msg_type}`}
        msg={msg}
        isSelf={isSelf}
        onContextMenu={onContextMenu}
      />
    )
  }

  if (msg.msg_type === MessageType.IMAGE) {
    return (
      <ImageBubble
        msg={msg}
        initialSrc={imageInitialSrc}
        initialSize={imageInitialSize}
        onContextMenu={onContextMenu}
      />
    )
  }

  if (msg.msg_type === MessageType.FILE) {
    return <FileBubble msg={msg} isSelf={isSelf} onContextMenu={onContextMenu} />
  }

  const bubbleClass = `max-w-[65%] px-3.5 py-2.5 text-sm leading-relaxed rounded-2xl break-words select-text ${
    isSelf ? 'bg-[var(--bubble-self)] rounded-tr-sm' : 'bg-[var(--bubble-other)] rounded-tl-sm'
  }`

  if (msg.msg_type === MessageType.AUDIO || msg.msg_type === MessageType.VIDEO) {
    return (
      <MediaBubble
        key={`${msg.conversation_id}:${msg.message_id}:${msg.msg_type}`}
        msg={msg}
        bubbleClass={bubbleClass}
        onContextMenu={onContextMenu}
      />
    )
  }

  // CARD (msg_type=7)
  if (msg.msg_type === 7) {
    return (
      <Suspense
        fallback={
          <div className={bubbleClass} onContextMenu={onContextMenu}>
            {translate('loading')}
          </div>
        }
      >
        <CardBubble
          msg={msg}
          isSelf={isSelf}
          agentUserId={agentUserId}
          onContextMenu={onContextMenu}
        />
      </Suspense>
    )
  }

  // MARKDOWN (msg_type=6) and STREAM (msg_type=8)
  if (msg.msg_type === 6 || msg.msg_type === 8) {
    return <StreamableBubble msg={msg} bubbleClass={bubbleClass} onContextMenu={onContextMenu} />
  }

  // TEXT and other types
  const entities = extractEntities(msg.body)

  return (
    <div className={`${bubbleClass} whitespace-pre-wrap`} onContextMenu={onContextMenu}>
      {msg.content ? (
        <RichText text={msg.content} entities={entities} onMentionClick={onMentionClick} />
      ) : (
        translate('unsupported_message_type')
      )}
    </div>
  )
}
