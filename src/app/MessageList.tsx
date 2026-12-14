import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { ChatInfo, ContactEntry, InteractiveButton, Message } from '../client/types'
import { cn } from '../lib/cn'
import { formatClock, formatDayLabel, normalizeText } from '../lib/time'
import { Avatar } from './Avatar'
import { EmojiSpriteProvider, EmojiText } from './EmojiText'
import { GlassButton, GlassButtonGroup, GlassButtonGroupItem, GlassCard } from '@/components/liquid-glass'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { GlassMenuItem, GlassMenuSeparator } from '@/components/liquid-glass/glass-menu'
import { GlassContextMenu } from './GlassContextMenu'
import {
  GlassDialog,
  GlassDialogClose,
  GlassDialogContent,
  GlassDialogDescription,
  GlassDialogFooter,
  GlassDialogTitle,
} from '@/components/liquid-glass/glass-dialog'
import { GLASS_CARD_PROPS, GLASS_POPOVER_PROPS } from '../lib/glassSurface'
import { Switch } from '@/components/liquid-glass/controls/Switch'
import { notify as toast } from '../lib/notify'
import { toPngBlob } from '../lib/imageBlob'
import { applyLightSkinTone } from '../lib/emojiSkinTone'
import { FAVORITES_CHANGED, addFavoriteSticker } from '../lib/stickerFavorites'
import {
  AlertCircleIcon,
  ArchiveIcon,
  ArrowLeftIcon,
  BanIcon,
  BellIcon,
  BellOffIcon,
  ChatIcon,
  CheckIcon,
  ChevronDownIcon,
  CloseIcon,
  CopyIcon,
  EyeIcon,
  FileTextIcon,
  FlagIcon,
  ForwardIcon,
  HeartIcon,
  ImageIcon,
  InfoIcon,
  LockIcon,
  LogOutIcon,
  MicIcon,
  MoreIcon,
  PauseIcon,
  PencilIcon,
  PhoneIcon,
  PinIcon,
  PlayIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  ShieldIcon,
  SmileIcon,
  StarIcon,
  Ticks,
  TrashIcon,
  UserCircleIcon,
  UserPlusIcon,
  UsersIcon,
  VideoIcon,
  VolumeIcon,
} from './Icons'

type Props = {
  messages: Message[]
  loading: boolean
  // Backwards paging: scrolling near the top asks for the previous page.
  hasOlder?: boolean
  loadingOlder?: boolean
  onLoadOlder?: () => Promise<number>
  typing: boolean
  group: boolean
  announcement?: boolean
  chatName: string
  chatId: string
  selfId?: string
  initialUnread?: number
  query?: string
  // Message-action callbacks owned by the wiring layer (Conversation/App).
  // Async implementations are welcome; failures are left to that layer.
  onReact?: (messageId: string, emoji: string | false) => void | Promise<void>
  onReply?: (message: Message) => void
  onReplyButton?: (message: Message, button: InteractiveButton) => void | Promise<void>
  onEdit?: (message: Message) => void
  onRetryMessage?: (message: Message) => void | Promise<void>
  onDismissFailed?: (message: Message) => void
  onDelete?: (message: Message, revoke: boolean) => void | Promise<void>
  onToggleStar?: (message: Message) => void | Promise<void>
  onShowInfoMsg?: (message: Message) => void
  onLoadMedia?: (messageId: string) => Promise<string | null>
  onLoadStickerAudio?: (messageId: string) => Promise<string | null>
  onMarkPlayed?: (messageId: string) => void
  allMedia?: Message[] | null
  searchJump?: { id: string; token: number } | null
  onForward?: (message: Message) => void
  onPinMessage?: (message: Message) => void
  onReport?: (message: Message) => void
  onMessageAuthor?: (message: Message) => void
  onReplyPrivately?: (message: Message) => void
  onGetChatInfo?: (chatId: string) => Promise<ChatInfo>
  onShowParticipant?: (id: string, name?: string) => void
  avatars?: Record<string, string | null>
  onRequestAvatar?: (id: string) => void
  // A lightbox request coming from the info card (which lives in the header,
  // outside this component): the id is opened here, where the lightbox state
  // and the full media list live, then cleared by the parent.
  openMediaRequest?: string | null
  onOpenMediaHandled?: () => void
}

type Item =
  | { kind: 'day'; key: string; label: string }
  | { kind: 'unread'; key: string; count: number }
  | { kind: 'message'; message: Message }

type MediaLoader = (messageId: string) => Promise<string | null>

type MessageReactionGroup = NonNullable<Message['reactions']>[number]

// QuotedMessage does not carry the quoted message id yet in every client;
// read it defensively so the jump-to-quote works as soon as a client sends it.
type QuotedWithId = {
  id?: string
  messageId?: string
  quotedId?: string
  quotedMsgId?: string
}

// English labels are what gets rendered. Legacy Portuguese bodies are kept
// only so generic media bodies from older clients still match (never shown).
const MEDIA_LABELS = ['Photo', 'Video', 'Voice message', 'Document', 'Sticker']
const LEGACY_MEDIA_LABELS = ['Foto', 'Vídeo', 'Mensagem de voz', 'Documento', 'Figurinha']
const GENERIC_MEDIA_BODIES = new Set([...MEDIA_LABELS, ...LEGACY_MEDIA_LABELS])

const QUICK_REACTIONS = ['❤️', '😂', '😮', '😢', '🙏', '👍', '🔥', '👏'].map(applyLightSkinTone)

// Local subset (~48) for the expanded reaction grid. Deliberately not shared
// with the Composer picker, which owns its own list.
const REACTION_EMOJIS = [
  '😀', '😁', '😂', '🤣', '😊', '😍', '😘', '😎', '🤔', '😴', '😢', '😭', '😡', '🥺', '😬', '🫠',
  '👍', '👎', '👏', '🙏', '💪', '🤝', '👀', '🫡', '🔥', '❤️', '💔', '💯', '🎉', '🎂', '🍕', '🍺',
  '⚽', '🚗', '💡', '📱', '💻', '🎵', '❓', '❗', '✅', '⭐', '💰', '🎁', '🌹', '☀️', '🌙', '⚡',
].map(applyLightSkinTone)

function copyableText(message: Message): string | null {
  const value = message.body
  if (!value || GENERIC_MEDIA_BODIES.has(value)) return null
  return value
}

function reactionsOf(message: Message): MessageReactionGroup[] {
  const groups = message.reactions
  if (!Array.isArray(groups)) return []
  return groups.filter(
    (group) => !!group && typeof group.emoji === 'string' && group.count > 0,
  )
}

function quotedAuthorLabel(
  quoted: NonNullable<Message['quoted']>,
  fallbackName?: string,
): string {
  return quoted.fromMe ? 'You' : quoted.authorName || fallbackName || 'Participant'
}

function quotedTargetId(message: Message): string | null {
  const quoted = message.quoted as (NonNullable<Message['quoted']> & QuotedWithId) | undefined
  return quoted?.id ?? quoted?.messageId ?? quoted?.quotedId ?? quoted?.quotedMsgId ?? null
}

// Group author colours (WhatsApp Web parity): a rotating palette of 12 hues,
// picked by hashing the author so the same participant keeps the same colour
// across messages. Each entry has a light-theme tone legible on the incoming
// bubble and a brighter dark-theme tone for the dark bubble.
const AUTHOR_COLORS = [
  'text-[#c62828] dark:text-[#ef9a9a]',
  'text-[#e65100] dark:text-[#ffab91]',
  'text-[#ef6c00] dark:text-[#ffb74d]',
  'text-[#2e7d32] dark:text-[#81c784]',
  'text-[#00695c] dark:text-[#4db6ac]',
  'text-[#00838f] dark:text-[#4dd0e1]',
  'text-[#1565c0] dark:text-[#64b5f6]',
  'text-[#283593] dark:text-[#7986cb]',
  'text-[#4527a0] dark:text-[#9575cd]',
  'text-[#6a1b9a] dark:text-[#ba68c8]',
  'text-[#ad1457] dark:text-[#f06292]',
  'text-[#6d4c41] dark:text-[#bcaaa4]',
]

function authorColorClass(seed: string): string {
  let hash = 0
  for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return AUTHOR_COLORS[hash % AUTHOR_COLORS.length]
}

// Stable sender identity for the author colour and for bubble grouping: the
// author id when the client sends one (so a rename does not recolor the
// participant), else the display name. Outgoing messages often carry
// neither; both sides of a fromMe comparison then share the fallback and
// still group together.
function messageAuthorKey(message: Message): string {
  return message.author || message.authorName || 'Participant'
}

// Two messages belong to the same visual group only when they come from the
// same side and sender. Outgoing messages are always the same sender: their
// raw author/notifyName fields vary between messages, which used to split
// consecutive own bubbles into separate groups and produce uneven gaps.
function bareAuthorId(value: string | undefined): string {
  return (value ?? '').split('@')[0].split(':')[0]
}

function sameBubbleAuthor(a: Message, b: Message): boolean {
  if (a.fromMe && b.fromMe) return true
  // The same person can arrive as @lid in one message and @c.us in the next
  // (and group ids carry a device suffix). Compare the bare ids first, then
  // fall back to the display name so one sender never splits into two gaps.
  const aId = bareAuthorId(a.author)
  const bId = bareAuthorId(b.author)
  if (aId && bId && aId === bId) return true
  const aName = (a.authorName || '').trim().toLowerCase()
  const bName = (b.authorName || '').trim().toLowerCase()
  if (aName && bName) return aName === bName
  return messageAuthorKey(a) === messageAuthorKey(b)
}

// Small bubble tail (WhatsApp Web parity): drawn only on the first bubble of
// a group. A one-to-one incoming bubble and every outgoing bubble carry it at
// the bottom outer corner; a group bubble carries it at the top outer corner,
// beside the sender avatar and name. The tail corner itself stays square (see
// the bubble classes in MessageList) so the tail merges into the bubble
// edge-to-edge; grouped follow-ups keep that square corner with no tail,
// leaving a straight outer edge down the group. The path fill tracks the
// bubble token.
function BubbleTail({ outgoing, top = false }: { outgoing: boolean; top?: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 8 13"
      className={cn(
        'pointer-events-none absolute h-[13px] w-2',
        top ? 'top-0' : 'bottom-0',
        outgoing ? '-right-[7px]' : '-left-[7px]',
      )}
    >
      <path
        d={
          top
            ? 'M8 13C6 7 3 3 0 0h8Z'
            : outgoing
              ? 'M0 0C2 6 5 10 8 13H0Z'
              : 'M8 0C6 6 3 10 0 13h8Z'
        }
        className={outgoing ? 'fill-out' : 'fill-bubble'}
      />
    </svg>
  )
}

// The Message model does not carry media dimensions yet in every client;
// read them defensively (same pattern as quotedTargetId) so a client that
// sends width/height gets a reserved aspect ratio, and everyone else falls
// back to the media's intrinsic ratio.
type MediaSizedMessage = { width?: number; height?: number }

function mediaDimensions(message: Message): { width: number; height: number } | null {
  const { width, height } = message as Message & MediaSizedMessage
  if (
    typeof width === 'number' &&
    typeof height === 'number' &&
    Number.isFinite(width) &&
    Number.isFinite(height) &&
    width > 0 &&
    height > 0
  ) {
    return { width, height }
  }
  return null
}

const URL_RE = /((?:https?:\/\/|www\.)[^\s<>"']+|[^\s<>"']+@[^\s<>"']+\.[^\s<>"']+)/g

function trimTrailingPunctuation(url: string): string {
  let end = url.length
  while (end > 0 && /[.,;:!?]/.test(url[end - 1])) end -= 1
  while (end > 0 && url[end - 1] === ')' && !url.slice(0, end).includes('(')) end -= 1
  while (end > 0 && (url[end - 1] === ']' || url[end - 1] === '}')) end -= 1
  return url.slice(0, end)
}

function linksInBody(body: string): string[] {
  const found: string[] = []
  for (const match of body.matchAll(URL_RE)) {
    const url = trimTrailingPunctuation(match[0])
    if (url) found.push(url)
  }
  return found
}

type MentionTarget = { id: string; name: string }
type MentionResolver = (digits: string) => MentionTarget | null

function TextWithMentions({
  text,
  query,
  resolveMention,
  onMentionClick,
}: {
  text: string
  query?: string
  resolveMention?: MentionResolver
  onMentionClick?: (target: MentionTarget) => void
}) {
  if (!resolveMention) return <Highlighted text={text} query={query} />
  const parts: Array<{ text: string } | { mention: MentionTarget }> = []
  let last = 0
  for (const match of text.matchAll(/@(\d{5,})/g)) {
    const start = match.index ?? 0
    const target = resolveMention(match[1])
    if (start > last) parts.push({ text: text.slice(last, start) })
    if (target) parts.push({ mention: target })
    else parts.push({ text: match[0] })
    last = start + match[0].length
  }
  if (last < text.length) parts.push({ text: text.slice(last) })
  return (
    <>
      {parts.map((part, index) =>
        'mention' in part ? (
          <button
            key={index}
            type="button"
            data-mention=""
            title={`Open ${part.mention.name} info`}
            onClick={(event) => {
              event.stopPropagation()
              onMentionClick?.(part.mention)
            }}
            className="inline cursor-pointer font-medium text-accent hover:underline"
          >
            @{part.mention.name}
          </button>
        ) : (
          <Highlighted key={index} text={part.text} query={query} />
        ),
      )}
    </>
  )
}

function MessageText({
  text,
  query,
  resolveMention,
  onMentionClick,
}: {
  text: string
  query?: string
  resolveMention?: MentionResolver
  onMentionClick?: (target: MentionTarget) => void
}) {
  const parts: Array<{ text: string; url?: string }> = []
  let last = 0
  for (const match of text.matchAll(URL_RE)) {
    const start = match.index
    const url = trimTrailingPunctuation(match[0])
    if (start > last) parts.push({ text: text.slice(last, start) })
    parts.push({ text: url, url })
    last = start + url.length
  }
  if (last < text.length) parts.push({ text: text.slice(last) })

  return (
    <>
      {parts.map((part, index) => {
        if (!part.url) {
          return (
            <TextWithMentions
              key={index}
              text={part.text}
              query={query}
              resolveMention={resolveMention}
              onMentionClick={onMentionClick}
            />
          )
        }
        const href = part.url.includes('@') && !part.url.includes('://') && !part.url.startsWith('www.')
          ? `mailto:${part.url}`
          : part.url.startsWith('www.')
            ? `https://${part.url}`
            : part.url
        return (
          <a
            key={index}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-current underline decoration-current/50 underline-offset-2 hover:decoration-current"
          >
            <Highlighted text={part.text} query={query} />
          </a>
        )
      })}
    </>
  )
}

function copyMessageText(message: Message) {
  const value = copyableText(message)
  if (!value) {
    toast.info('Nothing to copy in this message')
    return
  }
  void navigator.clipboard
    ?.writeText(value)
    .then(() => toast.success('Message copied'))
    .catch(() => toast.error('Could not copy'))
}
function Highlighted({ text, query }: { text: string; query?: string }) {
  const term = query?.trim()
  if (!term) return <FormattedText text={text} />
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const parts = text.split(new RegExp(`(${escaped})`, 'ig'))
  return (
    <>
      {parts.map((part, index) =>
        part.toLowerCase() === term.toLowerCase() ? (
          <mark
            key={index}
            className="rounded-sm bg-amber-300/60 text-inherit dark:bg-amber-400/40"
          >
            {part}
          </mark>
        ) : (
          <EmojiText key={index} text={part} />
        ),
      )}
    </>
  )
}

// WhatsApp's own inline formatting: *bold*, _italic_, ~strike~ and ```mono```.
// Announcement posts lean on this heavily, and raw asterisks in a bubble look
// nothing like native WhatsApp. A marker needs to hug its text, as in native.
const WHATSAPP_FORMAT_RE =
  /(```[\s\S]+?```|\*(?!\s)[^*\n]+?(?<!\s)\*|_(?!\s)[^_\n]+?(?<!\s)_|~(?!\s)[^~\n]+?(?<!\s)~)/g

function FormattedText({ text, depth = 0 }: { text: string; depth?: number }) {
  if (!text) return null
  const parts: ReactNode[] = []
  let last = 0
  for (const match of text.matchAll(WHATSAPP_FORMAT_RE)) {
    const raw = match[0]
    const start = match.index ?? 0
    if (start > last) parts.push(<EmojiText key={`t-${start}`} text={text.slice(last, start)} />)
    const inner = raw.slice(raw.startsWith('```') ? 3 : 1, raw.startsWith('```') ? -3 : -1)
    if (raw.startsWith('```')) {
      parts.push(
        <code
          key={`c-${start}`}
          className="rounded bg-black/10 px-1 py-px font-mono text-[0.95em] dark:bg-white/10"
        >
          {inner}
        </code>,
      )
    } else {
      const nested =
        depth < 1 ? <FormattedText text={inner} depth={depth + 1} /> : <EmojiText text={inner} />
      if (raw.startsWith('*')) {
        parts.push(
          <strong key={`b-${start}`} className="font-bold">
            {nested}
          </strong>,
        )
      } else if (raw.startsWith('_')) {
        parts.push(
          <em key={`i-${start}`} className="italic">
            {nested}
          </em>,
        )
      } else {
        parts.push(
          <del key={`s-${start}`} className="line-through opacity-80">
            {nested}
          </del>,
        )
      }
    }
    last = start + raw.length
  }
  if (last < text.length) parts.push(<EmojiText key={`t-${last}`} text={text.slice(last)} />)
  return <>{parts}</>
}

function MediaImage({
  messageId,
  load,
  sticker = false,
  compact = false,
  fill = false,
  alt,
  width,
  height,
  onOpen,
  replaySeq = 0,
}: {
  messageId: string
  load?: MediaLoader
  sticker?: boolean
  // Media-only bubble: the picture sits edge-to-edge (3px inset) and its
  // timestamp is overlaid, so it must not add a margin or a wide box.
  compact?: boolean
  // With a caption the photo should fill the bubble width so the text below
  // does not leave an empty strip beside a narrower picture.
  fill?: boolean
  alt: string
  // Natural media size from the model, when the client sends it. Drives an
  // inline aspect-ratio so height follows the source ratio without crop;
  // absent dimensions leave the intrinsic ratio in charge.
  width?: number
  height?: number
  // Opens the media lightbox (photos only; stickers stay non-clickable).
  onOpen?: () => void
  // Incremented to restart an animated WebP sticker from frame 0.
  replaySeq?: number
}) {
  const [url, setUrl] = useState<string | null>(null)
  const [tried, setTried] = useState(false)
  const [replayUrl, setReplayUrl] = useState<string | null>(null)
  const replayUrlRef = useRef<string | null>(null)

  useEffect(() => {
    if (!load) return
    let alive = true
    let attempt = 0
    let timer: number | undefined
    const attemptLoad = () => {
      load(messageId)
        .then((value) => {
          if (!alive) return
          if (value) {
            setUrl(value)
            setTried(true)
            return
          }
          if (attempt < 2) {
            attempt += 1
            timer = window.setTimeout(attemptLoad, 900)
            return
          }
          setTried(true)
        })
        .catch(() => {
          if (!alive) return
          if (attempt < 2) {
            attempt += 1
            timer = window.setTimeout(attemptLoad, 900)
            return
          }
          setTried(true)
        })
    }
    attemptLoad()
    return () => {
      alive = false
      if (timer) window.clearTimeout(timer)
    }
  }, [messageId, load])

  useEffect(() => {
    setReplayUrl(null)
    return () => {
      if (replayUrlRef.current) {
        URL.revokeObjectURL(replayUrlRef.current)
        replayUrlRef.current = null
      }
    }
  }, [url])

  useEffect(() => {
    if (!sticker || !url || !replaySeq) return
    let alive = true
    void fetch(url)
      .then((res) => res.blob())
      .then((blob) => {
        if (!alive) return
        const fresh = URL.createObjectURL(blob)
        const prev = replayUrlRef.current
        replayUrlRef.current = fresh
        setReplayUrl(fresh)
        if (prev) {
          window.requestAnimationFrame(() => URL.revokeObjectURL(prev))
        }
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [sticker, url, replaySeq])

  const aspectRatio =
    width && height && width > 0 && height > 0 ? `${width} / ${height}` : undefined

  if (url) {
    // Stickers render bubble-less at the MessageList level; this branch only
    // sizes the artwork itself (~180px, no crop, no rounding of the die-cut).
    if (sticker) {
      return (
        <img
          src={replayUrl ?? url}
          alt={alt}
          draggable={false}
          className="block size-45 object-contain"
        />
      )
    }
    // Photo in the bubble: proportional containment without crop (no w-full /
    // object-cover), auto width up to 330px and automatic height, so the
    // bubble shrinks to fit a small photo instead of stretching to 520px.
    // A model-provided size reserves the ratio inline; otherwise the
    // intrinsic ratio governs.
    const photo = (
      <img
        src={url}
        alt={alt}
        draggable={false}
        style={aspectRatio ? { aspectRatio } : undefined}
        className={cn(
          'block h-auto max-h-[420px] max-w-full rounded-md object-contain',
          fill ? 'w-full' : 'w-auto',
        )}
      />
    )
    // w-fit makes the bubble follow the artwork instead of the picture's
    // intrinsic width: a 330px-wide image no longer leaves 190px of empty
    // bubble beside it. A caption needs the full width so it starts below a
    // full-width picture, not inside a narrower column.
    const frameClassName = cn(
      'block max-w-[330px]',
      fill ? 'w-full' : 'w-fit',
      !compact && 'mb-1',
    )
    if (!onOpen) return <div className={frameClassName}>{photo}</div>
    return (
      <button
        type="button"
        aria-label="View photo"
        title="View photo"
        onClick={onOpen}
        className={cn(
          frameClassName,
          'cursor-zoom-in rounded-md outline-none focus-visible:ring-2 focus-visible:ring-accent',
        )}
      >
        {photo}
      </button>
    )
  }

  // With model dimensions the placeholder already takes the final photo's
  // box (proportional width capped at 330px, floored so the label fits), so
  // the bubble does not jump from the fixed 256px box when the photo lands.
  const placeholderStyle =
    !sticker && aspectRatio && width
      ? { aspectRatio, width: `min(330px, max(200px, ${width}px))` }
      : undefined
  const placeholderClassName = cn(
    'grid place-items-center text-[11px] text-current opacity-60 dark:bg-white/10',
    sticker
      ? 'size-45 rounded-xl bg-black/10'
      : placeholderStyle
        ? 'max-w-full rounded-md bg-black/10'
        : 'h-40 w-64 max-w-full rounded-md bg-black/10',
    !sticker && !compact && 'mb-1',
  )
  const placeholderLabel = tried
    ? sticker
      ? 'Sticker'
      : 'Media unavailable'
    : sticker
      ? 'Loading sticker…'
      : 'Loading media…'

  // A photo that is still loading can already be opened; the lightbox then
  // performs (and shows the state of) its own load.
  if (!sticker && onOpen) {
    return (
      <button
        type="button"
        aria-label="View photo"
        style={placeholderStyle}
        onClick={onOpen}
        className={cn(placeholderClassName, 'cursor-zoom-in')}
      >
        {placeholderLabel}
      </button>
    )
  }

  return (
    <div style={placeholderStyle} className={placeholderClassName}>
      {placeholderLabel}
    </div>
  )
}

function MediaVideo({
  messageId,
  load,
  gif = false,
  compact = false,
  width,
  height,
  duration,
  size,
  onOpen,
}: {
  messageId: string
  load?: MediaLoader
  gif?: boolean
  // Media-only bubble: no caption, so the player is flush with the 3px inset
  // and its timestamp is overlaid.
  compact?: boolean
  // Natural media size from the model, when sent (see MediaImage): reserves
  // the ratio inline instead of letting the player stretch to the bubble.
  width?: number
  height?: number
  // Seconds and bytes from the model, shown before anything is downloaded.
  duration?: number
  size?: number
  // Opens the media lightbox, which loads and plays the video fullscreen.
  onOpen?: () => void
}) {
  const [url, setUrl] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [visible, setVisible] = useState(false)
  const boxRef = useRef<HTMLDivElement | HTMLButtonElement | null>(null)

  // Small videos preload once on screen so the bubble shows a real first
  // frame instead of a grey box; large ones wait for a tap, like native.
  const autoLoad = gif || (size !== undefined && size <= VIDEO_PREVIEW_MAX_BYTES)

  useEffect(() => {
    if (!autoLoad || visible) return
    const element = boxRef.current
    if (!element) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true)
          observer.disconnect()
        }
      },
      { rootMargin: '400px' },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [autoLoad, visible])

  useEffect(() => {
    if (!visible || !load || url) return
    let alive = true
    void load(messageId)
      .then((value) => {
        if (alive && value) setUrl(value)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [visible, load, messageId, url])

  // Final box from the model size: fits 330x288, never narrower than 160px.
  const box =
    width && height && width > 0 && height > 0
      ? (() => {
          const scale = Math.min(330 / width, 288 / height, 1)
          return {
            width: Math.max(160, Math.round(width * scale)),
            height: Math.max(90, Math.round(height * scale)),
          }
        })()
      : null
  const boxStyle = box ? { width: `${box.width}px`, height: `${box.height}px` } : undefined
  const badges = (
    <>
      {!gif ? (
        <span className="pointer-events-none absolute inset-0 grid place-items-center">
          <span className="grid size-11 place-items-center rounded-full bg-black/50 text-white backdrop-blur-sm">
            <PlayIcon size={18} className="translate-x-[1px]" />
          </span>
        </span>
      ) : null}
      {duration || gif ? (
        <span className="pointer-events-none absolute top-1.5 left-1.5 flex items-center gap-1 rounded-full bg-black/45 px-1.5 py-0.5 text-[10px] leading-none text-white tabular-nums">
          {gif ? 'GIF' : <><VideoIcon size={10} />{formatAudioTime(duration ?? 0)}</>}
        </span>
      ) : null}
    </>
  )

  if (url) {
    // The bubble is a poster: the first frame, a play badge and the length.
    // Playback happens in the viewer, which owns the controls.
    return (
      <div
        ref={(element) => {
          boxRef.current = element
        }}
        style={boxStyle}
        onClick={onOpen}
        className={cn(
          'relative block max-w-full overflow-hidden rounded-md bg-black/20',
          !box && 'w-fit max-w-[330px]',
          onOpen && 'cursor-zoom-in',
          !compact && 'mb-1',
        )}
      >
        <video
          autoPlay={gif}
          loop={gif}
          muted
          playsInline
          preload="metadata"
          src={url}
          onError={() => {
            setUrl(null)
            setFailed(true)
          }}
          className={cn('block rounded-md', box ? 'size-full object-cover' : 'max-h-72 max-w-full')}
        />
        {badges}
      </div>
    )
  }

  return (
    <button
      ref={(element) => {
        boxRef.current = element
      }}
      type="button"
      style={boxStyle}
      disabled={busy || (!load && !onOpen)}
      onClick={() => {
        // With a lightbox wired up, the tap opens the viewer (which loads
        // the video via onLoadMedia) instead of loading inline here.
        if (onOpen) {
          onOpen()
          return
        }
        if (!load) return
        setBusy(true)
        void load(messageId)
          .then((value) => {
            if (value) setUrl(value)
            else setFailed(true)
          })
          .catch(() => setFailed(true))
          .finally(() => setBusy(false))
      }}
      className={cn(
        'relative flex max-w-full flex-col items-center justify-end gap-1.5 rounded-md bg-black/25 pb-2 text-[11px] text-white dark:bg-white/10',
        !box && 'h-28 w-56',
        !compact && 'mb-1',
      )}
    >
      {badges}
      <span className="relative rounded-full bg-black/40 px-2 py-0.5">
        {failed
          ? 'Video unavailable'
          : busy
            ? 'Loading video…'
            : size
              ? formatBytes(size)
              : 'Video'}
      </span>
    </button>
  )
}

const VIDEO_PREVIEW_MAX_BYTES = 16 * 1024 * 1024

function formatBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} kB`
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`
}

function MediaDocument({
  message,
  load,
}: {
  message: Message
  load?: MediaLoader
}) {
  const [url, setUrl] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const displayName =
    message.filename || (GENERIC_MEDIA_BODIES.has(message.body) ? 'Document' : message.body)
  const extension = /\.([a-z0-9]{1,5})$/i.exec(displayName)?.[1]?.toUpperCase()
  const details = [
    message.pageCount
      ? `${message.pageCount} ${message.pageCount === 1 ? 'page' : 'pages'}`
      : null,
    extension ?? null,
    message.size ? formatBytes(message.size) : null,
  ]
    .filter(Boolean)
    .join(' · ')

  const [failed, setFailed] = useState(false)

  function save(href: string) {
    const anchor = document.createElement('a')
    anchor.href = href
    anchor.download = displayName
    anchor.click()
  }

  // One tap downloads: load when needed, then save straight away.
  async function act() {
    if (url) {
      save(url)
      return
    }
    if (!load) return
    setBusy(true)
    setFailed(false)
    try {
      const value = await load(message.id)
      if (value) {
        setUrl(value)
        save(value)
      } else {
        setFailed(true)
      }
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <span className="mb-1 flex items-center gap-2.5 rounded-xl bg-black/[0.06] px-3 py-2 dark:bg-white/[0.08]">
      <FileTextIcon size={20} className="shrink-0 opacity-70" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[12.5px] font-medium">{displayName}</span>
        <span className="block text-[10.5px] opacity-60">
          {failed ? 'Download failed' : details || 'Document'}
        </span>
      </span>
      <button
        type="button"
        disabled={busy}
        aria-label={`Download ${displayName}`}
        title="Download"
        onClick={() => void act()}
        className="grid size-8 shrink-0 place-items-center rounded-full bg-black/10 dark:bg-white/15"
      >
        {busy ? (
          <span className="size-3.5 animate-spin rounded-full border-2 border-current/30 border-t-current" />
        ) : (
          <DownloadIcon size={15} />
        )}
      </button>
    </span>
  )
}

// Local glyphs for the lightbox: Icons.tsx has no download/chevron-left/
// right marks and stays out of this change's scope, so they are drawn here
// in the same 24px stroke style.
function ChevronLeftIcon({ size = 20, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <polyline points="14 6 8 12 14 18" />
    </svg>
  )
}

function ChevronRightIcon({ size = 20, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <polyline points="10 6 16 12 10 18" />
    </svg>
  )
}

function DownloadIcon({ size = 18, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M12 3v11" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="4" y1="20" x2="20" y2="20" />
    </svg>
  )
}

function mediaFileExtension(message: Message): string {
  const mime = message.mimetype?.toLowerCase() ?? ''
  if (mime.includes('png')) return '.png'
  if (mime.includes('webp')) return '.webp'
  if (mime.includes('gif')) return '.gif'
  if (mime.includes('mp4')) return '.mp4'
  if (mime.includes('quicktime') || mime.includes('mov')) return '.mov'
  if (mime.includes('webm')) return '.webm'
  if (mime.includes('jpeg') || mime.includes('jpg')) return '.jpg'
  return message.type === 'video' ? '.mp4' : '.jpg'
}

// Fullscreen media viewer over the conversation. `media` is every image and
// video of the chat in conversation order; prev/next walk that list (and
// stop at its ends). The current item's URL comes from onLoadMedia - the
// same cached loader the bubbles use - and is reused as-is for download.
// No forward/reply actions in this wave.
function MediaStripThumb({
  message,
  load,
  active,
  onClick,
}: {
  message: Message
  load?: MediaLoader
  active: boolean
  onClick: () => void
}) {
  const [url, setUrl] = useState<string | null>(null)
  const isVideo = message.type === 'video'

  useEffect(() => {
    if (!load || isVideo) return
    let alive = true
    void load(message.id)
      .then((value) => {
        if (alive) setUrl(value)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [message.id, load, isVideo])

  return (
    <button
      type="button"
      aria-label={active ? 'Current media' : 'Open media'}
      title={active ? 'Current media' : 'Open media'}
      onClick={onClick}
      className={cn(
        'relative size-14 shrink-0 overflow-hidden rounded-lg border transition-all duration-150 outline-none focus-visible:ring-2 focus-visible:ring-white',
        active
          ? 'z-10 scale-110 border-white ring-2 ring-white'
          : 'border-white/20 opacity-60 hover:opacity-100',
      )}
    >
      {isVideo ? (
        <span className="grid size-full place-items-center bg-black/70 text-white">
          <PlayIcon size={18} />
        </span>
      ) : url ? (
        <img src={url} alt="" draggable={false} className="size-full object-cover" />
      ) : (
        <span className="block size-full bg-white/10" />
      )}
      {isVideo ? (
        <span className="absolute right-1 bottom-1 rounded bg-black/70 px-1 py-px text-[8px] font-semibold text-white">
          VIDEO
        </span>
      ) : null}
    </button>
  )
}


export function MediaLightbox({
  media,
  index,
  load,
  chatName,
  onClose,
  onNavigate,
}: {
  media: Message[]
  index: number
  load?: MediaLoader
  chatName: string
  onClose: () => void
  onNavigate: (index: number) => void
}) {
  const [url, setUrl] = useState<string | null>(null)
  const [tried, setTried] = useState(false)
  const dialogRef = useRef<HTMLDivElement>(null)

  const current = media[index]
  const currentId = current?.id
  const hasPrevious = index > 0
  const hasNext = index < media.length - 1

  // Move focus out of the chat image button that opened the viewer. Without
  // this, the message stays focus-within and its hover actions remain mounted
  // above the viewer, which can swallow the first click on the arrows.
  useEffect(() => {
    dialogRef.current?.focus({ preventScroll: true })
  }, [])

  useEffect(() => {
    const element = dialogRef.current
    if (!element) return
    const onKeyDown = (event: KeyboardEvent) => {
      // The app root stops every non-Escape key so WhatsApp's hidden native
      // shortcuts cannot react. Listen on the focused dialog itself, which is
      // reached before that root handler, instead of on window.
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      } else if (event.key === 'ArrowLeft' && hasPrevious) {
        event.preventDefault()
        onNavigate(index - 1)
      } else if (event.key === 'ArrowRight' && hasNext) {
        event.preventDefault()
        onNavigate(index + 1)
      }
    }
    element.addEventListener('keydown', onKeyDown)
    return () => element.removeEventListener('keydown', onKeyDown)
  }, [hasNext, hasPrevious, index, onClose, onNavigate])

  useEffect(() => {
    setUrl(null)
    setTried(false)
    if (!currentId || !load) {
      setTried(true)
      return
    }
    let alive = true
    void load(currentId)
      .then((value) => {
        if (!alive) return
        setUrl(value)
        setTried(true)
      })
      .catch(() => {
        if (alive) setTried(true)
      })
    return () => {
      alive = false
    }
  }, [currentId, load])

  if (!current) return null

  const isVideo = current.type === 'video'
  const isGif = isVideo && (current.isGif === true || (current.mimetype?.includes('gif') ?? false))
  const authorLabel = current.fromMe
    ? 'You'
    : current.authorName || chatName || 'Participant'
  const caption =
    current.body && !GENERIC_MEDIA_BODIES.has(current.body) ? current.body : null
  const dateLabel = `${formatDayLabel(current.timestamp)} · ${formatClock(current.timestamp)}`

  function showPrevious() {
    if (hasPrevious) onNavigate(index - 1)
  }

  function showNext() {
    if (hasNext) onNavigate(index + 1)
  }

  const downloadName = `media-${index + 1}${mediaFileExtension(current)}`

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label="Media viewer"
      tabIndex={-1}
      className="fixed inset-0 z-[70] flex flex-col bg-black/95 text-white outline-none"
    >
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="absolute inset-0 cursor-default"
      />
      <header className="relative z-10 flex items-center gap-3 px-4 py-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[14px] font-semibold">{authorLabel}</p>
          <p className="text-[11.5px] text-white/60">{dateLabel}</p>
        </div>
        <span className="text-[12px] tabular-nums text-white/70">
          {index + 1} of {media.length}
        </span>
        {url ? (
          <GlassButton
            asChild
            size="md"
            material="tinted"
            className="w-10 !px-0 bg-neutral-800 text-white"
          >
            <a
              href={url}
              download={downloadName}
              aria-label="Download media"
              title="Download"
            >
              <DownloadIcon size={17} />
            </a>
          </GlassButton>
        ) : (
          <GlassButton
            aria-label="Download media"
            title="Download"
            icon={<DownloadIcon size={17} />}
            size="md"
            material="tinted"
            disabled
            className="w-10 !px-0 bg-neutral-800 text-white"
          />
        )}
        <GlassButton
          aria-label="Close viewer"
          title="Close"
          icon={<CloseIcon size={16} />}
          size="md"
          material="tinted"
          onClick={onClose}
          className="w-10 !px-0 bg-neutral-800 text-white"
        />
      </header>

      {/* pointer-events-none lets clicks on the empty area fall through to
          the backdrop button (close); media and nav buttons opt back in. */}
      <div className="pointer-events-none relative z-10 flex min-h-0 flex-1 items-center justify-center px-16 pb-2">
        <div className="pointer-events-auto absolute top-1/2 left-4 -translate-y-1/2">
          <GlassButton
            aria-label="Previous media"
            title="Previous media"
            disabled={!hasPrevious}
            onClick={showPrevious}
            icon={<ChevronLeftIcon size={20} />}
            size="md"
            material="tinted"
            className="w-10 !px-0 bg-neutral-800 text-white"
          />
        </div>
        {url ? (
          isVideo ? (
            isGif ? (
              <video
                key={current.id}
                autoPlay
                loop
                muted
                playsInline
                src={url}
                aria-label={caption ?? 'Video'}
                className="pointer-events-auto max-h-full max-w-full rounded-xl object-contain"
              />
            ) : (
              <video
                key={current.id}
                controls
                autoPlay
                playsInline
                preload="metadata"
                src={url}
                aria-label={caption ?? 'Video'}
                className="pointer-events-auto max-h-full max-w-full rounded-xl object-contain"
              />
            )
          ) : (
            <img
              key={current.id}
              src={url}
              alt={caption ?? 'Photo'}
              draggable={false}
              className="pointer-events-auto max-h-full max-w-full rounded-xl object-contain"
            />
          )
        ) : (
          <p className="text-[13px] text-white/70">
            {tried ? 'Media unavailable' : 'Loading media…'}
          </p>
        )}
        <div className="pointer-events-auto absolute top-1/2 right-4 -translate-y-1/2">
          <GlassButton
            aria-label="Next media"
            title="Next media"
            disabled={!hasNext}
            onClick={showNext}
            icon={<ChevronRightIcon size={20} />}
            size="md"
            material="tinted"
            className="w-10 !px-0 bg-neutral-800 text-white"
          />
        </div>
      </div>

      <div
        aria-label="Media carousel"
        className="relative z-10 flex items-center justify-center gap-2 bg-gradient-to-t from-black/30 to-transparent px-3 pb-2"
      >
        <button
          type="button"
          aria-label="Previous media in carousel"
          title="Previous media"
          disabled={!hasPrevious}
          onClick={showPrevious}
          className="grid size-8 shrink-0 place-items-center rounded-full border border-white/15 bg-white/10 text-white backdrop-blur-md transition-colors hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <ArrowLeftIcon size={14} />
        </button>
        <div className="flex items-center justify-center gap-1.5">
          {Array.from({ length: 9 }, (_, slot) => {
            const offset = slot - 4
            const target = index + offset
            const item = media[target]
            if (!item) {
              return (
                <span
                  key={`empty-${slot}`}
                  aria-hidden="true"
                  className="size-14 shrink-0"
                />
              )
            }
            return (
              <MediaStripThumb
                key={item.id}
                message={item}
                load={load}
                active={offset === 0}
                onClick={() => onNavigate(target)}
              />
            )
          })}
        </div>
        <button
          type="button"
          aria-label="Next media in carousel"
          title="Next media"
          disabled={!hasNext}
          onClick={showNext}
          className="grid size-8 shrink-0 place-items-center rounded-full border border-white/15 bg-white/10 text-white backdrop-blur-md transition-colors hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <ArrowLeftIcon size={14} className="rotate-180" />
        </button>
      </div>

      <footer className="relative z-10 px-6 pt-1 pb-5 text-center">
        {caption ? (
          <p className="mx-auto max-w-2xl text-[14px] leading-snug break-words whitespace-pre-wrap text-white/90">
            {caption}
          </p>
        ) : null}
      </footer>
    </div>
  )
}

function formatAudioTime(seconds: number) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00'
  const minutes = Math.floor(seconds / 60)
  const rest = Math.floor(seconds % 60)
  return `${minutes}:${String(rest).padStart(2, '0')}`
}

function MediaAudio({
  messageId,
  load,
  senderName,
  senderId,
  senderPicture,
  avatarPosition = 'end',
  played = false,
  onPlayed,
  fromMe,
  timeLabel,
  ack,
  starred = false,
  knownDuration,
  waveform,
}: {
  messageId: string
  load?: MediaLoader
  senderName: string
  senderId: string
  senderPicture?: string | null
  avatarPosition?: 'start' | 'end' | 'none'
  played?: boolean
  onPlayed?: () => void
  fromMe: boolean
  // Pre-formatted clock label for this message (see formatClock at the call site).
  timeLabel: string
  ack: number
  starred?: boolean
  // Duration (seconds) and waveform from the model, known before download.
  knownDuration?: number
  waveform?: number[]
}) {
  const [url, setUrl] = useState<string | null>(null)
  const [tried, setTried] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [mediaDuration, setDuration] = useState(0)
  const [rate, setRate] = useState(1)
  // Opus blobs often report Infinity until fully read; the model value wins
  // whenever the element has nothing finite yet.
  const duration =
    Number.isFinite(mediaDuration) && mediaDuration > 0 ? mediaDuration : (knownDuration ?? 0)
  const [localPlayed, setLocalPlayed] = useState(played)
  const playedRef = useRef(played)
  const audioRef = useRef<HTMLAudioElement | null>(null)

  useEffect(() => {
    if (!played) return
    playedRef.current = true
    setLocalPlayed(true)
  }, [played])

  useEffect(() => {
    if (!load) return
    let alive = true
    load(messageId)
      .then((value) => {
        if (!alive) return
        setUrl(value)
        setTried(true)
      })
      .catch(() => {
        if (alive) setTried(true)
      })
    return () => {
      alive = false
    }
  }, [messageId, load])

  const bars = useMemo(() => {
    // Real waveform: 64 samples (0-100) folded into 30 bars by peak.
    if (waveform && waveform.length > 0) {
      const count = 30
      const peak = Math.max(1, ...waveform)
      return Array.from({ length: count }, (_, index) => {
        const start = Math.floor((index * waveform.length) / count)
        const end = Math.max(start + 1, Math.floor(((index + 1) * waveform.length) / count))
        const value = Math.max(...waveform.slice(start, end))
        return 4 + Math.round((value / peak) * 18)
      })
    }
    let seed = 0
    for (const char of messageId) seed = (seed * 31 + char.charCodeAt(0)) >>> 0
    return Array.from({ length: 30 }, (_, index) => {
      const value = Math.sin(seed + index * 2.7) * 10000
      return 7 + Math.abs(Math.floor(value % 13))
    })
  }, [messageId, waveform])

  const isPlayed = played || localPlayed
  const accentClass = isPlayed ? 'bg-accent' : 'bg-online'

  function markPlayed() {
    if (fromMe || playedRef.current) return
    playedRef.current = true
    setLocalPlayed(true)
    onPlayed?.()
  }

  // Single line under the waveform: duration on the left, time (+ ticks
  // when fromMe) on the right. There is no separate time block below the
  // player; the bubble-level meta is suppressed for audio messages.
  function renderMetaLine(durationLabel: string) {
    return (
      <span className="mt-0.5 flex items-center justify-between gap-2 text-[10px] leading-none tabular-nums">
        <span className="leading-none opacity-70">{durationLabel}</span>
        <span
          className={cn(
            'flex shrink-0 items-center gap-1 leading-none',
            fromMe ? 'text-ink/60 dark:text-white/75' : 'text-ink-2',
          )}
        >
          {starred ? (
            <span
              aria-label="Starred message"
              title="Starred"
              className="shrink-0 text-[10px] leading-none text-amber-300"
            >
              ★
            </span>
          ) : null}
          <span className="leading-none">{timeLabel}</span>
          {fromMe ? (
            <Ticks
              ack={ack}
              className={cn(
                'h-[11px] w-[17px] shrink-0 self-center',
                ack >= 3 ? 'text-[var(--wui-read-tick)] opacity-100' : 'text-ink/50 dark:text-white/45 opacity-100',
              )}
            />
          ) : null}
        </span>
      </span>
    )
  }

  const senderAvatar =
    avatarPosition === 'none' ? null : (
      <span className="relative shrink-0">
        <Avatar name={senderName} id={senderId} picture={senderPicture} size={46} />
        {!fromMe ? (
          <span
            className={cn(
              'absolute -right-0.5 -bottom-0.5 grid size-[17px] place-items-center rounded-full text-white ring-2 ring-bubble',
              accentClass,
            )}
          >
            <MicIcon size={9} />
          </span>
        ) : null}
      </span>
    )

  if (!url) {
    return (
      <span className="mt-1 flex w-[340px] max-w-full items-center gap-2.5 not-italic">
        {avatarPosition === 'start' ? senderAvatar : null}
        <span className="grid size-7 shrink-0 place-items-center text-current/60">
          <PlayIcon size={14} className="translate-x-[1px]" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex h-7 items-center text-[12px] opacity-70">
            {tried ? 'Voice message' : 'Loading audio…'}
          </span>
          {renderMetaLine(formatAudioTime(duration))}
        </span>
        {avatarPosition === 'end' ? senderAvatar : null}
      </span>
    )
  }

  const progress = duration > 0 ? time / duration : 0

  function toggle() {
    const audio = audioRef.current
    if (!audio) return
    if (audio.paused) void audio.play()
    else audio.pause()
  }

  return (
    <span className="mt-1 flex w-[340px] max-w-full items-center gap-2.5 not-italic">
      {avatarPosition === 'start' ? senderAvatar : null}
      <button
        type="button"
        aria-label={playing ? 'Pause audio' : 'Play audio'}
        onClick={toggle}
        className="grid size-7 shrink-0 place-items-center rounded-full text-current transition-colors outline-none hover:bg-black/10 focus-visible:ring-2 focus-visible:ring-current dark:hover:bg-white/15"
      >
        {playing ? <PauseIcon size={14} /> : <PlayIcon size={14} className="translate-x-[1px]" />}
      </button>

      <span className="min-w-0 flex-1">
        <span
          role="slider"
          aria-label="Audio progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress * 100)}
          tabIndex={0}
          onClick={(event) => {
            const audio = audioRef.current
            if (!audio || !duration) return
            const rect = event.currentTarget.getBoundingClientRect()
            audio.currentTime = ((event.clientX - rect.left) / rect.width) * duration
          }}
          onKeyDown={(event) => {
            const audio = audioRef.current
            if (!audio) return
            if (event.key === 'ArrowRight') audio.currentTime += 5
            if (event.key === 'ArrowLeft') audio.currentTime -= 5
          }}
          className="flex h-7 cursor-pointer items-center justify-between gap-[2px] outline-none focus-visible:ring-2 focus-visible:ring-current"
        >
          <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', accentClass)} />
          {bars.map((height, index) => (
            <span
              key={index}
              style={{ height }}
              className={cn(
                'w-[3px] shrink-0 rounded-full bg-current',
                index / bars.length > progress && 'opacity-35',
              )}
            />
          ))}
        </span>
        {renderMetaLine(formatAudioTime(playing || time > 0 ? time : duration))}
      </span>

      {playing || rate !== 1 ? (
        <button
          type="button"
          aria-label={`Playback speed ${rate}x`}
          title="Playback speed"
          onClick={() => {
            const next = rate === 1 ? 1.5 : rate === 1.5 ? 2 : 1
            setRate(next)
            if (audioRef.current) audioRef.current.playbackRate = next
          }}
          className="shrink-0 rounded-full bg-black/15 px-2 py-0.5 text-[11px] font-semibold tabular-nums dark:bg-white/15"
        >
          {rate}x
        </button>
      ) : avatarPosition === 'end' ? (
        senderAvatar
      ) : null}

      <audio
        ref={audioRef}
        data-wui-voice=""
        preload="metadata"
        src={url}
        onLoadedMetadata={(event) => {
          event.currentTarget.volume = 0.3
          event.currentTarget.playbackRate = rate
          setDuration(event.currentTarget.duration)
        }}
        onDurationChange={(event) => setDuration(event.currentTarget.duration)}
        onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
        onPlay={(event) => {
          setPlaying(true)
          markPlayed()
          // One voice note at a time, like native.
          const self = event.currentTarget
          for (const other of document.querySelectorAll<HTMLAudioElement>('audio[data-wui-voice]')) {
            if (other !== self && !other.paused) other.pause()
          }
        }}
        onPause={() => setPlaying(false)}
        onEnded={(event) => {
          setPlaying(false)
          setTime(0)
          // Native continues into the next voice note when it directly
          // follows this one.
          const row = event.currentTarget.closest('[id^="msg-"]')
          const next = row?.nextElementSibling
          const nextAudio = next?.querySelector<HTMLAudioElement>('audio[data-wui-voice]')
          if (nextAudio) void nextAudio.play().catch(() => {})
        }}
      />
    </span>
  )
}

function ReactionPicker({
  mineEmoji,
  expanded,
  className,
  onToggleExpanded,
  onPick,
}: {
  mineEmoji?: string
  expanded: boolean
  className?: string
  onToggleExpanded: () => void
  onPick: (emoji: string) => void
}) {
  return (
    <div
      data-reaction-picker=""
      onContextMenu={(event) => event.stopPropagation()}
      className={cn('absolute -top-12 z-30', className)}
    >
      <GlassCard
        {...GLASS_POPOVER_PROPS}
        className={cn('wui-pop-in overflow-hidden', expanded ? 'rounded-3xl' : 'rounded-full')}
      >
        <div className="p-1.5">
          <div className="flex items-center gap-0.5">
            {QUICK_REACTIONS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                aria-label={`React with ${emoji}`}
                aria-pressed={emoji === mineEmoji}
                onClick={() => onPick(emoji)}
                className={cn(
                  'grid size-8 place-items-center rounded-full text-[17px] leading-none transition-colors hover:bg-fill',
                  emoji === mineEmoji && 'bg-accent-soft ring-1 ring-accent',
                )}
              >
                {emoji}
              </button>
            ))}
            <button
              type="button"
              aria-label={expanded ? 'Close all emojis' : 'More emojis'}
              aria-expanded={expanded}
              onClick={onToggleExpanded}
              className="grid size-8 place-items-center rounded-full text-ink-2 transition-colors hover:bg-fill hover:text-ink"
            >
              <PlusIcon size={16} />
            </button>
          </div>
          {expanded ? (
            <div className="mt-1.5 grid max-h-56 w-72 grid-cols-8 gap-0.5 overflow-y-auto">
              {REACTION_EMOJIS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  aria-label={`React with ${emoji}`}
                  aria-pressed={emoji === mineEmoji}
                  onClick={() => onPick(emoji)}
                  className={cn(
                    'rounded-lg p-1.5 text-xl leading-none transition-colors hover:bg-fill',
                    emoji === mineEmoji && 'bg-accent-soft ring-1 ring-accent',
                  )}
                >
                  {emoji}
                </button>
              ))}
            </div>
          ) : null}
          {mineEmoji ? (
            <button
              type="button"
              onClick={() => onPick(mineEmoji)}
              className="mt-1 w-full rounded-full px-2 py-1 text-[11px] font-medium text-ink-2 transition-colors hover:bg-fill hover:text-ink"
            >
              Remove my reaction
            </button>
          ) : null}
        </div>
      </GlassCard>
    </div>
  )
}

function DeleteMessageDialog({
  message,
  onCancel,
  onConfirm,
}: {
  message: Message
  onCancel: () => void
  onConfirm: (revoke: boolean) => void
}) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onCancel])

  // WhatsApp only revokes for everyone within about 2.5 days of sending.
  const canRevoke =
    message.fromMe &&
    !message.deleted &&
    !message.id.startsWith('local-') &&
    Date.now() - message.timestamp < REVOKE_WINDOW_MS

  return (
    <GlassDialog
      alert
      open
      onOpenChange={(open) => {
        if (!open) onCancel()
      }}
    >
      <GlassDialogContent>
        <GlassDialogTitle>Delete message?</GlassDialogTitle>
        <GlassDialogDescription>
          {canRevoke
            ? 'Delete for everyone removes the message for everyone in the conversation. Delete for me removes it only from your screen.'
            : 'The message will be deleted only from your screen.'}
        </GlassDialogDescription>
        <GlassDialogFooter stack>
          <GlassDialogClose variant="quiet" onClick={onCancel}>
            Cancel
          </GlassDialogClose>
          {canRevoke ? (
            <GlassDialogClose variant="destructive" onClick={() => onConfirm(true)}>
              Delete for everyone
            </GlassDialogClose>
          ) : null}
          <GlassDialogClose variant="solid" onClick={() => onConfirm(false)}>
            Delete for me
          </GlassDialogClose>
        </GlassDialogFooter>
      </GlassDialogContent>
    </GlassDialog>
  )
}

const REVOKE_WINDOW_MS = 60 * 60 * 60 * 1000
// WhatsApp allows editing own messages within 15 minutes of sending.
const EDIT_WINDOW_MS = 15 * 60 * 1000

function canEditMessage(message: Message): boolean {
  if (!message.fromMe || message.deleted || message.system || message.failed) return false
  if (!message.id || message.id.startsWith('local-')) return false
  const editableType =
    message.type === 'chat' ||
    ((message.type === 'image' || message.type === 'video' || message.type === 'document') &&
      !GENERIC_MEDIA_BODIES.has(message.body))
  if (!editableType) return false
  return Date.now() - message.timestamp < EDIT_WINDOW_MS
}

type MessageMenuItem = {
  label: string
  onSelect: () => void
  disabled?: boolean
  destructive?: boolean
  separatorBefore?: boolean
  icon?: ReactNode
}

type MessageMenuAnchor = {
  left: number
  right: number
  top: number
  bottom: number
}

// The message actions menu is a plain dropdown on a portal, fixed against the
// viewport: it must never be clipped by the message scroller, and it must show
// even when the glass engine is not running. One solid surface for every
// message context (own, contact, group, sticker).
function MessageActionMenu({
  anchor,
  fromMe,
  label = 'Message actions',
  items,
  onClose,
}: {
  anchor: MessageMenuAnchor
  fromMe: boolean
  label?: string
  items: MessageMenuItem[]
  onClose: () => void
}) {
  const x = fromMe ? anchor.right : anchor.left
  const y = anchor.bottom + 4

  return (
    <GlassContextMenu open x={x} y={y} onClose={onClose} ariaLabel={label} className="min-w-52">
      {items.map((item, index) => (
        <div key={`${item.label}-${index}`} className="contents">
          {item.separatorBefore ? <GlassMenuSeparator /> : null}
          <GlassMenuItem
            disabled={item.disabled}
            destructive={item.destructive}
            onSelect={() => {
              onClose()
              item.onSelect()
            }}
          >
            {item.icon || item.destructive ? (
              <span className="grid size-4 shrink-0 place-items-center">
                {item.icon ?? <TrashIcon size={16} />}
              </span>
            ) : null}
            <span className="min-w-0 truncate">{item.label}</span>
          </GlassMenuItem>
        </div>
      ))}
    </GlassContextMenu>
  )
}

export function MessageList({
  messages,
  loading,
  hasOlder = false,
  loadingOlder = false,
  onLoadOlder,
  typing,
  group,
  announcement = false,
  chatName,
  chatId,
  selfId,
  initialUnread = 0,
  query,
  onReact,
  onReply,
  onReplyButton,
  onEdit,
  onRetryMessage,
  onDismissFailed,
  onDelete,
  onToggleStar,
  onShowInfoMsg,
  onLoadMedia,
  onLoadStickerAudio,
  onMarkPlayed,
  allMedia,
  searchJump,
  onForward,
  onPinMessage,
  onReport,
  onMessageAuthor,
  onReplyPrivately,
  onGetChatInfo,
  onShowParticipant,
  avatars = {},
  onRequestAvatar,
  openMediaRequest,
  onOpenMediaHandled,
}: Props) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const innerRef = useRef<HTMLDivElement>(null)
  const pinnedRef = useRef(true)
  // Timestamp until which scroll events are our own pinning, not the user
  // scrolling up. Without this, the pin during loading (short spinner
  // content) fires scroll events that unpin, and the chat opens above the
  // latest message with it hidden behind the composer.
  const pinGuardRef = useRef(0)
  const [pickerFor, setPickerFor] = useState<string | null>(null)
  const [pickerExpanded, setPickerExpanded] = useState(false)
  const [reactionDetailsFor, setReactionDetailsFor] = useState<string | null>(null)
  const [selecting, setSelecting] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [playingStickerId, setPlayingStickerId] = useState<string | null>(null)
  const [loadingStickerAudioId, setLoadingStickerAudioId] = useState<string | null>(null)
  const [stickerReplaySeq, setStickerReplaySeq] = useState<Record<string, number>>({})
  const [replyingButtonKey, setReplyingButtonKey] = useState<string | null>(null)
  const stickerAudioRef = useRef<HTMLAudioElement | null>(null)

  useEffect(() => {
    setStickerReplaySeq({})
    return () => {
      stickerAudioRef.current?.pause()
      stickerAudioRef.current = null
    }
  }, [chatId])

  const toggleStickerSound = useCallback(
    async (messageId: string) => {
      if (playingStickerId === messageId) {
        stickerAudioRef.current?.pause()
        stickerAudioRef.current = null
        setPlayingStickerId(null)
        return
      }
      if (!onLoadStickerAudio) return
      stickerAudioRef.current?.pause()
      stickerAudioRef.current = null
      setPlayingStickerId(null)
      setLoadingStickerAudioId(messageId)
      try {
        const url = await onLoadStickerAudio(messageId)
        if (!url) {
          toast.error('Could not load sticker sound')
          return
        }
        const audio = new Audio(url)
        audio.volume = 0.3
        stickerAudioRef.current = audio
        for (const other of document.querySelectorAll<HTMLAudioElement>('audio[data-wui-voice]')) {
          if (!other.paused) other.pause()
        }
        audio.onended = () => {
          if (stickerAudioRef.current === audio) {
            stickerAudioRef.current = null
            setPlayingStickerId(null)
          }
        }
        audio.onerror = () => {
          if (stickerAudioRef.current === audio) {
            stickerAudioRef.current = null
            setPlayingStickerId(null)
          }
        }
        setStickerReplaySeq((prev) => ({
          ...prev,
          [messageId]: (prev[messageId] ?? 0) + 1,
        }))
        setPlayingStickerId(messageId)
        await audio.play()
      } catch {
        setPlayingStickerId(null)
        toast.error('Could not play sticker sound')
      } finally {
        setLoadingStickerAudioId((cur) => (cur === messageId ? null : cur))
      }
    },
    [onLoadStickerAudio, playingStickerId],
  )
  const [pinnedBannerIndex, setPinnedBannerIndex] = useState(0)
  const [showScrollBottom, setShowScrollBottom] = useState(false)
  const [newWhileScrolled, setNewWhileScrolled] = useState(0)
  const [unreadDividerCount, setUnreadDividerCount] = useState(0)
  const unreadCapturedForRef = useRef<string | null>(null)
  const lastSeenCountRef = useRef(0)
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const [menuAnchor, setMenuAnchor] = useState<
    (MessageMenuAnchor & { messageId: string }) | null
  >(null)
  const [deleteTarget, setDeleteTarget] = useState<Message | null>(null)
  const [highlightedId, setHighlightedId] = useState<string | null>(null)
  const [lightboxId, setLightboxId] = useState<string | null>(null)
  const highlightTimerRef = useRef<number | null>(null)

  // Every image and video of the conversation, in order: the lightbox walks
  // this list, regardless of the search filter applied to the bubbles. The
  // native media history is merged so older media can be reached too.
  const lightboxMedia = useMemo(() => {
    const byId = new Map<string, Message>()
    for (const message of allMedia ?? []) {
      if (!message.system && (message.type === 'image' || message.type === 'video')) {
        byId.set(message.id, message)
      }
    }
    for (const message of messages) {
      if (!message.system && (message.type === 'image' || message.type === 'video')) {
        byId.set(message.id, message)
      }
    }
    return [...byId.values()].sort((a, b) => a.timestamp - b.timestamp)
  }, [messages, allMedia])

  // The people whose face appears on this conversation: group senders and the
  // author of a voice note. Ask the wiring layer once per id; it caches the
  // result in the avatars map that comes back through props.
  const avatarIds = useMemo(() => {
    const ids = new Set<string>()
    for (const message of messages) {
      if (message.fromMe || message.system) continue
      const isAudio = message.type === 'ptt' || message.type === 'audio'
      if (group || isAudio) {
        const id = message.author || (isAudio ? chatId : '')
        if (id) ids.add(id)
      }
    }
    return [...ids].slice(-80)
  }, [messages, group, chatId])

  useEffect(() => {
    for (const id of avatarIds) onRequestAvatar?.(id)
  }, [avatarIds, onRequestAvatar])

  // Native sprite emoji for every glyph visible in this conversation. Loaded
  // from WhatsApp's own sprite sheets and capped to the glyphs on screen.
  const emojiTexts = useMemo(
    () =>
      messages.flatMap((message) => [
        ...[message.body, message.quoted?.body].filter((text): text is string => !!text),
        ...(message.reactions ?? []).map((reaction) => reaction.emoji),
      ]),
    [messages],
  )

  // Mention text in a group carries the numeric id, not the name. Fetch the
  // participant list only when the conversation actually contains mentions,
  // then resolve each @id to the participant name.
  const [participants, setParticipants] = useState<NonNullable<ChatInfo['participants']>>([])
  const hasMentionTokens = useMemo(
    () =>
      group &&
      messages.some(
        (message) => (message.mentions?.length ?? 0) > 0 || /@\d{5,}/.test(message.body),
      ),
    [group, messages],
  )

  useEffect(() => {
    setParticipants([])
    if (!hasMentionTokens || !onGetChatInfo) return
    let alive = true
    void onGetChatInfo(chatId)
      .then((info) => {
        if (alive) setParticipants(info.participants ?? [])
      })
      .catch(() => {
        if (alive) setParticipants([])
      })
    return () => {
      alive = false
    }
  }, [hasMentionTokens, chatId, onGetChatInfo])

  const mentionResolver = useMemo<MentionResolver>(() => {
    const byBase = new Map<string, MentionTarget>()
    const add = (id: string | undefined, name: string | undefined) => {
      if (!id || !name) return
      const base = id.split('@')[0].split(':')[0]
      if (base) byBase.set(base, { id, name })
    }
    for (const participant of participants) {
      add(participant.id, participant.isMe ? 'You' : participant.name)
    }
    if (selfId) {
      const selfBase = selfId.split('@')[0].split(':')[0]
      if (selfBase && !byBase.has(selfBase)) byBase.set(selfBase, { id: selfId, name: 'You' })
    }
    for (const message of messages) {
      add(message.author, message.authorName)
    }
    return (digits: string) => byBase.get(digits) ?? null
  }, [participants, messages, selfId])

  function openLightbox(messageId: string) {
    if (lightboxMedia.some((message) => message.id === messageId)) {
      setLightboxId(messageId)
    }
  }

  // Opens a photo requested from the header's info card, then lets the parent
  // clear the request. A request for media not in this conversation (deleted,
  // or a stale id after switching chats) is dropped the same way.
  useEffect(() => {
    if (!openMediaRequest) return
    // Wait until the full native media list has arrived; an old photo from an
    // info card is not in the loaded message window yet.
    if (!lightboxMedia.some((message) => message.id === openMediaRequest)) return
    setLightboxId(openMediaRequest)
    onOpenMediaHandled?.()
  }, [openMediaRequest, lightboxMedia, onOpenMediaHandled])

  // Search navigation asks this list to bring a specific result into view and
  // flash its bubble. The token makes clicking the same result twice work.
  useEffect(() => {
    if (!searchJump) return
    jumpToQuoted(searchJump.id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchJump])

  // Close the reaction picker on an outside press or Escape. The hover and
  // badge buttons carry data-reaction-anchor so their own click still toggles.
  useEffect(() => {
    if (!pickerFor) return
    const onPointerDown = (event: Event) => {
      const target =
        event.target instanceof Element
          ? event.target
          : (event.target as Node | null)?.parentElement
      if (target?.closest('[data-reaction-picker]')) return
      if (target?.closest('[data-reaction-anchor]')) return
      setPickerFor(null)
      setPickerExpanded(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPickerFor(null)
        setPickerExpanded(false)
      }
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('mousedown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('mousedown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [pickerFor])

  useEffect(
    () => () => {
      if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current)
    },
    [],
  )

  useEffect(() => {
    setPickerFor(null)
    setPickerExpanded(false)
    setMenuFor(null)
    setMenuAnchor(null)
    setDeleteTarget(null)
    setHighlightedId(null)
    setLightboxId(null)
  }, [chatId])

  // Track the open viewer item by message id, not array index: inserts or
  // deletes earlier in the list must not silently swap the displayed media.
  // If the open message disappears (deleted), close the viewer.
  useEffect(() => {
    if (lightboxId === null) return
    if (!lightboxMedia.some((message) => message.id === lightboxId)) {
      setLightboxId(null)
    }
  }, [lightboxId, lightboxMedia])

  function openPicker(messageId: string) {
    setMenuFor(null)
    setMenuAnchor(null)
    setPickerExpanded(false)
    setPickerFor((current) => (current === messageId ? null : messageId))
  }

  async function pickReaction(message: Message, emoji: string) {
    const mine = reactionsOf(message).find((group) => group.mine)?.emoji
    setPickerFor(null)
    setPickerExpanded(false)
    if (!onReact) return
    try {
      // Picking your own current emoji again removes your reaction.
      await onReact(message.id, mine === emoji ? false : emoji)
    } catch {
      // The wiring layer surfaces reaction failures.
    }
  }

  function jumpToQuoted(targetId: string) {
    let resolvedId = targetId
    let element = document.getElementById(`msg-${targetId}`)
    if (!element) {
      const targetParts = targetId.split('_')
      const targetStub = targetParts.length >= 3 ? targetParts[2] : targetParts[targetParts.length - 1]
      const matched = messages.find((m) => {
        if (m.id === targetId || m.dedupeKey === targetId || m.dedupeKey === targetStub) return true
        const parts = m.id.split('_')
        const stub = parts.length >= 3 ? parts[2] : parts[parts.length - 1]
        return !!targetStub && stub === targetStub
      })
      if (matched) {
        resolvedId = matched.id
        element = document.getElementById(`msg-${matched.id}`)
      }
    }
    if (!element) return
    // Scroll only the message list. `scrollIntoView` also walks up and moves
    // the whole WhatsApp page, which pushed the header/search bar off-screen
    // when a search result was selected.
    const scroller = scrollRef.current
    if (scroller) {
      const scrollerRect = scroller.getBoundingClientRect()
      const elementRect = element.getBoundingClientRect()
      const delta =
        elementRect.top - scrollerRect.top - (scroller.clientHeight - elementRect.height) / 2
      pinGuardRef.current = Date.now() + 500
      pinnedRef.current = false
      scroller.scrollTo({
        top: Math.max(0, scroller.scrollTop + delta),
        behavior: 'smooth',
      })
    }
    setHighlightedId(resolvedId)
    if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current)
    highlightTimerRef.current = window.setTimeout(() => setHighlightedId(null), 1500)
  }

  function toggleStar(message: Message) {
    if (!onToggleStar) return
    try {
      void Promise.resolve(onToggleStar(message)).catch(() => {})
    } catch {
      // The wiring layer surfaces star failures.
    }
  }

  function confirmDelete(revoke: boolean) {
    const target = deleteTarget
    setDeleteTarget(null)
    if (!target || !onDelete) return
    // The wiring layer owns the outcome (optimistic removal/rollback and any
    // error toast); swallow a rejected promise here so it does not surface
    // as an unhandled rejection from the dialog.
    try {
      void Promise.resolve(onDelete(target, revoke)).catch(() => {})
    } catch {
      // A synchronous throw from the wiring layer is handled there too.
    }
  }

  const scrollToBottom = () => {
    const element = scrollRef.current
    if (!element) return
    pinGuardRef.current = Date.now() + 250
    element.scrollTop = element.scrollHeight
  }

  // Close the reaction details popover on outside press or Escape.
  useEffect(() => {
    if (!reactionDetailsFor) return
    const onPointerDown = (event: Event) => {
      const target =
        event.target instanceof Element
          ? event.target
          : (event.target as Node | null)?.parentElement
      if (target?.closest('[data-reaction-details]')) return
      if (target?.closest('[data-reaction-anchor]')) return
      setReactionDetailsFor(null)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setReactionDetailsFor(null)
      }
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('mousedown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('mousedown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [reactionDetailsFor])

  // Capture initial unread count once per chat open and reset scroll indicators.
  useEffect(() => {
    unreadCapturedForRef.current = chatId
    setUnreadDividerCount(initialUnread > 0 ? initialUnread : 0)
    setShowScrollBottom(false)
    setNewWhileScrolled(0)
    setPinnedBannerIndex(0)
    setReactionDetailsFor(null)
    setSelecting(false)
    setSelectedIds(new Set())
    lastSeenCountRef.current = messages.length
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId])

  // Track incoming messages arriving while scrolled up.
  useEffect(() => {
    if (unreadCapturedForRef.current !== chatId) return
    const prev = lastSeenCountRef.current
    lastSeenCountRef.current = messages.length
    if (messages.length > prev && !pinnedRef.current) {
      const added = messages.slice(prev).filter((m) => !m.fromMe && !m.system).length
      if (added > 0) setNewWhileScrolled((n) => n + added)
    }
  }, [messages, chatId])

  // Escape exits multi-message selection mode.
  useEffect(() => {
    if (!selecting) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setSelecting(false)
        setSelectedIds(new Set())
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selecting])

  const pinnedMessages = useMemo(
    () => messages.filter((m) => m.pinned && !m.deleted && m.type !== 'revoked'),
    [messages],
  )

  const items = useMemo<Item[]>(() => {
    const term = normalizeText(query?.trim() ?? '')
    const visible = term
      ? messages.filter((message) => normalizeText(message.body).includes(term))
      : messages
    const output: Item[] = []
    let lastDay = ''

    let unreadTargetId: string | null = null
    if (!term && unreadDividerCount > 0) {
      let remaining = unreadDividerCount
      for (let i = visible.length - 1; i >= 0; i -= 1) {
        const msg = visible[i]
        if (!msg.fromMe && !msg.system) {
          remaining -= 1
          unreadTargetId = msg.id
          if (remaining <= 0) break
        }
      }
    }

    for (const message of visible) {
      const day = new Date(message.timestamp).toDateString()
      if (day !== lastDay) {
        lastDay = day
        output.push({
          kind: 'day',
          key: `day-${day}`,
          label: formatDayLabel(message.timestamp),
        })
      }
      if (unreadTargetId && message.id === unreadTargetId) {
        output.push({
          kind: 'unread',
          key: `unread-${chatId}`,
          count: unreadDividerCount,
        })
      }
      output.push({ kind: 'message', message })
    }

    return output
  }, [messages, query, chatId, unreadDividerCount])

  useEffect(() => {
    pinnedRef.current = true
    scrollToBottom()
    // Media still loading can grow the content after this first pass.
    const raf = window.requestAnimationFrame(() =>
      window.requestAnimationFrame(scrollToBottom),
    )
    return () => window.cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId])

  // Only a NEW last message of mine re-pins to the bottom. Checking just
  // "last is mine" re-pinned on every ack, reaction or older page while the
  // user was reading history, yanking them back down.
  const lastIdRef = useRef<string | null>(null)
  useEffect(() => {
    if (loading) return
    const last = items[items.length - 1]
    const lastId = last?.kind === 'message' ? last.message.id : null
    if (lastId !== lastIdRef.current) {
      const hadPrevious = lastIdRef.current !== null
      lastIdRef.current = lastId
      if (hadPrevious && last?.kind === 'message' && last.message.fromMe) {
        pinnedRef.current = true
      }
    }
    if (pinnedRef.current) scrollToBottom()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, loading, typing])

  useEffect(() => {
    lastIdRef.current = null
  }, [chatId])

  // Older page: remember the distance from the bottom before the request and
  // restore it after the prepend, so the message being read stays put. When
  // the browser's own scroll anchoring already did it, nothing moves.
  const olderAnchorRef = useRef<{ fromBottom: number } | null>(null)
  const requestOlder = useCallback(() => {
    const scroller = scrollRef.current
    if (!scroller || !onLoadOlder || !hasOlder || loadingOlder || olderAnchorRef.current) return
    olderAnchorRef.current = { fromBottom: scroller.scrollHeight - scroller.scrollTop }
    void onLoadOlder()
      .catch(() => 0)
      .then((added) => {
        if (!added) olderAnchorRef.current = null
      })
  }, [hasOlder, loadingOlder, onLoadOlder])

  useLayoutEffect(() => {
    const anchor = olderAnchorRef.current
    const scroller = scrollRef.current
    if (!anchor || !scroller) return
    const target = scroller.scrollHeight - anchor.fromBottom
    if (Math.abs(scroller.scrollTop - target) > 1) {
      pinGuardRef.current = Date.now() + 150
      scroller.scrollTop = target
    }
    olderAnchorRef.current = null
  }, [items])

  useEffect(() => {
    olderAnchorRef.current = null
  }, [chatId])

  // A short chat may not overflow at all: keep pulling pages until there is
  // something to scroll, or history ends.
  useEffect(() => {
    if (loading || loadingOlder || !hasOlder || query) return
    const scroller = scrollRef.current
    if (!scroller || items.length === 0) return
    if (scroller.scrollHeight <= scroller.clientHeight + 40) requestOlder()
  }, [hasOlder, items.length, loading, loadingOlder, query, requestOlder])

  // Media loads change the content height after mount; stay glued to the bottom.
  useEffect(() => {
    const inner = innerRef.current
    const scroller = scrollRef.current
    if (!inner || !scroller) return
    const observer = new ResizeObserver(() => {
      if (pinnedRef.current) scrollToBottom()
    })
    observer.observe(inner)
    return () => observer.disconnect()
  }, [])

  async function copyStickerImage(message: Message) {
    if (!onLoadMedia) {
      toast.error('Could not copy the sticker')
      return
    }
    if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
      toast.error('The clipboard is not available')
      return
    }
    try {
      const url = await onLoadMedia(message.id)
      if (!url) throw new Error('No media')
      const blob = await (await fetch(url)).blob()
      const png = await toPngBlob(blob)
      await navigator.clipboard.write([
        new ClipboardItem({ 'image/png': png }),
      ])
      toast.success('Sticker copied')
    } catch {
      toast.error('Could not copy the sticker')
    }
  }

  async function favoriteSticker(message: Message) {
    if (!onLoadMedia) {
      toast.error('Could not add the sticker to favorites')
      return
    }
    try {
      const url = await onLoadMedia(message.id)
      if (!url) throw new Error('No media')
      const blob = await (await fetch(url)).blob()
      const result = await addFavoriteSticker(blob)
      if (result === 'added') {
        window.dispatchEvent(new CustomEvent(FAVORITES_CHANGED))
        toast.success('Added to favorites')
      } else if (result === 'exists') {
        toast.success('Already in favorites')
      } else if (result === 'quota') {
        toast.error('Storage is full, could not add to favorites')
      } else {
        toast.error('Could not add the sticker to favorites')
      }
    } catch {
      toast.error('Could not add the sticker to favorites')
    }
  }

  const lightboxIndex =
    lightboxId !== null
      ? lightboxMedia.findIndex((message) => message.id === lightboxId)
      : -1
  const lightboxCurrent = lightboxIndex >= 0 ? lightboxMedia[lightboxIndex] : undefined

  return (
    <EmojiSpriteProvider texts={emojiTexts}>
      <div className="relative min-h-0 flex-1">
        {pinnedMessages.length > 0 && !loading ? (() => {
          const safePinIdx = pinnedBannerIndex % pinnedMessages.length
          const currentPinned = pinnedMessages[safePinIdx]
          return (
            <div className="sticky top-2 z-20 mx-4">
              <GlassCard {...GLASS_POPOVER_PROPS} className="rounded-2xl">
                <div className="relative z-10 flex items-center gap-2.5 px-3.5 py-2">
                  <button
                    type="button"
                    onClick={() => {
                      jumpToQuoted(currentPinned.id)
                      if (pinnedMessages.length > 1) {
                        setPinnedBannerIndex((idx) => (idx + 1) % pinnedMessages.length)
                      }
                    }}
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                  >
                    <span className="grid size-7 shrink-0 place-items-center rounded-full bg-accent/15 text-accent">
                      <PinIcon size={14} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5 text-[11px] font-semibold text-accent">
                        <span>Pinned message</span>
                        {pinnedMessages.length > 1 ? (
                          <span className="text-ink-3 tabular-nums">
                            {safePinIdx + 1}/{pinnedMessages.length}
                          </span>
                        ) : null}
                      </span>
                      <span className="block truncate text-[12.5px] text-ink">
                        {currentPinned.body || 'Pinned message'}
                      </span>
                    </span>
                  </button>
                  {onPinMessage ? (
                    <button
                      type="button"
                      aria-label="Unpin message"
                      title="Unpin"
                      onClick={() => onPinMessage(currentPinned)}
                      className="grid size-7 shrink-0 place-items-center rounded-full text-ink-3 transition-colors hover:bg-fill hover:text-ink"
                    >
                      <CloseIcon size={13} />
                    </button>
                  ) : null}
                </div>
              </GlassCard>
            </div>
          )
        })() : null}

        <div
          ref={scrollRef}
        onScroll={(event) => {
          if (Date.now() < pinGuardRef.current) return
          const element = event.currentTarget
          const distanceFromBottom =
            element.scrollHeight - element.scrollTop - element.clientHeight
          const nearBottom = distanceFromBottom < 120
          pinnedRef.current = nearBottom
          setShowScrollBottom(distanceFromBottom > 240)
          if (nearBottom) setNewWhileScrolled(0)
          // Near the top: fetch the previous page before the user hits it.
          if (element.scrollTop < 600 && !query) requestOlder()
        }}
        className="flex h-full flex-col overflow-x-hidden overflow-y-auto px-5 pt-3"
      >
        <div
          ref={innerRef}
          className={cn(
            'mx-auto flex w-full flex-col gap-[2px] pb-3',
            announcement ? 'max-w-[820px]' : 'max-w-[1100px]',
            !loading && items.length > 0 && 'mt-auto',
          )}
        >
          {!loading && loadingOlder ? (
            <div className="flex justify-center py-2" aria-label="Loading older messages">
              <div className="size-4 animate-spin rounded-full border-2 border-line-strong border-t-accent" />
            </div>
          ) : null}
          {loading ? (
            <div className="flex flex-col items-center gap-3 py-24">
              <div className="size-4 animate-spin rounded-full border-2 border-line-strong border-t-accent" />
              <p className="text-[11px] text-ink-2">Loading messages…</p>
            </div>
          ) : items.length === 0 ? (
            <div className="py-24 text-center">
              <p className="text-[13px] font-semibold text-ink">
                {query ? 'No messages found' : 'No messages yet'}
              </p>
              <p className="mt-1 text-[12px] text-ink-2">
                {query
                  ? 'Try another term.'
                  : `Send the first message to ${chatName.split(' ')[0]}.`}
              </p>
            </div>
          ) : (
            items.map((item, index) => {
              if (item.kind === 'day') {
                return (
                  <div key={item.key} className="my-3 flex justify-center">
                    <span className="rounded-full bg-canvas px-3 py-1 text-[11px] font-medium text-ink-2 shadow-[0_1px_2px_rgba(0,0,0,0.14)] ring-1 ring-line">
                      {item.label}
                    </span>
                  </div>
                )
              }

              if (item.kind === 'unread') {
                return (
                  <div key={item.key} className="my-3 flex items-center gap-3">
                    <span className="h-px flex-1 bg-accent/25" />
                    <span className="rounded-full bg-accent/15 px-3 py-1 text-[11px] font-semibold text-accent">
                      {item.count === 1 ? '1 unread message' : `${item.count} unread messages`}
                    </span>
                    <span className="h-px flex-1 bg-accent/25" />
                  </div>
                )
              }

              const { message } = item

              if (message.viewOnce) {
                const voPhone = formatPhone(message.authorPhone || message.author || '')
                return (
                  <div
                    key={message.id}
                    id={`msg-${message.id}`}
                    className={cn(
                      'my-1.5 flex w-full items-start gap-2',
                      message.fromMe ? 'justify-end' : 'justify-start',
                    )}
                  >
                    {group && !message.fromMe ? (
                      <button
                        type="button"
                        aria-label={`Open ${message.authorName || 'participant'} info`}
                        onClick={() =>
                          onShowParticipant?.(
                            message.author ?? '',
                            message.authorName || 'Participant',
                          )
                        }
                        className="mt-0.5 shrink-0 cursor-pointer rounded-full"
                      >
                        <Avatar
                          name={message.authorName || voPhone || 'Participant'}
                          id={message.author || message.id}
                          picture={message.author ? (avatars[message.author] ?? null) : null}
                          size={28}
                        />
                      </button>
                    ) : null}
                    <div
                      className={cn(
                        'w-full max-w-[460px] rounded-xl px-3 py-2 shadow-sm',
                        message.fromMe
                          ? 'rounded-br-none bg-out text-ink/90 dark:text-white/90'
                          : 'rounded-bl-none bg-bubble text-ink-2',
                      )}
                    >
                      {group && !message.fromMe ? (
                        <div className="mb-1 flex items-center justify-between gap-2">
                          <button
                            type="button"
                            title={`Open ${message.authorName || 'participant'} info`}
                            onClick={() =>
                              onShowParticipant?.(
                                message.author ?? '',
                                message.authorName || 'Participant',
                              )
                            }
                            className={cn(
                              'min-w-0 cursor-pointer truncate text-left text-[12.5px] leading-tight font-semibold hover:underline',
                              authorColorClass(messageAuthorKey(message)),
                            )}
                          >
                            {message.authorIsContact === false ? '~' : ''}
                            {message.authorName || voPhone || 'Participant'}
                          </button>
                          {message.authorIsContact === false && voPhone ? (
                            <span className="shrink-0 text-[10.5px] text-ink-2 tabular-nums">
                              {voPhone}
                            </span>
                          ) : null}
                        </div>
                      ) : null}
                      <div className="flex items-start gap-2">
                        <span
                          className={cn(
                            'mt-px grid size-5 shrink-0 place-items-center rounded-full',
                            message.fromMe
                              ? 'bg-black/[0.08] dark:bg-white/[0.14]'
                              : 'bg-black/[0.06] dark:bg-white/[0.08]',
                          )}
                        >
                          <EyeIcon size={12} />
                        </span>
                        <p className="min-w-0 flex-1 text-[11.5px] leading-snug">
                          {message.body}
                        </p>
                      </div>
                      <div
                        className={cn(
                          'mt-1 flex items-center justify-end gap-1 text-[10px] leading-none tabular-nums',
                          message.fromMe ? 'text-ink/55 dark:text-white/60' : 'text-ink-3',
                        )}
                      >
                        <span>{formatClock(message.timestamp)}</span>
                        {message.fromMe ? (
                          <Ticks
                            ack={message.ack}
                            className={cn(
                              'h-[11px] w-[17px] shrink-0 self-center',
                              message.ack >= 3
                                ? 'text-[var(--wui-read-tick)] opacity-100'
                                : 'text-ink/50 dark:text-white/45 opacity-100',
                            )}
                          />
                        ) : null}
                      </div>
                    </div>
                  </div>
                )
              }

              // Native draws a small bubble for a revoked message, not a
              // centred system line. Recovered content (message.deleted) uses
              // the normal bubble with the "Deleted" label instead.
              if (message.type === 'revoked' && !message.deleted) {
                return (
                  <div
                    key={message.id}
                    id={`msg-${message.id}`}
                    className={cn(
                      'mt-2 flex w-full items-start gap-2.5',
                      message.fromMe ? 'justify-end' : 'justify-start',
                    )}
                  >
                    <div
                      className={cn(
                        'flex max-w-[min(340px,72%)] items-center gap-2 rounded-[7.5px] px-3 py-1.5 text-[13px] italic text-ink-2 shadow-sm',
                        message.fromMe ? 'rounded-br-none bg-out' : 'rounded-bl-none bg-bubble',
                      )}
                    >
                      <TrashIcon size={13} className="shrink-0 opacity-60" />
                      <span>This message was deleted</span>
                    </div>
                  </div>
                )
              }

              if (message.system) {
                return (
                  <p
                    key={message.id}
                    className="mx-auto my-1.5 max-w-[70%] text-center text-[11px] text-ink-2"
                  >
                    {message.body}
                  </p>
                )
              }

              const isImage = message.type === 'image'
              const isSticker = message.type === 'sticker'
              const isAudio = message.type === 'ptt' || message.type === 'audio'
              const isVideo = message.type === 'video'
              const isDocument = message.type === 'document'
              // Captions show under photos and videos; a document only shows
              // its caption when it says more than the file name already does.
              const showBody =
                !isAudio &&
                !isSticker &&
                !((isImage || isVideo || isDocument) && GENERIC_MEDIA_BODIES.has(message.body)) &&
                !(isDocument && (!message.filename || message.body === message.filename))
              // Group bubbles hang their tail at the top-left, next to the
              // sender avatar and name; one-to-one incoming bubbles keep it at
              // the bottom-left like native WhatsApp.
              const tailAtTop = group && !message.fromMe && !isSticker
              const mediaAlt =
                message.body && !GENERIC_MEDIA_BODIES.has(message.body)
                  ? message.body
                  : isSticker
                    ? 'Sticker'
                    : 'Photo sent'
              const dimensions = mediaDimensions(message)
              // Picture/video without a quote: native WhatsApp draws the media
              // in a 3px bubble, with a caption in an inset block below it.
              // Without a caption the time is overlaid on the picture.
              const compactMedia = (isImage || isVideo) && !message.quoted
              const mediaOnly = compactMedia && !showBody
              // A video keeps its transport controls clear; only a photo
              // without a caption gets the time painted over the picture.
              const overlayTime = isImage && mediaOnly

              // Same sender on the same day: tight spacing, like WhatsApp's
              // grouped bubbles. New sender or a day change: roomier
              // separation. A clock gap alone no longer opens a hole between
              // two consecutive messages from the same person.
              const previous = [...items.slice(0, index)]
                .reverse()
                .find((entry) => entry.kind === 'message')
              const grouped =
                !message.system &&
                previous?.kind === 'message' &&
                previous.message.fromMe === message.fromMe &&
                sameBubbleAuthor(previous.message, message) &&
                new Date(previous.message.timestamp).toDateString() ===
                  new Date(message.timestamp).toDateString()

              const reactions = reactionsOf(message)
              const mineReaction = reactions.find((reactionGroup) => reactionGroup.mine)?.emoji
              const starred = message.star === true
              // A text bubble's reaction pill hangs 12px below its bottom edge.
              // Give it room so it never sits over the next sender's bubble.
              const reactionSpace = reactions.length > 0 && !isSticker && !mediaOnly
              const quotedTarget = quotedTargetId(message)
              // Deleted/recovered messages and unsent stand-ins are not in the
              // store anymore (or yet): store actions on them always fail.
              const actionable = !message.deleted && !message.id.startsWith('local-')
              const copyText = copyableText(message)
              const copyLabel =
                (isImage || isVideo || isDocument) && copyText ? 'Copy caption' : 'Copy'
              // Audio sender avatar: own voice notes show the account picture,
              // incoming ones the chat (one-to-one) or the author (group).
              const audioSenderName = message.fromMe
                ? 'You'
                : message.authorName || chatName || 'Participant'
              const audioSenderId = message.fromMe
                ? selfId || message.author || ''
                : group
                  ? message.author || chatId
                  : chatId

              return (
                <div
                  key={message.id}
                  id={`msg-${message.id}`}
                  onContextMenu={(event) => {
                    if ((event.target as HTMLElement).closest('a,[data-mention]')) return
                    if (window.getSelection()?.toString()) return
                    event.preventDefault()
                    setPickerFor(null)
                    setPickerExpanded(false)
                    setMenuAnchor({
                      messageId: message.id,
                      left: event.clientX,
                      right: event.clientX,
                      top: event.clientY,
                      bottom: event.clientY,
                    })
                    setMenuFor(message.id)
                  }}
                  onClick={
                    selecting && actionable
                      ? (event) => {
                          event.preventDefault()
                          setSelectedIds((prev) => {
                            const next = new Set(prev)
                            if (next.has(message.id)) next.delete(message.id)
                            else next.add(message.id)
                            return next
                          })
                        }
                      : undefined
                  }
                  className={cn(
                    'group/msg relative flex w-full items-start gap-2.5 rounded-xl transition-colors',
                    selecting && actionable && 'cursor-pointer px-1.5 py-0.5 hover:bg-fill/40',
                    selecting && selectedIds.has(message.id) && 'bg-accent/12',
                    // A new sender starts a new visual group: one 2px flex
                    // gap plus 8px separation. Same-sender follow-ups keep the
                    // tight 2px rhythm.
                    !grouped && 'mt-2',
                    reactionSpace && 'mb-3',
                    message.fromMe ? 'justify-end' : 'justify-start',
                  )}
                >
                  {selecting && actionable ? (
                    <span
                      aria-hidden="true"
                      className={cn(
                        'mt-2 mr-auto grid size-5 shrink-0 place-items-center rounded-full border transition-colors',
                        selectedIds.has(message.id)
                          ? 'border-accent bg-accent text-white'
                          : 'border-line-strong bg-canvas/80 text-transparent',
                      )}
                    >
                      <CheckIcon size={12} />
                    </span>
                  ) : null}
                  {group && !message.fromMe && !isAudio ? (
                    grouped ? (
                      <span aria-hidden="true" className="size-7 shrink-0" />
                    ) : (
                      <button
                        type="button"
                        aria-label={`Open ${message.authorName || 'participant'} info`}
                        title={`Open ${message.authorName || 'participant'} info`}
                        onClick={() =>
                          onShowParticipant?.(
                            message.author ?? '',
                            message.authorName || 'Participant',
                          )
                        }
                        className="shrink-0 cursor-pointer rounded-full outline-none transition-opacity hover:opacity-85 focus-visible:ring-2 focus-visible:ring-accent"
                      >
                        <Avatar
                          name={message.authorName || 'Participant'}
                          id={message.author || ''}
                          picture={avatars[message.author ?? ''] ?? null}
                          size={28}
                        />
                      </button>
                    )
                  ) : null}
                  {message.failed ? (
                    <div className="flex shrink-0 items-center gap-1 self-center">
                      <button
                        type="button"
                        disabled={message.retrying}
                        aria-label="Retry sending message"
                        title="Retry sending"
                        onClick={() => void onRetryMessage?.(message)}
                        className="flex items-center gap-1 rounded-full bg-red-500/15 px-2.5 py-1 text-[11px] font-semibold text-red-500 transition-colors hover:bg-red-500/25 disabled:opacity-60"
                      >
                        {message.retrying ? (
                          <span className="size-3 animate-spin rounded-full border-2 border-red-400/40 border-t-red-500" />
                        ) : (
                          <AlertCircleIcon size={13} />
                        )}
                        {message.retrying ? 'Retrying…' : 'Retry'}
                      </button>
                      {onDismissFailed ? (
                        <button
                          type="button"
                          aria-label="Remove failed message"
                          title="Remove"
                          disabled={message.retrying}
                          onClick={() => onDismissFailed(message)}
                          className="grid size-6 place-items-center rounded-full text-ink-3 transition-colors hover:bg-fill hover:text-ink disabled:opacity-40"
                        >
                          <CloseIcon size={11} />
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                  <div
                    className={cn(
                      'relative select-text text-[13.5px] leading-[1.45] break-words whitespace-pre-wrap',
                      // Photo/video bubbles cap at the artwork width plus the
                      // small inset, like native WhatsApp, instead of the
                      // 520px text width.
                      isImage || isVideo
                        ? 'max-w-[min(360px,72%)]'
                        : 'max-w-[min(520px,72%)]',
                      // Stickers have no bubble: no background, padding or
                      // shadow - the artwork sits transparent on the chat.
                      // Consecutive stickers stay bubble-less the same way.
                      isSticker ? 'px-0 py-0' : compactMedia ? 'p-[3px]' : 'px-3.5 py-1.5',
                      // WhatsApp Web parity: ~7.5px radius all round, with
                      // the tail corner squared off. Group bubbles square the
                      // top-left corner (avatar side); the rest square the
                      // bottom outer corner. Only the first bubble of a group
                      // draws a tail (see BubbleTail below). Outgoing text is
                      // ink on the light --wui-out blue and white only in the
                      // dark theme.
                      !isSticker &&
                        (message.fromMe
                          ? 'rounded-[7.5px] rounded-br-none bg-out text-ink dark:text-white'
                          : tailAtTop
                            ? 'rounded-[7.5px] rounded-tl-none bg-bubble text-ink'
                            : 'rounded-[7.5px] rounded-bl-none bg-bubble text-ink'),
                      isAudio && 'pb-1',
                      message.failed && 'ring-1 ring-red-500/50',
                      highlightedId === message.id && 'ring-2 ring-accent',
                    )}
                  >
                    {!isSticker && !grouped ? (
                      <BubbleTail outgoing={message.fromMe} top={tailAtTop} />
                    ) : null}

                    {message.deleted ? (
                      <span className="mb-1 flex items-center gap-1 text-[9.5px] font-semibold tracking-[0.08em] uppercase opacity-60">
                        <TrashIcon size={10} />
                        Deleted
                      </span>
                    ) : null}

                    {!message.failed && (onReact || onReply) ? (
                      <span
                        data-message-hover-actions=""
                        className={cn(
                          // Clip the glass lenses' oversized shadow canvas so hovering the last
                          // bubble never inflates the scroll container's scrollHeight (which
                          // toggled the scrollbar / shifted the last message in a hover loop).
                          'pointer-events-none absolute top-1/2 z-20 hidden -translate-y-1/2 flex-row gap-1 overflow-clip p-2 group-hover/msg:flex group-focus-within/msg:flex',
                          message.fromMe ? 'right-full -mr-1' : 'left-full -ml-1',
                        )}
                      >
                        {onReply ? (
                          <GlassButton
                            aria-label="Reply"
                            title="Reply"
                            icon={<ArrowLeftIcon size={15} />}
                            size="sm"
                            pull={false}
                            className="pointer-events-auto w-8 !px-0"
                            onClick={() => onReply(message)}
                          />
                        ) : null}
                        {onReact ? (
                          <span data-reaction-anchor="" className="pointer-events-auto inline-flex">
                            <GlassButton
                              aria-label="React"
                              title="React"
                              icon={<SmileIcon />}
                              size="sm"
                              pull={false}
                              className="w-8 !px-0"
                              onClick={() => openPicker(message.id)}
                            />
                          </span>
                        ) : null}
                      </span>
                    ) : null}

                    <button
                      type="button"
                      aria-label="More message actions"
                      title="More actions"
                      data-message-hover-actions=""
                      onClick={(event) => {
                        const rect = event.currentTarget.getBoundingClientRect()
                        setMenuAnchor({
                          messageId: message.id,
                          left: rect.left,
                          right: rect.right,
                          top: rect.top,
                          bottom: rect.bottom,
                        })
                        setMenuFor(message.id)
                      }}
                      className={cn(
                        'pointer-events-none absolute top-1 right-1 z-20 grid size-6 place-items-center rounded-full text-ink opacity-0 shadow-sm ring-1 ring-black/10 transition-opacity outline-none group-hover/msg:pointer-events-auto group-hover/msg:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-current dark:ring-white/15',
                        message.fromMe ? 'bg-out' : 'bg-bubble',
                      )}
                    >
                      <ChevronDownIcon size={14} />
                    </button>

                    {menuFor === message.id && menuAnchor?.messageId === message.id ? (
                      <MessageActionMenu
                        anchor={menuAnchor}
                        fromMe={message.fromMe}
                        onClose={() => setMenuFor(null)}
                        items={
                          message.failed
                            ? ([
                                {
                                  label: 'Retry',
                                  disabled: !onRetryMessage || message.retrying,
                                  icon: <RefreshIcon size={16} />,
                                  onSelect: () => void onRetryMessage?.(message),
                                },
                                ...(copyText
                                  ? [
                                      {
                                        label: copyLabel,
                                        icon: <CopyIcon size={16} />,
                                        onSelect: () => copyMessageText(message),
                                      },
                                    ]
                                  : []),
                                {
                                  label: 'Remove',
                                  destructive: true,
                                  separatorBefore: true,
                                  disabled: !onDismissFailed,
                                  icon: <TrashIcon size={16} />,
                                  onSelect: () => onDismissFailed?.(message),
                                },
                              ] as MessageMenuItem[])
                            : ([
                                ...(message.fromMe
                                  ? [
                                      {
                                        label: 'Message info',
                                        disabled: !onShowInfoMsg,
                                        icon: <InfoIcon size={16} />,
                                        onSelect: () => onShowInfoMsg?.(message),
                                      },
                                    ]
                                  : []),
                                {
                                  label: 'Reply',
                                  disabled: !onReply,
                                  icon: <ArrowLeftIcon size={16} />,
                                  onSelect: () => onReply?.(message),
                                },
                                ...(onEdit && canEditMessage(message)
                                  ? [
                                      {
                                        label: 'Edit',
                                        icon: <PencilIcon size={16} />,
                                        onSelect: () => onEdit(message),
                                      },
                                    ]
                                  : []),
                                ...(group && !message.fromMe && onReplyPrivately
                                  ? [
                                      {
                                        label: 'Reply privately',
                                        icon: <UserCircleIcon size={16} />,
                                        onSelect: () => onReplyPrivately(message),
                                      },
                                    ]
                                  : []),
                                ...(group && !message.fromMe && onMessageAuthor
                                  ? [
                                      {
                                        label: `Message ${message.authorName || 'participant'}`,
                                        icon: <ChatIcon size={16} />,
                                        onSelect: () => onMessageAuthor(message),
                                      },
                                    ]
                                  : []),
                                ...(!isSticker
                                  ? [
                                      {
                                        label: copyLabel,
                                        disabled: !copyText,
                                        icon: <CopyIcon size={16} />,
                                        onSelect: () => copyMessageText(message),
                                      },
                                    ]
                                  : []),
                                {
                                  label: 'React',
                                  disabled: !onReact || !actionable,
                                  icon: <SmileIcon size={16} />,
                                  onSelect: () => openPicker(message.id),
                                },
                                {
                                  label: 'Forward',
                                  disabled: !onForward || !actionable,
                                  icon: <ForwardIcon size={16} />,
                                  onSelect: () => onForward?.(message),
                                },
                                {
                                  label: message.pinned ? 'Unpin' : 'Pin',
                                  disabled: !onPinMessage || !actionable,
                                  icon: <PinIcon size={16} />,
                                  onSelect: () => onPinMessage?.(message),
                                },
                                {
                                  label: starred ? 'Unstar' : 'Star',
                                  disabled: !onToggleStar || !actionable,
                                  icon: <StarIcon size={16} />,
                                  onSelect: () => {
                                    void toggleStar(message)
                                  },
                                },
                                {
                                  label: 'Select',
                                  disabled: !actionable,
                                  icon: <CheckIcon size={16} />,
                                  onSelect: () => {
                                    setSelecting(true)
                                    setSelectedIds(new Set([message.id]))
                                  },
                                },
                                ...(isSticker
                                  ? [
                                      {
                                        label: 'Add to Favorites',
                                        disabled: !onLoadMedia,
                                        icon: <HeartIcon size={16} />,
                                        onSelect: () => {
                                          void favoriteSticker(message)
                                        },
                                      },
                                      {
                                        label: 'Copy sticker image',
                                        disabled: !onLoadMedia,
                                        icon: <CopyIcon size={16} />,
                                        onSelect: () => {
                                          void copyStickerImage(message)
                                        },
                                      },
                                    ]
                                  : []),
                                ...(!message.fromMe && onReport
                                  ? [
                                      {
                                        label: 'Report',
                                        separatorBefore: true,
                                        icon: <FlagIcon size={16} />,
                                        onSelect: () => onReport(message),
                                      },
                                    ]
                                  : []),
                                {
                                  label: 'Delete',
                                  destructive: true,
                                  separatorBefore: message.fromMe,
                                  disabled: !onDelete,
                                  icon: <TrashIcon size={16} />,
                                  onSelect: () => setDeleteTarget(message),
                                },
                              ] as MessageMenuItem[])
                        }
                      />
                    ) : null}

                    {pickerFor === message.id && onReact ? (
                      <ReactionPicker
                        mineEmoji={mineReaction}
                        expanded={pickerExpanded}
                        onToggleExpanded={() => setPickerExpanded((value) => !value)}
                        onPick={(emoji) => void pickReaction(message, emoji)}
                        className={message.fromMe ? 'right-0' : 'left-0'}
                      />
                    ) : null}

                    <div className="flow-root">
                    {message.forwarded ? (
                      <p
                        className={cn(
                          'mb-0.5 flex items-center gap-1 text-[11px] italic',
                          message.fromMe ? 'text-ink/60 dark:text-white/70' : 'text-ink-2',
                        )}
                      >
                        <ForwardIcon size={11} className="shrink-0 opacity-80" />
                        <span>{message.forwardedMany ? 'Forwarded many times' : 'Forwarded'}</span>
                      </p>
                    ) : null}
                    {group && !message.fromMe && !grouped ? (
                      <div className="mb-0.5 flex items-center justify-between gap-2">
                        <button
                          type="button"
                          title={`Open ${message.authorName || 'participant'} info`}
                          onClick={() =>
                            onShowParticipant?.(
                              message.author ?? '',
                              message.authorName || 'Participant',
                            )
                          }
                          className={cn(
                            'min-w-0 cursor-pointer truncate text-left text-[12.5px] leading-tight font-semibold hover:underline',
                            authorColorClass(messageAuthorKey(message)),
                          )}
                        >
                          {message.authorIsContact === false ? '~' : ''}
                          {message.authorName || 'Participant'}
                        </button>
                        {message.authorIsContact === false &&
                        formatPhone(message.authorPhone || message.author || '') ? (
                          <span className="shrink-0 text-[10.5px] text-ink-2 tabular-nums">
                            {formatPhone(message.authorPhone || message.author || '')}
                          </span>
                        ) : null}
                      </div>
                    ) : null}

                    {message.quoted ? (
                      (() => {
                        const quotedClassName = cn(
                          'mb-1.5 block w-full rounded-lg border-l-[3px] px-2.5 py-1.5 text-left',
                          message.fromMe
                            ? 'border-ink/40 bg-black/[0.06] dark:border-white/70 dark:bg-white/15'
                            : 'border-accent bg-black/[0.06] dark:bg-white/[0.08]',
                        )
                        const quotedContent = (
                          <>
                            <p
                              className={cn(
                                'text-[11px] leading-tight font-semibold',
                                message.fromMe
                                  ? 'text-ink/80 dark:text-white/90'
                                  : 'text-accent',
                              )}
                            >
                              {quotedAuthorLabel(message.quoted, group ? 'Participant' : chatName)}
                            </p>
                            <p className="line-clamp-2 text-[12px] leading-snug opacity-85">
                              <MessageText
                                text={message.quoted.body}
                                query={query}
                                resolveMention={mentionResolver}
                                onMentionClick={(target) =>
                                  onShowParticipant?.(target.id, target.name)
                                }
                              />
                            </p>
                          </>
                        )
                        return quotedTarget ? (
                          <button
                            type="button"
                            title="Go to original message"
                            onClick={() => jumpToQuoted(quotedTarget)}
                            className={cn(quotedClassName, 'cursor-pointer transition-opacity hover:opacity-90')}
                          >
                            {quotedContent}
                          </button>
                        ) : (
                          <div className={quotedClassName}>{quotedContent}</div>
                        )
                      })()
                    ) : null}

                    {isImage || isSticker ? (
                      <div className={cn(isSticker && message.hasStickerAudio && 'relative inline-block')}>
                        <MediaImage
                          messageId={message.id}
                          load={onLoadMedia}
                          sticker={isSticker}
                          compact={compactMedia}
                          fill={compactMedia && showBody}
                          alt={mediaAlt}
                          width={dimensions?.width}
                          height={dimensions?.height}
                          onOpen={isSticker ? undefined : () => openLightbox(message.id)}
                          replaySeq={isSticker ? (stickerReplaySeq[message.id] ?? 0) : 0}
                        />
                        {isSticker && message.hasStickerAudio && onLoadStickerAudio ? (
                          <div className="absolute bottom-1.5 left-1.5 z-10">
                            <GlassButton
                              size="sm"
                              pull={false}
                              material={playingStickerId === message.id ? 'tinted' : 'clear'}
                              aria-label={
                                playingStickerId === message.id
                                  ? 'Stop sticker sound'
                                  : 'Play sticker sound'
                              }
                              title={
                                playingStickerId === message.id
                                  ? 'Stop sound'
                                  : 'Play sticker sound'
                              }
                              disabled={loadingStickerAudioId === message.id}
                              onClick={(event) => {
                                event.stopPropagation()
                                void toggleStickerSound(message.id)
                              }}
                              icon={
                                loadingStickerAudioId === message.id ? (
                                  <span className="size-3.5 animate-spin rounded-full border-2 border-current/35 border-t-current" />
                                ) : playingStickerId === message.id ? (
                                  <PauseIcon size={13} />
                                ) : (
                                  <VolumeIcon size={14} />
                                )
                              }
                              className={cn(
                                'w-8 !px-0',
                                playingStickerId === message.id && 'bg-solid text-white',
                              )}
                            />
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                    {isAudio ? (
                      <MediaAudio
                        messageId={message.id}
                        load={onLoadMedia}
                        senderName={audioSenderName}
                        senderId={audioSenderId}
                        senderPicture={avatars[audioSenderId] ?? null}
                        played={message.played}
                        onPlayed={() => onMarkPlayed?.(message.id)}
                        fromMe={message.fromMe}
                        timeLabel={formatClock(message.timestamp)}
                        ack={message.ack}
                        starred={starred}
                        knownDuration={message.duration}
                        waveform={message.waveform}
                      />
                    ) : null}
                    {isVideo ? (
                      <MediaVideo
                        messageId={message.id}
                        load={onLoadMedia}
                        gif={message.isGif === true || (message.mimetype?.includes('gif') ?? false)}
                        compact={compactMedia}
                        width={dimensions?.width}
                        height={dimensions?.height}
                        duration={message.duration}
                        size={message.size}
                        onOpen={() => openLightbox(message.id)}
                      />
                    ) : null}
                    {isDocument ? (
                      <MediaDocument message={message} load={onLoadMedia} />
                    ) : null}
                    {message.poll ? (
                      <div className="my-1 min-w-[230px] max-w-[320px]">
                        <p className="text-[14px] font-semibold leading-snug">
                          {message.poll.name}
                        </p>
                        <p
                          className={cn(
                            'mt-0.5 text-[11px]',
                            message.fromMe ? 'text-ink/60 dark:text-white/70' : 'text-ink-2',
                          )}
                        >
                          {message.poll.selectableCount === 1
                            ? 'Select one'
                            : 'Select one or more'}
                        </p>
                        <div className="mt-2 flex flex-col gap-1.5">
                          {(() => {
                            const totalVotes = Math.max(
                              1,
                              message.poll.options.reduce((sum, o) => sum + o.votes, 0),
                            )
                            return message.poll.options.map((opt, idx) => {
                              const pct = Math.round((opt.votes / totalVotes) * 100)
                              return (
                                <div
                                  key={`${opt.name}-${idx}`}
                                  className="rounded-xl bg-black/[0.06] px-2.5 py-1.5 dark:bg-white/[0.08]"
                                >
                                  <div className="flex items-center justify-between gap-2 text-[12.5px]">
                                    <span className="min-w-0 flex-1 truncate font-medium">
                                      {opt.name}
                                    </span>
                                    <span className="shrink-0 text-[11px] opacity-75 tabular-nums">
                                      {opt.votes}
                                    </span>
                                  </div>
                                  <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-black/10 dark:bg-white/15">
                                    <div
                                      className="h-full rounded-full bg-accent transition-all"
                                      style={{ width: `${opt.votes > 0 ? Math.max(6, pct) : 0}%` }}
                                    />
                                  </div>
                                </div>
                              )
                            })
                          })()}
                        </div>
                      </div>
                    ) : null}
                    {message.location ? (
                      <a
                        href={`https://www.google.com/maps?q=${message.location.lat},${message.location.lng}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="my-1 flex min-w-[220px] max-w-[300px] items-center gap-2.5 rounded-xl bg-black/[0.06] p-2.5 text-current no-underline transition-opacity hover:opacity-90 dark:bg-white/[0.08]"
                      >
                        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent/20 text-accent">
                          <PinIcon size={18} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] font-semibold">
                            {message.location.name || 'Shared location'}
                          </span>
                          <span className="block truncate text-[11px] opacity-75">
                            {message.location.address ||
                              `${message.location.lat.toFixed(5)}, ${message.location.lng.toFixed(5)}`}
                          </span>
                          <span className="mt-0.5 block text-[11px] font-medium text-accent">
                            Open in Google Maps
                          </span>
                        </span>
                      </a>
                    ) : null}
                    {message.contacts && message.contacts.length > 0 ? (
                      <div className="my-1 flex min-w-[220px] max-w-[300px] flex-col gap-1.5">
                        {message.contacts.map((card, idx) => (
                          <div
                            key={`${card.name}-${idx}`}
                            className="flex items-center gap-2.5 rounded-xl bg-black/[0.06] p-2 dark:bg-white/[0.08]"
                          >
                            <Avatar
                              name={card.name}
                              id={card.wid || card.phone || card.name}
                              size={36}
                              picture={null}
                            />
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-[13px] font-semibold">{card.name}</p>
                              {card.phone ? (
                                <p className="truncate text-[11.5px] opacity-75 tabular-nums">
                                  {card.phone}
                                </p>
                              ) : null}
                            </div>
                            {card.wid && onShowParticipant ? (
                              <button
                                type="button"
                                onClick={() => onShowParticipant(card.wid!, card.name)}
                                className="shrink-0 rounded-full bg-accent/15 px-2.5 py-1 text-[11px] font-semibold text-accent hover:bg-accent/25"
                              >
                                View
                              </button>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    ) : null}
                    {message.linkPreview ? (
                      <a
                        href={message.linkPreview.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mb-1.5 flex max-w-[340px] items-center gap-2.5 overflow-hidden rounded-xl bg-black/[0.06] p-2 text-current no-underline transition-opacity hover:opacity-90 dark:bg-white/[0.08]"
                      >
                        {message.linkPreview.thumbnail ? (
                          <img
                            src={message.linkPreview.thumbnail}
                            alt=""
                            className="size-12 shrink-0 rounded-lg object-cover"
                          />
                        ) : null}
                        <span className="min-w-0 flex-1">
                          {message.linkPreview.title ? (
                            <span className="line-clamp-1 block text-[12.5px] font-semibold">
                              {message.linkPreview.title}
                            </span>
                          ) : null}
                          {message.linkPreview.description ? (
                            <span className="line-clamp-2 block text-[11px] opacity-75">
                              {message.linkPreview.description}
                            </span>
                          ) : null}
                          <span className="block truncate text-[10.5px] opacity-60">
                            {message.linkPreview.url.replace(/^https?:\/\//i, '')}
                          </span>
                        </span>
                      </a>
                    ) : null}
                    {message.interactive?.title ? (
                      <p className="mb-1 text-[13.5px] font-semibold leading-snug">
                        <EmojiText text={message.interactive.title} />
                      </p>
                    ) : null}
                    {message.interactive?.subtitle ? (
                      <p className="mb-1 text-[12px] leading-snug opacity-80">
                        <EmojiText text={message.interactive.subtitle} />
                      </p>
                    ) : null}
                    {(() => {
                      const showBodyText =
                        showBody &&
                        !message.poll &&
                        !message.location &&
                        !message.contacts &&
                        !(
                          message.interactive &&
                          (message.body === message.interactive.title ||
                            message.body === 'Interactive message')
                        )
                      const inlineCornerMeta =
                        !isAudio &&
                        !isSticker &&
                        !overlayTime &&
                        showBodyText &&
                        !message.interactive
                      const metaContent = !isAudio ? (
                        <>
                          {starred ? (
                            <span
                              aria-label="Starred message"
                              title="Starred"
                              className="shrink-0 self-center text-[10px] leading-none text-amber-300"
                            >
                              ★
                            </span>
                          ) : null}
                          {message.edited ? (
                            <span className="leading-none">Edited</span>
                          ) : null}
                          {message.failed ? (
                            <span className="leading-none font-medium text-red-500">Not sent</span>
                          ) : (
                            <>
                              <span className="leading-none">{formatClock(message.timestamp)}</span>
                              {message.fromMe ? (
                                <Ticks
                                  ack={message.ack}
                                  className={cn(
                                    'h-[11px] w-[17px] shrink-0 self-center',
                                    message.ack >= 3
                                      ? 'text-[var(--wui-read-tick)] opacity-100'
                                      : 'text-ink/50 dark:text-white/45 opacity-100',
                                  )}
                                />
                              ) : null}
                            </>
                          )}
                        </>
                      ) : null

                      return (
                        <>
                          {showBodyText ? (
                            <>
                              {isImage || isVideo ? <span className="block h-1" /> : null}
                              <span
                                className={cn(
                                  (isImage || isVideo) && 'px-2 pb-1',
                                  message.pending && 'italic opacity-70',
                                )}
                              >
                                <MessageText
                                  text={message.body}
                                  query={query}
                                  resolveMention={mentionResolver}
                                  onMentionClick={(target) =>
                                    onShowParticipant?.(target.id, target.name)
                                  }
                                />
                                {inlineCornerMeta ? (
                                  <span
                                    aria-hidden="true"
                                    className="invisible inline-flex select-none items-center gap-1 pl-2 text-[10px] leading-none tabular-nums"
                                  >
                                    {metaContent}
                                  </span>
                                ) : null}
                              </span>
                            </>
                          ) : null}
                          {message.interactive?.footer &&
                          message.interactive.footer !== message.body ? (
                            <p className="mt-1 text-[11.5px] leading-snug opacity-70">
                              <EmojiText text={message.interactive.footer} />
                            </p>
                          ) : null}

                          {/* Audio meta (duration left / time right) lives inside
                              MediaAudio; no separate time block below the player. */}
                          {!isAudio ? (
                            <span
                              className={cn(
                                // Stickers: time/ticks flow below-right, outside
                                // the artwork (no bubble to sit inside), in ink-2
                                // so they stay readable on the chat background.
                                isSticker
                                  ? 'mt-1 flex items-center justify-end gap-1 pr-3.5 pb-2 text-[10px] leading-none text-ink-2 tabular-nums'
                                  : overlayTime
                                    // Media-only bubbles overlay the time on the
                                    // picture's bottom-right corner, native style.
                                    ? 'pointer-events-none absolute right-2 bottom-1.5 z-10 flex items-center gap-1 rounded-full bg-black/45 px-1.5 py-0.5 text-[10px] leading-none text-white shadow-sm tabular-nums'
                                    : inlineCornerMeta
                                      ? 'pointer-events-none absolute right-2.5 bottom-1.5 flex items-center gap-1 text-[10px] leading-none tabular-nums'
                                      : 'mt-1 flex items-center justify-end gap-1 text-[10px] leading-none tabular-nums',
                                compactMedia && !overlayTime && !isSticker && !inlineCornerMeta && 'mr-[11px]',
                                !isSticker &&
                                  !overlayTime &&
                                  (message.fromMe
                                    ? 'text-ink/60 dark:text-white/75'
                                    : 'text-ink-2'),
                              )}
                            >
                              {metaContent}
                            </span>
                          ) : null}
                        </>
                      )
                    })()}
                    {message.interactive && message.interactive.buttons.length > 0 ? (
                      <div className="clear-both mt-2 flex flex-col gap-1 border-t border-black/10 pt-2 dark:border-white/10">
                        {message.interactive.buttons.map((btn, idx) => {
                          const btnKey = `${message.id}:${btn.index}:${idx}`
                          const busy = replyingButtonKey === btnKey
                          return (
                            <button
                              key={btnKey}
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                if (btn.kind === 'url' && btn.url) {
                                  const href = /^https?:\/\//i.test(btn.url)
                                    ? btn.url
                                    : `https://${btn.url}`
                                  window.open(href, '_blank', 'noopener,noreferrer')
                                  return
                                }
                                if (btn.kind === 'copy') {
                                  const textToCopy = btn.copyCode || btn.label
                                  void navigator.clipboard?.writeText(textToCopy).then(
                                    () => toast.success('Copied'),
                                    () => toast.error('Could not copy'),
                                  )
                                  return
                                }
                                if (btn.kind === 'call') {
                                  const phone = btn.phone || btn.label
                                  void navigator.clipboard?.writeText(phone).then(
                                    () => toast.success('Phone number copied'),
                                    () => toast.error('Could not copy'),
                                  )
                                  return
                                }
                                if (btn.kind === 'reply' && onReplyButton) {
                                  setReplyingButtonKey(btnKey)
                                  void Promise.resolve(onReplyButton(message, btn)).finally(() =>
                                    setReplyingButtonKey((cur) => (cur === btnKey ? null : cur)),
                                  )
                                }
                              }}
                              className={cn(
                                'flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-black/[0.06] px-3 py-1.5 text-[13px] font-medium text-accent transition-colors hover:bg-black/[0.10] active:scale-[0.99] disabled:opacity-50 dark:bg-white/[0.08] dark:hover:bg-white/[0.14]',
                              )}
                            >
                              <EmojiText text={btn.label} />
                            </button>
                          )
                        })}
                      </div>
                    ) : null}
                    </div>

                    {reactions.length > 0 ? (
                      <span
                        className={cn(
                          'absolute z-10 flex gap-1',
                          // Bubble messages pin reactions straddling the bubble's
                          // bottom edge. A sticker has no bubble and its time
                          // row sits in flow below the artwork, so the pill
                          // lifts onto the artwork's bottom corner instead of
                          // colliding with that row.
                          isSticker ? 'bottom-4' : mediaOnly ? 'bottom-1.5' : '-bottom-3',
                          mediaOnly ? 'left-2' : message.fromMe ? 'right-2' : 'left-2',
                        )}
                      >
                        {reactions.map((group) => (
                          <button
                            key={group.emoji}
                            type="button"
                            data-reaction-anchor=""
                            aria-label={`Reactions: ${group.emoji} (${group.count})`}
                            title="View reactions"
                            onClick={() => {
                              setPickerFor(null)
                              setReactionDetailsFor((current) =>
                                current === message.id ? null : message.id,
                              )
                            }}
                            className={cn(
                              'rounded-full bg-canvas px-1.5 py-px text-[11px] leading-4 shadow-md ring-1 transition-transform hover:scale-105',
                              group.mine ? 'ring-accent' : 'ring-line',
                            )}
                          >
                            <EmojiText text={group.emoji} />
                            {group.count > 1 ? (
                              <span className="ml-0.5 tabular-nums">{group.count}</span>
                            ) : null}
                          </button>
                        ))}
                      </span>
                    ) : null}

                    {reactionDetailsFor === message.id && reactions.length > 0 ? (
                      <div
                        data-reaction-details=""
                        role="dialog"
                        aria-label="Message reactions"
                        className={cn(
                          'absolute bottom-full z-30 mb-2 w-60',
                          message.fromMe ? 'right-0' : 'left-0',
                        )}
                      >
                        <GlassCard {...GLASS_POPOVER_PROPS} className="wui-pop-in w-full rounded-2xl">
                          <div className="relative z-10 p-2.5 text-ink">
                        <div className="mb-1.5 flex items-center justify-between px-1">
                          <span className="text-[11.5px] font-semibold text-ink-2">
                            Reactions ({reactions.reduce((acc, g) => acc + g.count, 0)})
                          </span>
                          {onReact ? (
                            <button
                              type="button"
                              aria-label="Add reaction"
                              title="Add reaction"
                              onClick={() => {
                                setReactionDetailsFor(null)
                                openPicker(message.id)
                              }}
                              className="grid size-6 place-items-center rounded-full text-ink-2 transition-colors hover:bg-fill hover:text-ink"
                            >
                              <PlusIcon size={13} />
                            </button>
                          ) : null}
                        </div>
                        <div className="flex max-h-48 flex-col gap-1 overflow-y-auto">
                          {reactions.flatMap((rx) => {
                            const actors = rx.actors && rx.actors.length > 0 ? rx.actors : [rx.mine ? 'You' : chatName]
                            return actors.map((actor, idx) => {
                              const actorBase = actor.split('@')[0].split(':')[0]
                              const isSelf =
                                actor === 'You' ||
                                (rx.mine && idx === 0 && !actor.includes('@')) ||
                                (!!selfId && actorBase === selfId.split('@')[0].split(':')[0])
                              const resolved = isSelf
                                ? 'You'
                                : mentionResolver(actorBase)?.name ||
                                  (actor.includes('@') ? formatPhone(actor) || actorBase : actor)
                              return (
                                <button
                                  key={`${rx.emoji}-${actor}-${idx}`}
                                  type="button"
                                  disabled={!isSelf || !onReact}
                                  onClick={() => {
                                    if (!isSelf || !onReact) return
                                    setReactionDetailsFor(null)
                                    void pickReaction(message, rx.emoji)
                                  }}
                                  className={cn(
                                    'flex items-center justify-between gap-2 rounded-xl px-2 py-1.5 text-left text-[12.5px]',
                                    isSelf && onReact
                                      ? 'cursor-pointer hover:bg-fill'
                                      : 'cursor-default',
                                  )}
                                >
                                  <span className="min-w-0 flex-1">
                                    <span className="block truncate font-medium text-ink">
                                      {resolved}
                                    </span>
                                    {isSelf && onReact ? (
                                      <span className="block text-[10.5px] text-ink-3">
                                        Click to remove
                                      </span>
                                    ) : null}
                                  </span>
                                  <span className="shrink-0 text-[15px]">
                                    <EmojiText text={rx.emoji} />
                                  </span>
                                </button>
                              )
                            })
                          })}
                        </div>
                          </div>
                        </GlassCard>
                      </div>
                    ) : null}
                  </div>
                </div>
              )
            })
          )}

          {typing ? (
            <div className={cn('mt-2 flex justify-start', group && 'ml-[38px]')}>
              <div
                className={cn(
                  'relative flex items-center gap-1.5 rounded-[7.5px] bg-bubble px-3.5 py-2.5',
                  group ? 'rounded-tl-none' : 'rounded-bl-none',
                )}
              >
                <BubbleTail outgoing={false} top={group} />
                <span className="typing-dot size-1.5 rounded-full bg-ink-2" />
                <span className="typing-dot size-1.5 rounded-full bg-ink-2" />
                <span className="typing-dot size-1.5 rounded-full bg-ink-2" />
              </div>
            </div>
          ) : null}

        </div>
      </div>

      {selecting ? (
        <div
          role="region"
          aria-label="Selected messages actions"
          className="pointer-events-none absolute inset-x-4 bottom-3 z-30 flex justify-center"
        >
          <div className="pointer-events-auto">
            <GlassButtonGroup
              aria-label="Selected messages toolbar"
              size="md"
              material="clear"
            >
              <GlassButtonGroupItem
                aria-label="Cancel selection"
                title="Cancel selection"
                onClick={() => {
                  setSelecting(false)
                  setSelectedIds(new Set())
                }}
              >
                <CloseIcon size={15} />
              </GlassButtonGroupItem>
              <GlassButtonGroupItem disabled>
                <span className="text-[12.5px] font-semibold tabular-nums">
                  {selectedIds.size} selected
                </span>
              </GlassButtonGroupItem>
              {onToggleStar ? (
                <GlassButtonGroupItem
                  disabled={selectedIds.size === 0}
                  onClick={async () => {
                    const targets = messages.filter((m) => selectedIds.has(m.id))
                    setSelecting(false)
                    setSelectedIds(new Set())
                    await Promise.allSettled(targets.map((m) => onToggleStar(m)))
                  }}
                >
                  <StarIcon size={14} />
                  <span>Star</span>
                </GlassButtonGroupItem>
              ) : null}
              {onForward && selectedIds.size === 1 ? (
                <GlassButtonGroupItem
                  onClick={() => {
                    const target = messages.find((m) => selectedIds.has(m.id))
                    setSelecting(false)
                    setSelectedIds(new Set())
                    if (target) onForward(target)
                  }}
                >
                  <ForwardIcon size={14} />
                  <span>Forward</span>
                </GlassButtonGroupItem>
              ) : null}
              {onDelete ? (
                <GlassButtonGroupItem
                  disabled={selectedIds.size === 0}
                  onClick={async () => {
                    const targets = messages.filter((m) => selectedIds.has(m.id))
                    setSelecting(false)
                    setSelectedIds(new Set())
                    await Promise.allSettled(targets.map((m) => onDelete(m, false)))
                  }}
                  className="text-red-500"
                >
                  <TrashIcon size={14} />
                  <span>Delete</span>
                </GlassButtonGroupItem>
              ) : null}
            </GlassButtonGroup>
          </div>
        </div>
      ) : null}

      {showScrollBottom && !selecting ? (
        <div className="absolute right-5 bottom-4 z-20">
          <div className="relative">
            <GlassButton
              size="md"
              pull={false}
              icon={<ChevronDownIcon size={18} />}
              aria-label="Scroll to bottom"
              title="Scroll to bottom"
              onClick={() => {
                pinnedRef.current = true
                setShowScrollBottom(false)
                setNewWhileScrolled(0)
                const el = scrollRef.current
                if (el) {
                  pinGuardRef.current = Date.now() + 400
                  el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
                }
              }}
              className="w-10 !px-0"
            />
            {newWhileScrolled > 0 ? (
              <span className="pointer-events-none absolute -top-1.5 -right-1 grid min-w-[18px] place-items-center rounded-full bg-accent px-1 text-[10px] font-bold text-white tabular-nums shadow">
                {newWhileScrolled > 99 ? '99+' : newWhileScrolled}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      {deleteTarget ? (
        <DeleteMessageDialog
          message={deleteTarget}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={confirmDelete}
        />
      ) : null}

      {lightboxCurrent ? (
        <MediaLightbox
          media={lightboxMedia}
          index={lightboxIndex}
          load={onLoadMedia}
          chatName={chatName}
          onClose={() => setLightboxId(null)}
          onNavigate={(index) => {
            const target = lightboxMedia[index]
            if (target) setLightboxId(target.id)
          }}
        />
      ) : null}
      </div>
    </EmojiSpriteProvider>
  )
}

function InfoThumb({
  messageId,
  load,
  onOpen,
}: {
  messageId: string
  load?: MediaLoader
  // Opens the media lightbox at this photo (full conversation order).
  onOpen?: () => void
}) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!load) return
    let alive = true
    void load(messageId)
      .then((value) => {
        if (alive) setUrl(value)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [messageId, load])
  const thumb = url ? (
    <img src={url} alt="" className="aspect-square w-full rounded-lg object-cover" />
  ) : (
    <div className="aspect-square w-full rounded-lg bg-fill" />
  )
  if (!onOpen) return thumb
  return (
    <button
      type="button"
      aria-label="View photo"
      title="View photo"
      onClick={onOpen}
      className="block w-full cursor-zoom-in rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      {thumb}
    </button>
  )
}

function InfoToggle({
  on,
  onClick,
  label,
}: {
  on: boolean
  onClick?: () => void
  label: string
}) {
  return (
    <Switch
      size="sm"
      checked={on}
      onChange={() => onClick?.()}
      label={label}
    />
  )
}

function ChatInfoDetails({
  name,
  id,
  picture,
  group,
  online,
  muted,
  pinned,
  archived,
  readOnly,
  participantsCount,
  messages,
  onLoadMedia,
  onOpenMedia,
  onJumpToMessage,
  onGetChatInfo,
  onLoadChatMedia,
  onToggleMute,
  onTogglePin,
  onArchive,
  onClose,
  avatars = {},
  onRequestAvatar,
  onShowParticipant,
  onUpdateChatInfo,
  onChangeChatPhoto,
  onToggleBlock,
  onLeaveGroup,
  onListContacts,
  onAddParticipants,
  onRemoveParticipant,
  onPromoteParticipant,
  onDemoteParticipant,
  onSetGroupProperty,
  onGetGroupInviteLink,
  onRevokeGroupInviteLink,
  onSetDisappearing,
}: {
  name: string
  id: string
  picture: string | null
  group: boolean
  online: boolean
  muted: boolean
  pinned: boolean
  archived: boolean
  readOnly?: 'admins' | 'left' | 'other'
  participantsCount?: number
  messages: Message[]
  onLoadMedia?: MediaLoader
  onOpenMedia?: (messageId: string) => void
  onJumpToMessage?: (messageId: string) => void
  onGetChatInfo?: (chatId: string) => Promise<ChatInfo>
  onLoadChatMedia?: (chatId: string) => Promise<Message[]>
  onToggleMute?: () => void
  onTogglePin?: () => void
  onArchive?: () => void
  onClose?: () => void
  avatars?: Record<string, string | null>
  onRequestAvatar?: (id: string) => void
  onShowParticipant?: (id: string, name?: string) => void
  onUpdateChatInfo?: (patch: { name?: string; description?: string }) => Promise<void>
  onChangeChatPhoto?: (dataUrl: string) => Promise<void>
  onToggleBlock?: (blocked: boolean) => Promise<void>
  onLeaveGroup?: () => Promise<void>
  onListContacts?: () => Promise<ContactEntry[]>
  onAddParticipants?: (ids: string[]) => Promise<void>
  onRemoveParticipant?: (id: string) => Promise<void>
  onPromoteParticipant?: (id: string) => Promise<void>
  onDemoteParticipant?: (id: string) => Promise<void>
  onSetGroupProperty?: (property: 'announcement' | 'restrict', value: boolean) => Promise<void>
  onGetGroupInviteLink?: () => Promise<string>
  onRevokeGroupInviteLink?: () => Promise<string>
  onSetDisappearing?: (durationSeconds: number) => Promise<void>
}) {
  const [info, setInfo] = useState<ChatInfo | null>(null)
  const [editing, setEditing] = useState(false)
  const [draftName, setDraftName] = useState(name)
  const [draftDescription, setDraftDescription] = useState('')
  const [descriptionDirty, setDescriptionDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [photoBusy, setPhotoBusy] = useState(false)
  const [editError, setEditError] = useState('')
  const [mediaPanel, setMediaPanel] = useState<'photos' | 'docs' | 'links' | null>(null)
  const [allMedia, setAllMedia] = useState<Message[] | null>(null)
  const [starredOpen, setStarredOpen] = useState(false)
  const [inviteBusy, setInviteBusy] = useState(false)
  const [disappearingBusy, setDisappearingBusy] = useState(false)
  const starredMessages = useMemo(
    () => messages.filter((m) => m.star && !m.deleted && m.type !== 'revoked').reverse(),
    [messages],
  )
  const [confirmDanger, setConfirmDanger] = useState<'block' | 'leave' | null>(null)
  const [dangerBusy, setDangerBusy] = useState(false)
  const [propBusy, setPropBusy] = useState<'announcement' | 'restrict' | null>(null)
  const [participantMenu, setParticipantMenu] = useState<{
    participant: NonNullable<ChatInfo['participants']>[number]
    anchor: MessageMenuAnchor
  } | null>(null)
  const [confirmRemove, setConfirmRemove] = useState<
    NonNullable<ChatInfo['participants']>[number] | null
  >(null)
  const [adminActionBusy, setAdminActionBusy] = useState<string | null>(null)
  const [addingOpen, setAddingOpen] = useState(false)
  const [contacts, setContacts] = useState<ContactEntry[]>([])
  const [contactsLoading, setContactsLoading] = useState(false)
  const [contactQuery, setContactQuery] = useState('')
  const [addingId, setAddingId] = useState<string | null>(null)
  const photoInputRef = useRef<HTMLInputElement>(null)

  const refreshInfo = useCallback(async () => {
    if (!onGetChatInfo) return
    try {
      const value = await onGetChatInfo(id)
      setInfo(value)
    } catch {
      /* keep current info */
    }
  }, [id, onGetChatInfo])

  useEffect(() => {
    setInfo(null)
    if (!onGetChatInfo) return
    let alive = true
    void onGetChatInfo(id)
      .then((value) => {
        if (alive) setInfo(value)
      })
      .catch(() => {
        if (alive) setInfo(null)
      })
    return () => {
      alive = false
    }
  }, [id, onGetChatInfo])

  useEffect(() => {
    setAllMedia(null)
    if (!onLoadChatMedia) return
    let alive = true
    void onLoadChatMedia(id)
      .then((list) => {
        if (alive) setAllMedia(list)
      })
      .catch(() => {
        if (alive) setAllMedia(null)
      })
    return () => {
      alive = false
    }
  }, [id, onLoadChatMedia])

  // Keep the edit form in step with the chat and with the loaded description.
  // While editing, a late description only fills an untouched field; a value
  // typed by the user is never overwritten.
  useEffect(() => {
    if (editing) {
      if (!descriptionDirty && group) setDraftDescription(info?.description ?? '')
      return
    }
    setDraftName(name)
    setDraftDescription(group ? (info?.description ?? '') : '')
    setDescriptionDirty(false)
  }, [name, group, info?.description, editing, descriptionDirty])

  useEffect(() => {
    if (!editing && !addingOpen && !confirmDanger && !confirmRemove) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopImmediatePropagation()
      event.stopPropagation()
      if (confirmRemove) setConfirmRemove(null)
      else if (confirmDanger) setConfirmDanger(null)
      else if (addingOpen) setAddingOpen(false)
      else if (editing) setEditing(false)
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [editing, addingOpen, confirmDanger, confirmRemove])

  useEffect(() => {
    setEditing(false)
    setEditError('')
    setMediaPanel(null)
    setDescriptionDirty(false)
    setConfirmDanger(null)
    setParticipantMenu(null)
    setConfirmRemove(null)
    setAddingOpen(false)
    setContactQuery('')
  }, [id])

  useEffect(() => {
    if (!addingOpen || !onListContacts) return
    let alive = true
    setContactsLoading(true)
    void onListContacts()
      .then((list) => {
        if (alive) setContacts(list)
      })
      .catch(() => {
        if (alive) setContacts([])
      })
      .finally(() => {
        if (alive) setContactsLoading(false)
      })
    return () => {
      alive = false
    }
  }, [addingOpen, onListContacts])

  const addableContacts = useMemo(() => {
    const existingBases = new Set(
      (info?.participants ?? []).map((p) => p.id.split('@')[0].split(':')[0]),
    )
    const term = normalizeText(contactQuery.trim())
    return contacts
      .filter((contact) => {
        if (!contact.id || contact.id.endsWith('@g.us') || contact.id.endsWith('@newsletter')) {
          return false
        }
        const base = contact.id.split('@')[0].split(':')[0]
        if (existingBases.has(base)) return false
        if (!term) return true
        return normalizeText(contact.name).includes(term) || base.includes(term)
      })
      .slice(0, 40)
  }, [contacts, contactQuery, info?.participants])

  async function toggleGroupProperty(property: 'announcement' | 'restrict') {
    if (!onSetGroupProperty || propBusy) return
    const next = property === 'announcement' ? !(info?.announce === true) : !(info?.restrict === true)
    setPropBusy(property)
    try {
      await onSetGroupProperty(property, next)
      setInfo((current) => ({
        ...(current ?? {}),
        ...(property === 'announcement' ? { announce: next } : { restrict: next }),
      }))
    } catch {
      // Caller surfaces toast.
    } finally {
      setPropBusy(null)
    }
  }

  async function runParticipantAdminAction(
    participant: NonNullable<ChatInfo['participants']>[number],
    action: 'promote' | 'demote' | 'remove',
  ) {
    if (adminActionBusy) return
    setAdminActionBusy(participant.id)
    try {
      if (action === 'promote') await onPromoteParticipant?.(participant.id)
      else if (action === 'demote') await onDemoteParticipant?.(participant.id)
      else await onRemoveParticipant?.(participant.id)
      setConfirmRemove(null)
      await refreshInfo()
    } catch {
      // Caller surfaces toast.
    } finally {
      setAdminActionBusy(null)
    }
  }

  async function addContactToGroup(contact: ContactEntry) {
    if (!onAddParticipants || addingId) return
    setAddingId(contact.id)
    try {
      await onAddParticipants([contact.id])
      await refreshInfo()
    } catch {
      // Caller surfaces toast.
    } finally {
      setAddingId(null)
    }
  }

  async function runToggleBlock() {
    if (!onToggleBlock || dangerBusy) return
    const next = !(info?.blocked === true)
    if (next && confirmDanger !== 'block') {
      setConfirmDanger('block')
      return
    }
    setDangerBusy(true)
    try {
      await onToggleBlock(next)
      setInfo((current) => ({ ...(current ?? {}), blocked: next }))
      setConfirmDanger(null)
    } catch {
      // Caller surfaces toast.
    } finally {
      setDangerBusy(false)
    }
  }

  async function runLeaveGroup() {
    if (!onLeaveGroup || dangerBusy) return
    if (confirmDanger !== 'leave') {
      setConfirmDanger('leave')
      return
    }
    setDangerBusy(true)
    try {
      await onLeaveGroup()
      setConfirmDanger(null)
      onClose?.()
    } catch {
      // Caller surfaces toast.
    } finally {
      setDangerBusy(false)
    }
  }

  useEffect(() => {
    if (!onRequestAvatar || !info?.participants) return
    for (const participant of info.participants) onRequestAvatar(participant.id)
  }, [info?.participants, onRequestAvatar])

  const media = useMemo(() => {
    let photos = 0
    let videos = 0
    const images: Message[] = []
    const videosList: Message[] = []
    const docsList: Message[] = []
    const linksList: { message: Message; url: string }[] = []
    // The native history can be deeper than the loaded conversation window;
    // merge it with the live messages so counts and lists reflect WhatsApp.
    const source = new Map<string, Message>()
    for (const message of allMedia ?? messages) source.set(message.id, message)
    for (const message of messages) source.set(message.id, message)
    for (const message of source.values()) {
      if (message.type === 'image') {
        photos += 1
        images.push(message)
      } else if (message.type === 'video') {
        videos += 1
        videosList.push(message)
      } else if (message.type === 'document') docsList.push(message)
      for (const url of linksInBody(message.body)) linksList.push({ message, url })
    }
    return {
      photos,
      videos,
      images,
      videosList,
      docsList,
      linksList,
      // Newest first for the card galleries.
      thumbs: [...images, ...videosList].slice(-9).reverse(),
    }
  }, [allMedia, messages])

  const phone = formatPhone(id)
  const participantTotal = info?.participants?.length ?? participantsCount
  // Native only lets admins edit a group when "only admins" is enabled.
  const groupEditable = !group || !info?.restrict || info.isAdmin
  const canEdit = !!onUpdateChatInfo && groupEditable && (group || /@(c\.us|lid)$/.test(id))
  const canChangePhoto = canEdit

  async function saveEdits() {
    if (!onUpdateChatInfo || saving) return
    const nextName = draftName.trim()
    if (!nextName) {
      setEditError('The name cannot be empty')
      return
    }
    setSaving(true)
    setEditError('')
    try {
      const patch: { name?: string; description?: string } = { name: nextName }
      // Never send an empty description just because the info fetch has not
      // settled: that would erase the group description on a rename. Send it
      // when the field was edited, or when the current value is known.
      if (group && (descriptionDirty || info !== null)) {
        patch.description = draftDescription.trim()
      }
      await onUpdateChatInfo(patch)
      if (group && descriptionDirty) {
        setInfo((current) => ({ ...(current ?? {}), description: draftDescription.trim() }))
      }
      setEditing(false)
      setDescriptionDirty(false)
    } catch {
      setEditError(group ? 'Could not update the group' : 'Could not update the contact')
    } finally {
      setSaving(false)
    }
  }

  function changePhoto(file: File | undefined) {
    if (!file || !onChangeChatPhoto || photoBusy) return
    const reader = new FileReader()
    reader.onload = () => {
      const dataUrl = String(reader.result ?? '')
      if (!dataUrl) return
      setPhotoBusy(true)
      setEditError('')
      void onChangeChatPhoto(dataUrl)
        .catch(() => setEditError('Could not change the group photo'))
        .finally(() => setPhotoBusy(false))
    }
    reader.onerror = () => setEditError('Could not read the photo')
    reader.readAsDataURL(file)
  }

  async function openDocument(message: Message) {
    if (!onLoadMedia) {
      toast.error('Could not open the document')
      return
    }
    try {
      const url = await onLoadMedia(message.id)
      if (!url) throw new Error('No media')
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.target = '_blank'
      anchor.rel = 'noopener noreferrer'
      anchor.click()
    } catch {
      toast.error('Could not open the document')
    }
  }

  return (
    <div className="px-4 pt-3 pb-4">
      <div className="flex items-center justify-between pb-2">
        <p className="text-[13.5px] font-semibold text-ink">
          {group ? 'Group info' : 'Contact info'}
        </p>
        {canEdit || onClose ? (
          <GlassButtonGroup size="sm" material="clear" aria-label="Chat info actions">
            {canEdit ? (
              <GlassButtonGroupItem
                aria-label={group ? 'Edit group info' : 'Edit contact name'}
                title={group ? 'Edit group info' : 'Edit contact name'}
                aria-pressed={editing}
                onClick={() => {
                  setEditError('')
                  setEditing((open) => !open)
                }}
                className={editing ? 'text-accent' : undefined}
              >
                <PencilIcon size={14} />
              </GlassButtonGroupItem>
            ) : null}
            {onClose ? (
              <GlassButtonGroupItem
                aria-label="Close chat info"
                title="Close"
                onClick={onClose}
              >
                <CloseIcon size={14} />
              </GlassButtonGroupItem>
            ) : null}
          </GlassButtonGroup>
        ) : null}
      </div>

      <div className="flex flex-col items-center text-center">
        <div className="relative">
          <Avatar name={name} id={id} picture={picture} size={96} group={group} />
          {group && onChangeChatPhoto && canChangePhoto ? (
            <>
              <GlassButton
                size="sm"
                pull={false}
                aria-label="Change group photo"
                title="Change group photo"
                disabled={photoBusy}
                onClick={() => photoInputRef.current?.click()}
                icon={
                  photoBusy ? (
                    <span className="size-3.5 animate-spin rounded-full border-2 border-line-strong border-t-accent" />
                  ) : (
                    <PencilIcon size={13} />
                  )
                }
                className="!absolute -right-1 -bottom-1 w-8 !px-0"
              />
              <input
                ref={photoInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  event.target.value = ''
                  changePhoto(file)
                }}
              />
            </>
          ) : null}
        </div>
        <h3 className="mt-3 max-w-full truncate text-[18px] font-semibold tracking-[-0.01em] text-ink">
          {name}
        </h3>
        <p className="mt-0.5 text-[13px] text-ink-2">
          {group
            ? `Group · ${participantTotal ?? '—'} participants`
            : phone || (online ? 'online' : '')}
        </p>
      </div>

      {editing ? (
        <div className="mt-4 rounded-2xl border border-line bg-black/[0.03] p-3 dark:bg-white/[0.06]">
          <p className="text-[11px] font-semibold tracking-wide text-ink-2 uppercase">
            {group ? 'Edit group' : 'Edit contact'}
          </p>
          <label className="mt-2 block text-[11px] font-medium text-ink-2" htmlFor="wui-info-name">
            {group ? 'Group name' : 'Name'}
          </label>
          <GlassInput
            size="sm"
            id="wui-info-name"
            value={draftName}
            maxLength={group ? 100 : 60}
            onValueChange={(value) => setDraftName(value)}
            clearable={false}
            className="mt-1 w-full"
          />
          {group ? (
            <>
              <label
                className="mt-2 block text-[11px] font-medium text-ink-2"
                htmlFor="wui-info-description"
              >
                Description
              </label>
              <textarea
                id="wui-info-description"
                value={draftDescription}
                maxLength={512}
                rows={3}
                onChange={(event) => {
                  setDraftDescription(event.target.value)
                  setDescriptionDirty(true)
                }}
                className="mt-1 w-full resize-none rounded-xl border border-line bg-canvas/70 px-3 py-2 text-[13px] leading-snug text-ink outline-none focus-visible:ring-2 focus-visible:ring-accent"
              />
            </>
          ) : null}
          {editError ? <p className="mt-2 text-[12px] text-red-500">{editError}</p> : null}
          <div className="mt-3 flex justify-end gap-2">
            <GlassButton
              size="sm"
              pull={false}
              onClick={() => {
                setEditing(false)
                setEditError('')
                setDescriptionDirty(false)
                setDraftName(name)
                setDraftDescription(group ? (info?.description ?? '') : '')
              }}
            >
              Cancel
            </GlassButton>
            <GlassButton
              size="sm"
              pull={false}
              material="tinted"
              disabled={saving || !draftName.trim()}
              onClick={() => void saveEdits()}
              className="bg-solid text-white"
            >
              {saving ? 'Saving…' : 'Save'}
            </GlassButton>
          </div>
        </div>
      ) : (
        <div className="mt-5 border-t border-line pt-3.5">
          <p className="text-[11px] font-semibold tracking-wide text-ink-2 uppercase">
            {group ? 'Group description' : 'About'}
          </p>
          <p className="mt-1 text-[13px] leading-snug text-ink">
            {(group ? info?.description : info?.about) || (
              <span className="text-ink-3">{group ? 'No description' : 'No about info'}</span>
            )}
          </p>
          {group && info?.createdAt ? (
            <p className="mt-2 text-[12px] text-ink-2">
              Created by {info.creatorName || '—'} on {formatDayLabel(info.createdAt)}
            </p>
          ) : null}
        </div>
      )}

      <div className="mt-5 border-t border-line pt-3.5">
        <p className="text-[11px] font-semibold tracking-wide text-ink-2 uppercase">
          Media, links and docs
        </p>
        <div className="mt-2.5 grid grid-cols-3 gap-2">
          <GlassButton
            size="xl"
            pull={false}
            onClick={() => {
              const newest = media.thumbs[0]
              if (newest && onOpenMedia) onOpenMedia(newest.id)
            }}
            disabled={media.thumbs.length === 0 || !onOpenMedia}
            className="w-full !rounded-2xl !px-2"
          >
            <span className="flex flex-col items-center leading-tight">
              <ImageIcon size={15} className="text-ink-2" />
              <span className="mt-0.5 text-[13px] font-semibold tabular-nums">
                {media.photos + media.videos}
              </span>
              <span className="text-[10px] font-normal text-ink-2">Media</span>
            </span>
          </GlassButton>
          <GlassButton
            size="xl"
            pull={false}
            material={mediaPanel === 'docs' ? 'tinted' : 'clear'}
            onClick={() => setMediaPanel((open) => (open === 'docs' ? null : 'docs'))}
            disabled={media.docsList.length === 0}
            aria-pressed={mediaPanel === 'docs'}
            className={cn(
              'w-full !rounded-2xl !px-2',
              mediaPanel === 'docs' && 'bg-solid text-white',
            )}
          >
            <span className="flex flex-col items-center leading-tight">
              <FileTextIcon size={15} className={mediaPanel === 'docs' ? 'text-white' : 'text-ink-2'} />
              <span className="mt-0.5 text-[13px] font-semibold tabular-nums">
                {media.docsList.length}
              </span>
              <span className={cn('text-[10px] font-normal', mediaPanel === 'docs' ? 'text-white/85' : 'text-ink-2')}>
                Docs
              </span>
            </span>
          </GlassButton>
          <GlassButton
            size="xl"
            pull={false}
            material={mediaPanel === 'links' ? 'tinted' : 'clear'}
            onClick={() => setMediaPanel((open) => (open === 'links' ? null : 'links'))}
            disabled={media.linksList.length === 0}
            aria-pressed={mediaPanel === 'links'}
            className={cn(
              'w-full !rounded-2xl !px-2',
              mediaPanel === 'links' && 'bg-solid text-white',
            )}
          >
            <span className="flex flex-col items-center leading-tight">
              <span className={cn('grid size-4 place-items-center text-[11px] font-bold', mediaPanel === 'links' ? 'text-white' : 'text-ink-2')}>
                #
              </span>
              <span className="mt-0.5 text-[13px] font-semibold tabular-nums">
                {media.linksList.length}
              </span>
              <span className={cn('text-[10px] font-normal', mediaPanel === 'links' ? 'text-white/85' : 'text-ink-2')}>
                Links
              </span>
            </span>
          </GlassButton>
        </div>

        {mediaPanel === 'docs' && media.docsList.length > 0 ? (
          <div className="mt-2 flex flex-col gap-1">
            {[...media.docsList].reverse().slice(0, 12).map((message) => (
              <button
                key={message.id}
                type="button"
                onClick={() => void openDocument(message)}
                className="flex items-center gap-2.5 rounded-xl px-2 py-1.5 text-left transition-colors hover:bg-fill"
              >
                <FileTextIcon size={16} className="shrink-0 text-ink-2" />
                <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink">
                  {message.body && !GENERIC_MEDIA_BODIES.has(message.body)
                    ? message.body
                    : 'Document'}
                </span>
                <span className="shrink-0 text-[11px] font-semibold text-accent">Open</span>
              </button>
            ))}
          </div>
        ) : null}

        {mediaPanel === 'links' && media.linksList.length > 0 ? (
          <div className="mt-2 flex flex-col gap-1">
            {[...media.linksList].reverse().slice(0, 12).map((link, index) => (
              <a
                key={`${link.message.id}-${index}`}
                href={
                  link.url.includes('@') && !link.url.includes('://') && !link.url.startsWith('www.')
                    ? `mailto:${link.url}`
                    : link.url.startsWith('www.')
                      ? `https://${link.url}`
                      : link.url
                }
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2.5 rounded-xl px-2 py-1.5 transition-colors hover:bg-fill"
              >
                <span className="grid size-5 shrink-0 place-items-center text-[12px] font-bold text-ink-2">
                  #
                </span>
                <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink">{link.url}</span>
              </a>
            ))}
          </div>
        ) : null}

        {media.images.length > 0 ? (
          <div className="mt-2 grid grid-cols-3 gap-1.5">
            {media.images.slice(-9).reverse().map((message) => (
              <InfoThumb
                key={message.id}
                messageId={message.id}
                load={onLoadMedia}
                onOpen={onOpenMedia ? () => onOpenMedia(message.id) : undefined}
              />
            ))}
          </div>
        ) : null}
      </div>

      {group && info?.isAdmin && onSetGroupProperty ? (
        <div className="mt-5 flex flex-col border-t border-line pt-3.5">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-ink-2 uppercase">
            <ShieldIcon size={13} />
            Group permissions
          </p>
          <div className="mt-2 flex items-center gap-3 py-2">
            <span className="flex-1 text-[13px] text-ink">Only admins can send messages</span>
            <InfoToggle
              on={info.announce === true}
              onClick={() => void toggleGroupProperty('announcement')}
              label="Only admins can send messages"
            />
          </div>
          <div className="flex items-center gap-3 py-2">
            <span className="flex-1 text-[13px] text-ink">Only admins can edit group info</span>
            <InfoToggle
              on={info.restrict === true}
              onClick={() => void toggleGroupProperty('restrict')}
              label="Only admins can edit group info"
            />
          </div>
        </div>
      ) : null}

      {group && info?.participants && info.participants.length > 0 ? (
        <div className="mt-5 border-t border-line pt-3.5">
          <div className="flex items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-ink-2 uppercase">
              <UsersIcon size={13} />
              Participants · {info.participants.length}
            </p>
            {info.isAdmin && onAddParticipants && onListContacts ? (
              <button
                type="button"
                aria-expanded={addingOpen}
                onClick={() => {
                  setAddingOpen((open) => !open)
                  setContactQuery('')
                }}
                className={cn(
                  'flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors',
                  addingOpen
                    ? 'bg-accent-soft text-accent'
                    : 'text-accent hover:bg-fill',
                )}
              >
                <UserPlusIcon size={12} />
                {addingOpen ? 'Done' : 'Add'}
              </button>
            ) : null}
          </div>

          {addingOpen ? (
            <div className="mt-2 rounded-2xl border border-line bg-black/[0.03] p-2.5 dark:bg-white/[0.05]">
              <input
                type="text"
                value={contactQuery}
                onChange={(event) => setContactQuery(event.target.value)}
                placeholder="Search contacts to add…"
                aria-label="Search contacts to add"
                className="h-8 w-full rounded-xl border border-line bg-canvas/80 px-2.5 text-[12.5px] text-ink outline-none focus-visible:ring-2 focus-visible:ring-accent"
              />
              <div className="mt-2 flex max-h-40 flex-col gap-0.5 overflow-y-auto">
                {contactsLoading ? (
                  <p className="py-3 text-center text-[11.5px] text-ink-2">Loading contacts…</p>
                ) : addableContacts.length === 0 ? (
                  <p className="py-3 text-center text-[11.5px] text-ink-2">No contacts to add</p>
                ) : (
                  addableContacts.map((contact) => (
                    <button
                      key={contact.id}
                      type="button"
                      disabled={addingId !== null}
                      onClick={() => void addContactToGroup(contact)}
                      className="flex w-full items-center justify-between gap-2 rounded-xl px-2 py-1.5 text-left text-[12.5px] text-ink transition-colors hover:bg-fill disabled:opacity-50"
                    >
                      <span className="min-w-0 truncate">{contact.name}</span>
                      <span className="shrink-0 text-[11px] font-semibold text-accent">
                        {addingId === contact.id ? 'Adding…' : 'Add'}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
          ) : null}

          {confirmRemove ? (
            <div className="mt-2 flex items-center justify-between gap-2 rounded-xl bg-red-500/10 px-3 py-2">
              <span className="min-w-0 truncate text-[12px] font-medium text-red-500">
                Remove {confirmRemove.name}?
              </span>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  disabled={adminActionBusy !== null}
                  onClick={() => setConfirmRemove(null)}
                  className="rounded-full px-2.5 py-1 text-[11px] font-semibold text-ink-2 hover:bg-fill"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={adminActionBusy !== null}
                  onClick={() => void runParticipantAdminAction(confirmRemove, 'remove')}
                  className="rounded-full bg-red-500 px-2.5 py-1 text-[11px] font-semibold text-white hover:opacity-90 disabled:opacity-50"
                >
                  {adminActionBusy === confirmRemove.id ? 'Removing…' : 'Remove'}
                </button>
              </div>
            </div>
          ) : null}

          <div className="mt-2 flex flex-col">
            {info.participants.map((participant) => {
              const showAdminMenu =
                info.isAdmin &&
                !participant.isMe &&
                (onPromoteParticipant || onDemoteParticipant || onRemoveParticipant)
              return (
                <div
                  key={participant.id}
                  className="flex w-full items-center gap-1 rounded-xl transition-colors hover:bg-fill"
                >
                  <button
                    type="button"
                    title={`Open ${participant.name} info`}
                    onClick={() => onShowParticipant?.(participant.id, participant.name)}
                    className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl py-1.5 pl-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    <Avatar
                      name={participant.name}
                      id={participant.id}
                      picture={avatars[participant.id] ?? null}
                      size={36}
                      group={false}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13.5px] text-ink">
                        {participant.name}
                        {participant.isMe ? ' (You)' : ''}
                      </span>
                      <span className="block truncate text-[11px] text-ink-2">
                        {participant.isAdmin ? 'group admin' : formatPhone(participant.id)}
                      </span>
                    </span>
                    {participant.isAdmin ? (
                      <span className="shrink-0 rounded-full bg-accent-soft px-2 py-0.5 text-[10px] font-semibold text-accent">
                        admin
                      </span>
                    ) : null}
                  </button>
                  {showAdminMenu ? (
                    <button
                      type="button"
                      aria-label={`Manage ${participant.name}`}
                      title="Admin actions"
                      disabled={adminActionBusy === participant.id}
                      onClick={(event) => {
                        const rect = event.currentTarget.getBoundingClientRect()
                        setParticipantMenu({
                          participant,
                          anchor: {
                            left: rect.left,
                            right: rect.right,
                            top: rect.top,
                            bottom: rect.bottom,
                          },
                        })
                      }}
                      className="grid size-8 shrink-0 place-items-center rounded-full text-ink-2 transition-colors hover:bg-fill hover:text-ink disabled:opacity-40"
                    >
                      <MoreIcon size={15} />
                    </button>
                  ) : null}
                </div>
              )
            })}
          </div>

          {participantMenu ? (
            <MessageActionMenu
              anchor={participantMenu.anchor}
              fromMe
              label={`Actions for ${participantMenu.participant.name}`}
              onClose={() => setParticipantMenu(null)}
              items={[
                {
                  label: 'View info',
                  icon: <InfoIcon size={16} />,
                  onSelect: () =>
                    onShowParticipant?.(
                      participantMenu.participant.id,
                      participantMenu.participant.name,
                    ),
                },
                ...(participantMenu.participant.isAdmin
                  ? onDemoteParticipant
                    ? [
                        {
                          label: 'Dismiss as admin',
                          icon: <ShieldIcon size={16} />,
                          onSelect: () =>
                            void runParticipantAdminAction(participantMenu.participant, 'demote'),
                        },
                      ]
                    : []
                  : onPromoteParticipant
                    ? [
                        {
                          label: 'Make group admin',
                          icon: <ShieldIcon size={16} />,
                          onSelect: () =>
                            void runParticipantAdminAction(participantMenu.participant, 'promote'),
                        },
                      ]
                    : []),
                ...(onRemoveParticipant
                  ? [
                      {
                        label: 'Remove from group',
                        destructive: true,
                        separatorBefore: true,
                        icon: <TrashIcon size={16} />,
                        onSelect: () => setConfirmRemove(participantMenu.participant),
                      },
                    ]
                  : []),
              ]}
            />
          ) : null}
        </div>
      ) : null}

      <div className="mt-5 flex flex-col border-t border-line pt-2">
        <div className="flex items-center gap-3 py-2.5">
          {muted ? (
            <BellOffIcon size={18} className="text-ink-2" />
          ) : (
            <BellIcon size={18} className="text-ink-2" />
          )}
          <span className="flex-1 text-[13.5px] text-ink">Notifications</span>
          <InfoToggle
            on={!muted}
            onClick={onToggleMute}
            label={muted ? 'Turn on notifications' : 'Turn off notifications'}
          />
        </div>
        <div className="flex items-center gap-3 py-2.5">
          <PinIcon size={18} className="text-ink-2" />
          <span className="flex-1 text-[13.5px] text-ink">Pin chat</span>
          <InfoToggle on={pinned} onClick={onTogglePin} label="Pin chat" />
        </div>
        <button
          type="button"
          onClick={onArchive}
          className="flex items-center gap-3 rounded-xl py-2.5 text-left transition-colors hover:bg-fill"
        >
          <ArchiveIcon size={18} className="text-ink-2" />
          <span className="flex-1 text-[13.5px] text-ink">
            {archived ? 'Unarchive chat' : 'Archive chat'}
          </span>
        </button>

        {!group && onToggleBlock && /@(c\.us|lid)$/.test(id) ? (
          confirmDanger === 'block' ? (
            <div className="mt-1 flex items-center justify-between gap-2 rounded-xl bg-red-500/10 px-3 py-2">
              <span className="text-[12px] font-medium text-red-500">Block {name}?</span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={dangerBusy}
                  onClick={() => setConfirmDanger(null)}
                  className="rounded-full px-2.5 py-1 text-[11.5px] font-semibold text-ink-2 hover:bg-fill"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={dangerBusy}
                  onClick={() => void runToggleBlock()}
                  className="rounded-full bg-red-500 px-3 py-1 text-[11.5px] font-semibold text-white hover:opacity-90 disabled:opacity-50"
                >
                  {dangerBusy ? 'Blocking…' : 'Block'}
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              disabled={dangerBusy}
              onClick={() => void runToggleBlock()}
              className="mt-1 flex items-center gap-3 rounded-xl py-2.5 text-left text-red-500 transition-colors hover:bg-red-500/10 disabled:opacity-50"
            >
              <BanIcon size={18} />
              <span className="flex-1 text-[13.5px] font-medium">
                {info?.blocked ? `Unblock ${name}` : `Block ${name}`}
              </span>
            </button>
          )
        ) : null}

        {group && onLeaveGroup && readOnly !== 'left' ? (
          confirmDanger === 'leave' ? (
            <div className="mt-1 flex items-center justify-between gap-2 rounded-xl bg-red-500/10 px-3 py-2">
              <span className="text-[12px] font-medium text-red-500">Leave this group?</span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={dangerBusy}
                  onClick={() => setConfirmDanger(null)}
                  className="rounded-full px-2.5 py-1 text-[11.5px] font-semibold text-ink-2 hover:bg-fill"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={dangerBusy}
                  onClick={() => void runLeaveGroup()}
                  className="rounded-full bg-red-500 px-3 py-1 text-[11.5px] font-semibold text-white hover:opacity-90 disabled:opacity-50"
                >
                  {dangerBusy ? 'Leaving…' : 'Leave'}
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              disabled={dangerBusy}
              onClick={() => void runLeaveGroup()}
              className="mt-1 flex items-center gap-3 rounded-xl py-2.5 text-left text-red-500 transition-colors hover:bg-red-500/10 disabled:opacity-50"
            >
              <LogOutIcon size={18} />
              <span className="flex-1 text-[13.5px] font-medium">Leave group</span>
            </button>
          )
        ) : null}
      </div>

      {group && info?.isAdmin && onGetGroupInviteLink ? (
        <div className="mt-4 border-t border-line pt-3">
          <p className="text-[11px] font-semibold tracking-wide text-ink-3 uppercase">
            Invite via link
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={inviteBusy}
              onClick={async () => {
                setInviteBusy(true)
                try {
                  const link = await onGetGroupInviteLink()
                  await navigator.clipboard.writeText(link)
                  toast.success('Invite link copied')
                } catch {
                  toast.error('Could not get invite link')
                } finally {
                  setInviteBusy(false)
                }
              }}
              className="flex items-center gap-1.5 rounded-full bg-accent/15 px-3 py-1.5 text-[12px] font-medium text-accent transition-colors hover:bg-accent/25 disabled:opacity-50"
            >
              <CopyIcon size={13} />
              <span>Copy link</span>
            </button>
            {onRevokeGroupInviteLink ? (
              <button
                type="button"
                disabled={inviteBusy}
                onClick={async () => {
                  setInviteBusy(true)
                  try {
                    const link = await onRevokeGroupInviteLink()
                    await navigator.clipboard.writeText(link).catch(() => {})
                    toast.success('Invite link reset and copied')
                  } catch {
                    toast.error('Could not reset invite link')
                  } finally {
                    setInviteBusy(false)
                  }
                }}
                className="flex items-center gap-1.5 rounded-full bg-fill px-3 py-1.5 text-[12px] font-medium text-ink-2 transition-colors hover:text-ink disabled:opacity-50"
              >
                <RefreshIcon size={13} />
                <span>Reset link</span>
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {onSetDisappearing ? (
        <div className="mt-4 border-t border-line pt-3">
          <p className="text-[11px] font-semibold tracking-wide text-ink-3 uppercase">
            Disappearing messages
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {(
              [
                { label: 'Off', value: 0 },
                { label: '24 hours', value: 86400 },
                { label: '7 days', value: 604800 },
                { label: '90 days', value: 7776000 },
              ] as const
            ).map((opt) => (
              <button
                key={opt.label}
                type="button"
                disabled={disappearingBusy}
                onClick={async () => {
                  setDisappearingBusy(true)
                  try {
                    await onSetDisappearing(opt.value)
                    toast.success(
                      opt.value === 0
                        ? 'Disappearing messages turned off'
                        : `Disappearing messages set to ${opt.label}`,
                    )
                  } catch {
                    toast.error('Could not update disappearing messages')
                  } finally {
                    setDisappearingBusy(false)
                  }
                }}
                className="rounded-full bg-fill px-2.5 py-1 text-[11.5px] font-medium text-ink-2 transition-colors hover:bg-accent/15 hover:text-accent disabled:opacity-50"
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <div className="mt-4 border-t border-line pt-3">
        <button
          type="button"
          onClick={() => setStarredOpen((open) => !open)}
          className="flex w-full items-center gap-3 rounded-xl py-2 text-left transition-colors hover:bg-fill/70"
        >
          <StarIcon size={17} className="shrink-0 text-amber-400" />
          <span className="flex-1 text-[13.5px] font-medium text-ink">Starred messages</span>
          <span className="text-[12px] text-ink-3 tabular-nums">{starredMessages.length}</span>
          <ChevronDownIcon
            size={14}
            className={cn(
              'shrink-0 text-ink-3 transition-transform',
              starredOpen && 'rotate-180',
            )}
          />
        </button>
        {starredOpen ? (
          starredMessages.length === 0 ? (
            <p className="px-2 py-2 text-[12px] text-ink-3">
              No starred messages in the loaded history.
            </p>
          ) : (
            <div className="mt-1 flex max-h-56 flex-col gap-1 overflow-y-auto">
              {starredMessages.map((msg) => (
                <button
                  key={msg.id}
                  type="button"
                  onClick={() => onJumpToMessage?.(msg.id)}
                  className="flex flex-col gap-0.5 rounded-xl bg-black/[0.03] px-2.5 py-2 text-left transition-colors hover:bg-fill dark:bg-white/[0.05]"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] text-ink-3">
                    <span className="truncate font-semibold text-ink-2">
                      {msg.fromMe ? 'You' : msg.authorName || name}
                    </span>
                    <span className="shrink-0 tabular-nums">
                      {formatDayLabel(msg.timestamp)} · {formatClock(msg.timestamp)}
                    </span>
                  </div>
                  <p className="line-clamp-2 text-[12.5px] text-ink">{msg.body || 'Message'}</p>
                </button>
              ))}
            </div>
          )
        ) : null}
      </div>

      <p className="mt-5 flex items-center justify-center gap-1.5 text-center text-[11px] text-ink-2">
        <LockIcon size={12} />
        Messages are protected by end-to-end encryption.
      </p>
    </div>
  )
}

function formatPhone(id: string) {
  const raw = id.split('@')[0]
  if (!/^\d{8,13}$/.test(raw)) return ''
  const digits = raw.startsWith('55') && raw.length >= 12 ? raw.slice(2) : raw
  if (digits.length === 11) {
    return `+55 (${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`
  }
  if (digits.length === 10) {
    return `+55 (${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`
  }
  return raw.startsWith('55') ? `+${raw}` : raw
}

export function ConversationHeader({
  name,
  id,
  picture,
  group,
  online,
  typing,
  pinned,
  muted,
  archived,
  readOnly,
  announcement,
  onBack,
  onMarkUnread,
  onTogglePin,
  onToggleMute,
  onArchive,
  onCall,
  onVideo,
  onToggleSearch,
  participantsCount,
  messages,
  onLoadMedia,
  onOpenMedia,
  onJumpToMessage,
  onGetChatInfo,
  onLoadChatMedia,
  avatars = {},
  onRequestAvatar,
  onShowParticipant,
  onUpdateChatInfo,
  onChangeChatPhoto,
  onToggleBlock,
  onLeaveGroup,
  onListContacts,
  onAddParticipants,
  onRemoveParticipant,
  onPromoteParticipant,
  onDemoteParticipant,
  onSetGroupProperty,
  onGetGroupInviteLink,
  onRevokeGroupInviteLink,
  onSetDisappearing,
}: {
  name: string
  id: string
  picture: string | null
  group: boolean
  online: boolean
  typing: boolean
  pinned: boolean
  muted: boolean
  archived: boolean
  readOnly?: 'admins' | 'left' | 'other'
  announcement?: boolean
  onBack?: () => void
  onMarkUnread: () => void
  onTogglePin: () => void
  onToggleMute: () => void
  onArchive: () => void
  onCall: () => void
  onVideo: () => void
  onToggleSearch: () => void
  participantsCount?: number
  messages: Message[]
  onLoadMedia?: MediaLoader
  onOpenMedia?: (messageId: string) => void
  onJumpToMessage?: (messageId: string) => void
  onGetChatInfo?: (chatId: string) => Promise<ChatInfo>
  onLoadChatMedia?: (chatId: string) => Promise<Message[]>
  avatars?: Record<string, string | null>
  onRequestAvatar?: (id: string) => void
  onShowParticipant?: (id: string, name?: string) => void
  onUpdateChatInfo?: (patch: { name?: string; description?: string }) => Promise<void>
  onChangeChatPhoto?: (dataUrl: string) => Promise<void>
  onToggleBlock?: (blocked: boolean) => Promise<void>
  onLeaveGroup?: () => Promise<void>
  onListContacts?: () => Promise<ContactEntry[]>
  onAddParticipants?: (ids: string[]) => Promise<void>
  onRemoveParticipant?: (id: string) => Promise<void>
  onPromoteParticipant?: (id: string) => Promise<void>
  onDemoteParticipant?: (id: string) => Promise<void>
  onSetGroupProperty?: (property: 'announcement' | 'restrict', value: boolean) => Promise<void>
  onGetGroupInviteLink?: () => Promise<string>
  onRevokeGroupInviteLink?: () => Promise<string>
  onSetDisappearing?: (durationSeconds: number) => Promise<void>
}) {
  // Header subtitle: groups show "Announcements" for a community
  // announcement channel (native parity) and nothing otherwise; contacts show
  // typing / online only, never a phone number or an away state.
  const subtitle = group
    ? announcement
      ? 'Announcements'
      : ''
    : typing
      ? 'typing…'
      : online
        ? 'online'
        : ''
  const headerRef = useRef<HTMLElement>(null)
  const [narrow, setNarrow] = useState(false)
  const [infoOpen, setInfoOpen] = useState(false)
  const [menuAnchor, setMenuAnchor] = useState<MessageMenuAnchor | null>(null)

  useEffect(() => {
    const element = headerRef.current
    if (!element) return
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0
      setNarrow(width < 560)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  // The info card belongs to this chat: switching chats, or Escape, closes it.
  useEffect(() => {
    setInfoOpen(false)
  }, [id])

  useEffect(() => {
    if (!infoOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setInfoOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [infoOpen])

  // Bar in normal flow at the top of the conversation. The identity and the
  // actions are liquid-glass button groups: one body of glass per cluster,
  // with the kit's lens instead of a flat card. `order-first` matters:
  // Conversation renders this header after MessageList inside a flex-col
  // section, so ordering lifts the bar to the top and the flex-1 message list
  // takes the remaining height. No bottom border: the bar shares the
  // conversation canvas. The identity pill toggles the info card anchored
  // right below it.

  return (
    <header
      ref={headerRef}
      className="relative order-first flex h-[60px] w-full shrink-0 items-center gap-1.5 bg-canvas px-2.5"
    >
      <div className="relative mr-auto min-w-0 max-w-[min(420px,55%)]">
        <GlassButtonGroup
          aria-label="Chat identity"
          size="md"
          material="clear"
          className="max-w-full !rounded-full"
        >
          <GlassButtonGroupItem asChild>
            <button
              type="button"
              aria-label="View chat info"
              aria-expanded={infoOpen}
              onClick={() => setInfoOpen((open) => !open)}
              className="min-w-0 max-w-full !h-11 !justify-start !gap-2.5 !px-2"
            >
              <Avatar name={name} id={id} picture={picture} size={40} online={online} group={group} />
              <span className="flex min-w-0 flex-1 flex-col text-left">
                <span className="truncate text-[14px] leading-tight font-semibold tracking-[-0.01em] text-ink">
                  {name}
                </span>
                {subtitle ? (
                  <span className="truncate text-[12px] leading-tight text-ink-2">{subtitle}</span>
                ) : null}
              </span>
            </button>
          </GlassButtonGroupItem>
        </GlassButtonGroup>
      </div>

      {infoOpen ? (
        <>
          <button
            type="button"
            aria-label="Dismiss chat info"
            className="fixed inset-x-0 top-[60px] bottom-0 z-40 cursor-default"
            onClick={() => setInfoOpen(false)}
          />
          <div
            role="dialog"
            aria-label={group ? 'Group info' : 'Contact info'}
            className={cn(
              'absolute top-full z-40 mt-2 rounded-[24px] shadow-[0_24px_64px_-24px_rgba(10,25,55,0.55)]',
              narrow
                ? 'right-2 left-2'
                : 'left-2.5 w-[360px] max-w-[calc(100%-1.25rem)]',
            )}
          >
            <GlassCard
              {...GLASS_CARD_PROPS}
              className="wui-pop-in max-h-[min(78dvh,600px)] origin-top-left overflow-visible! rounded-[24px] ring-1 ring-black/10 dark:ring-white/15"
            >
              <div className="relative z-10 max-h-[min(78dvh,600px)] overflow-y-auto rounded-[inherit]">
                <ChatInfoDetails
                  key={id}
                  name={name}
                  id={id}
                  picture={picture}
                  group={group}
                  online={online}
                  muted={muted}
                  pinned={pinned}
                  archived={archived}
                  readOnly={readOnly}
                  participantsCount={participantsCount}
                  messages={messages}
                  onLoadMedia={onLoadMedia}
                  onOpenMedia={(messageId) => {
                    // The lightbox takes over the screen; the card closes so a
                    // single Escape only dismisses the lightbox.
                    setInfoOpen(false)
                    onOpenMedia?.(messageId)
                  }}
                  onJumpToMessage={(messageId) => {
                    setInfoOpen(false)
                    onJumpToMessage?.(messageId)
                  }}
                  onGetChatInfo={onGetChatInfo}
                  onLoadChatMedia={onLoadChatMedia}
                  onToggleMute={onToggleMute}
                  onTogglePin={onTogglePin}
                  onArchive={onArchive}
                  onClose={() => setInfoOpen(false)}
                  avatars={avatars}
                  onRequestAvatar={onRequestAvatar}
                  onShowParticipant={onShowParticipant}
                  onUpdateChatInfo={onUpdateChatInfo}
                  onChangeChatPhoto={onChangeChatPhoto}
                  onToggleBlock={onToggleBlock}
                  onLeaveGroup={onLeaveGroup}
                  onListContacts={onListContacts}
                  onAddParticipants={onAddParticipants}
                  onRemoveParticipant={onRemoveParticipant}
                  onPromoteParticipant={onPromoteParticipant}
                  onDemoteParticipant={onDemoteParticipant}
                  onSetGroupProperty={onSetGroupProperty}
                  onGetGroupInviteLink={onGetGroupInviteLink}
                  onRevokeGroupInviteLink={onRevokeGroupInviteLink}
                  onSetDisappearing={onSetDisappearing}
                />
              </div>
            </GlassCard>
          </div>
        </>
      ) : null}

      <GlassButtonGroup
        aria-label="Chat actions"
        size="md"
        material="clear"
        className="shrink-0"
      >
        {!narrow ? (
          <>
            <GlassButtonGroupItem
              aria-label="Video call"
              title="Video call"
              onClick={onVideo}
              className="!h-9 !min-w-9 !px-2.5 [&_svg]:!size-5"
            >
              <VideoIcon />
            </GlassButtonGroupItem>
            <GlassButtonGroupItem
              aria-label="Call"
              title="Call"
              onClick={onCall}
              className="!h-9 !min-w-9 !px-2.5 [&_svg]:!size-5"
            >
              <PhoneIcon />
            </GlassButtonGroupItem>
          </>
        ) : null}
        <GlassButtonGroupItem
          aria-label="Search in conversation"
          title="Search in conversation"
          onClick={onToggleSearch}
          className="!h-9 !min-w-9 !px-2.5 [&_svg]:!size-5"
        >
          <SearchIcon />
        </GlassButtonGroupItem>
        <GlassButtonGroupItem
          aria-label="More actions"
          title="More actions"
          onClick={(event) => {
            const rect = event.currentTarget.getBoundingClientRect()
            setMenuAnchor({
              left: rect.left,
              right: rect.right,
              top: rect.top,
              bottom: rect.bottom,
            })
          }}
          className="!h-9 !min-w-9 !px-2.5 [&_svg]:!size-5"
        >
          <MoreIcon />
        </GlassButtonGroupItem>
      </GlassButtonGroup>

      {menuAnchor ? (
        <MessageActionMenu
          anchor={menuAnchor}
          fromMe
          label="Chat actions"
          onClose={() => setMenuAnchor(null)}
          items={[
            {
              label: group ? 'Group info' : 'Contact info',
              icon: <InfoIcon size={16} />,
              onSelect: () => setInfoOpen(true),
            },
            {
              label: 'Search',
              icon: <SearchIcon size={16} />,
              onSelect: onToggleSearch,
            },
            ...(narrow
              ? [
                  {
                    label: 'Video call',
                    icon: <VideoIcon size={16} />,
                    onSelect: onVideo,
                    separatorBefore: true,
                  },
                  {
                    label: 'Call',
                    icon: <PhoneIcon size={16} />,
                    onSelect: onCall,
                  },
                ]
              : []),
            {
              label: 'Mark as unread',
              icon: <ChatIcon size={16} />,
              onSelect: onMarkUnread,
              separatorBefore: true,
            },
            {
              label: pinned ? 'Unpin chat' : 'Pin chat',
              icon: <PinIcon size={16} />,
              onSelect: onTogglePin,
            },
            {
              label: muted ? 'Unmute' : 'Mute for 8 hours',
              icon: muted ? <BellIcon size={16} /> : <BellOffIcon size={16} />,
              onSelect: onToggleMute,
            },
            {
              label: archived ? 'Unarchive chat' : 'Archive chat',
              icon: <ArchiveIcon size={16} />,
              onSelect: onArchive,
              separatorBefore: true,
            },
            {
              label: 'Close chat',
              icon: <CloseIcon size={16} />,
              onSelect: () => onBack?.(),
              disabled: !onBack,
              separatorBefore: true,
            },
          ]}
        />
      ) : null}
    </header>
  )
}
