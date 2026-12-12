import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Chat, Message } from '../client/types'
import { cn } from '../lib/cn'
import { formatClock } from '../lib/time'
import { GlassCard } from '@/components/liquid-glass'
import { ImageIcon, PlayIcon } from './Icons'
import { MediaLightbox } from './MessageList'

type Props = {
  chats: Chat[]
  onLoadChatMedia: (chatId: string) => Promise<Message[]>
  onLoadMedia: (messageId: string) => Promise<string | null>
}

const MAX_CHATS = 40
const MAX_ITEMS = 400
const CONCURRENCY = 4
const VISUAL_SIZE = 16
const VISUAL_MAX_DIFF = 4.5
const VISUAL_ASPECT_TOLERANCE = 0.03

type VisualSignature = {
  gray: number[]
  aspect: number
}

function meanAbsDiff(a: number[], b: number[]) {
  if (a.length !== b.length || a.length === 0) return Number.POSITIVE_INFINITY
  let total = 0
  for (let index = 0; index < a.length; index += 1) {
    total += Math.abs(a[index] - b[index])
  }
  return total / a.length
}

function MediaTile({
  message,
  load,
  onOpen,
  onHash,
}: {
  message: Message
  load: (messageId: string) => Promise<string | null>
  onOpen: () => void
  onHash: (messageId: string, hash: string, visual?: VisualSignature) => void
}) {
  const [url, setUrl] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [shouldLoad, setShouldLoad] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const failed = attempt >= 3

  useEffect(() => {
    if (shouldLoad) return
    const element = buttonRef.current
    if (!element) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setShouldLoad(true)
          observer.disconnect()
        }
      },
      {
        root: element.closest('[data-media-scroll]'),
        rootMargin: '300px',
      },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [shouldLoad])

  useEffect(() => {
    if (!url) return
    let alive = true
    void fetch(url)
      .then((response) => response.blob())
      .then(async (blob) => {
        if (!alive || blob.size > 40 * 1024 * 1024) return
        const buffer = await blob.arrayBuffer()
        if (!alive) return
        const digest = await crypto.subtle.digest('SHA-256', buffer)
        if (!alive) return
        const hash = [...new Uint8Array(digest)]
          .map((byte) => byte.toString(16).padStart(2, '0'))
          .join('')

        // Byte equality catches forwarded copies; a 16x16 luminance signature
        // also catches the same picture re-encoded by WhatsApp, where the
        // bytes differ but the image is visually identical.
        let visual: VisualSignature | undefined
        if (message.type === 'image') {
          try {
            const bitmap = await createImageBitmap(blob)
            try {
              const canvas = document.createElement('canvas')
              canvas.width = VISUAL_SIZE
              canvas.height = VISUAL_SIZE
              const context = canvas.getContext('2d', { willReadFrequently: true })
              if (context && bitmap.width > 0 && bitmap.height > 0) {
                context.drawImage(bitmap, 0, 0, VISUAL_SIZE, VISUAL_SIZE)
                const pixels = context.getImageData(0, 0, VISUAL_SIZE, VISUAL_SIZE).data
                const gray: number[] = []
                for (let index = 0; index < pixels.length; index += 4) {
                  gray.push(
                    Math.round(
                      0.299 * pixels[index] +
                        0.587 * pixels[index + 1] +
                        0.114 * pixels[index + 2],
                    ),
                  )
                }
                visual = { gray, aspect: bitmap.width / bitmap.height }
              }
            } finally {
              bitmap.close()
            }
          } catch {
            /* A decode failure still leaves the byte hash. */
          }
        }

        if (!alive) return
        onHash(message.id, hash, visual)
      })
      .catch(() => {
        // A hash is only an optimization; the image still renders without it.
      })
    return () => {
      alive = false
    }
  }, [message.id, message.type, onHash, url])

  useEffect(() => {
    let alive = true
    let timer: number | undefined
    if (!shouldLoad) return
    if (failed) {
      setUrl(null)
      return
    }
    void load(message.id)
      .then((value) => {
        if (!alive) return
        if (value) setUrl(value)
        else timer = window.setTimeout(() => setAttempt((current) => current + 1), 900)
      })
      .catch(() => {
        if (alive) timer = window.setTimeout(() => setAttempt((current) => current + 1), 900)
      })
    return () => {
      alive = false
      if (timer) window.clearTimeout(timer)
    }
  }, [failed, load, message.id, attempt, shouldLoad])

  const retry = () => {
    if (attempt >= 3) return
    setUrl(null)
    setAttempt((current) => current + 1)
  }

  return (
    <button
      ref={buttonRef}
      type="button"
      onClick={onOpen}
      aria-label={message.type === 'video' ? 'Open video' : 'Open photo'}
      className="group relative aspect-square overflow-hidden rounded-xl bg-fill text-ink-3 outline-none ring-1 ring-line transition-transform hover:scale-[1.01] focus-visible:ring-2 focus-visible:ring-accent"
    >
      {url ? (
        message.type === 'video' ? (
          <video
            src={url}
            muted
            playsInline
            preload="metadata"
            onError={retry}
            className="size-full object-cover"
          />
        ) : (
          <img
            src={url}
            alt=""
            loading="lazy"
            decoding="async"
            draggable={false}
            onError={retry}
            className="size-full object-cover"
          />
        )
      ) : (
        <span className="grid size-full place-items-center">
          {failed ? <ImageIcon size={22} /> : <span className="size-4 animate-pulse rounded-full bg-line-strong" />}
        </span>
      )}
      {message.type === 'video' ? (
        <span className="pointer-events-none absolute inset-0 grid place-items-center">
          <span className="grid size-9 place-items-center rounded-full bg-black/45 text-white backdrop-blur-sm">
            <PlayIcon size={16} />
          </span>
        </span>
      ) : null}
      <span className="pointer-events-none absolute right-1.5 bottom-1.5 rounded-full bg-black/55 px-1.5 py-0.5 text-[10px] leading-none text-white tabular-nums">
        {formatClock(message.timestamp)}
      </span>
    </button>
  )
}

export function MediaGallery({ chats, onLoadChatMedia, onLoadMedia }: Props) {
  const [items, setItems] = useState<Message[]>([])
  const [loading, setLoading] = useState(true)
  const [progress, setProgress] = useState({ done: 0, total: 0 })
  const [openId, setOpenId] = useState<string | null>(null)
  const [duplicateIds, setDuplicateIds] = useState<Set<string>>(new Set())
  const seenContent = useRef(new Map<string, string>())
  const seenVisual = useRef<Array<{ id: string } & VisualSignature>>([])
  const chatsRef = useRef(chats)
  chatsRef.current = chats
  const chatKey = useMemo(
    () =>
      chats
        .filter((chat) => !chat.archived && !chat.id.endsWith('@newsletter'))
        .map((chat) => chat.id)
        .sort()
        .join('|'),
    [chats],
  )
  const visibleItems = useMemo(
    () => items.filter((message) => !duplicateIds.has(message.id)),
    [duplicateIds, items],
  )
  const openIndex = useMemo(
    () => (openId ? visibleItems.findIndex((message) => message.id === openId) : -1),
    [openId, visibleItems],
  )

  const onHash = useCallback((messageId: string, hash: string, visual?: VisualSignature) => {
    const seen = seenContent.current
    const existing = seen.get(hash)
    if (existing && existing !== messageId) {
      setDuplicateIds((current) => {
        if (current.has(messageId)) return current
        const next = new Set(current)
        next.add(messageId)
        return next
      })
      return
    }
    if (!existing) seen.set(hash, messageId)

    if (!visual) return
    if (seenVisual.current.some((item) => item.id === messageId)) return
    const visualDuplicate = seenVisual.current.some((item) => {
      const tolerance =
        Math.max(item.aspect, visual.aspect) * VISUAL_ASPECT_TOLERANCE
      return (
        Math.abs(item.aspect - visual.aspect) <= tolerance &&
        meanAbsDiff(item.gray, visual.gray) <= VISUAL_MAX_DIFF
      )
    })
    if (visualDuplicate) {
      setDuplicateIds((current) => {
        if (current.has(messageId)) return current
        const next = new Set(current)
        next.add(messageId)
        return next
      })
      return
    }
    seenVisual.current.push({ id: messageId, ...visual })
  }, [])

  useEffect(() => {
    let alive = true
    const queue = [...chatsRef.current]
      .filter((chat) => !chat.archived && !chat.id.endsWith('@newsletter'))
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, MAX_CHATS)
    const byId = new Map<string, Message>()
    const seenMedia = new Set<string>()
    let cursor = 0

    seenContent.current.clear()
    seenVisual.current = []
    setDuplicateIds(new Set())
    setItems([])
    setLoading(true)
    setProgress({ done: 0, total: queue.length })

    const publish = () => {
      if (!alive) return
      setItems(
        [...byId.values()]
          .sort((a, b) => b.timestamp - a.timestamp)
          .slice(0, MAX_ITEMS),
      )
    }

    const worker = async () => {
      while (alive) {
        const chat = queue[cursor]
        cursor += 1
        if (!chat) return
        try {
          const list = await onLoadChatMedia(chat.id)
          if (!alive) return
          for (const message of list) {
            if (
              !message.system &&
              (message.type === 'image' || message.type === 'video')
            ) {
              const key = message.mediaHash ? `h:${message.mediaHash}` : `id:${message.id}`
              if (seenMedia.has(key)) continue
              seenMedia.add(key)
              byId.set(message.id, message)
            }
          }
          publish()
        } catch {
          /* A chat without media simply contributes nothing. */
        }
        setProgress((current) => ({
          ...current,
          done: Math.min(current.total, current.done + 1),
        }))
      }
    }

    void Promise.all(Array.from({ length: CONCURRENCY }, worker)).then(() => {
      if (!alive) return
      publish()
      setLoading(false)
    })

    return () => {
      alive = false
    }
  }, [chatKey, onLoadChatMedia])

  return (
    <section className="flex h-full min-w-0 flex-1 flex-col overflow-hidden bg-canvas">
      <header className="flex h-[60px] shrink-0 items-center gap-3 border-b border-panel-border px-4">
        <GlassCard tint={0.55} className="grid size-10 place-items-center rounded-full text-accent">
          <ImageIcon size={19} />
        </GlassCard>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[17px] font-semibold tracking-[-0.02em] text-ink">
            Media
          </h1>
          <p className="truncate text-[12px] text-ink-2">
            {visibleItems.length} {visibleItems.length === 1 ? 'item' : 'items'}
            {loading ? ` · loading ${progress.done}/${progress.total}` : ''}
          </p>
        </div>
      </header>

      <div data-media-scroll className="min-h-0 flex-1 overflow-y-auto p-4">
        {loading && visibleItems.length === 0 ? (
          <div className="flex flex-col items-center gap-3 py-24 text-ink-2">
            <div className="size-4 animate-spin rounded-full border-2 border-line-strong border-t-accent" />
            <p className="text-[12px]">Loading media…</p>
          </div>
        ) : visibleItems.length === 0 ? (
          <div className="py-24 text-center">
            <p className="text-[13px] font-semibold text-ink">No media found</p>
            <p className="mt-1 text-[12px] text-ink-2">
              Photos and videos from your recent chats will appear here.
            </p>
          </div>
        ) : (
          <div
            className={cn(
              'grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] content-start gap-2.5',
            )}
          >
            {visibleItems.map((message) => (
              <MediaTile
                key={message.id}
                message={message}
                load={onLoadMedia}
                onHash={onHash}
                onOpen={() => setOpenId(message.id)}
              />
            ))}
          </div>
        )}
      </div>

      {openIndex >= 0 ? (
        <MediaLightbox
          media={visibleItems}
          index={openIndex}
          load={onLoadMedia}
          chatName="Media"
          onClose={() => setOpenId(null)}
          onNavigate={(index) => {
            const target = visibleItems[index]
            if (target) setOpenId(target.id)
          }}
        />
      ) : null}
    </section>
  )
}
