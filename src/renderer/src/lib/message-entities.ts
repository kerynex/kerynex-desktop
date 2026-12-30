import { fromBinary } from '@bufbuild/protobuf'
import { MessageBodySchema, type MessageEntity } from '@gen/shared/v1/message_pb'

export function extractEntities(body: Uint8Array | number[]): MessageEntity[] {
  if (!body || (body as number[]).length === 0) return []
  try {
    const bytes = body instanceof Uint8Array ? body : new Uint8Array(body)
    const parsed = fromBinary(MessageBodySchema, bytes)
    if (parsed.content.case === 'text') return parsed.content.value.entities
    return []
  } catch {
    return []
  }
}
