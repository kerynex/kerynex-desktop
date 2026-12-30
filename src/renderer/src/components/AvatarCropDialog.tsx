import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ImageIcon, Loader2, RotateCcw, X, ZoomIn, ZoomOut } from 'lucide-react'
import { t as translate } from '@/lib/i18n'

interface AvatarCropDialogProps {
  file: File
  title?: string
  onCancel: () => void
  onConfirm: (file: File) => Promise<void> | void
}

interface Point {
  x: number
  y: number
}

interface ImageSize {
  width: number
  height: number
}

const STAGE_SIZE = 320
const CROP_SIZE = 232
const OUTPUT_SIZE = 512
const MAX_SCALE_FACTOR = 4

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function getMinScale(size: ImageSize | null): number {
  if (!size) return 1
  return Math.max(CROP_SIZE / size.width, CROP_SIZE / size.height)
}

function clampOffset(offset: Point, size: ImageSize | null, scale: number): Point {
  if (!size) return offset
  const displayWidth = size.width * scale
  const displayHeight = size.height * scale
  const maxX = Math.max(0, (displayWidth - CROP_SIZE) / 2)
  const maxY = Math.max(0, (displayHeight - CROP_SIZE) / 2)
  return {
    x: clamp(offset.x, -maxX, maxX),
    y: clamp(offset.y, -maxY, maxY)
  }
}

function getOutputName(file: File): string {
  const dot = file.name.lastIndexOf('.')
  const baseName = dot > 0 ? file.name.slice(0, dot) : file.name || 'avatar'
  return `${baseName}-avatar.png`
}

async function cropAvatar(
  image: HTMLImageElement,
  file: File,
  size: ImageSize,
  scale: number,
  offset: Point
): Promise<File> {
  const canvas = document.createElement('canvas')
  canvas.width = OUTPUT_SIZE
  canvas.height = OUTPUT_SIZE
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas is not supported')

  const displayWidth = size.width * scale
  const displayHeight = size.height * scale
  const imageLeft = STAGE_SIZE / 2 + offset.x - displayWidth / 2
  const imageTop = STAGE_SIZE / 2 + offset.y - displayHeight / 2
  const cropLeft = (STAGE_SIZE - CROP_SIZE) / 2
  const cropTop = (STAGE_SIZE - CROP_SIZE) / 2
  const sourceX = (cropLeft - imageLeft) / scale
  const sourceY = (cropTop - imageTop) / scale
  const sourceSize = CROP_SIZE / scale

  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image, sourceX, sourceY, sourceSize, sourceSize, 0, 0, OUTPUT_SIZE, OUTPUT_SIZE)

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('Failed to crop avatar')
  return new File([blob], getOutputName(file), { type: 'image/png', lastModified: Date.now() })
}

export default function AvatarCropDialog({
  file,
  title = translate('adjust_avatar'),
  onCancel,
  onConfirm
}: AvatarCropDialogProps) {
  const imageRef = useRef<HTMLImageElement>(null)
  const dragStartRef = useRef<{ pointerId: number; start: Point; offset: Point } | null>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const [imageSrc, setImageSrc] = useState<string | null>(null)
  const [imageSize, setImageSize] = useState<ImageSize | null>(null)
  const [scale, setScale] = useState(1)
  const [offset, setOffset] = useState<Point>({ x: 0, y: 0 })
  const [saving, setSaving] = useState(false)
  const [loadError, setLoadError] = useState(false)

  const minScale = getMinScale(imageSize)
  const maxScale = minScale * MAX_SCALE_FACTOR

  const resetCrop = useCallback(() => {
    setScale(minScale)
    setOffset({ x: 0, y: 0 })
  }, [minScale])

  const updateScale = useCallback(
    (nextScale: number) => {
      setScale((current) => {
        const clamped = clamp(nextScale, minScale, maxScale)
        setOffset((currentOffset) => clampOffset(currentOffset, imageSize, clamped))
        return clamped || current
      })
    },
    [imageSize, maxScale, minScale]
  )

  useEffect(() => {
    let active = true
    const reader = new FileReader()
    reader.onload = () => {
      if (!active) return
      setImageSrc(typeof reader.result === 'string' ? reader.result : null)
      setLoadError(false)
    }
    reader.onerror = () => {
      if (!active) return
      setImageSrc(null)
      setImageSize(null)
      setLoadError(true)
    }
    reader.readAsDataURL(file)
    return () => {
      active = false
      if (reader.readyState === FileReader.LOADING) reader.abort()
    }
  }, [file])

  useEffect(() => {
    previousFocusRef.current = document.activeElement as HTMLElement
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) onCancel()
    }
    window.addEventListener('keydown', handler)
    return () => {
      window.removeEventListener('keydown', handler)
      previousFocusRef.current?.focus()
    }
  }, [onCancel, saving])

  useEffect(() => {
    if (!imageSize) return
    setScale(minScale)
    setOffset({ x: 0, y: 0 })
  }, [imageSize, minScale])

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!imageSize || saving) return
    event.currentTarget.setPointerCapture(event.pointerId)
    dragStartRef.current = {
      pointerId: event.pointerId,
      start: { x: event.clientX, y: event.clientY },
      offset
    }
  }

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const dragStart = dragStartRef.current
    if (!dragStart || dragStart.pointerId !== event.pointerId) return
    const nextOffset = {
      x: dragStart.offset.x + event.clientX - dragStart.start.x,
      y: dragStart.offset.y + event.clientY - dragStart.start.y
    }
    setOffset(clampOffset(nextOffset, imageSize, scale))
  }

  const handlePointerEnd = (event: React.PointerEvent<HTMLDivElement>) => {
    if (dragStartRef.current?.pointerId === event.pointerId) {
      dragStartRef.current = null
    }
  }

  const handleConfirm = async () => {
    if (!imageRef.current || !imageSize || saving) return
    setSaving(true)
    try {
      const cropped = await cropAvatar(imageRef.current, file, imageSize, scale, offset)
      await onConfirm(cropped)
    } finally {
      setSaving(false)
    }
  }

  const displayWidth = imageSize ? imageSize.width * scale : 0
  const displayHeight = imageSize ? imageSize.height * scale : 0
  const scalePercent = imageSize
    ? Math.round(((scale - minScale) / (maxScale - minScale)) * 100)
    : 0

  return createPortal(
    <div
      className="fixed inset-0 z-critical-modal flex items-center justify-center bg-black/55"
      onMouseDown={(event) => {
        if (event.currentTarget === event.target && !saving) onCancel()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="w-[420px] rounded-2xl border border-[var(--popover-border)] bg-[var(--popover)] shadow-popover outline-none"
      >
        <div className="flex h-12 items-center justify-between border-b border-[var(--border)] px-4">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <ImageIcon size={16} className="text-[var(--primary)]" />
            {title}
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={saving}
            className="rounded-lg p-1.5 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--muted)] hover:text-[var(--foreground)] disabled:opacity-50"
            title={translate('close')}
          >
            <X size={16} />
          </button>
        </div>

        <div className="px-5 py-4">
          <div
            className="relative mx-auto overflow-hidden rounded-xl bg-black"
            style={{ width: STAGE_SIZE, height: STAGE_SIZE, touchAction: 'none' }}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerEnd}
            onPointerCancel={handlePointerEnd}
            onWheel={(event) => {
              event.preventDefault()
              updateScale(scale + (event.deltaY > 0 ? -0.04 : 0.04) * minScale)
            }}
          >
            {imageSrc && (
              <img
                ref={imageRef}
                src={imageSrc}
                alt=""
                draggable={false}
                onLoad={(event) => {
                  setLoadError(false)
                  setImageSize({
                    width: event.currentTarget.naturalWidth,
                    height: event.currentTarget.naturalHeight
                  })
                }}
                onError={() => {
                  setLoadError(true)
                  setImageSize(null)
                }}
                className="absolute left-1/2 top-1/2 z-0 max-w-none select-none"
                style={{
                  width: displayWidth,
                  height: displayHeight,
                  transform: `translate(calc(-50% + ${offset.x}px), calc(-50% + ${offset.y}px))`,
                  cursor: saving ? 'default' : 'grab'
                }}
              />
            )}
            <div
              className="pointer-events-none absolute left-1/2 top-1/2 z-10 rounded-2xl border-2 border-white shadow-[0_0_0_999px_rgba(0,0,0,0.45)]"
              style={{
                width: CROP_SIZE,
                height: CROP_SIZE,
                transform: 'translate(-50%, -50%)'
              }}
            />
            {loadError && (
              <div className="absolute inset-0 z-20 flex items-center justify-center px-6 text-center text-sm text-white/80">
          {translate('image_failed_to_load_choose')}
              </div>
            )}
          </div>

          <div className="mt-4 flex items-center gap-3">
            <ZoomOut size={15} className="text-[var(--muted-foreground)]" />
            <input
              type="range"
              min={minScale}
              max={maxScale}
              step={(maxScale - minScale) / 100}
              value={scale}
              disabled={!imageSize || saving}
              onChange={(event) => updateScale(Number(event.target.value))}
              className="min-w-0 flex-1 accent-[var(--primary)]"
              aria-label={translate('avatar_zoom')}
            />
            <ZoomIn size={15} className="text-[var(--muted-foreground)]" />
            <button
              type="button"
              onClick={resetCrop}
              disabled={!imageSize || saving}
              className="rounded-lg p-1.5 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--muted)] hover:text-[var(--foreground)] disabled:opacity-50"
              title={translate('reset')}
            >
              <RotateCcw size={15} />
            </button>
          </div>
          <div className="mt-1 text-right text-[11px] text-[var(--muted-foreground)]">
            {scalePercent}%
          </div>
        </div>

        <div className="flex justify-end gap-2.5 border-t border-[var(--border)] px-5 py-3">
          <button
            type="button"
            onClick={onCancel}
            disabled={saving}
            className="rounded-lg border border-[var(--border)] bg-[var(--background)] px-4 py-1.5 text-[13px] text-[var(--foreground)] transition-colors hover:bg-[var(--muted)] disabled:opacity-50"
          >
          {translate('cancel')}
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={!imageSize || saving}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] px-4 py-1.5 text-[13px] text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:opacity-60"
          >
            {saving && <Loader2 size={13} className="animate-spin" />}
            {saving ? translate('processing') : translate('confirm')}
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}
