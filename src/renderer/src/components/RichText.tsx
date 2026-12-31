import { type MouseEvent, type ReactNode } from 'react'
import { MessageEntityType, type MessageEntity } from '@gen/shared/v1/message_pb'
import { emojiNodes, emojiText } from '@/lib/emoji'

interface RichTextProps {
  text: string
  entities: MessageEntity[]
  onMentionClick?: (userId: number, e: MouseEvent) => void
}

export default function RichText({ text, entities, onMentionClick }: RichTextProps) {
  if (entities.length === 0) return <>{emojiText(text)}</>

  const sorted = [...entities].sort((a, b) => a.offset - b.offset)
  const parts: ReactNode[] = []
  let cursor = 0

  for (const entity of sorted) {
    if (entity.offset > cursor) {
      parts.push(text.slice(cursor, entity.offset))
    }
    const span = text.slice(entity.offset, entity.offset + entity.length)

    if (entity.type === MessageEntityType.MENTION && entity.data.case === 'mention') {
      const { userId, isAll } = entity.data.value
      if (isAll) {
        parts.push(
          <span key={`m-${entity.offset}`} className="text-[var(--primary)] font-medium">
            {span}
          </span>
        )
      } else {
        parts.push(
          <span
            key={`m-${entity.offset}`}
            className="text-[var(--primary)] font-medium cursor-pointer hover:underline"
            onClick={(e) => onMentionClick?.(userId, e)}
          >
            {span}
          </span>
        )
      }
    } else if (entity.type === MessageEntityType.URL) {
      const url = entity.data.case === 'url' ? entity.data.value.url : span
      parts.push(
        <span
          key={`u-${entity.offset}`}
          className="text-[var(--primary)] cursor-pointer hover:underline"
          onClick={() => window.open(url, '_blank')}
        >
          {span}
        </span>
      )
    } else {
      parts.push(span)
    }

    cursor = entity.offset + entity.length
  }

  if (cursor < text.length) {
    parts.push(text.slice(cursor))
  }

  // Keep the original UTF-16 offsets intact until mentions and links have been resolved.
  return <>{emojiNodes(parts)}</>
}
