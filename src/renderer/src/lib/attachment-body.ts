import { create } from '@bufbuild/protobuf'
import { MessageBodySchema, MessageType } from '@gen/shared/v1/message_pb'
import type { MediaFileInfo } from '@gen/shared/v1/media_pb'

export function attachmentBody(file: MediaFileInfo, filename: string, mimeType: string) {
  const common = { fileId: file.fileId, sizeBytes: file.size }
  const durationMs = Number(
    file.durationMs > 0n && file.durationMs <= 2147483647n ? file.durationMs : 0n
  )
  if (mimeType.startsWith('audio/')) {
    return create(MessageBodySchema, {
      type: MessageType.AUDIO,
      content: { case: 'audio', value: { ...common, durationMs } }
    })
  }
  if (mimeType.startsWith('video/')) {
    return create(MessageBodySchema, {
      type: MessageType.VIDEO,
      content: {
        case: 'video',
        value: {
          ...common,
          durationMs,
          width: file.width,
          height: file.height,
          thumbnailFileId: file.thumbnailFileId
        }
      }
    })
  }
  return create(MessageBodySchema, {
    type: MessageType.FILE,
    content: { case: 'file', value: { ...common, filename, mimeType } }
  })
}
