import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { GlassButton, GlassCard, GlassTabs } from '@/components/liquid-glass'
import { GLASS_CARD_PROPS } from '../lib/glassSurface'
import { RangeSlider } from '@/components/liquid-glass/controls/RangeSlider'
import { cn } from '../lib/cn'
import { muxAnimatedWebp, type WebpFrameInput } from '../lib/animatedWebp'
import { encodeTrimmedOggOpus } from '../lib/oggOpus'
import { CloseIcon, ImageIcon, MicIcon, RefreshIcon } from './Icons'

const STATIC_TYPES = ['image/png', 'image/jpeg', 'image/webp']
const ACCEPT_ATTR =
  'image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm,video/quicktime,video/ogg'
const SIZE = 512
const MAX_BYTES = 500 * 1024

type Framing = {
  fit: 'cover' | 'contain'
  zoom: number // 0.25..4
  panX: number // -1.5..1.5 (in half-canvas units)
  panY: number // -1.5..1.5 (in half-canvas units)
}

const DEFAULT_FRAMING: Framing = { fit: 'cover', zoom: 1, panX: 0, panY: 0 }
const MIN_ZOOM = 0.25
const MAX_ZOOM = 4

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v))
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.decoding = 'async'
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('Could not read the image'))
    image.src = url
  })
}

function encodeWebp(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), 'image/webp', quality))
}

function drawFramed(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  framing: Framing,
) {
  const baseScale =
    framing.fit === 'contain'
      ? Math.min(SIZE / srcW, SIZE / srcH)
      : Math.max(SIZE / srcW, SIZE / srcH)
  const scale = baseScale * framing.zoom
  const drawW = srcW * scale
  const drawH = srcH * scale
  const dx = (SIZE - drawW) / 2 + framing.panX * SIZE * 0.5
  const dy = (SIZE - drawH) / 2 + framing.panY * SIZE * 0.5
  ctx.clearRect(0, 0, SIZE, SIZE)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, dx, dy, drawW, drawH)
}

async function buildStaticSticker(file: File, framing: Framing): Promise<Blob> {
  const sourceUrl = URL.createObjectURL(file)
  try {
    const image = await loadImage(sourceUrl)
    const width = image.naturalWidth || image.width
    const height = image.naturalHeight || image.height
    if (!width || !height) throw new Error('Could not read the image')
    const canvas = document.createElement('canvas')
    canvas.width = SIZE
    canvas.height = SIZE
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Canvas is not available')
    drawFramed(context, image, width, height, framing)
    for (let quality = 0.9; quality >= 0.05; quality -= 0.1) {
      const blob = await encodeWebp(canvas, quality)
      if (!blob || blob.type !== 'image/webp') throw new Error('This browser cannot encode WebP')
      if (blob.size <= MAX_BYTES) return blob
    }
    throw new Error('The sticker is still larger than 500 KB, try a simpler image')
  } finally {
    URL.revokeObjectURL(sourceUrl)
  }
}

async function encodeAnimatedFramesToBudget(
  frames: Array<{ canvas: HTMLCanvasElement; durationMs: number }>,
  onProgress?: (pct: number) => void,
): Promise<Blob> {
  const attempts: Array<{ size: number; frameStep: number; qualities: number[] }> = [
    { size: 512, frameStep: 1, qualities: [0.68, 0.5, 0.36, 0.24, 0.15, 0.08] },
    { size: 384, frameStep: 1, qualities: [0.55, 0.4, 0.28, 0.18, 0.1] },
    { size: 320, frameStep: 1, qualities: [0.5, 0.35, 0.22, 0.12] },
    { size: 256, frameStep: 1, qualities: [0.45, 0.3, 0.18, 0.1] },
    { size: 256, frameStep: 2, qualities: [0.45, 0.28, 0.15, 0.08] },
    { size: 192, frameStep: 2, qualities: [0.4, 0.25, 0.12, 0.06] },
    { size: 192, frameStep: 3, qualities: [0.35, 0.2, 0.1, 0.05] },
  ]
  const scratch = document.createElement('canvas')
  let stepIdx = 0
  const totalSteps = attempts.reduce((sum, a) => sum + a.qualities.length, 0)

  for (const attempt of attempts) {
    scratch.width = attempt.size
    scratch.height = attempt.size
    const sctx = scratch.getContext('2d')
    const sampled =
      attempt.frameStep <= 1
        ? frames
        : frames
            .filter((_, idx) => idx % attempt.frameStep === 0)
            .map((f) => ({ canvas: f.canvas, durationMs: f.durationMs * attempt.frameStep }))
    for (const quality of attempt.qualities) {
      stepIdx += 1
      const encoded: WebpFrameInput[] = []
      let runningBytes = 0
      let overBudget = false
      for (const frame of sampled) {
        let targetCanvas = frame.canvas
        if (attempt.size !== SIZE && sctx) {
          sctx.clearRect(0, 0, attempt.size, attempt.size)
          sctx.imageSmoothingEnabled = true
          sctx.imageSmoothingQuality = 'high'
          sctx.drawImage(frame.canvas, 0, 0, attempt.size, attempt.size)
          targetCanvas = scratch
        }
        const blob = await encodeWebp(targetCanvas, quality)
        if (!blob) throw new Error('Could not encode WebP frame')
        runningBytes += blob.size
        if (runningBytes > MAX_BYTES) {
          overBudget = true
          break
        }
        encoded.push({
          data: new Uint8Array(await blob.arrayBuffer()),
          durationMs: frame.durationMs,
        })
      }
      onProgress?.(70 + Math.round((stepIdx / totalSteps) * 28))
      if (overBudget) continue
      const webp = muxAnimatedWebp(encoded, attempt.size, attempt.size)
      if (webp.size <= MAX_BYTES) {
        onProgress?.(100)
        return webp
      }
    }
  }
  throw new Error('Animated sticker exceeds 500 KB. Try shorter duration or lower FPS.')
}

async function buildGifSticker(
  file: File,
  framing: Framing,
  onProgress?: (pct: number) => void,
): Promise<Blob> {
  const ImageDecoderCtor = (globalThis as unknown as {
    ImageDecoder?: new (init: { data: BufferSource; type: string }) => {
      tracks: { ready: Promise<void>; selectedTrack: { frameCount: number } | null }
      decode: (opts: { frameIndex: number }) => Promise<{
        image: VideoFrame & {
          duration?: number | null
          displayWidth: number
          displayHeight: number
          close: () => void
        }
      }>
      close: () => void
    }
  }).ImageDecoder
  if (!ImageDecoderCtor) {
    throw new Error('Animated GIF decoding is not supported in this browser')
  }
  const buffer = await file.arrayBuffer()
  const decoder = new ImageDecoderCtor({ data: buffer, type: 'image/gif' })
  try {
    await decoder.tracks.ready
    const totalFrames = decoder.tracks.selectedTrack?.frameCount ?? 0
    if (totalFrames <= 1) {
      return await buildStaticSticker(file, framing)
    }

    const maxFrames = 120
    const step = Math.max(1, Math.ceil(totalFrames / maxFrames))
    const sampledIndices: number[] = []
    for (let i = 0; i < totalFrames; i += step) sampledIndices.push(i)

    const rawFrames: Array<{ canvas: HTMLCanvasElement; durationMs: number }> = []
    for (let i = 0; i < sampledIndices.length; i += 1) {
      const { image } = await decoder.decode({ frameIndex: sampledIndices[i] })
      try {
        const frameCanvas = document.createElement('canvas')
        frameCanvas.width = SIZE
        frameCanvas.height = SIZE
        const fctx = frameCanvas.getContext('2d')
        if (fctx) drawFramed(fctx, image, image.displayWidth, image.displayHeight, framing)
        const baseMs = image.duration ? Math.round(image.duration / 1000) : 100
        rawFrames.push({ canvas: frameCanvas, durationMs: Math.max(30, baseMs * step) })
      } finally {
        image.close()
      }
      onProgress?.(Math.round(((i + 1) / sampledIndices.length) * 65))
    }

    return await encodeAnimatedFramesToBudget(rawFrames, onProgress)
  } finally {
    decoder.close()
  }
}

function loadVideoMetadata(url: string): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video')
    video.muted = true
    video.playsInline = true
    video.preload = 'auto'
    video.onloadeddata = () => resolve(video)
    video.onerror = () => reject(new Error('Could not read the video'))
    video.src = url
  })
}

function seekVideo(video: HTMLVideoElement, timeSec: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const onSeeked = () => {
      cleanup()
      resolve()
    }
    const onError = () => {
      cleanup()
      reject(new Error('Could not seek video'))
    }
    const cleanup = () => {
      video.removeEventListener('seeked', onSeeked)
      video.removeEventListener('error', onError)
    }
    video.addEventListener('seeked', onSeeked)
    video.addEventListener('error', onError)
    video.currentTime = Math.max(0, Math.min(timeSec, Math.max(0, video.duration - 0.02)))
  })
}

async function buildVideoSticker(
  file: File,
  startSec: number,
  durationSec: number,
  fps: number,
  framing: Framing,
  onProgress?: (pct: number) => void,
): Promise<Blob> {
  const url = URL.createObjectURL(file)
  try {
    const video = await loadVideoMetadata(url)
    const vw = video.videoWidth || SIZE
    const vh = video.videoHeight || SIZE
    const safeDuration = Math.min(durationSec, Math.max(0.5, video.duration - startSec))
    const desiredFrames = Math.max(2, Math.round(safeDuration * fps))
    const frameCount = Math.min(240, desiredFrames)
    const frameDurationMs = Math.max(20, Math.round((safeDuration * 1000) / frameCount))

    const captured: Array<{ canvas: HTMLCanvasElement; durationMs: number }> = []
    for (let i = 0; i < frameCount; i += 1) {
      const t = startSec + (i / frameCount) * safeDuration
      await seekVideo(video, t)
      const frameCanvas = document.createElement('canvas')
      frameCanvas.width = SIZE
      frameCanvas.height = SIZE
      const ctx = frameCanvas.getContext('2d')
      if (ctx) drawFramed(ctx, video, vw, vh, framing)
      captured.push({ canvas: frameCanvas, durationMs: frameDurationMs })
      onProgress?.(Math.round(((i + 1) / frameCount) * 68))
    }

    return await encodeAnimatedFramesToBudget(captured, onProgress)
  } finally {
    URL.revokeObjectURL(url)
  }
}

export function StickerCreator({
  onSend,
  onClose,
}: {
  onSend: (blob: Blob, stickerAudio?: { blob: Blob; durationSec: number }) => Promise<void>
  onClose: () => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const sourceUrlRef = useRef<string | null>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    origPanX: number
    origPanY: number
  } | null>(null)

  const [sourceFile, setSourceFile] = useState<File | null>(null)
  const [sourceUrl, setSourceUrl] = useState<string | null>(null)
  const [sourceDims, setSourceDims] = useState<{ w: number; h: number } | null>(null)
  const [sourceKind, setSourceKind] = useState<'static' | 'gif' | 'video' | null>(null)
  const [framing, setFraming] = useState<Framing>(DEFAULT_FRAMING)
  const [dragging, setDragging] = useState(false)
  const [dropActive, setDropActive] = useState(false)

  const [videoTotalSec, setVideoTotalSec] = useState(0)
  const [startSec, setStartSec] = useState(0)
  const [durationSec, setDurationSec] = useState(4)
  const [fps, setFps] = useState(15)
  const [includeAudio, setIncludeAudio] = useState(false)
  const [progress, setProgress] = useState(0)

  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [sending, setSending] = useState(false)
  const sendingRef = useRef(false)
  const requestRef = useRef(0)

  function replaceSourceUrl(file: File | null) {
    if (sourceUrlRef.current) URL.revokeObjectURL(sourceUrlRef.current)
    const url = file ? URL.createObjectURL(file) : null
    sourceUrlRef.current = url
    setSourceUrl(url)
  }

  useEffect(() => {
    return () => {
      requestRef.current += 1
      if (sourceUrlRef.current) URL.revokeObjectURL(sourceUrlRef.current)
      sourceUrlRef.current = null
    }
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || sendingRef.current) return
      event.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  async function handleFile(file: File | undefined) {
    if (!file) return
    const isStatic = STATIC_TYPES.includes(file.type)
    const isGif = file.type === 'image/gif'
    const isVideo = file.type.startsWith('video/')
    if (!isStatic && !isGif && !isVideo) {
      setError('Supported: PNG, JPEG, WebP, GIF, MP4 or WebM')
      return
    }

    setError(null)
    setSourceFile(file)
    replaceSourceUrl(file)
    setSourceDims(null)
    setFraming(DEFAULT_FRAMING)
    setIncludeAudio(false)

    if (isVideo) {
      setSourceKind('video')
      const probeUrl = URL.createObjectURL(file)
      try {
        const video = await loadVideoMetadata(probeUrl)
        setSourceDims({
          w: video.videoWidth || SIZE,
          h: video.videoHeight || SIZE,
        })
        const total = Math.max(0.5, video.duration || 4)
        setVideoTotalSec(total)
        setStartSec(0)
        setDurationSec(Number(total.toFixed(1)))
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : 'Could not read the video')
      } finally {
        URL.revokeObjectURL(probeUrl)
      }
      return
    }

    const probeUrl = URL.createObjectURL(file)
    try {
      const img = await loadImage(probeUrl)
      setSourceDims({
        w: img.naturalWidth || img.width || SIZE,
        h: img.naturalHeight || img.height || SIZE,
      })
    } catch {
      setSourceDims({ w: SIZE, h: SIZE })
    } finally {
      URL.revokeObjectURL(probeUrl)
    }

    setSourceKind(isGif ? 'gif' : 'static')
  }

  function updateFraming(patch: Partial<Framing>) {
    setFraming((prev) => ({ ...prev, ...patch }))
  }

  function onStagePointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (!sourceFile || busy || sending) return
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      origPanX: framing.panX,
      origPanY: framing.panY,
    }
    setDragging(true)
  }

  function onStagePointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current
    const box = stageRef.current
    if (!drag || !box) return
    const rect = box.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    const dx = (event.clientX - drag.startX) / (rect.width * 0.5)
    const dy = (event.clientY - drag.startY) / (rect.height * 0.5)
    setFraming((prev) => ({
      ...prev,
      panX: clamp(drag.origPanX + dx, -1.5, 1.5),
      panY: clamp(drag.origPanY + dy, -1.5, 1.5),
    }))
  }

  function onStagePointerUp() {
    if (!dragRef.current) return
    dragRef.current = null
    setDragging(false)
  }

  function onStageWheel(event: React.WheelEvent<HTMLDivElement>) {
    if (!sourceFile || busy || sending) return
    event.preventDefault()
    const delta = event.deltaY < 0 ? 0.1 : -0.1
    const nextZoom = Number(clamp(framing.zoom + delta, MIN_ZOOM, MAX_ZOOM).toFixed(2))
    if (nextZoom !== framing.zoom) updateFraming({ zoom: nextZoom })
  }

  async function send() {
    if (!sourceFile || !sourceKind || sendingRef.current) return
    const request = (requestRef.current += 1)
    sendingRef.current = true
    setSending(true)
    setBusy(true)
    setProgress(0)
    setError(null)
    try {
      const built =
        sourceKind === 'video'
          ? await buildVideoSticker(sourceFile, startSec, durationSec, fps, framing, (pct) => {
              if (request === requestRef.current) setProgress(pct)
            })
          : sourceKind === 'gif'
            ? await buildGifSticker(sourceFile, framing, (pct) => {
                if (request === requestRef.current) setProgress(pct)
              })
            : await buildStaticSticker(sourceFile, framing)
      if (request !== requestRef.current) return
      let stickerAudio: { blob: Blob; durationSec: number } | undefined
      if (includeAudio && sourceKind === 'video') {
        const encoded = await encodeTrimmedOggOpus(sourceFile, startSec, durationSec)
        if (!encoded) {
          throw new Error('This video has no audio track (or WebCodecs Opus is unavailable)')
        }
        stickerAudio = encoded
      }
      await onSend(built, stickerAudio)
      onClose()
    } catch (caught) {
      console.warn('[wui] created sticker send failed', caught)
      setError(caught instanceof Error ? caught.message : 'Could not send the sticker')
    } finally {
      sendingRef.current = false
      setSending(false)
      setBusy(false)
    }
  }

  const liveMediaStyle: React.CSSProperties = (() => {
    const w = sourceDims?.w || SIZE
    const h = sourceDims?.h || SIZE
    const baseScale = framing.fit === 'contain' ? Math.min(1 / w, 1 / h) : Math.max(1 / w, 1 / h)
    const widthPct = w * baseScale * framing.zoom * 100
    const heightPct = h * baseScale * framing.zoom * 100
    return {
      position: 'absolute',
      left: `${50 + framing.panX * 50}%`,
      top: `${50 + framing.panY * 50}%`,
      width: `${widthPct}%`,
      height: `${heightPct}%`,
      maxWidth: 'none',
      maxHeight: 'none',
      transform: 'translate(-50%, -50%)',
    }
  })()

  const isDefaultFraming =
    framing.fit === 'cover' && framing.zoom === 1 && framing.panX === 0 && framing.panY === 0

  return createPortal(
    <div
      className="fixed inset-0 z-[2147483200] grid place-items-center bg-black/55 p-4 backdrop-blur-md"
      onMouseDown={() => {
        if (!sendingRef.current) onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Create sticker"
        onMouseDown={(event) => event.stopPropagation()}
        onDragOver={(e) => {
          e.preventDefault()
          setDropActive(true)
        }}
        onDragLeave={() => setDropActive(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDropActive(false)
          const file = e.dataTransfer.files?.[0]
          if (file) void handleFile(file)
        }}
        className="w-[396px] max-w-full"
      >
        <GlassCard {...GLASS_CARD_PROPS} className="wui-modal-in w-full overflow-visible! rounded-[28px] ring-1 ring-black/10 dark:ring-white/15">
          <div className="relative z-10 text-ink">
        {/* Header */}
        <div className="flex items-center justify-between px-4 pt-3.5 pb-2.5">
          <div className="flex items-center gap-2">
            <h2 className="text-[15px] font-semibold tracking-[-0.01em]">
              {sourceKind === 'video' || sourceKind === 'gif'
                ? 'Animated sticker'
                : 'Create sticker'}
            </h2>
            {sourceKind ? (
              <span className="rounded-full bg-fill px-2 py-0.5 text-[10.5px] font-medium text-ink-2">
                {sourceKind === 'video' ? 'Video' : sourceKind === 'gif' ? 'GIF' : 'Static'}
              </span>
            ) : null}
          </div>
          <button
            type="button"
            aria-label="Close"
            disabled={sending}
            onClick={onClose}
            className="grid size-8 place-items-center rounded-full text-ink-2 transition-colors hover:bg-fill hover:text-ink disabled:opacity-40"
          >
            <CloseIcon size={14} />
          </button>
        </div>

        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT_ATTR}
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            void handleFile(file)
          }}
        />

        {/* Square stage */}
        <div className="px-4">
          <div
            ref={stageRef}
            onPointerDown={onStagePointerDown}
            onPointerMove={onStagePointerMove}
            onPointerUp={onStagePointerUp}
            onPointerCancel={onStagePointerUp}
            onWheel={onStageWheel}
            className={cn(
              'relative grid aspect-square w-full touch-none place-items-center overflow-hidden rounded-2xl border transition-colors select-none',
              dropActive ? 'border-accent ring-2 ring-accent/40' : 'border-line',
              sourceFile && (dragging ? 'cursor-grabbing' : 'cursor-grab'),
            )}
            style={{
              backgroundColor: '#14171f',
              backgroundImage:
                'conic-gradient(rgba(255,255,255,0.08) 25%, transparent 0 50%, rgba(255,255,255,0.08) 0 75%, transparent 0)',
              backgroundSize: '20px 20px',
            }}
          >
            {sourceUrl && sourceDims ? (
              sourceKind === 'video' ? (
                <video
                  src={sourceUrl}
                  autoPlay
                  loop
                  muted
                  playsInline
                  draggable={false}
                  style={liveMediaStyle}
                  className="pointer-events-none"
                />
              ) : (
                <img
                  src={sourceUrl}
                  alt="Sticker preview"
                  draggable={false}
                  style={liveMediaStyle}
                  className="pointer-events-none"
                />
              )
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => inputRef.current?.click()}
                className="flex flex-col items-center gap-2 rounded-2xl px-6 py-5 text-center transition-colors hover:bg-white/[0.05]"
              >
                <span className="grid size-12 place-items-center rounded-2xl bg-accent/15 text-accent">
                  <ImageIcon size={24} />
                </span>
                <span className="text-[13.5px] font-semibold text-white">
                  Choose or drop a file
                </span>
                <span className="text-[11.5px] text-white/55">
                  PNG, JPEG, WebP, GIF, MP4 or WebM
                </span>
              </button>
            )}

            {busy ? (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/65 backdrop-blur-xs">
                <div className="size-6 animate-spin rounded-full border-2 border-white/25 border-t-accent" />
                <span className="text-[12.5px] font-semibold text-white tabular-nums">
                  {sourceKind === 'static' ? 'Preparing sticker…' : `Encoding… ${progress}%`}
                </span>
              </div>
            ) : null}
          </div>
        </div>

        {/* Controls */}
        {sourceFile ? (
          <div className="mt-3 space-y-2.5 px-4 text-[12px]">
            {/* Framing row: Fill / Fit + Reset */}
            <div className="flex items-center justify-between gap-2">
              <GlassTabs
                size="sm"
                aria-label="Sticker framing mode"
                value={framing.fit}
                onValueChange={(value) => updateFraming({ fit: value as 'cover' | 'contain' })}
                options={[
                  { value: 'cover', label: 'Fill' },
                  { value: 'contain', label: 'Fit' },
                ]}
              />
              <GlassButton
                size="sm"
                pull={false}
                icon={<RefreshIcon size={13} />}
                aria-label="Reset framing"
                title="Reset framing"
                disabled={busy || sending || isDefaultFraming}
                onClick={() => setFraming(DEFAULT_FRAMING)}
                className="w-8 !px-0"
              />
            </div>

            <RangeSlider
              size="sm"
              label={`Zoom (${Math.round(framing.zoom * 100)}%)`}
              showValue={false}
              min={25}
              max={400}
              step={5}
              value={Math.round(framing.zoom * 100)}
              onChange={(pct) => updateFraming({ zoom: pct / 100 })}
            />

            {/* Video-only controls */}
            {sourceKind === 'video' ? (
              <div className="space-y-2.5 border-t border-line/70 pt-2.5">
                <div className="grid grid-cols-2 gap-3">
                  <RangeSlider
                    size="sm"
                    label={`Start (${startSec.toFixed(1)}s)`}
                    showValue={false}
                    min={0}
                    max={Math.max(0.5, Number((videoTotalSec - 0.5).toFixed(1)))}
                    step={0.5}
                    value={startSec}
                    onChange={(nextStart) => {
                      setStartSec(nextStart)
                      const maxRem = Math.max(0.5, Number((videoTotalSec - nextStart).toFixed(1)))
                      if (durationSec > maxRem) setDurationSec(maxRem)
                    }}
                  />
                  <div>
                    <RangeSlider
                      size="sm"
                      label={`Duration (${durationSec.toFixed(1)}s)`}
                      showValue={false}
                      min={0.5}
                      max={Math.max(0.5, Number((videoTotalSec - startSec).toFixed(1)))}
                      step={0.5}
                      value={durationSec}
                      onChange={(nextDur) => setDurationSec(nextDur)}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <GlassTabs
                    size="sm"
                    aria-label="Frames per second"
                    value={String(fps)}
                    onValueChange={(val) => setFps(Number(val))}
                    options={[
                      { value: '10', label: '10' },
                      { value: '15', label: '15' },
                      { value: '20', label: '20' },
                      { value: '24', label: '24' },
                    ]}
                  />

                  <div className="flex items-center gap-1.5">
                    <GlassButton
                      size="sm"
                      pull={false}
                      disabled={busy || sending}
                      title="Use full video duration"
                      onClick={() => {
                        setStartSec(0)
                        setDurationSec(Number(videoTotalSec.toFixed(1)))
                      }}
                    >
                      Full
                    </GlassButton>
                    <GlassButton
                      size="sm"
                      pull={false}
                      material={includeAudio ? 'tinted' : 'clear'}
                      icon={<MicIcon size={13} />}
                      disabled={busy || sending}
                      aria-pressed={includeAudio}
                      title="Embed trimmed audio directly inside the sticker (max 10s)"
                      onClick={() => setIncludeAudio((v) => !v)}
                      className={includeAudio ? 'bg-solid text-white' : undefined}
                    >
                      Sound
                    </GlassButton>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        {error ? (
          <p className="mt-2 px-4 text-[12px] text-red-500">{error}</p>
        ) : null}

        {/* Footer */}
        <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-line/70 px-4 py-3">
          <GlassButton
            size="sm"
            pull={false}
            disabled={busy || sending}
            onClick={() => inputRef.current?.click()}
          >
            {sourceFile ? 'Change' : 'Browse…'}
          </GlassButton>
          <div className="flex items-center gap-2">
            <GlassButton
              size="sm"
              pull={false}
              disabled={sending}
              onClick={onClose}
            >
              Cancel
            </GlassButton>
            <GlassButton
              size="sm"
              material="tinted"
              disabled={!sourceFile || busy || sending}
              onClick={() => void send()}
              className="bg-solid text-white"
            >
              {sending ? 'Sending…' : includeAudio ? 'Send with sound' : 'Send'}
            </GlassButton>
          </div>
        </div>
          </div>
        </GlassCard>
      </div>
    </div>,
    document.body,
  )
}
