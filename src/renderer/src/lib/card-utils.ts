import { fromBinary } from '@bufbuild/protobuf'
import { MessageBodySchema, type CardContent } from '@gen/shared/v1/message_pb'
import type { MessageItem } from '@/lib/stores/message-store'
import { toMessageBytes } from '@/lib/message-bytes'

export function getCardContent(msg: MessageItem): CardContent | null {
  if (msg.msg_type !== 7 || !msg.body) return null
  try {
    const bytes = toMessageBytes(msg.body)
    const body = fromBinary(MessageBodySchema, bytes)
    if (body.content.case === 'card') {
      return body.content.value
    }
  } catch {
    return null
  }
  return null
}
