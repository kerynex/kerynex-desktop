import { useEffect, useState, type MouseEventHandler } from 'react'
import { Loader2, Play, RotateCcw } from 'lucide-react'
import { fromBinary } from '@bufbuild/protobuf'
import { MessageBodySchema, MessageType } from '@gen/shared/v1/message_pb'
import { t } from '@/lib/i18n'
import { toMessageBytes } from '@/lib/message-bytes'
import { getDownloadURL, downloadFileAsBytes } from '@/lib/network/media-client'
import type { MessageItem } from '@/lib/stores/message-store'

function readMedia(msg: MessageItem) {
  try {
    const { content } = fromBinary(MessageBodySchema, toMessageBytes(msg.body))
    if (msg.msg_type === MessageType.AUDIO && content.case === 'audio') return content.value
    if (msg.msg_type === MessageType.VIDEO && content.case === 'video') return content.value
  } catch {
    // Malformed payloads must not prevent the rest of the timeline from rendering.
  }
}

function durationLabel(ms: number) {
  const seconds = Math.ceil(ms / 1000)
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
}

export default function MediaBubble({
  msg,
  bubbleClass,
  onContextMenu
}: {
  msg: MessageItem
  bubbleClass: string
  onContextMenu?: MouseEventHandler
}) {
  const media = readMedia(msg)
  const video = msg.msg_type === MessageType.VIDEO
  const label = video ? t('play_video') : t('play_voice')
  const fileId = media?.fileId
  const size = Number(media?.sizeBytes ?? 0n)
  const [requested, setRequested] = useState(false)
  const [failed, setFailed] = useState(false)
  const [src, setSrc] = useState('')

  useEffect(() => {
    if (!requested || !fileId) return
    let cancelled = false
    let objectUrl = ''
    async function load(id: string) {
      const { url, expiresAt } = await getDownloadURL(id)
      if (cancelled) return
      const bytes = await downloadFileAsBytes(url, undefined, size || undefined, expiresAt)
      if (cancelled) return
      // The protocol carries no MIME type. Let Chromium detect the container.
      objectUrl = URL.createObjectURL(new Blob([bytes]))
      setSrc(objectUrl)
    }
    load(fileId).catch(() => {
      if (!cancelled) {
        setRequested(false)
        setFailed(true)
      }
    })
    return () => {
      cancelled = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [fileId, requested, size])

  const Player = video ? 'video' : 'audio'
  const Icon = failed ? RotateCcw : requested ? Loader2 : Play
  return (
    <div className={bubbleClass} onContextMenu={onContextMenu}>
      {!media?.fileId ? (
        <span role="alert">{t('media_unavailable')}</span>
      ) : src ? (
        <Player
          controls
          autoPlay
          aria-label={label}
          className="max-w-full max-h-96 rounded-lg"
          src={src}
          onError={() => {
            setSrc('')
            setRequested(false)
            setFailed(true)
          }}
        />
      ) : (
        <button
          type="button"
          className="flex items-center gap-2 disabled:opacity-70"
          disabled={requested}
          onClick={() => {
            setFailed(false)
            setRequested(true)
          }}
        >
          <Icon size={16} className={requested ? 'animate-spin' : ''} />
          {failed ? t('failed_to_load_click_to') : requested ? t('loading') : label}
          {media.durationMs > 0 && (
            <span className="tabular-nums">{durationLabel(media.durationMs)}</span>
          )}
        </button>
      )}
      {media && 'transcript' in media && media.transcript && <p>{media.transcript}</p>}
    </div>
  )
}
