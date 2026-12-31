import { useState, useEffect, type MouseEventHandler } from 'react'
import { FileIcon, Download, FolderOpen, FolderDown, RotateCcw, Loader2 } from 'lucide-react'
import { fromBinary } from '@bufbuild/protobuf'
import { MessageBodySchema } from '@gen/shared/v1/message_pb'
import { t as translate } from '@/lib/i18n'
import { emojiText } from '@/lib/emoji'
import {
  getDownloadURL,
  downloadFileAsBytes,
  getFileExtension,
  saveFileToLocal
} from '@/lib/network/media-client'
import type { MessageItem } from '@/lib/stores/message-store'
import { toMessageBytes } from '@/lib/message-bytes'

// Electron may forward a Node error as a message without the original code.
function attachmentFailure(error: unknown, saving: boolean) {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : ''
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  if (
    /\b(ENOSPC|EDQUOT|SQLITE_FULL)\b|no space left on device|database or disk is full/i.test(
      String(code) + ' ' + message
    )
  ) {
    return 'attachment_disk_full'
  }
  return saving ? 'attachment_save_failed' : 'attachment_download_failed'
}

interface FileBubbleProps {
  msg: MessageItem
  isSelf: boolean
  onContextMenu?: MouseEventHandler
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`
}

export default function FileBubble({ msg, isSelf, onContextMenu }: FileBubbleProps) {
  const [localPath, setLocalPath] = useState<string | null>(null)
  const [downloading, setDownloading] = useState(false)
  const [error, setError] = useState<ReturnType<typeof attachmentFailure> | null>(null)
  const [exporting, setExporting] = useState(false)
  const [downloadPercent, setDownloadPercent] = useState(0)
  const [downloadPhase, setDownloadPhase] = useState<
    'idle' | 'connecting' | 'downloading' | 'saving'
  >('idle')

  let fileId = ''
  let filename = msg.content || 'unknown'
  let sizeBytes = 0
  let mimeType = ''
  try {
    const bodyBytes = toMessageBytes(msg.body)
    const body = fromBinary(MessageBodySchema, bodyBytes)
    if (body.content.case === 'file') {
      const fc = body.content.value
      fileId = fc.fileId
      filename = fc.filename || filename
      sizeBytes = Number(fc.sizeBytes)
      mimeType = fc.mimeType
    }
  } catch {
    /* use defaults from msg.content */
  }

  useEffect(() => {
    setLocalPath(null)
    setError(null)
    if (!fileId) return
    let cancelled = false
    ;(async () => {
      try {
        const mediaFiles = (await window.api.db.mediaFiles.getByMessage(
          msg.conversation_id,
          msg.message_id
        )) as { local_path: string | null; file_id: string }[]
        const cached = mediaFiles.find((f) => f.file_id === fileId)
        if (cached?.local_path) {
          const exists = await window.api.fs.fileExists(cached.local_path)
          if (exists && !cancelled) setLocalPath(cached.local_path)
        }
      } catch {
        /* ignore */
      }
    })()
    return () => {
      cancelled = true
    }
  }, [msg.message_id, msg.conversation_id, fileId])

  const downloadFile = async () => {
    if (!fileId || downloading) return
    setDownloading(true)
    setError(null)
    let saving = false
    setDownloadPhase('connecting')
    setDownloadPercent(0)
    try {
      const { url, expiresAt } = await getDownloadURL(fileId)
      setDownloadPhase('downloading')
      const bytes = await downloadFileAsBytes(
        url,
        (percent) => {
          setDownloadPercent(percent)
        },
        sizeBytes,
        expiresAt
      )
      saving = true
      setDownloadPhase('saving')
      const ext = getFileExtension(filename)
      const path = await saveFileToLocal(fileId, ext, msg.conversation_id, bytes)
      await window.api.db.mediaFiles.upsert({
        file_id: fileId,
        conversation_id: msg.conversation_id,
        message_id: msg.message_id,
        file_name: filename,
        file_size: bytes.byteLength,
        mime_type: mimeType,
        url: null,
        local_path: path,
        width: null,
        height: null,
        duration: null,
        thumbnail_url: null,
        thumbnail_path: null,
        created_at: Date.now()
      })
      setLocalPath(path)
      return path
    } catch (err) {
      setError(attachmentFailure(err, saving))
    } finally {
      setDownloading(false)
      setDownloadPhase('idle')
      setDownloadPercent(0)
    }
  }

  const saveAs = async () => {
    if (!localPath || exporting) return
    setExporting(true)
    try {
      const result = await window.api.dialog.saveFile({
        defaultPath: filename,
        filters: [{ name: 'All Files', extensions: ['*'] }]
      })
      if (result.canceled || !result.filePath) return
      await window.api.fs.copyFile(localPath, result.filePath)
      setError(null)
    } catch (err) {
      setError(attachmentFailure(err, true))
    } finally {
      setExporting(false)
    }
  }

  const showInFolder = async () => {
    if (!localPath) return
    await window.api.shell.showItemInFolder(localPath)
  }

  const bubbleClass = `max-w-[65%] px-3.5 py-2.5 text-sm leading-relaxed rounded-2xl break-words select-text ${
    isSelf ? 'bg-[var(--bubble-self)] rounded-tr-sm' : 'bg-[var(--bubble-other)] rounded-tl-sm'
  }`

  const renderActions = () => {
    if (downloading || exporting) {
      return <Loader2 size={18} className="animate-spin text-[var(--muted-foreground)]" />
    }
    if (error && !localPath) {
      return (
        <button
          onClick={downloadFile}
          className="p-1.5 rounded-lg hover:bg-[var(--muted)] transition-colors"
          title={translate('retry_download')}
        >
          <RotateCcw size={16} className="text-red-500" />
        </button>
      )
    }
    if (localPath) {
      if (isSelf) {
        return (
          <button
            onClick={showInFolder}
            className="p-1.5 rounded-lg hover:bg-[var(--muted)] transition-colors"
            title={translate('show_in_folder')}
          >
            <FolderOpen size={16} className="text-[var(--muted-foreground)]" />
          </button>
        )
      }
      return (
        <>
          <button
            onClick={showInFolder}
            className="p-1.5 rounded-lg hover:bg-[var(--muted)] transition-colors"
            title={translate('show_in_folder')}
          >
            <FolderOpen size={16} className="text-[var(--muted-foreground)]" />
          </button>
          <button
            onClick={saveAs}
            className="p-1.5 rounded-lg hover:bg-[var(--muted)] transition-colors"
            title={translate('save_as')}
          >
            <FolderDown size={16} className="text-[var(--muted-foreground)]" />
          </button>
        </>
      )
    }
    return (
      <button
        onClick={downloadFile}
        className="p-1.5 rounded-lg hover:bg-[var(--muted)] transition-colors"
        title={translate('download')}
      >
        <Download size={16} className="text-[var(--muted-foreground)]" />
      </button>
    )
  }

  const renderStatus = () => {
    if (error && !downloading && !exporting) {
      return (
        <div role="alert" className="mt-1 text-xs">
          {translate(error)}
        </div>
      )
    }
    if (downloading) {
      const label =
        downloadPhase === 'connecting'
          ? translate('connecting')
          : downloadPhase === 'saving'
            ? translate('saving_2')
            : `${downloadPercent}%`
      return (
        <div className="flex items-center gap-2 mt-1">
          <div className="flex-1 h-1 rounded-full bg-[var(--muted)] overflow-hidden">
            <div
              className="h-full rounded-full bg-[var(--primary)] transition-all duration-200"
              style={{
                width: `${downloadPhase === 'connecting' ? 5 : downloadPhase === 'saving' ? 98 : downloadPercent}%`
              }}
            />
          </div>
          <span className="text-[11px] text-[var(--muted-foreground)] tabular-nums shrink-0">
            {label}
          </span>
        </div>
      )
    }
    return null
  }

  return (
    <div className={`${bubbleClass} min-w-[240px]`} onContextMenu={onContextMenu}>
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-lg bg-[var(--muted)] flex items-center justify-center shrink-0">
          <FileIcon size={20} className="text-[var(--muted-foreground)]" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="text-sm font-medium truncate" title={filename}>
            {emojiText(filename)}
          </div>
          <div className="text-xs text-[var(--muted-foreground)] mt-0.5">
            {sizeBytes > 0 ? formatFileSize(sizeBytes) : ''}
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">{renderActions()}</div>
      </div>
      {renderStatus()}
    </div>
  )
}
