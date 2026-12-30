import { fromBinary } from '@bufbuild/protobuf'
import { MessageBodySchema, StreamPhase, type StreamContent } from '@gen/shared/v1/message_pb'
import { toMessageBytes } from '@/lib/message-bytes'
import type { MessageItem, StreamBuffer } from '@/lib/stores/message-store'

export function isFinished(row: MessageItem) {
  try {
    const { content } = fromBinary(MessageBodySchema, toMessageBytes(row.body))
    return (
      content.case === 'stream' &&
      (content.value.phase === StreamPhase.END || content.value.phase === StreamPhase.ERROR)
    )
  } catch {
    return false
  }
}

export function nextStreamText(stream: StreamContent, buffer?: StreamBuffer, previous = '') {
  const text = buffer?.accumulatedText ?? previous
  if (stream.phase === StreamPhase.DELTA && stream.seq > 0 && stream.seq <= (buffer?.sequence ?? 0))
    return text
  return stream.accumulatedText || text + stream.delta
}
