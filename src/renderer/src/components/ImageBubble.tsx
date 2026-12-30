import { useState, useEffect, type MouseEventHandler } from 'react'
import { RotateCcw, ImageOff, ImageIcon } from 'lucide-react'
import { fromBinary } from '@bufbuild/protobuf'
import { MessageBodySchema } from '@gen/shared/v1/message_pb'
import { t as translate } from '@/lib/i18n'
import {
  getDownloadURL,
  downloadFileAsBytes,
  getImageExtension,
  saveImageToLocal,
  toLocalMediaURL
} from '@/lib/network/media-client'
import type { MessageItem } from '@/lib/stores/message-store'
import { toMessageBytes } from '@/lib/message-bytes'
import { CHAT_IMAGE_MAX_SIDE, getContainedImageSize, type ImageSize } from '@/lib/image-layout'

interface ImageBubbleProps {
  msg: MessageItem
  initialSrc?: string
  initialSize?: ImageSize
  onContextMenu?: MouseEventHandler
}

function preloadImage(src: string): Promise<ImageSize> {
  return new Promise((resolve, reject) => {
    const img = new window.Image()
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight })
    img.onerror = reject
    img.src = src
  })
}

export default function ImageBubble({
  msg,
  initialSrc,
  initialSize,
  onContextMenu
}: ImageBubbleProps) {
  const initialWidth = initialSize?.width
  const initialHeight = initialSize?.height
  const [src, setSrc] = useState<string | null>(initialSrc ?? null)
  const [loading, setLoading] = useState(!initialSrc)
  const [error, setError] = useState(false)
  const [fileId, setFileId] = useState<string>('')
  const [retryKey, setRetryKey] = useState(0)
  const [naturalSize, setNaturalSize] = useState<ImageSize | null>(initialSize ?? null)

  useEffect(() => {
    let cancelled = false
    const run = async () => {
      const hasInitialSrc = !!initialSrc
      const previewSize =
        initialWidth && initialHeight ? { width: initialWidth, height: initialHeight } : null
      if (hasInitialSrc) {
        setSrc(initialSrc)
        setLoading(false)
        setNaturalSize(previewSize)
      } else {
        setSrc(null)
        setLoading(true)
        setNaturalSize(null)
      }
      setError(false)
      try {
        const bodyBytes = toMessageBytes(msg.body)
        const body = fromBinary(MessageBodySchema, bodyBytes)
        if (body.content.case !== 'image' || !body.content.value.fileId) {
          throw new Error('Missing image metadata')
        }
        const img = body.content.value
        const { fileId } = img
        const format = img.format || 'image/jpeg'
        if (!cancelled) setFileId(fileId)

        const mediaFiles = (await window.api.db.mediaFiles.getByMessage(
          msg.conversation_id,
          msg.message_id
        )) as { local_path: string | null; file_id: string }[]
        const cached = mediaFiles.find((f) => f.file_id === fileId)

        if (cached?.local_path && retryKey === 0) {
          const exists = await window.api.fs.fileExists(cached.local_path)
          if (exists) {
            const nextSrc = toLocalMediaURL(cached.local_path)
            if (hasInitialSrc) {
              try {
                const size = await preloadImage(nextSrc)
                if (!cancelled) {
                  setSrc(nextSrc)
                  setNaturalSize(size)
                }
              } catch {
                /* keep current preview */
              }
            } else if (!cancelled) {
              setSrc(nextSrc)
              setLoading(false)
            }
            return
          }
        }

        const { url, expiresAt } = await getDownloadURL(fileId)
        if (!hasInitialSrc && !cancelled) {
          setSrc(url)
          setLoading(false)
        }

        try {
          const bytes = await downloadFileAsBytes(url, undefined, undefined, expiresAt)
          const ext = getImageExtension(format)
          const localPath = await saveImageToLocal(fileId, ext, msg.conversation_id, bytes)
          await window.api.db.mediaFiles.updateLocalPath(fileId, localPath)
          const nextSrc = toLocalMediaURL(localPath)
          if (hasInitialSrc) {
            try {
              const size = await preloadImage(nextSrc)
              if (!cancelled) {
                setSrc(nextSrc)
                setNaturalSize(size)
              }
            } catch {
              /* keep current preview */
            }
          } else if (!cancelled) {
            setSrc(nextSrc)
            setError(false)
          }
        } catch {
          /* Non-critical */
        }
      } catch {
        if (!cancelled && !initialSrc) {
          setError(true)
          setLoading(false)
        }
      }
    }
    run()
    return () => {
      cancelled = true
    }
  }, [
    msg.message_id,
    msg.conversation_id,
    msg.body,
    initialSrc,
    initialWidth,
    initialHeight,
    retryKey
  ])

  let sourceW = naturalSize?.width
  let sourceH = naturalSize?.height
  try {
    const bodyBytes = toMessageBytes(msg.body)
    const body = fromBinary(MessageBodySchema, bodyBytes)
    if (body.content.case === 'image') {
      const { width, height } = body.content.value
      if (width && height) {
        sourceW = naturalSize?.width ?? width
        sourceH = naturalSize?.height ?? height
      }
    }
  } catch {
    /* use defaults */
  }
  const { width: displayW, height: displayH } = getContainedImageSize(sourceW, sourceH)

  if (loading) {
    return (
      <div
        className="rounded-xl bg-[var(--muted)] animate-pulse flex items-center justify-center"
        style={{ width: displayW, height: displayH }}
        onContextMenu={onContextMenu}
      >
        <ImageIcon size={24} className="text-[var(--muted-foreground)]" />
      </div>
    )
  }

  if (error) {
    return (
      <div
        className="rounded-xl bg-[var(--muted)] border border-[var(--border)] flex flex-col items-center justify-center gap-2 cursor-pointer hover:bg-[var(--muted)]/80 transition-colors"
        style={{ width: displayW, height: displayH }}
        onContextMenu={onContextMenu}
        onClick={() => setRetryKey((k) => k + 1)}
      >
        <ImageOff size={24} className="text-[var(--muted-foreground)]" />
        <div className="flex items-center gap-1 text-xs text-[var(--muted-foreground)]">
          <RotateCcw size={12} />
          <span>{translate('failed_to_load_click_to')}</span>
        </div>
      </div>
    )
  }

  const openPreview = () => {
    if (!src) return
    window.imagePreview.open({
      src,
      fileId,
      conversationId: msg.conversation_id
    })
  }

  return (
    <img
      src={src!}
      className="rounded-xl cursor-pointer object-contain"
      style={{
        width: displayW,
        height: displayH,
        maxWidth: CHAT_IMAGE_MAX_SIDE,
        maxHeight: CHAT_IMAGE_MAX_SIDE
      }}
      onContextMenu={onContextMenu}
      onError={() => setError(true)}
      onLoad={(e) => {
        const img = e.currentTarget
        setNaturalSize({ width: img.naturalWidth, height: img.naturalHeight })
      }}
      onClick={openPreview}
      alt=""
    />
  )
}
