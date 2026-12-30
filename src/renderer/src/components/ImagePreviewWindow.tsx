import { useState, useEffect, useRef, useCallback } from 'react'
import { X, ZoomIn, ZoomOut, RotateCw, Download, ChevronLeft, ChevronRight, Maximize2 } from 'lucide-react'
import { getImageFitZoom } from '@/lib/image-layout'
import { t as translate } from '@/lib/i18n'

interface ImageData {
  src: string
  fileId: string
  conversationId: string
  allFileIds?: string[]
  currentIndex?: number
}

const ZOOM_STEP = 0.25
const MIN_ZOOM = 0.1
const MAX_ZOOM = 5

export default function ImagePreviewWindow() {
  const [imageData, setImageData] = useState<ImageData | null>(null)
  const [zoom, setZoom] = useState(1)
  const [rotation, setRotation] = useState(0)
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const [dragging, setDragging] = useState(false)
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 })
  const [naturalSize, setNaturalSize] = useState({ width: 0, height: 0 })
  const [imageReady, setImageReady] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const revealFrameRef = useRef<number | null>(null)

  const resetView = useCallback(() => {
    const container = containerRef.current?.getBoundingClientRect()
    const fitZoom = container
      ? getImageFitZoom(naturalSize.width, naturalSize.height, container.width, container.height)
      : 1
    setZoom(fitZoom)
    setRotation(0)
    setOffset({ x: 0, y: 0 })
  }, [naturalSize])

  const navigatePrev = useCallback(() => {
    if (!imageData?.allFileIds || imageData.currentIndex === undefined) return
    const prev = imageData.currentIndex - 1
    if (prev >= 0) {
      window.imagePreview.open({
        ...imageData,
        fileId: imageData.allFileIds[prev],
        currentIndex: prev,
        src: ''
      })
    }
  }, [imageData])

  const navigateNext = useCallback(() => {
    if (!imageData?.allFileIds || imageData.currentIndex === undefined) return
    const next = imageData.currentIndex + 1
    if (next < imageData.allFileIds.length) {
      window.imagePreview.open({
        ...imageData,
        fileId: imageData.allFileIds[next],
        currentIndex: next,
        src: ''
      })
    }
  }, [imageData])

  useEffect(() => {
    window.imagePreview.onShow((data) => {
      if (revealFrameRef.current !== null) {
        window.cancelAnimationFrame(revealFrameRef.current)
        revealFrameRef.current = null
      }
      setImageData(data)
      setNaturalSize({ width: 0, height: 0 })
      setImageReady(false)
      setZoom(1)
      setRotation(0)
      setOffset({ x: 0, y: 0 })
    })
  }, [])

  useEffect(() => {
    return () => {
      if (revealFrameRef.current !== null) {
        window.cancelAnimationFrame(revealFrameRef.current)
      }
    }
  }, [])

  // Keyboard shortcuts
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      switch (e.key) {
        case 'Escape':
          window.imagePreview.close()
          break
        case '+':
        case '=':
          if (e.ctrlKey || e.metaKey) { e.preventDefault(); setZoom(z => Math.min(z + ZOOM_STEP, MAX_ZOOM)) }
          break
        case '-':
          if (e.ctrlKey || e.metaKey) { e.preventDefault(); setZoom(z => Math.max(z - ZOOM_STEP, MIN_ZOOM)) }
          break
        case '0':
          if (e.ctrlKey || e.metaKey) { e.preventDefault(); resetView() }
          break
        case 'ArrowLeft':
          navigatePrev()
          break
        case 'ArrowRight':
          navigateNext()
          break
        case 'r':
          setRotation(r => (r + 90) % 360)
          break
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [imageData, resetView, navigatePrev, navigateNext])

  // Mouse wheel zoom
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const handler = (e: WheelEvent) => {
      e.preventDefault()
      const delta = e.deltaY > 0 ? -ZOOM_STEP : ZOOM_STEP
      setZoom(z => Math.min(Math.max(z + delta, MIN_ZOOM), MAX_ZOOM))
    }
    el.addEventListener('wheel', handler, { passive: false })
    return () => el.removeEventListener('wheel', handler)
  }, [])

  // Drag to pan
  const onMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return
    setDragging(true)
    setDragStart({ x: e.clientX - offset.x, y: e.clientY - offset.y })
  }
  const onMouseMove = (e: React.MouseEvent) => {
    if (!dragging) return
    setOffset({ x: e.clientX - dragStart.x, y: e.clientY - dragStart.y })
  }
  const onMouseUp = () => setDragging(false)

  const handleSaveAs = async () => {
    if (!imageData?.src) return
    const ext = imageData.src.includes('.png') ? 'png' : imageData.src.includes('.gif') ? 'gif' : 'jpg'
    const result = await window.api.dialog.saveFile({
      defaultPath: `${imageData.fileId}.${ext}`,
      filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'gif', 'webp'] }]
    })
    if (!result.canceled && result.filePath) {
      // If it's a local-media URL, extract the local path and copy
      if (imageData.src.startsWith('local-media:///')) {
        const localPath = decodeURI(imageData.src.replace('local-media:///', ''))
        await window.api.fs.copyFile(localPath, result.filePath)
      }
    }
  }

  const handleFitWindow = () => {
    if (!naturalSize.width || !naturalSize.height || !containerRef.current) return
    const container = containerRef.current.getBoundingClientRect()
    const fitZoom = getImageFitZoom(
      naturalSize.width,
      naturalSize.height,
      container.width,
      container.height,
      1,
      rotation
    )
    setZoom(fitZoom)
    setOffset({ x: 0, y: 0 })
  }

  if (!imageData) {
    return (
      <div className="h-screen bg-black flex items-center justify-center">
        <div className="w-10 h-10 rounded-full border-2 border-white/20 border-t-white/80 animate-spin" />
      </div>
    )
  }

  const hasNav = imageData.allFileIds && imageData.allFileIds.length > 1
  const canPrev = hasNav && (imageData.currentIndex ?? 0) > 0
  const canNext = hasNav && (imageData.currentIndex ?? 0) < (imageData.allFileIds!.length - 1)

  return (
    <div className="h-screen bg-black flex flex-col select-none overflow-hidden">
      {/* Title bar / toolbar */}
      <div className="titlebar-drag flex items-center justify-between h-12 px-3 bg-black/90 shrink-0">
        <div className="titlebar-no-drag flex items-center gap-1">
          <ToolBtn icon={<ZoomOut size={16} />} onClick={() => setZoom(z => Math.max(z - ZOOM_STEP, MIN_ZOOM))} title={translate('zoom_out')} />
          <span className="text-white/60 text-xs w-12 text-center">{Math.round(zoom * 100)}%</span>
          <ToolBtn icon={<ZoomIn size={16} />} onClick={() => setZoom(z => Math.min(z + ZOOM_STEP, MAX_ZOOM))} title={translate('zoom_in')} />
          <ToolBtn icon={<Maximize2 size={16} />} onClick={handleFitWindow} title={translate('fit_to_window')} />
          <ToolBtn icon={<RotateCw size={16} />} onClick={() => setRotation(r => (r + 90) % 360)} title={translate('rotate')} />
          <ToolBtn icon={<Download size={16} />} onClick={handleSaveAs} title={translate('save_as')} />
        </div>
        {hasNav && (
          <span className="text-white/50 text-xs">
            {(imageData.currentIndex ?? 0) + 1} / {imageData.allFileIds!.length}
          </span>
        )}
        <div className="titlebar-no-drag">
          <ToolBtn icon={<X size={18} />} onClick={() => window.imagePreview.close()} title={translate('close')} />
        </div>
      </div>

      {/* Image area */}
      <div
        ref={containerRef}
        className="flex-1 relative overflow-hidden cursor-grab active:cursor-grabbing"
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
        onMouseUp={onMouseUp}
        onMouseLeave={onMouseUp}
        onDoubleClick={resetView}
      >
        {!imageReady && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div className="w-10 h-10 rounded-full border-2 border-white/20 border-t-white/80 animate-spin" />
          </div>
        )}
        <div
          className="absolute inset-0 flex items-center justify-center"
          style={{
            transform: `translate(${offset.x}px, ${offset.y}px)`
          }}
        >
          <img
            src={imageData.src}
            className="max-w-none"
            style={{
              transform: `scale(${zoom}) rotate(${rotation}deg)`,
              visibility: imageReady ? 'visible' : 'hidden',
              transition: imageReady && !dragging ? 'transform 0.15s ease' : 'none'
            }}
            onLoad={(e) => {
              const img = e.currentTarget
              const nextNaturalSize = { width: img.naturalWidth, height: img.naturalHeight }
              setNaturalSize(nextNaturalSize)
              setImageReady(false)
              const container = containerRef.current?.getBoundingClientRect()
              if (container) {
                setZoom(getImageFitZoom(
                  nextNaturalSize.width,
                  nextNaturalSize.height,
                  container.width,
                  container.height
                ))
                setOffset({ x: 0, y: 0 })
              }
              if (revealFrameRef.current !== null) {
                window.cancelAnimationFrame(revealFrameRef.current)
              }
              revealFrameRef.current = window.requestAnimationFrame(() => {
                revealFrameRef.current = window.requestAnimationFrame(() => {
                  revealFrameRef.current = null
                  setImageReady(true)
                })
              })
            }}
            draggable={false}
            alt=""
          />
        </div>

        {/* Navigation arrows */}
        {canPrev && (
          <button
            className="absolute left-3 top-1/2 -translate-y-1/2 p-2 rounded-full bg-black/50 text-white/70 hover:text-white hover:bg-black/70 transition-colors"
            onClick={(e) => { e.stopPropagation(); navigatePrev() }}
          >
            <ChevronLeft size={24} />
          </button>
        )}
        {canNext && (
          <button
            className="absolute right-3 top-1/2 -translate-y-1/2 p-2 rounded-full bg-black/50 text-white/70 hover:text-white hover:bg-black/70 transition-colors"
            onClick={(e) => { e.stopPropagation(); navigateNext() }}
          >
            <ChevronRight size={24} />
          </button>
        )}
      </div>
    </div>
  )
}

function ToolBtn({ icon, onClick, title }: { icon: React.ReactNode; onClick: () => void; title: string }) {
  return (
    <button
      className="p-1.5 rounded-lg text-white/70 hover:text-white hover:bg-white/10 transition-colors"
      onClick={onClick}
      title={title}
    >
      {icon}
    </button>
  )
}
