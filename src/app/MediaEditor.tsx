import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  GlassButton,
  GlassButtonGroup,
  GlassButtonGroupItem,
  GlassButtonGroupSeparator,
  GlassCounter,
  GlassTabs,
} from '@/components/liquid-glass'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { RangeSlider } from '@/components/liquid-glass/controls/RangeSlider'
import { cn } from '../lib/cn'
import {
  CensorIcon,
  CloseIcon,
  CropIcon,
  FileTextIcon,
  FlipHorizontalIcon,
  MicIcon,
  PencilIcon,
  PlusIcon,
  RedoIcon,
  RefreshIcon,
  RotateCcwIcon,
  RotateCwIcon,
  SendIcon,
  ShapesIcon,
  TrashIcon,
  TypeIcon,
  UndoIcon,
  ViewOnceIcon,
} from './Icons'

export type EditablePendingFile = {
  id: string
  file: File
  url: string
  kind: 'image' | 'video' | 'audio' | 'document'
  asDocument?: boolean
  viewOnce?: boolean
  caption: string
}

type Tool = 'none' | 'crop' | 'censor' | 'draw' | 'shape' | 'text'
type CensorMode = 'pixelate' | 'blur' | 'blackout'
type CensorShape = 'rect' | 'brush'
type ShapeKind = 'arrow' | 'rect' | 'ellipse'
type AspectPreset = 'free' | '1:1' | '4:3' | '16:9' | '9:16'

type Point = { x: number; y: number }
type Rect = { x: number; y: number; w: number; h: number }

type DrawOp =
  | {
      kind: 'draw'
      points: Point[]
      color: string
      size: number // fraction of min(w, h)
    }
  | {
      kind: 'censor-rect'
      rect: Rect
      mode: CensorMode
      strength: number // 1..100
    }
  | {
      kind: 'censor-brush'
      points: Point[]
      mode: CensorMode
      size: number // fraction of min(w, h)
      strength: number
    }
  | {
      kind: 'shape'
      shape: ShapeKind
      from: Point
      to: Point
      color: string
      size: number
    }
  | {
      kind: 'text'
      id: string
      x: number
      y: number
      text: string
      color: string
      background: boolean
      fontSize: number // fraction of min(w, h)
    }

type ImageEditState = {
  rotation: 0 | 90 | 180 | 270
  flipH: boolean
  crop: Rect
  scalePercent: number // 10..100
  ops: DrawOp[]
}

const DEFAULT_CROP: Rect = { x: 0, y: 0, w: 1, h: 1 }

function initialEditState(): ImageEditState {
  return {
    rotation: 0,
    flipH: false,
    crop: { ...DEFAULT_CROP },
    scalePercent: 100,
    ops: [],
  }
}

function isEdited(state: ImageEditState): boolean {
  return (
    state.rotation !== 0 ||
    state.flipH ||
    state.scalePercent !== 100 ||
    state.ops.length > 0 ||
    state.crop.x > 0.001 ||
    state.crop.y > 0.001 ||
    state.crop.w < 0.999 ||
    state.crop.h < 0.999
  )
}

const COLORS = [
  '#ffffff',
  '#111827',
  '#ef4444',
  '#f97316',
  '#facc15',
  '#22c55e',
  '#06b6d4',
  '#3b82f6',
  '#a855f7',
  '#ec4899',
]

const ASPECT_PRESETS: Array<{ id: AspectPreset; label: string; ratio: number | null }> = [
  { id: 'free', label: 'Free', ratio: null },
  { id: '1:1', label: '1:1', ratio: 1 },
  { id: '4:3', label: '4:3', ratio: 4 / 3 },
  { id: '16:9', label: '16:9', ratio: 16 / 9 },
  { id: '9:16', label: '9:16', ratio: 9 / 16 },
]

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function loadHtmlImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.decoding = 'async'
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Could not load image'))
    img.src = url
  })
}

function orientedDimensions(
  img: HTMLImageElement,
  rotation: 0 | 90 | 180 | 270,
): { width: number; height: number } {
  const nw = img.naturalWidth || img.width || 1
  const nh = img.naturalHeight || img.height || 1
  return rotation === 90 || rotation === 270 ? { width: nh, height: nw } : { width: nw, height: nh }
}

// Render the oriented image + all ops onto a full-size (or scaled) canvas,
// before final crop & resize.
function renderOrientedCanvas(
  img: HTMLImageElement,
  state: ImageEditState,
  targetW: number,
  targetH: number,
  previewOp?: DrawOp | null,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(targetW))
  canvas.height = Math.max(1, Math.round(targetH))
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas

  const w = canvas.width
  const h = canvas.height
  const minDim = Math.min(w, h)

  // Draw oriented base image.
  ctx.save()
  ctx.translate(w / 2, h / 2)
  if (state.flipH) ctx.scale(-1, 1)
  if (state.rotation !== 0) ctx.rotate((state.rotation * Math.PI) / 180)
  const drawW = state.rotation === 90 || state.rotation === 270 ? h : w
  const drawH = state.rotation === 90 || state.rotation === 270 ? w : h
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH)
  ctx.restore()

  const allOps = previewOp ? [...state.ops, previewOp] : state.ops

  // Keep a clean snapshot of the current canvas for censor ops.
  for (const op of allOps) {
    if (op.kind === 'censor-rect') {
      const rx = Math.round(clamp(Math.min(op.rect.x, op.rect.x + op.rect.w), 0, 1) * w)
      const ry = Math.round(clamp(Math.min(op.rect.y, op.rect.y + op.rect.h), 0, 1) * h)
      const rw = Math.round(clamp(Math.abs(op.rect.w), 0, 1) * w)
      const rh = Math.round(clamp(Math.abs(op.rect.h), 0, 1) * h)
      if (rw < 2 || rh < 2) continue

      if (op.mode === 'blackout') {
        ctx.save()
        ctx.fillStyle = '#09090b'
        ctx.fillRect(rx, ry, rw, rh)
        ctx.restore()
      } else if (op.mode === 'pixelate') {
        const block = Math.max(4, Math.round((minDim * (0.01 + (op.strength / 100) * 0.045))))
        const sw = Math.max(1, Math.round(rw / block))
        const sh = Math.max(1, Math.round(rh / block))
        const tmp = document.createElement('canvas')
        tmp.width = sw
        tmp.height = sh
        const tctx = tmp.getContext('2d')
        if (tctx) {
          tctx.imageSmoothingEnabled = true
          tctx.drawImage(canvas, rx, ry, rw, rh, 0, 0, sw, sh)
          ctx.save()
          ctx.imageSmoothingEnabled = false
          ctx.drawImage(tmp, 0, 0, sw, sh, rx, ry, rw, rh)
          ctx.restore()
        }
      } else {
        // Gaussian blur
        const radius = Math.max(3, Math.round((minDim * (0.008 + (op.strength / 100) * 0.04))))
        const pad = radius * 2
        const sx = Math.max(0, rx - pad)
        const sy = Math.max(0, ry - pad)
        const ex = Math.min(w, rx + rw + pad)
        const ey = Math.min(h, ry + rh + pad)
        const sw = Math.max(1, ex - sx)
        const sh = Math.max(1, ey - sy)
        const tmp = document.createElement('canvas')
        tmp.width = sw
        tmp.height = sh
        const tctx = tmp.getContext('2d')
        if (tctx) {
          tctx.filter = `blur(${radius}px)`
          tctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh)
          ctx.save()
          ctx.beginPath()
          ctx.rect(rx, ry, rw, rh)
          ctx.clip()
          ctx.drawImage(tmp, sx, sy)
          ctx.restore()
        }
      }
      continue
    }

    if (op.kind === 'censor-brush') {
      if (op.points.length === 0) continue
      const strokePx = Math.max(8, op.size * minDim)
      if (op.mode === 'blackout') {
        ctx.save()
        ctx.strokeStyle = '#09090b'
        ctx.lineWidth = strokePx
        ctx.lineCap = 'round'
        ctx.lineJoin = 'round'
        ctx.beginPath()
        op.points.forEach((pt, idx) => {
          if (idx === 0) ctx.moveTo(pt.x * w, pt.y * h)
          else ctx.lineTo(pt.x * w, pt.y * h)
        })
        if (op.points.length === 1) {
          ctx.lineTo(op.points[0].x * w + 0.1, op.points[0].y * h + 0.1)
        }
        ctx.stroke()
        ctx.restore()
      } else {
        // Build a censored layer and mask it to the brush stroke.
        const filtered = document.createElement('canvas')
        filtered.width = w
        filtered.height = h
        const fctx = filtered.getContext('2d')
        const mask = document.createElement('canvas')
        mask.width = w
        mask.height = h
        const mctx = mask.getContext('2d')
        if (fctx && mctx) {
          if (op.mode === 'pixelate') {
            const block = Math.max(4, Math.round(minDim * (0.01 + (op.strength / 100) * 0.045)))
            const sw = Math.max(1, Math.round(w / block))
            const sh = Math.max(1, Math.round(h / block))
            const small = document.createElement('canvas')
            small.width = sw
            small.height = sh
            const sctx = small.getContext('2d')
            if (sctx) {
              sctx.drawImage(canvas, 0, 0, w, h, 0, 0, sw, sh)
              fctx.imageSmoothingEnabled = false
              fctx.drawImage(small, 0, 0, sw, sh, 0, 0, w, h)
            }
          } else {
            const radius = Math.max(3, Math.round(minDim * (0.008 + (op.strength / 100) * 0.04)))
            fctx.filter = `blur(${radius}px)`
            fctx.drawImage(canvas, 0, 0)
          }
          mctx.strokeStyle = '#ffffff'
          mctx.lineWidth = strokePx
          mctx.lineCap = 'round'
          mctx.lineJoin = 'round'
          mctx.beginPath()
          op.points.forEach((pt, idx) => {
            if (idx === 0) mctx.moveTo(pt.x * w, pt.y * h)
            else mctx.lineTo(pt.x * w, pt.y * h)
          })
          if (op.points.length === 1) {
            mctx.lineTo(op.points[0].x * w + 0.1, op.points[0].y * h + 0.1)
          }
          mctx.stroke()
          mctx.globalCompositeOperation = 'source-in'
          mctx.drawImage(filtered, 0, 0)
          ctx.drawImage(mask, 0, 0)
        }
      }
      continue
    }

    if (op.kind === 'draw') {
      if (op.points.length === 0) continue
      ctx.save()
      ctx.strokeStyle = op.color
      ctx.lineWidth = Math.max(2, op.size * minDim)
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.beginPath()
      op.points.forEach((pt, idx) => {
        if (idx === 0) ctx.moveTo(pt.x * w, pt.y * h)
        else ctx.lineTo(pt.x * w, pt.y * h)
      })
      if (op.points.length === 1) {
        ctx.lineTo(op.points[0].x * w + 0.1, op.points[0].y * h + 0.1)
      }
      ctx.stroke()
      ctx.restore()
      continue
    }

    if (op.kind === 'shape') {
      const x1 = op.from.x * w
      const y1 = op.from.y * h
      const x2 = op.to.x * w
      const y2 = op.to.y * h
      const lw = Math.max(2, op.size * minDim)
      ctx.save()
      ctx.strokeStyle = op.color
      ctx.fillStyle = op.color
      ctx.lineWidth = lw
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      if (op.shape === 'rect') {
        ctx.strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1))
      } else if (op.shape === 'ellipse') {
        const cx = (x1 + x2) / 2
        const cy = (y1 + y2) / 2
        const rx = Math.abs(x2 - x1) / 2
        const ry = Math.abs(y2 - y1) / 2
        ctx.beginPath()
        ctx.ellipse(cx, cy, Math.max(1, rx), Math.max(1, ry), 0, 0, Math.PI * 2)
        ctx.stroke()
      } else if (op.shape === 'arrow') {
        ctx.beginPath()
        ctx.moveTo(x1, y1)
        ctx.lineTo(x2, y2)
        ctx.stroke()
        const angle = Math.atan2(y2 - y1, x2 - x1)
        const head = Math.max(12, lw * 3.4)
        ctx.beginPath()
        ctx.moveTo(x2, y2)
        ctx.lineTo(x2 - head * Math.cos(angle - Math.PI / 6), y2 - head * Math.sin(angle - Math.PI / 6))
        ctx.moveTo(x2, y2)
        ctx.lineTo(x2 - head * Math.cos(angle + Math.PI / 6), y2 - head * Math.sin(angle + Math.PI / 6))
        ctx.stroke()
      }
      ctx.restore()
      continue
    }

    if (op.kind === 'text') {
      const lines = op.text.split('\n').filter((line) => line.length > 0)
      if (lines.length === 0) continue
      const fontPx = Math.max(14, Math.round(op.fontSize * minDim))
      ctx.save()
      ctx.font = `700 ${fontPx}px Inter, system-ui, -apple-system, sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      const lineHeight = fontPx * 1.25
      const maxWidth = Math.max(...lines.map((line) => ctx.measureText(line).width))
      const totalHeight = lines.length * lineHeight
      const cx = op.x * w
      const cy = op.y * h
      if (op.background) {
        const padX = fontPx * 0.45
        const padY = fontPx * 0.25
        const bx = cx - maxWidth / 2 - padX
        const by = cy - totalHeight / 2 - padY
        const bw = maxWidth + padX * 2
        const bh = totalHeight + padY * 2
        const r = Math.min(12, fontPx * 0.35)
        ctx.fillStyle = op.color === '#111827' ? 'rgba(255,255,255,0.88)' : 'rgba(9,9,11,0.72)'
        ctx.beginPath()
        ctx.roundRect(bx, by, bw, bh, r)
        ctx.fill()
      } else {
        ctx.shadowColor = 'rgba(0,0,0,0.75)'
        ctx.shadowBlur = Math.max(4, fontPx * 0.22)
      }
      ctx.fillStyle = op.color
      lines.forEach((line, idx) => {
        const ly = cy - totalHeight / 2 + lineHeight * (idx + 0.5)
        ctx.fillText(line, cx, ly)
      })
      ctx.restore()
    }
  }

  return canvas
}

async function exportEditedFile(
  img: HTMLImageElement,
  originalFile: File,
  state: ImageEditState,
): Promise<File> {
  const { width: fullW, height: fullH } = orientedDimensions(img, state.rotation)
  const oriented = renderOrientedCanvas(img, state, fullW, fullH)
  const sx = Math.round(clamp(state.crop.x, 0, 1) * fullW)
  const sy = Math.round(clamp(state.crop.y, 0, 1) * fullH)
  const sw = Math.max(1, Math.round(clamp(state.crop.w, 0.01, 1) * fullW))
  const sh = Math.max(1, Math.round(clamp(state.crop.h, 0.01, 1) * fullH))

  const scale = clamp(state.scalePercent, 10, 100) / 100
  const outW = Math.max(1, Math.round(sw * scale))
  const outH = Math.max(1, Math.round(sh * scale))

  const out = document.createElement('canvas')
  out.width = outW
  out.height = outH
  const octx = out.getContext('2d')
  if (!octx) return originalFile
  octx.imageSmoothingEnabled = true
  octx.imageSmoothingQuality = 'high'
  octx.drawImage(oriented, sx, sy, sw, sh, 0, 0, outW, outH)

  const keepPng = originalFile.type === 'image/png' && outW * outH <= 2_500_000
  const mime = keepPng ? 'image/png' : 'image/jpeg'
  const quality = keepPng ? undefined : 0.92
  const blob = await new Promise<Blob | null>((resolve) => out.toBlob(resolve, mime, quality))
  if (!blob) return originalFile
  const baseName = originalFile.name.replace(/\.[^.]+$/, '') || 'image'
  const ext = mime === 'image/png' ? 'png' : 'jpg'
  return new File([blob], `${baseName}.${ext}`, { type: mime, lastModified: Date.now() })
}

type CropDragMode =
  | 'move'
  | 'nw'
  | 'ne'
  | 'sw'
  | 'se'
  | 'n'
  | 's'
  | 'e'
  | 'w'

export function MediaEditor({
  items,
  activeIndex,
  sending,
  maxFiles,
  onSelectIndex,
  onChangeCaption,
  onToggleViewOnce,
  onUpdateFile,
  onRemove,
  onAddMore,
  onSend,
  onMinimize,
  onDiscardAll,
}: {
  items: EditablePendingFile[]
  activeIndex: number
  sending: boolean
  maxFiles: number
  onSelectIndex: (index: number) => void
  onChangeCaption: (index: number, caption: string) => void
  onToggleViewOnce: (index: number) => void
  onUpdateFile: (index: number, file: File) => void
  onRemove: (index: number) => void
  onAddMore: () => void
  onSend: () => Promise<void> | void
  onMinimize: () => void
  onDiscardAll: () => void
}) {
  const safeIndex = Math.max(0, Math.min(activeIndex, items.length - 1))
  const current = items[safeIndex]

  const [tool, setTool] = useState<Tool>('none')
  const [color, setColor] = useState('#ef4444')
  const [strokeSize, setStrokeSize] = useState(0.012)
  const [censorMode, setCensorMode] = useState<CensorMode>('pixelate')
  const [censorShape, setCensorShape] = useState<CensorShape>('rect')
  const [censorStrength, setCensorStrength] = useState(55)
  const [censorBrushSize, setCensorBrushSize] = useState(0.045)
  const [shapeKind, setShapeKind] = useState<ShapeKind>('arrow')
  const [textBg, setTextBg] = useState(true)
  const [textSize, setTextSize] = useState(0.055)
  const [aspectPreset, setAspectPreset] = useState<AspectPreset>('free')
  const [exporting, setExporting] = useState(false)

  // Loaded HTMLImageElement for the active image item (always from the original un-baked URL or current URL).
  const [loadedImage, setLoadedImage] = useState<HTMLImageElement | null>(null)
  const [imageError, setImageError] = useState(false)

  // Per-item edit state & undo/redo stacks keyed by item.id.
  const [editsById, setEditsById] = useState<Record<string, ImageEditState>>({})
  const [undoById, setUndoById] = useState<Record<string, ImageEditState[]>>({})
  const [redoById, setRedoById] = useState<Record<string, ImageEditState[]>>({})

  // Active in-progress stroke/rect/shape while dragging.
  const [draftOp, setDraftOp] = useState<DrawOp | null>(null)
  const draftOpRef = useRef<DrawOp | null>(null)
  draftOpRef.current = draftOp

  // Inline text editor overlay.
  const [editingText, setEditingText] = useState<{
    x: number
    y: number
    value: string
  } | null>(null)
  const textInputRef = useRef<HTMLTextAreaElement>(null)

  const stageRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)

  // Keep original source object URLs per item so re-editing never degrades quality.
  const originalUrlsRef = useRef<Map<string, string>>(new Map())

  // Crop drag state.
  const cropDragRef = useRef<{
    mode: CropDragMode
    startPt: Point
    startCrop: Rect
  } | null>(null)

  const currentId = current?.id ?? ''
  const editState = useMemo(
    () => (currentId && editsById[currentId] ? editsById[currentId] : initialEditState()),
    [currentId, editsById],
  )
  const editStateRef = useRef(editState)
  editStateRef.current = editState

  const undoStack = (currentId && undoById[currentId]) || []
  const redoStack = (currentId && redoById[currentId]) || []

  // Ensure we keep a stable original URL per item id for non-destructive editing.
  useEffect(() => {
    const activeIds = new Set(items.map((item) => item.id))
    for (const item of items) {
      if (item.kind === 'image' && !originalUrlsRef.current.has(item.id)) {
        originalUrlsRef.current.set(item.id, URL.createObjectURL(item.file))
      }
    }
    for (const [id, url] of originalUrlsRef.current.entries()) {
      if (!activeIds.has(id)) {
        URL.revokeObjectURL(url)
        originalUrlsRef.current.delete(id)
      }
    }
  }, [items])

  useEffect(() => {
    const map = originalUrlsRef.current
    return () => {
      for (const url of map.values()) URL.revokeObjectURL(url)
      map.clear()
    }
  }, [])

  // Load image whenever active item changes.
  useEffect(() => {
    setDraftOp(null)
    setEditingText(null)
    if (!current || current.kind !== 'image') {
      setLoadedImage(null)
      setImageError(false)
      return
    }
    const srcUrl = originalUrlsRef.current.get(current.id) || current.url
    let cancelled = false
    setImageError(false)
    loadHtmlImage(srcUrl)
      .then((img) => {
        if (!cancelled) setLoadedImage(img)
      })
      .catch(() => {
        if (!cancelled) {
          setLoadedImage(null)
          setImageError(true)
        }
      })
    return () => {
      cancelled = true
    }
  }, [current?.id, current?.kind, current?.url])

  const commitEdit = useCallback(
    (updater: (prev: ImageEditState) => ImageEditState, pushUndo = true) => {
      if (!currentId) return
      setEditsById((prevMap) => {
        const prev = prevMap[currentId] ?? initialEditState()
        const next = updater(prev)
        if (pushUndo) {
          setUndoById((u) => ({
            ...u,
            [currentId]: [...(u[currentId] ?? []).slice(-39), prev],
          }))
          setRedoById((r) => ({ ...r, [currentId]: [] }))
        }
        return { ...prevMap, [currentId]: next }
      })
    },
    [currentId],
  )

  const handleUndo = useCallback(() => {
    if (!currentId) return
    setUndoById((u) => {
      const stack = u[currentId] ?? []
      if (stack.length === 0) return u
      const previous = stack[stack.length - 1]
      const currentSnap = editStateRef.current
      setEditsById((e) => ({ ...e, [currentId]: previous }))
      setRedoById((r) => ({
        ...r,
        [currentId]: [...(r[currentId] ?? []).slice(-39), currentSnap],
      }))
      return { ...u, [currentId]: stack.slice(0, -1) }
    })
  }, [currentId])

  const handleRedo = useCallback(() => {
    if (!currentId) return
    setRedoById((r) => {
      const stack = r[currentId] ?? []
      if (stack.length === 0) return r
      const next = stack[stack.length - 1]
      const currentSnap = editStateRef.current
      setEditsById((e) => ({ ...e, [currentId]: next }))
      setUndoById((u) => ({
        ...u,
        [currentId]: [...(u[currentId] ?? []).slice(-39), currentSnap],
      }))
      return { ...r, [currentId]: stack.slice(0, -1) }
    })
  }, [currentId])

  const handleReset = useCallback(() => {
    if (!currentId || !isEdited(editStateRef.current)) return
    commitEdit(() => initialEditState())
    setAspectPreset('free')
  }, [currentId, commitEdit])

  // Bake edits for the active image into the parent's PendingFile.
  const bakeActiveImage = useCallback(async () => {
    if (!current || current.kind !== 'image' || !loadedImage) return
    const state = editStateRef.current
    if (!isEdited(state)) return
    const exported = await exportEditedFile(loadedImage, current.file, state)
    onUpdateFile(safeIndex, exported)
  }, [current, loadedImage, onUpdateFile, safeIndex])

  // Output pixel dimensions (shown in Crop/Resize bar).
  const outputSize = useMemo(() => {
    if (!loadedImage) return null
    const { width, height } = orientedDimensions(loadedImage, editState.rotation)
    const cw = Math.max(1, Math.round(editState.crop.w * width))
    const ch = Math.max(1, Math.round(editState.crop.h * height))
    const scale = clamp(editState.scalePercent, 10, 100) / 100
    return {
      width: Math.max(1, Math.round(cw * scale)),
      height: Math.max(1, Math.round(ch * scale)),
      croppedW: cw,
      croppedH: ch,
    }
  }, [loadedImage, editState.rotation, editState.crop, editState.scalePercent])

  // Compute display canvas size inside the stage.
  const [stageBox, setStageBox] = useState({ width: 800, height: 500 })
  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const update = () => {
      setStageBox({
        width: Math.max(240, el.clientWidth - 32),
        height: Math.max(200, el.clientHeight - 32),
      })
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // Redraw preview canvas whenever image, editState, tool, draftOp, or stageBox changes.
  const showFullForCrop = tool === 'crop'
  const canvasDims = useMemo(() => {
    if (!loadedImage) return { w: 0, h: 0 }
    const { width: fullW, height: fullH } = orientedDimensions(loadedImage, editState.rotation)
    const viewW = showFullForCrop ? fullW : Math.max(1, fullW * editState.crop.w)
    const viewH = showFullForCrop ? fullH : Math.max(1, fullH * editState.crop.h)
    const fit = Math.min(stageBox.width / viewW, stageBox.height / viewH, 1.5)
    return {
      w: Math.max(1, Math.round(viewW * fit)),
      h: Math.max(1, Math.round(viewH * fit)),
    }
  }, [loadedImage, editState.rotation, editState.crop.w, editState.crop.h, showFullForCrop, stageBox])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !loadedImage || canvasDims.w <= 0 || canvasDims.h <= 0) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = Math.round(canvasDims.w * dpr)
    canvas.height = Math.round(canvasDims.h * dpr)
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const { width: fullW, height: fullH } = orientedDimensions(loadedImage, editState.rotation)
    // Render oriented canvas at reasonable preview resolution (capped at 1600px on long side for snappy 60fps).
    const maxPreview = 1600
    const previewScale = Math.min(1, maxPreview / Math.max(fullW, fullH))
    const oriented = renderOrientedCanvas(
      loadedImage,
      editState,
      Math.max(1, Math.round(fullW * previewScale)),
      Math.max(1, Math.round(fullH * previewScale)),
      draftOp,
    )

    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    if (showFullForCrop) {
      ctx.drawImage(oriented, 0, 0, canvas.width, canvas.height)
    } else {
      const sx = editState.crop.x * oriented.width
      const sy = editState.crop.y * oriented.height
      const sw = Math.max(1, editState.crop.w * oriented.width)
      const sh = Math.max(1, editState.crop.h * oriented.height)
      ctx.drawImage(oriented, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height)
    }
  }, [loadedImage, editState, draftOp, showFullForCrop, canvasDims])

  // Convert pointer event on the canvas into normalized oriented-image [0..1] coordinates.
  function pointerToImagePoint(clientX: number, clientY: number): Point | null {
    const canvas = canvasRef.current
    if (!canvas) return null
    const rect = canvas.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null
    const vx = clamp((clientX - rect.left) / rect.width, 0, 1)
    const vy = clamp((clientY - rect.top) / rect.height, 0, 1)
    if (showFullForCrop) return { x: vx, y: vy }
    return {
      x: editState.crop.x + vx * editState.crop.w,
      y: editState.crop.y + vy * editState.crop.h,
    }
  }

  function handleCanvasPointerDown(event: React.PointerEvent<HTMLCanvasElement>) {
    if (tool === 'none' || tool === 'crop' || !loadedImage) return
    const pt = pointerToImagePoint(event.clientX, event.clientY)
    if (!pt) return

    if (tool === 'text') {
      event.preventDefault()
      setEditingText({ x: pt.x, y: pt.y, value: '' })
      window.setTimeout(() => textInputRef.current?.focus(), 20)
      return
    }

    event.currentTarget.setPointerCapture(event.pointerId)
    if (tool === 'draw') {
      setDraftOp({ kind: 'draw', points: [pt], color, size: strokeSize })
    } else if (tool === 'censor') {
      if (censorShape === 'rect') {
        setDraftOp({
          kind: 'censor-rect',
          rect: { x: pt.x, y: pt.y, w: 0, h: 0 },
          mode: censorMode,
          strength: censorStrength,
        })
      } else {
        setDraftOp({
          kind: 'censor-brush',
          points: [pt],
          mode: censorMode,
          size: censorBrushSize,
          strength: censorStrength,
        })
      }
    } else if (tool === 'shape') {
      setDraftOp({
        kind: 'shape',
        shape: shapeKind,
        from: pt,
        to: pt,
        color,
        size: strokeSize,
      })
    }
  }

  function handleCanvasPointerMove(event: React.PointerEvent<HTMLCanvasElement>) {
    const currentDraft = draftOpRef.current
    if (!currentDraft) return
    const pt = pointerToImagePoint(event.clientX, event.clientY)
    if (!pt) return
    if (currentDraft.kind === 'draw' || currentDraft.kind === 'censor-brush') {
      const last = currentDraft.points[currentDraft.points.length - 1]
      if (last && Math.hypot(pt.x - last.x, pt.y - last.y) < 0.002) return
      setDraftOp({ ...currentDraft, points: [...currentDraft.points, pt] })
    } else if (currentDraft.kind === 'censor-rect') {
      setDraftOp({
        ...currentDraft,
        rect: {
          x: currentDraft.rect.x,
          y: currentDraft.rect.y,
          w: pt.x - currentDraft.rect.x,
          h: pt.y - currentDraft.rect.y,
        },
      })
    } else if (currentDraft.kind === 'shape') {
      setDraftOp({ ...currentDraft, to: pt })
    }
  }

  function handleCanvasPointerUp() {
    const currentDraft = draftOpRef.current
    if (!currentDraft) return
    setDraftOp(null)
    if (
      currentDraft.kind === 'censor-rect' &&
      (Math.abs(currentDraft.rect.w) < 0.005 || Math.abs(currentDraft.rect.h) < 0.005)
    ) {
      return
    }
    if (
      currentDraft.kind === 'shape' &&
      Math.hypot(currentDraft.to.x - currentDraft.from.x, currentDraft.to.y - currentDraft.from.y) <
        0.005
    ) {
      return
    }
    commitEdit((prev) => ({ ...prev, ops: [...prev.ops, currentDraft] }))
  }

  function commitTextOverlay() {
    if (!editingText) return
    const trimmed = editingText.value.trim()
    setEditingText(null)
    if (!trimmed) return
    const op: DrawOp = {
      kind: 'text',
      id: `txt-${Date.now()}`,
      x: editingText.x,
      y: editingText.y,
      text: trimmed,
      color,
      background: textBg,
      fontSize: textSize,
    }
    commitEdit((prev) => ({ ...prev, ops: [...prev.ops, op] }))
  }

  // Crop handle dragging.
  function startCropDrag(mode: CropDragMode, event: React.PointerEvent) {
    event.preventDefault()
    event.stopPropagation()
    const pt = pointerToImagePoint(event.clientX, event.clientY)
    if (!pt) return
    cropDragRef.current = {
      mode,
      startPt: pt,
      startCrop: { ...editState.crop },
    }
    // Snapshot undo once at start of crop drag.
    setUndoById((u) => ({
      ...u,
      [currentId]: [...(u[currentId] ?? []).slice(-39), editStateRef.current],
    }))
    setRedoById((r) => ({ ...r, [currentId]: [] }))
  }

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      const drag = cropDragRef.current
      if (!drag || !loadedImage) return
      const pt = pointerToImagePoint(event.clientX, event.clientY)
      if (!pt) return
      const dx = pt.x - drag.startPt.x
      const dy = pt.y - drag.startPt.y
      const s = drag.startCrop
      const minSize = 0.05
      let { x, y, w, h } = s

      if (drag.mode === 'move') {
        x = clamp(s.x + dx, 0, 1 - s.w)
        y = clamp(s.y + dy, 0, 1 - s.h)
      } else {
        if (drag.mode.includes('w')) {
          const nx = clamp(s.x + dx, 0, s.x + s.w - minSize)
          w = s.x + s.w - nx
          x = nx
        }
        if (drag.mode.includes('e')) {
          w = clamp(s.w + dx, minSize, 1 - s.x)
        }
        if (drag.mode.includes('n')) {
          const ny = clamp(s.y + dy, 0, s.y + s.h - minSize)
          h = s.y + s.h - ny
          y = ny
        }
        if (drag.mode.includes('s')) {
          h = clamp(s.h + dy, minSize, 1 - s.y)
        }

        const preset = ASPECT_PRESETS.find((p) => p.id === aspectPreset)
        if (preset?.ratio) {
          const { width: fullW, height: fullH } = orientedDimensions(loadedImage, editStateRef.current.rotation)
          // Desired ratio in pixel space: (w * fullW) / (h * fullH) = ratio => w / h = ratio * (fullH / fullW)
          const normRatio = preset.ratio * (fullH / fullW)
          h = clamp(w / normRatio, minSize, 1 - y)
          w = clamp(h * normRatio, minSize, 1 - x)
        }
      }

      setEditsById((prev) => ({
        ...prev,
        [currentId]: {
          ...(prev[currentId] ?? initialEditState()),
          crop: { x, y, w, h },
        },
      }))
    }
    const onUp = () => {
      cropDragRef.current = null
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
  }, [aspectPreset, currentId, loadedImage])

  function applyAspectPreset(presetId: AspectPreset) {
    setAspectPreset(presetId)
    const preset = ASPECT_PRESETS.find((p) => p.id === presetId)
    if (!preset?.ratio || !loadedImage) return
    const { width: fullW, height: fullH } = orientedDimensions(loadedImage, editState.rotation)
    const normRatio = preset.ratio * (fullH / fullW)
    let w = 1
    let h = 1 / normRatio
    if (h > 1) {
      h = 1
      w = normRatio
    }
    commitEdit((prev) => ({
      ...prev,
      crop: { x: (1 - w) / 2, y: (1 - h) / 2, w, h },
    }))
  }

  // Keyboard shortcuts: Ctrl+Z, Ctrl+Y, Escape.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (editingText) {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          setEditingText(null)
        }
        return
      }
      const target = event.target as HTMLElement | null
      const inInput = !!target?.closest('input, textarea')
      if (!inInput && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault()
        if (event.shiftKey) handleRedo()
        else handleUndo()
        return
      }
      if (!inInput && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') {
        event.preventDefault()
        handleRedo()
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        if (tool !== 'none') {
          setTool('none')
          return
        }
        onMinimize()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [editingText, handleRedo, handleUndo, onMinimize, tool])

  async function handleSelectStrip(index: number) {
    if (index === safeIndex) return
    await bakeActiveImage()
    setTool('none')
    onSelectIndex(index)
  }

  async function handleSendAll() {
    if (sending || exporting) return
    setExporting(true)
    try {
      await bakeActiveImage()
      await onSend()
    } finally {
      setExporting(false)
    }
  }

  if (!current) return null

  const canViewOnce =
    !current.asDocument && (current.kind === 'image' || current.kind === 'video')
  const isImage = current.kind === 'image'

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Media preview and editor"
      className="fixed inset-0 z-[2147483200] flex flex-col bg-black/88 text-white backdrop-blur-xl select-none"
    >
      {/* Top toolbar */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/10 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <GlassButton
            size="sm"
            pull={false}
            icon={<CloseIcon size={16} />}
            aria-label="Discard attachments"
            title="Discard all"
            onClick={onDiscardAll}
            className="w-8 !px-0"
          />
          <GlassButton
            size="sm"
            pull={false}
            onClick={async () => {
              await bakeActiveImage()
              onMinimize()
            }}
          >
            Minimize
          </GlassButton>
        </div>

        {/* Image editing tool strip */}
        {isImage ? (
          <GlassButtonGroup
            aria-label="Image editing tools"
            size="sm"
            material="clear"
          >
            <GlassButtonGroupItem
              aria-label="Crop & Resize"
              title="Crop & Resize"
              aria-pressed={tool === 'crop'}
              onClick={() => setTool(tool === 'crop' ? 'none' : 'crop')}
              className={tool === 'crop' ? 'text-accent' : undefined}
            >
              <CropIcon size={16} />
            </GlassButtonGroupItem>
            <GlassButtonGroupItem
              aria-label="Censor / Blur"
              title="Censor / Blur"
              aria-pressed={tool === 'censor'}
              onClick={() => setTool(tool === 'censor' ? 'none' : 'censor')}
              className={tool === 'censor' ? 'text-accent' : undefined}
            >
              <CensorIcon size={16} />
            </GlassButtonGroupItem>
            <GlassButtonGroupItem
              aria-label="Draw"
              title="Draw"
              aria-pressed={tool === 'draw'}
              onClick={() => setTool(tool === 'draw' ? 'none' : 'draw')}
              className={tool === 'draw' ? 'text-accent' : undefined}
            >
              <PencilIcon size={16} />
            </GlassButtonGroupItem>
            <GlassButtonGroupItem
              aria-label="Shapes & Arrows"
              title="Shapes & Arrows"
              aria-pressed={tool === 'shape'}
              onClick={() => setTool(tool === 'shape' ? 'none' : 'shape')}
              className={tool === 'shape' ? 'text-accent' : undefined}
            >
              <ShapesIcon size={16} />
            </GlassButtonGroupItem>
            <GlassButtonGroupItem
              aria-label="Add Text"
              title="Add Text"
              aria-pressed={tool === 'text'}
              onClick={() => setTool(tool === 'text' ? 'none' : 'text')}
              className={tool === 'text' ? 'text-accent' : undefined}
            >
              <TypeIcon size={16} />
            </GlassButtonGroupItem>

            <GlassButtonGroupSeparator />

            <GlassButtonGroupItem
              aria-label="Rotate left"
              title="Rotate left"
              onClick={() =>
                commitEdit((prev) => ({
                  ...prev,
                  rotation: (((prev.rotation + 270) % 360) as 0 | 90 | 180 | 270),
                }))
              }
            >
              <RotateCcwIcon size={16} />
            </GlassButtonGroupItem>
            <GlassButtonGroupItem
              aria-label="Rotate right"
              title="Rotate right"
              onClick={() =>
                commitEdit((prev) => ({
                  ...prev,
                  rotation: (((prev.rotation + 90) % 360) as 0 | 90 | 180 | 270),
                }))
              }
            >
              <RotateCwIcon size={16} />
            </GlassButtonGroupItem>
            <GlassButtonGroupItem
              aria-label="Flip horizontal"
              title="Flip horizontal"
              onClick={() => commitEdit((prev) => ({ ...prev, flipH: !prev.flipH }))}
            >
              <FlipHorizontalIcon size={16} />
            </GlassButtonGroupItem>

            <GlassButtonGroupSeparator />

            <GlassButtonGroupItem
              aria-label="Undo (Ctrl+Z)"
              title="Undo (Ctrl+Z)"
              disabled={undoStack.length === 0}
              onClick={handleUndo}
            >
              <UndoIcon size={16} />
            </GlassButtonGroupItem>
            <GlassButtonGroupItem
              aria-label="Redo (Ctrl+Y)"
              title="Redo (Ctrl+Y)"
              disabled={redoStack.length === 0}
              onClick={handleRedo}
            >
              <RedoIcon size={16} />
            </GlassButtonGroupItem>
            <GlassButtonGroupItem
              aria-label="Reset edits"
              title="Reset edits"
              disabled={!isEdited(editState)}
              onClick={handleReset}
            >
              <RefreshIcon size={15} />
            </GlassButtonGroupItem>
          </GlassButtonGroup>
        ) : (
          <div className="truncate text-[13px] font-medium text-white/80">
            {current.file.name} · {formatFileSize(current.file.size)}
          </div>
        )}

        <div className="flex items-center gap-2 text-[12px] text-white/60">
          {isImage && outputSize ? (
            <span className="tabular-nums">
              {outputSize.width} × {outputSize.height} px
            </span>
          ) : null}
        </div>
      </div>

      {/* Contextual sub-toolbar for active tool */}
      {isImage && tool !== 'none' ? (
        <div className="flex shrink-0 flex-wrap items-center justify-center gap-3 border-b border-white/10 bg-white/[0.04] px-4 py-2 text-[12px]">
          {tool === 'crop' ? (
            <>
              <GlassTabs
                size="sm"
                aria-label="Crop aspect ratio"
                value={aspectPreset}
                onValueChange={(value) => applyAspectPreset(value as AspectPreset)}
                options={ASPECT_PRESETS.map((p) => ({ value: p.id, label: p.label }))}
              />
              <span className="h-4 w-px bg-white/15" />
              <div className="flex items-center gap-1.5">
                <span className="text-white/55">Resize:</span>
                {[100, 75, 50, 25].map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => commitEdit((prev) => ({ ...prev, scalePercent: pct }))}
                    className={cn(
                      'rounded-full px-2.5 py-1 text-[11.5px] font-medium tabular-nums transition-colors',
                      editState.scalePercent === pct
                        ? 'bg-accent text-white'
                        : 'bg-white/10 text-white/75 hover:bg-white/20',
                    )}
                  >
                    {pct}%
                  </button>
                ))}
                <div className="w-28">
                  <RangeSlider
                    size="sm"
                    theme="dark"
                    label=""
                    showValue={false}
                    min={10}
                    max={100}
                    step={5}
                    value={editState.scalePercent}
                    onChange={(nextPct) => {
                      setEditsById((prev) => ({
                        ...prev,
                        [currentId]: {
                          ...(prev[currentId] ?? initialEditState()),
                          scalePercent: nextPct,
                        },
                      }))
                    }}
                    aria-label="Resize percentage"
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={() => setTool('none')}
                className="rounded-full bg-accent px-3 py-1 text-[11.5px] font-semibold text-white hover:brightness-110"
              >
                Done
              </button>
            </>
          ) : null}

          {tool === 'censor' ? (
            <>
              <GlassTabs
                size="sm"
                aria-label="Censor mode"
                value={censorMode}
                onValueChange={(value) => setCensorMode(value as CensorMode)}
                options={[
                  { value: 'pixelate', label: 'Pixelate' },
                  { value: 'blur', label: 'Blur' },
                  { value: 'blackout', label: 'Blackout' },
                ]}
              />
              <span className="h-4 w-px bg-white/15" />
              <GlassTabs
                size="sm"
                aria-label="Censor shape"
                value={censorShape}
                onValueChange={(v) => setCensorShape(v as CensorShape)}
                options={[
                  { value: 'rect', label: 'Box' },
                  { value: 'brush', label: 'Brush' },
                ]}
              />
              {censorMode !== 'blackout' ? (
                <div className="flex items-center gap-2 text-white/70">
                  <span>Strength</span>
                  <div className="w-24">
                    <RangeSlider
                      size="sm"
                      theme="dark"
                      label=""
                      showValue={false}
                      min={15}
                      max={100}
                      step={1}
                      value={censorStrength}
                      onChange={setCensorStrength}
                      aria-label="Censor strength"
                    />
                  </div>
                  <GlassCounter value={censorStrength} follow className="w-7 text-right text-[11px] text-white/80" />
                </div>
              ) : null}
              {censorShape === 'brush' ? (
                <div className="flex items-center gap-2 text-white/70">
                  <span>Size</span>
                  <div className="w-24">
                    <RangeSlider
                      size="sm"
                      theme="dark"
                      label=""
                      showValue={false}
                      min={0.015}
                      max={0.12}
                      step={0.005}
                      value={censorBrushSize}
                      onChange={setCensorBrushSize}
                      aria-label="Censor brush size"
                    />
                  </div>
                </div>
              ) : null}
            </>
          ) : null}

          {tool === 'draw' || tool === 'shape' ? (
            <>
              {tool === 'shape' ? (
                <GlassTabs
                  size="sm"
                  aria-label="Shape kind"
                  value={shapeKind}
                  onValueChange={(v) => setShapeKind(v as ShapeKind)}
                  options={[
                    { value: 'arrow', label: 'Arrow' },
                    { value: 'rect', label: 'Rectangle' },
                    { value: 'ellipse', label: 'Circle' },
                  ]}
                />
              ) : null}
              <div className="flex items-center gap-1.5">
                {COLORS.map((swatch) => (
                  <button
                    key={swatch}
                    type="button"
                    aria-label={`Color ${swatch}`}
                    onClick={() => setColor(swatch)}
                    style={{ backgroundColor: swatch }}
                    className={cn(
                      'size-5 rounded-full border border-white/30 transition-transform',
                      color === swatch ? 'scale-125 ring-2 ring-white' : 'hover:scale-110',
                    )}
                  />
                ))}
              </div>
              <div className="flex items-center gap-2 text-white/70">
                <span>Stroke</span>
                <div className="w-24">
                  <RangeSlider
                    size="sm"
                    theme="dark"
                    label=""
                    showValue={false}
                    min={0.004}
                    max={0.035}
                    step={0.002}
                    value={strokeSize}
                    onChange={setStrokeSize}
                    aria-label="Stroke size"
                  />
                </div>
              </div>
            </>
          ) : null}

          {tool === 'text' ? (
            <>
              <span className="text-white/60">Click anywhere on the image to place text</span>
              <div className="flex items-center gap-1.5">
                {COLORS.map((swatch) => (
                  <button
                    key={swatch}
                    type="button"
                    aria-label={`Text color ${swatch}`}
                    onClick={() => setColor(swatch)}
                    style={{ backgroundColor: swatch }}
                    className={cn(
                      'size-5 rounded-full border border-white/30 transition-transform',
                      color === swatch ? 'scale-125 ring-2 ring-white' : 'hover:scale-110',
                    )}
                  />
                ))}
              </div>
              <button
                type="button"
                onClick={() => setTextBg((v) => !v)}
                className={cn(
                  'rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-colors',
                  textBg ? 'bg-accent text-white' : 'bg-white/10 text-white/75 hover:bg-white/20',
                )}
              >
                {textBg ? 'Background: On' : 'Background: Off'}
              </button>
              <div className="flex items-center gap-2 text-white/70">
                <span>Size</span>
                <div className="w-24">
                  <RangeSlider
                    size="sm"
                    theme="dark"
                    label=""
                    showValue={false}
                    min={0.03}
                    max={0.12}
                    step={0.005}
                    value={textSize}
                    onChange={setTextSize}
                    aria-label="Text size"
                  />
                </div>
              </div>
            </>
          ) : null}
        </div>
      ) : null}

      {/* Main stage */}
      <div
        ref={stageRef}
        className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-4"
      >
        {isImage ? (
          imageError ? (
            <div className="text-[13px] text-white/60">Could not preview this image.</div>
          ) : loadedImage && canvasDims.w > 0 ? (
            <div
              className="relative shrink-0 shadow-2xl"
              style={{ width: canvasDims.w, height: canvasDims.h }}
            >
              <canvas
                ref={canvasRef}
                onPointerDown={handleCanvasPointerDown}
                onPointerMove={handleCanvasPointerMove}
                onPointerUp={handleCanvasPointerUp}
                onPointerCancel={handleCanvasPointerUp}
                style={{ width: canvasDims.w, height: canvasDims.h }}
                className={cn(
                  'block rounded-lg',
                  tool === 'draw' || tool === 'censor' || tool === 'shape'
                    ? 'cursor-crosshair touch-none'
                    : tool === 'text'
                      ? 'cursor-text'
                      : 'cursor-default',
                )}
              />

              {/* Interactive crop overlay */}
              {tool === 'crop' ? (
                <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-lg">
                  <div
                    className="pointer-events-auto absolute cursor-move border-2 border-white shadow-[0_0_0_9999px_rgba(0,0,0,0.58)]"
                    style={{
                      left: `${editState.crop.x * 100}%`,
                      top: `${editState.crop.y * 100}%`,
                      width: `${editState.crop.w * 100}%`,
                      height: `${editState.crop.h * 100}%`,
                    }}
                    onPointerDown={(e) => startCropDrag('move', e)}
                  >
                    {/* Rule of thirds grid */}
                    <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
                      {Array.from({ length: 9 }).map((_, idx) => (
                        <div key={idx} className="border border-white/20" />
                      ))}
                    </div>
                    {/* 4 corner handles */}
                    {(
                      [
                        ['nw', '-top-1.5 -left-1.5 cursor-nwse-resize'],
                        ['ne', '-top-1.5 -right-1.5 cursor-nesw-resize'],
                        ['sw', '-bottom-1.5 -left-1.5 cursor-nesw-resize'],
                        ['se', '-bottom-1.5 -right-1.5 cursor-nwse-resize'],
                        ['n', '-top-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize'],
                        ['s', '-bottom-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize'],
                        ['w', 'top-1/2 -left-1.5 -translate-y-1/2 cursor-ew-resize'],
                        ['e', 'top-1/2 -right-1.5 -translate-y-1/2 cursor-ew-resize'],
                      ] as Array<[CropDragMode, string]>
                    ).map(([handle, posClass]) => (
                      <div
                        key={handle}
                        onPointerDown={(e) => startCropDrag(handle, e)}
                        className={cn(
                          'absolute size-3.5 rounded-full border-2 border-black/50 bg-white shadow',
                          posClass,
                        )}
                      />
                    ))}
                  </div>
                </div>
              ) : null}

              {/* Inline text placement box */}
              {editingText ? (
                <div
                  style={{
                    left: `${
                      showFullForCrop
                        ? editingText.x * 100
                        : ((editingText.x - editState.crop.x) / editState.crop.w) * 100
                    }%`,
                    top: `${
                      showFullForCrop
                        ? editingText.y * 100
                        : ((editingText.y - editState.crop.y) / editState.crop.h) * 100
                    }%`,
                  }}
                  className="absolute z-20 -translate-x-1/2 -translate-y-1/2"
                >
                  <textarea
                    ref={textInputRef}
                    rows={1}
                    value={editingText.value}
                    placeholder="Type text…"
                    onChange={(e) =>
                      setEditingText((prev) => (prev ? { ...prev, value: e.target.value } : null))
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault()
                        commitTextOverlay()
                      }
                    }}
                    onBlur={commitTextOverlay}
                    style={{ color }}
                    className="min-w-[140px] resize-none rounded-lg border border-white/40 bg-black/75 px-3 py-1.5 text-center text-[16px] font-bold outline-none backdrop-blur-md"
                  />
                </div>
              ) : null}
            </div>
          ) : (
            <div className="text-[13px] text-white/60">Loading image…</div>
          )
        ) : current.kind === 'video' ? (
          <video
            key={current.url}
            src={current.url}
            controls
            playsInline
            className="max-h-full max-w-full rounded-xl shadow-2xl"
          />
        ) : (
          <div className="flex flex-col items-center gap-3 rounded-2xl border border-white/15 bg-white/[0.06] px-10 py-8 text-center">
            <span className="grid size-16 place-items-center rounded-2xl bg-white/10 text-white/80">
              {current.kind === 'audio' ? <MicIcon size={30} /> : <FileTextIcon size={30} />}
            </span>
            <p className="max-w-sm truncate text-[15px] font-semibold">{current.file.name}</p>
            <p className="text-[12.5px] text-white/60">
              {formatFileSize(current.file.size)}
              {current.asDocument ? ' · Sent as document' : ''}
            </p>
          </div>
        )}
      </div>

      {/* Bottom caption bar + View Once toggle + Send + Multi-file strip */}
      <div className="shrink-0 border-t border-white/10 bg-black/45 px-4 pt-3 pb-4">
        <div className="mx-auto flex max-w-2xl items-center gap-2">
          <div className="min-w-0 flex-1">
            <GlassInput
              size="md"
              aria-label="Caption"
              value={current.caption}
              onValueChange={(value) => onChangeCaption(safeIndex, value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  void handleSendAll()
                }
              }}
              placeholder={current.viewOnce ? 'Add a caption… (View once)' : 'Add a caption…'}
              clearable={false}
              className="wui-input-focus w-full"
            />
          </div>
          {canViewOnce ? (
            <GlassButton
              size="md"
              pull={false}
              material={current.viewOnce ? 'tinted' : 'clear'}
              icon={<ViewOnceIcon size={18} />}
              aria-label={current.viewOnce ? 'Disable view once' : 'Send as view once'}
              aria-pressed={!!current.viewOnce}
              title={
                current.viewOnce
                  ? 'View once enabled — recipient can open this once'
                  : 'Send as view once'
              }
              onClick={() => onToggleViewOnce(safeIndex)}
              className={cn('w-10 shrink-0 !px-0', current.viewOnce && 'bg-solid text-white')}
            />
          ) : null}

          <GlassButton
            size="md"
            material="tinted"
            icon={<SendIcon size={17} />}
            disabled={sending || exporting}
            onClick={() => void handleSendAll()}
            aria-label={items.length > 1 ? `Send ${items.length} files` : 'Send'}
            className="shrink-0 bg-solid text-white"
          >
            {exporting ? 'Preparing…' : items.length > 1 ? `Send (${items.length})` : 'Send'}
          </GlassButton>
        </div>

        {/* Thumbnail strip */}
        <div className="mx-auto mt-3 flex max-w-2xl items-center justify-center gap-2 overflow-x-auto py-1">
          {items.map((item, idx) => {
            const selected = idx === safeIndex
            return (
              <div key={item.id} className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => void handleSelectStrip(idx)}
                  aria-label={`Select ${item.file.name}`}
                  className={cn(
                    'relative block size-13 overflow-hidden rounded-xl border-2 transition-all',
                    selected
                      ? 'border-accent ring-2 ring-accent/45'
                      : 'border-white/15 opacity-70 hover:opacity-100',
                  )}
                >
                  {item.kind === 'image' ? (
                    <img src={item.url} alt="" className="size-full object-cover" />
                  ) : item.kind === 'video' ? (
                    <video
                      src={item.url}
                      muted
                      playsInline
                      preload="metadata"
                      className="size-full object-cover"
                    />
                  ) : (
                    <span className="grid size-full place-items-center bg-white/10 text-white/75">
                      {item.kind === 'audio' ? <MicIcon size={17} /> : <FileTextIcon size={17} />}
                    </span>
                  )}
                  {item.viewOnce ? (
                    <span
                      title="View once"
                      className="absolute right-1 bottom-1 grid size-4 place-items-center rounded-full bg-accent text-[9px] font-bold text-white shadow"
                    >
                      1
                    </span>
                  ) : null}
                </button>
                <button
                  type="button"
                  aria-label={`Remove ${item.file.name}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    onRemove(idx)
                  }}
                  className="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full border border-white/20 bg-zinc-900 text-white/80 shadow hover:bg-red-600 hover:text-white"
                >
                  <TrashIcon size={10} />
                </button>
              </div>
            )
          })}

          {items.length < maxFiles ? (
            <button
              type="button"
              aria-label="Add more files"
              title="Add more files"
              onClick={onAddMore}
              className="grid size-13 shrink-0 place-items-center rounded-xl border-2 border-dashed border-white/25 text-white/65 transition-colors hover:border-white/50 hover:bg-white/10 hover:text-white"
            >
              <PlusIcon size={20} />
            </button>
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  )
}
