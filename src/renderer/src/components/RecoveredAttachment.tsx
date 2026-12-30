import { useEffect, useState, type MouseEventHandler } from 'react'
import { create, toBinary } from '@bufbuild/protobuf'
import { MessageBodySchema, MessageType } from '@gen/shared/v1/message_pb'
import type { MessageItem } from '@/lib/stores/message-store'
import { messageClient } from '@/lib/network/rpc-client'
import { t } from '@/lib/i18n'
import ImageBubble from './ImageBubble'
import FileBubble from './FileBubble'

// Some sent messages have only the pre-upload placeholder. Recover for display
// without writing stale data over a concurrent sync, deletion or recall.
async function recoverBody(conversation: string, id: string, sender: number, type: number) {
  const image = type === MessageType.IMAGE
  const files = await window.api.db.mediaFiles.getByMessage(conversation, id)
  const file = files.length === 1 ? files[0] : undefined
  if (file?.file_id) {
    const common = { fileId: file.file_id, sizeBytes: BigInt(file.file_size ?? 0) }
    return create(MessageBodySchema, {
      type,
      content: image
        ? {
            case: 'image',
            value: {
              ...common,
              width: file.width ?? 0,
              height: file.height ?? 0,
              format: file.mime_type ?? ''
            }
          }
        : {
            case: 'file',
            value: { ...common, filename: file.file_name ?? '', mimeType: file.mime_type ?? '' }
          }
    })
  }

  const conversationId = BigInt(conversation)
  const messageId = BigInt(id)
  const { message } = await messageClient.getMessage({ conversationId, messageId })
  if (
    message?.conversationId !== conversationId ||
    message.messageId !== messageId ||
    message.senderId !== sender ||
    message.body?.type !== type ||
    message.body.content.case !== (image ? 'image' : 'file') ||
    !message.body.content.value.fileId
  )
    throw new Error('Attachment unavailable')
  return message.body
}

export default function RecoveredAttachment({
  msg,
  isSelf,
  onContextMenu
}: {
  msg: MessageItem
  isSelf: boolean
  onContextMenu?: MouseEventHandler
}) {
  const { conversation_id, message_id, sender_id, msg_type } = msg
  const [body, setBody] = useState<Uint8Array | null>()
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let cancelled = false
    recoverBody(conversation_id, message_id, sender_id, msg_type)
      .then((value) => {
        if (!cancelled) setBody(toBinary(MessageBodySchema, value))
      })
      .catch(() => {
        if (!cancelled) setBody(null)
      })
    return () => {
      cancelled = true
    }
  }, [conversation_id, message_id, sender_id, msg_type, attempt])

  if (body === undefined) return <span role="status">{t('loading')}</span>
  if (!body)
    return (
      <button
        type="button"
        onClick={() => {
          setBody(undefined)
          setAttempt((n) => n + 1)
        }}
      >
        {t('failed_to_load_click_to')}
      </button>
    )
  const recovered = { ...msg, body }
  return msg_type === MessageType.IMAGE ? (
    <ImageBubble msg={recovered} onContextMenu={onContextMenu} />
  ) : (
    <FileBubble msg={recovered} isSelf={isSelf} onContextMenu={onContextMenu} />
  )
}
