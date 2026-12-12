import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ClipboardEvent, ReactNode } from 'react'
import { GlassButton, GlassCard, GlassTabs } from '@/components/liquid-glass'
import { GLASS_CARD_PROPS, GLASS_POPOVER_PROPS } from '../lib/glassSurface'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { notify as toast } from '../lib/notify'
import { cn } from '../lib/cn'
import { useT } from '../lib/i18n'
import type {
  ChatInfoParticipant,
  SendMediaOptions,
  SendTextOptions,
  StickerItem,
} from '../client/types'
import { toPngBlob } from '../lib/imageBlob'
import { webmToOgg } from '../lib/webmToOgg'
import {
  consumeCallComposerState,
  isCallHoldActive,
  saveCallComposerState,
  type PreservedMention,
} from '../lib/callState'
import { loadEmojiSprites } from '../lib/emojiSprites'
import type { EmojiSprite } from '../lib/emojiSprites'
import { FALLBACK_EMOJI_CATALOG, loadEmojiCatalog } from '../lib/emojiCatalog'
import type { EmojiCatalog } from '../lib/emojiCatalog'
import {
  findExactEmojiShortcode,
  searchEmojiShortcodes,
  type EmojiShortcodeEntry,
} from '../lib/emojiShortcodes'
import { stripSkinTone } from '../lib/emojiSkinTone'
import {
  FAVORITES_CHANGED,
  addFavoriteSticker,
  addRecentSticker,
  getStickerAudio,
  listFavoriteStickers,
  listLocalRecentStickers,
  listStickerAudioHashes,
  removeFavoriteSticker,
  removeRecentSticker,
} from '../lib/stickerFavorites'
import { Avatar } from './Avatar'
import { StickerCreator } from './StickerCreator'
import { StickerContextMenu } from './StickerContextMenu'
import type { StickerMenuItem } from './StickerContextMenu'
import { MediaEditor } from './MediaEditor'
import { EmojiSpriteProvider, EmojiText } from './EmojiText'
import {
  CheckIcon,
  CopyIcon,
  PencilIcon,
  StarIcon,
  CloseIcon,
  FileTextIcon,
  ImageIcon,
  MicIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  SearchIcon,
  SendIcon,
  SmileIcon,
  ViewOnceIcon,
  VolumeIcon,
} from './Icons'

export type ReplyPreview = {
  author: string
  excerpt: string
  messageId: string
}

export type EditPreview = {
  messageId: string
  originalBody: string
}

type Props = {
  chatId: string
  onSend: (text: string, options?: SendTextOptions) => Promise<void>
  replyPreview?: ReplyPreview | null
  onCancelReply?: () => void
  editingPreview?: EditPreview | null
  onSaveEdit?: (messageId: string, newText: string, mentions?: string[]) => Promise<void>
  onCancelEdit?: () => void
  participants?: ChatInfoParticipant[]
  avatars?: Record<string, string | null>
  onRequestAvatar?: (id: string) => void
  droppedFiles?: { files: File[]; token: number } | null
  onSendFile: (file: File, caption?: string, options?: SendMediaOptions) => Promise<void>
  onSendPoll?: (name: string, options: string[], selectableCount?: number) => Promise<void>
  onSendAudio: (blob: Blob, options?: SendMediaOptions) => Promise<void>
  onSendSticker: (blob: Blob, options?: SendMediaOptions) => Promise<void>
  onLoadRecentStickers?: () => Promise<StickerItem[]>
  onRemoveRecentSticker?: (id: string) => Promise<boolean>
  onLoadNativeFavoriteStickers?: () => Promise<StickerItem[]>
}

type SourceStatus = 'loading' | 'error' | 'ready'
// A grid tile: native items resolve lazily through `load`; local items carry
// their Blob and an object URL owned by the Composer.
// `origin` tells the context menu which actions are valid: native data is
// read-only, local data lives in this app's IndexedDB.
type TileItem = StickerItem & { blob?: Blob; origin: 'native' | 'local' }
type Source = { status: SourceStatus; items: TileItem[] }

// Merge a native and a local source, deduped by id (hex SHA-256), without
// hiding one source while the other is still loading or failed.
function mergeSources(
  native: Source,
  local: Source,
  order: 'native-first' | 'local-first',
  cap = Infinity,
): Source {
  const status: SourceStatus =
    native.status === 'loading' && local.status === 'loading'
      ? 'loading'
      : native.status === 'error' && local.status === 'error'
        ? 'error'
        : 'ready'
  const first = order === 'native-first' ? native.items : local.items
  const second = order === 'native-first' ? local.items : native.items
  const seen = new Set<string>()
  const items: TileItem[] = []
  for (const item of [...first, ...second]) {
    if (items.length >= cap) break
    if (seen.has(item.id)) continue
    seen.add(item.id)
    items.push(item)
  }
  return { status, items }
}

function CreateStickerTile({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label="Create sticker"
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className="flex aspect-square w-full flex-col items-center justify-center gap-1 rounded-xl bg-fill text-ink-2 transition-colors hover:text-ink"
    >
      <PlusIcon size={20} />
      <span className="text-[10.5px] font-semibold">Create</span>
    </button>
  )
}

function StickerTile({
  item,
  hasAudio,
  disabled,
  onSend,
  onMenu,
}: {
  item: TileItem
  hasAudio?: boolean
  disabled: boolean
  onSend: (item: TileItem) => void
  onMenu: (item: TileItem, x: number, y: number) => void
}) {
  const buttonRef = useRef<HTMLButtonElement>(null)
  const [lazyUrl, setLazyUrl] = useState<string | null>(null)
  // A freshly resolved URL wins over a stale item.url: the shared LRU may have
  // revoked the URL returned by the list call before the tile mounted.
  const url = lazyUrl ?? item.url
  const { load } = item

  // Resolve the image only while the tile is near the viewport of the sticker
  // grid. Re-resolving on re-entry is cheap (LRU hit) and heals evicted URLs.
  useEffect(() => {
    const element = buttonRef.current
    if (!element || !load) return
    let alive = true
    let inFlight = false
    const resolve = () => {
      if (inFlight) return
      inFlight = true
      void load()
        .then((next) => {
          if (alive && next) setLazyUrl(next)
        })
        .catch(() => {})
        .finally(() => {
          inFlight = false
        })
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) resolve()
      },
      { root: element.closest('[data-sticker-scroll]'), rootMargin: '120px' },
    )
    observer.observe(element)
    return () => {
      alive = false
      observer.disconnect()
    }
  }, [load])

  return (
    <button
      ref={buttonRef}
      type="button"
      aria-label="Send sticker"
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => onSend(item)}
      onContextMenu={(event) => {
        event.preventDefault()
        onMenu(item, event.clientX, event.clientY)
      }}
      className="relative rounded-xl p-0.5 transition-colors hover:bg-fill disabled:opacity-50"
    >
      {url ? (
        <img
          src={url}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => {
            if (!load) return
            void load()
              .then((next) => {
                if (next && next !== url) setLazyUrl(next)
              })
              .catch(() => {})
          }}
          className="aspect-square w-full rounded-lg object-contain"
        />
      ) : (
        <div className="aspect-square w-full rounded-lg bg-fill" />
      )}
      {hasAudio ? (
        <span
          aria-label="Sound sticker"
          title="Sound sticker"
          className="pointer-events-none absolute right-1 bottom-1 grid size-5 place-items-center rounded-full bg-black/65 text-white shadow-sm ring-1 ring-white/25"
        >
          <VolumeIcon size={11} />
        </span>
      ) : null}
    </button>
  )
}

// WhatsApp draws sprite emoji on top of a 1x1 transparent image, exactly like
// its own picker. The data URI avoids a network request and keeps the <img>
// semantics (alt text, no drag).
const TRANSPARENT_GIF =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'

const ATTACH_ALL = 'image/*,video/*,audio/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.zip'

const RECENT_EMOJIS_KEY = 'wui:recent-emojis'
const RECENT_EMOJIS_LIMIT = 24

function readRecentEmojis(): string[] {
  try {
    const raw = window.localStorage.getItem(RECENT_EMOJIS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((item): item is string => typeof item === 'string' && item.length > 0)
      .slice(0, RECENT_EMOJIS_LIMIT)
  } catch {
    return []
  }
}

function writeRecentEmojis(emojis: string[]) {
  try {
    window.localStorage.setItem(RECENT_EMOJIS_KEY, JSON.stringify(emojis))
  } catch {
    // Storage can be unavailable; the in-memory list still works.
  }
}

const ATTACH_OPTIONS = [
  {
    id: 'media',
    label: 'Photos and videos',
    color: '#a259d9',
    icon: ImageIcon,
    accept: 'image/*,video/*',
  },
  {
    id: 'docs',
    label: 'Documents',
    color: '#3e7cb1',
    icon: FileTextIcon,
    // Any file, like native; it is sent as a document, never recompressed.
    accept: '',
  },
  {
    id: 'audio',
    label: 'Audio',
    color: '#e67c2e',
    icon: MicIcon,
    accept: 'audio/*',
  },
] as const

// Search keywords per emoji glyph. The full catalog has every native glyph;
// this index only adds words for the most common ones. The Portuguese terms are
// search-only (never rendered), so queries such as "coração" still find the
// glyph.
const EMOJI_NAMES: Record<string, string> = {
  '😀': 'grinning smile happy face sorrindo feliz alegria rosto',
  '😁': 'beaming grin smile teeth sorrisão dentes feliz alegria',
  '😂': 'joy laugh tears laughing face risada choro alegria rindo',
  '🤣': 'rolling laughing rofl gargalhada rolando rindo',
  '😊': 'smiling blush happy face sorrindo feliz tímido corado',
  '😍': 'heart eyes love in love coração olhos amor apaixonado',
  '😘': 'blowing kiss wink face beijo piscar amor',
  '😎': 'sunglasses cool face óculos sol descolado legal',
  '🤔': 'thinking think hmm face pensando dúvida pensar',
  '😴': 'sleepy sleep tired face sono dormindo cansado sonolento',
  '😢': 'sad cry tear face triste choro lágrima',
  '😭': 'loudly crying sob face chorando soluço triste muito',
  '😡': 'angry mad rage pouting face raiva bravo irritado furioso',
  '🥺': 'pleading puppy eyes beg face choroso implorando cachorrinho suplicando',
  '😬': 'grimacing awkward teeth face careta dentes incomodado',
  '🫠': 'melting melt face derretendo derrete quente',
  '👍': 'thumbs up ok yes like hand joinha gostei polegar sim',
  '👎': 'thumbs down no dislike hand não polegar ruim',
  '👏': 'clapping applause hands palmas aplauso parabéns',
  '🙏': 'folded praying hands please thanks por favor obrigado fé',
  '💪': 'muscle strong flexed arm força músculo forte',
  '🤝': 'handshake deal agreement aperto acordo parceria',
  '👀': 'eyes look watch olhos olhar ver',
  '🫡': 'saluting face salute saudação soldado respeito',
  '🔥': 'fire hot flame lit fogo quente chama',
  '❤️': 'red heart love coração amor vermelho',
  '💔': 'broken heart heartbreak coração partido término triste',
  '💯': 'hundred points 100 perfect cem pontos perfeito',
  '🎉': 'party popper tada confetti celebrate festa parabéns comemoração',
  '🎂': 'birthday cake bolo aniversário',
  '🍕': 'pizza slice pizza pedaço',
  '🍺': 'beer mug drink cheers cerveja caneca brindar gelada',
  '⚽': 'soccer ball football futebol bola esporte gol',
  '🚗': 'car automobile vehicle carro veículo dirigir',
  '💡': 'light bulb idea lightbulb lâmpada ideia luz',
  '📱': 'mobile phone smartphone celular telefone',
  '💻': 'laptop computer laptop computador notebook',
  '🎵': 'musical note music música nota som',
  '❓': 'question mark question dúvida pergunta interrogação',
  '❗': 'exclamation mark important importante exclamação atenção',
  '✅': 'check mark button ok done certo feito aprovado',
  '⭐': 'star rating favorite estrela favorito nota',
  '💰': 'money bag dollar cash rich dinheiro bolsa riqueza rico',
  '🎁': 'wrapped gift present presente caixa surpresa',
  '🌹': 'rose flower love rosa flor amor',
  '☀️': 'sun sunny weather sol ensolarado clima dia',
  '🌙': 'crescent moon night lua noite crescente escuro',
  '⚡': 'high voltage zap lightning energy raio energia choque elétrico',
  '🐶': 'dog puppy cachorro',
}

function normalizeSearchText(value: string) {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
}

function emojiMatchesQuery(emoji: string, query: string) {
  const trimmed = query.trim()
  if (!trimmed) return true
  if (emoji.includes(trimmed)) return true
  const index = normalizeSearchText(EMOJI_NAMES[emoji] ?? EMOJI_NAMES[stripSkinTone(emoji)] ?? '')
  const tokens = normalizeSearchText(trimmed).split(/[\s_-]+/).filter(Boolean)
  if (tokens.length > 0 && tokens.every((token) => index.includes(token))) return true
  return searchEmojiShortcodes(trimmed, 40).some((entry) => entry.emoji === emoji)
}

type PendingFile = {
  id: string
  file: File
  url: string
  kind: 'image' | 'video' | 'audio' | 'document'
  asDocument?: boolean
  viewOnce?: boolean
  caption: string
}

const MAX_PENDING_FILES = 30
let pendingFileSeq = 0

function classifyFile(file: File, asDocument = false): {
  kind: PendingFile['kind']
  asDocument?: boolean
} {
  // HEIC/HEIF and other formats Chrome cannot show go as documents too.
  const previewable = /^image\/(jpeg|png|gif|webp|bmp)$/.test(file.type)
  const document_ = asDocument || (file.type.startsWith('image/') && !previewable)
  const kind: PendingFile['kind'] = document_
    ? 'document'
    : file.type.startsWith('image/')
      ? 'image'
      : file.type.startsWith('video/')
        ? 'video'
        : file.type.startsWith('audio/')
          ? 'audio'
          : 'document'
  return { kind, asDocument: document_ || undefined }
}

function bareWid(id: string): string {
  return id.split('@')[0].split(':')[0]
}

// Convert friendly @Name mentions typed via the picker into WhatsApp's wire
// format (@<digits>) and return the unique WID list for `mentionedList`.
function serializeMentions(
  rawText: string,
  selected: PreservedMention[],
  participants?: ChatInfoParticipant[],
): { text: string; mentions: string[] } {
  let out = rawText
  const mentionedIds = new Set<string>()
  // Longest labels first so "@Ana Maria" replaces before "@Ana".
  const ordered = [...selected].sort((a, b) => b.label.length - a.label.length)
  for (const entry of ordered) {
    if (!entry.label || !out.includes(entry.label)) continue
    const escaped = entry.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    // Require end-of-string or whitespace/punctuation after the mention so
    // "@Ana" never corrupts a longer token like "@Analise".
    const regex = new RegExp(`${escaped}(?=$|[\\s.,!?:;)\\]}'"-])`, 'g')
    const replaced = out.replace(regex, `@${entry.bareId}`)
    if (replaced !== out) {
      out = replaced
      mentionedIds.add(entry.id)
    }
  }
  if (participants && participants.length > 0) {
    const byBare = new Map<string, string>()
    for (const part of participants) {
      const bare = bareWid(part.id)
      if (bare) byBare.set(bare, part.id)
    }
    for (const match of out.matchAll(/@(\d{5,})/g)) {
      const id = byBare.get(match[1])
      if (id) mentionedIds.add(id)
    }
  }
  return { text: out, mentions: [...mentionedIds] }
}

// Convert wire-format @<digits> back into friendly @Name tokens when opening a
// message in edit mode.
function hydrateMentionsForEdit(
  body: string,
  participants?: ChatInfoParticipant[],
): { text: string; mentions: PreservedMention[] } {
  if (!participants || participants.length === 0) return { text: body, mentions: [] }
  const byBare = new Map<string, ChatInfoParticipant>()
  for (const part of participants) {
    const bare = bareWid(part.id)
    if (bare) byBare.set(bare, part)
  }
  const found: PreservedMention[] = []
  const seen = new Set<string>()
  const text = body.replace(/@(\d{5,})/g, (full, digits: string) => {
    const part = byBare.get(digits)
    if (!part) return full
    const label = `@${part.name}`
    if (!seen.has(label)) {
      seen.add(label)
      found.push({ label, id: part.id, bareId: digits })
    }
    return label
  })
  return { text, mentions: found }
}

function renderMirrorText(text: string, mentions: PreservedMention[]): ReactNode {
  if (!text) return <span className="text-ink-3">Message</span>
  const labels = mentions
    .map((m) => m.label)
    .filter((label) => label.length > 1 && text.includes(label))
    .sort((a, b) => b.length - a.length)
  if (labels.length === 0) return <EmojiText text={text} inline />
  const escaped = labels.map((l) => l.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const regex = new RegExp(`(${escaped.join('|')})`, 'g')
  const parts = text.split(regex)
  const labelSet = new Set(labels)
  return (
    <>
      {parts.map((part, index) =>
        labelSet.has(part) ? (
          <span key={index} className="font-medium text-accent">
            {part}
          </span>
        ) : (
          <EmojiText key={index} text={part} inline />
        ),
      )}
    </>
  )
}

// Drafts survive switching chats (and remounts), one per chat, like native.
const drafts = new Map<string, string>()
const recorderDiscard = new WeakMap<MediaRecorder, boolean>()

function formatFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatSeconds(total: number) {
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

function recordingErrorMessage(error: unknown) {
  const name =
    error instanceof DOMException
      ? error.name
      : error && typeof error === 'object' && 'name' in error
        ? String((error as { name: unknown }).name)
        : ''
  if (name === 'NotAllowedError') return 'Microphone permission denied'
  if (name === 'NotFoundError') return 'No microphone found'
  if (name) return `Error recording audio (${name})`
  return 'Error recording audio'
}

// Local icons not present in the shared set, drawn to match its 24px stroke grid.
function TrashIcon({ size = 20 }: { size?: number }) {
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
      aria-hidden="true"
    >
      <path d="M3 6h18" />
      <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
      <line x1="10" y1="11" x2="10" y2="17" />
      <line x1="14" y1="11" x2="14" y2="17" />
    </svg>
  )
}

function StickerTabIcon({ size = 20 }: { size?: number }) {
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
      aria-hidden="true"
    >
      <rect x="3.5" y="3.5" width="17" height="17" rx="4" />
      <path d="M8.6 14.4a3.9 3.9 0 0 0 6.8 0" />
      <path d="M9.3 9.8h.01" />
      <path d="M14.7 9.8h.01" />
    </svg>
  )
}

// Liquid-glass tinted circle for send/record actions: the kit glass takes
// the solid accent (blue) as its tint, so the disc refracts like the rest
// of the controls instead of sitting flat.
function RoundSendButton({
  label,
  title,
  disabled,
  onClick,
  children,
}: {
  label: string
  title?: string
  disabled?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <GlassButton
      aria-label={label}
      title={title}
      disabled={disabled}
      onClick={onClick}
      material="tinted"
      size="md"
      className="w-10 !px-0 bg-solid text-white"
    >
      {children}
    </GlassButton>
  )
}

// The kit's Input is single-line by design ("not for long text: use a textarea"),
// so the composer is an auto-growing textarea in a pill inside the docked footer.
// Enter sends, Shift+Enter breaks the line.
export function Composer({
  chatId,
  onSend,
  replyPreview,
  onCancelReply,
  editingPreview,
  onSaveEdit,
  onCancelEdit,
  participants,
  avatars = {},
  onRequestAvatar,
  droppedFiles,
  onSendFile,
  onSendPoll,
  onSendAudio,
  onSendSticker,
  onLoadRecentStickers,
  onRemoveRecentSticker,
  onLoadNativeFavoriteStickers,
}: Props) {
  const t = useT()
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [selectedMentions, setSelectedMentions] = useState<PreservedMention[]>([])
  const selectedMentionsRef = useRef<PreservedMention[]>([])
  selectedMentionsRef.current = selectedMentions
  const [mentionTrigger, setMentionTrigger] = useState<{
    start: number
    end: number
    query: string
  } | null>(null)
  const [mentionIndex, setMentionIndex] = useState(0)
  const dismissedMentionStartRef = useRef<number | null>(null)
  const [emojiTrigger, setEmojiTrigger] = useState<{
    start: number
    end: number
    query: string
  } | null>(null)
  const [emojiAutoIndex, setEmojiAutoIndex] = useState(0)
  const dismissedEmojiStartRef = useRef<number | null>(null)
  const editRestoreDraftRef = useRef<string | undefined>(undefined)
  const lastEditIdRef = useRef<string | null>(null)
  const lastDropTokenRef = useRef(0)
  const [emojiOpen, setEmojiOpen] = useState(false)
  const [emojiSprites, setEmojiSprites] = useState<Record<string, EmojiSprite>>({})
  const emojiSpritesLoadedRef = useRef(false)
  const [emojiCatalog, setEmojiCatalog] = useState<EmojiCatalog>(FALLBACK_EMOJI_CATALOG)
  const [recentEmojis, setRecentEmojis] = useState<string[]>(readRecentEmojis)
  const [emojiCategory, setEmojiCategory] = useState(() =>
    readRecentEmojis().length > 0 ? 'RECENT' : 'SMILEYS_PEOPLE',
  )
  const [panelTab, setPanelTab] = useState<'emoji' | 'stickers' | 'gifs'>('stickers')
  const [emojiQuery, setEmojiQuery] = useState('')
  const [stickerTab, setStickerTab] = useState<'recent' | 'favorites'>('recent')
  const [nativeFavs, setNativeFavs] = useState<Source>({ status: 'loading', items: [] })
  const [localFavs, setLocalFavs] = useState<Source>({ status: 'loading', items: [] })
  const [nativeRecent, setNativeRecent] = useState<Source>({ status: 'loading', items: [] })
  const [localRecent, setLocalRecent] = useState<Source>({ status: 'loading', items: [] })
  const [stickerAudioHashes, setStickerAudioHashes] = useState<Set<string>>(() => new Set())
  const localFavUrlsRef = useRef<string[]>([])
  const localRecentUrlsRef = useRef<string[]>([])
  // Liveness check of the currently open Stickers panel (null while closed).
  const visibleAliveRef = useRef<(() => boolean) | null>(null)
  const [sendingStickerUrl, setSendingStickerUrl] = useState<string | null>(null)
  const [creatorOpen, setCreatorOpen] = useState(false)
  const [stickerMenu, setStickerMenu] = useState<{
    items: StickerMenuItem[]
    x: number
    y: number
  } | null>(null)
  // The App passes inline arrows, so depending on the callback identity
  // would retrigger the sticker effect on every App render.
  const onLoadRecentStickersRef = useRef(onLoadRecentStickers)
  const onLoadNativeFavoriteStickersRef = useRef(onLoadNativeFavoriteStickers)
  const [attachOpen, setAttachOpen] = useState(false)
  const [pollOpen, setPollOpen] = useState(false)
  const [pollQuestion, setPollQuestion] = useState('')
  const [pollOptions, setPollOptions] = useState(['', ''])
  const [pollMultiple, setPollMultiple] = useState(false)
  const [pollBusy, setPollBusy] = useState(false)
  const [accept, setAccept] = useState(ATTACH_ALL)
  const [pendingFiles, setPendingFiles] = useState<PendingFile[]>([])
  const [activePendingIndex, setActivePendingIndex] = useState(0)
  const [mediaEditorOpen, setMediaEditorOpen] = useState(false)
  const pendingRef = useRef<PendingFile[]>([])
  pendingRef.current = pendingFiles
  const activePendingIndexRef = useRef(0)
  activePendingIndexRef.current = activePendingIndex
  // The attach option picked last: "Documents" sends files as documents.
  const attachAsDocumentRef = useRef(false)
  const textRef = useRef(text)
  textRef.current = text
  const [recording, setRecording] = useState(false)
  const [recordPaused, setRecordPaused] = useState(false)
  const [recordSeconds, setRecordSeconds] = useState(0)
  const [recordViewOnce, setRecordViewOnce] = useState(false)
  const [recordedPreview, setRecordedPreview] = useState<{
    blob: Blob
    url: string
    seconds: number
  } | null>(null)
  const recordViewOnceRef = useRef(false)
  recordViewOnceRef.current = recordViewOnce
  const previewModeRef = useRef(false)
  const recordSecondsRef = useRef(0)
  recordSecondsRef.current = recordSeconds
  const recordedPreviewRef = useRef<{ blob: Blob; url: string; seconds: number } | null>(null)
  recordedPreviewRef.current = recordedPreview
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const mirrorRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const chatRef = useRef(chatId)
  chatRef.current = chatId
  const recorderRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const streamRef = useRef<MediaStream | null>(null)
  const discardRef = useRef(false)
  const timerRef = useRef<number | null>(null)
  const recordingStartingRef = useRef(false)
  const recordingSessionRef = useRef(0)

  useEffect(() => {
    onLoadRecentStickersRef.current = onLoadRecentStickers
    onLoadNativeFavoriteStickersRef.current = onLoadNativeFavoriteStickers
  })

  // Load the full native catalog and sprites once per open of the picker. The
  // bundled fallback is already full-size, so the grid works before the native
  // list arrives (and in the preview build).
  useEffect(() => {
    if (!emojiOpen) return
    let alive = true
    void loadEmojiCatalog()
      .then((catalog) => {
        if (!alive) return null
        setEmojiCatalog(catalog)
        setEmojiCategory((current) =>
          current === 'RECENT' || catalog.categories.some((category) => category.id === current)
            ? current
            : (catalog.categories[0]?.id ?? ''),
        )
        if (emojiSpritesLoadedRef.current) return null
        return loadEmojiSprites(catalog.all)
      })
      .then((sprites) => {
        if (alive && sprites && Object.keys(sprites).length > 0) {
          emojiSpritesLoadedRef.current = true
          setEmojiSprites(sprites)
        }
      })
      .catch(() => {
        // Keep the bundled catalog and the system glyph fallback.
      })
    return () => {
      alive = false
    }
  }, [emojiOpen])

  // The message list must not show hover actions through/behind the picker.
  // A root attribute lets MessageList hide them without lifting picker state.
  useEffect(() => {
    const pickerOpen = emojiOpen || attachOpen
    if (pickerOpen) document.documentElement.dataset.wuiPickerOpen = 'true'
    else delete document.documentElement.dataset.wuiPickerOpen
    return () => {
      delete document.documentElement.dataset.wuiPickerOpen
    }
  }, [emojiOpen, attachOpen])

  const stickersVisible = emojiOpen && panelTab === 'stickers'
  const favoritesView = mergeSources(nativeFavs, localFavs, 'native-first')
  const recentView = mergeSources(nativeRecent, localRecent, 'native-first')
  const activeSource = stickerTab === 'recent' ? recentView : favoritesView

  function revokeUrls(urls: string[]) {
    for (const url of urls) URL.revokeObjectURL(url)
  }

  async function loadNative(
    kind: 'favorites' | 'recent',
    alive: () => boolean,
    quiet = false,
  ) {
    const setState = kind === 'favorites' ? setNativeFavs : setNativeRecent
    const load =
      kind === 'favorites' ? onLoadNativeFavoriteStickersRef.current : onLoadRecentStickersRef.current
    if (!load) {
      if (alive()) setState({ status: 'ready', items: [] })
      return
    }
    if (!quiet && alive()) setState((prev) => ({ status: 'loading', items: prev.items }))
    try {
      const items = (await load()).map((item) => ({ ...item, origin: 'native' as const }))
      if (alive()) setState({ status: 'ready', items })
    } catch (error) {
      console.warn(`[wui] native ${kind} stickers failed`, error)
      if (alive() && !quiet) setState({ status: 'error', items: [] })
    }
  }

  // Local items carry their Blob; Composer owns their object URLs.
  async function loadLocal(kind: 'favorites' | 'recent', alive: () => boolean, quiet = false) {
    const setState = kind === 'favorites' ? setLocalFavs : setLocalRecent
    const urlsRef = kind === 'favorites' ? localFavUrlsRef : localRecentUrlsRef
    if (!quiet && alive()) setState((prev) => ({ status: 'loading', items: prev.items }))
    try {
      const entries = kind === 'favorites' ? await listFavoriteStickers() : await listLocalRecentStickers()
      const urls: string[] = []
      const items: TileItem[] = entries.map((entry) => {
        const url = URL.createObjectURL(entry.blob)
        urls.push(url)
        return { id: entry.id, url, blob: entry.blob, origin: 'local' as const }
      })
      if (!alive()) {
        revokeUrls(urls)
        return
      }
      const previous = urlsRef.current
      urlsRef.current = urls
      setState({ status: 'ready', items })
      revokeUrls(previous)
    } catch (error) {
      console.warn(`[wui] local ${kind} stickers failed`, error)
      if (alive() && !quiet) setState({ status: 'error', items: [] })
    }
  }

  function loadRecentSources(alive: () => boolean, quiet = false) {
    void loadNative('recent', alive, quiet)
    void loadLocal('recent', alive, quiet)
  }

  // Load every source when the Stickers tab becomes visible, independently so
  // one failure never hides the others. Local object URLs are owned here and
  // revoked on close/tab switch/unmount; native URLs belong to the client LRU.
  useEffect(() => {
    if (!stickersVisible) return
    let alive = true
    const isAlive = () => alive
    visibleAliveRef.current = isAlive
    loadRecentSources(isAlive)
    void loadNative('favorites', isAlive)
    void loadLocal('favorites', isAlive)
    void listStickerAudioHashes().then((hashes) => {
      if (isAlive()) setStickerAudioHashes(hashes)
    })
    // Favorites changed locally: reload local extras only, keep native items.
    const onFavoritesChanged = () => void loadLocal('favorites', isAlive, true)
    window.addEventListener(FAVORITES_CHANGED, onFavoritesChanged)
    return () => {
      alive = false
      if (visibleAliveRef.current === isAlive) visibleAliveRef.current = null
      window.removeEventListener(FAVORITES_CHANGED, onFavoritesChanged)
      revokeUrls(localFavUrlsRef.current)
      revokeUrls(localRecentUrlsRef.current)
      localFavUrlsRef.current = []
      localRecentUrlsRef.current = []
      setStickerMenu(null)
      const empty = { status: 'loading' as const, items: [] }
      setNativeFavs(empty)
      setLocalFavs(empty)
      setNativeRecent(empty)
      setLocalRecent(empty)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stickersVisible])

  function retryStickers(tab: 'recent' | 'favorites') {
    const isAlive = visibleAliveRef.current ?? (() => true)
    if (tab === 'recent') loadRecentSources(isAlive)
    else {
      void loadNative('favorites', isAlive)
      void loadLocal('favorites', isAlive)
    }
  }

  async function resolveItemBlob(item: TileItem): Promise<Blob> {
    if (item.blob) return item.blob
    const fetchBlob = async (url: string) => {
      const response = await fetch(url)
      if (!response.ok) throw new Error(`sticker fetch ${response.status}`)
      return response.blob()
    }
    // The list-level URL may have been evicted from the shared LRU; retry
    // through the item's own resolver before failing.
    if (item.url) {
      try {
        return await fetchBlob(item.url)
      } catch {
        /* fall through to load() */
      }
    }
    const url = await item.load?.()
    if (!url) throw new Error('sticker not available')
    return fetchBlob(url)
  }

  // Refresh Recent now and once more shortly after a send.
  function refreshRecentAfterSend() {
    const open = visibleAliveRef.current
    if (open) loadRecentSources(open, true)
    window.setTimeout(() => {
      const current = visibleAliveRef.current
      if (current && current()) loadRecentSources(current, true)
    }, 1500)
  }

  // Send from the creator: the modal stays open when this throws.
  // The reply being composed travels with any send, then the bar clears
  // (only if the user has not picked another reply meanwhile).
  function replyOptions(): { quotedId?: string; done: () => void } {
    const quotedId = activeReplyIdRef.current
    return {
      quotedId,
      done: () => {
        if (quotedId && activeReplyIdRef.current === quotedId) onCancelReply?.()
      },
    }
  }

  async function sendCreatedSticker(
    blob: Blob,
    stickerAudio?: { blob: Blob; durationSec: number },
  ) {
    const reply = replyOptions()
    await onSendSticker(blob, {
      quotedId: reply.quotedId,
      ...(stickerAudio ? { stickerAudio } : {}),
    })
    reply.done()
    await addRecentSticker(blob)
    if (stickerAudio) {
      void listStickerAudioHashes().then((hashes) => setStickerAudioHashes(hashes))
    }
    setStickerTab('recent')
    refreshRecentAfterSend()
  }

  function openStickerMenu(item: TileItem, x: number, y: number) {
    setStickerMenu({ items: stickerMenuItems(item, stickerTab), x, y })
  }

  async function addItemToFavorites(item: TileItem) {
    try {
      const result = await addFavoriteSticker(await resolveItemBlob(item))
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

  async function copyItemImage(item: TileItem) {
    if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
      toast.error('The clipboard is not available')
      return
    }
    try {
      // Hand the clipboard a promise so the user gesture survives the async work.
      const png = resolveItemBlob(item).then(toPngBlob)
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
      toast.success('Sticker copied')
    } catch {
      toast.error('Could not copy the sticker')
    }
  }

  async function removeStickerItem(item: TileItem, tab: 'recent' | 'favorites') {
    if (tab === 'favorites') {
      const removed = await removeFavoriteSticker(item.id)
      if (!removed) {
        toast.error('Could not remove the sticker')
        return
      }
      window.dispatchEvent(new CustomEvent(FAVORITES_CHANGED))
      return
    }
    const [localRemoved, nativeRemoved] = await Promise.all([
      removeRecentSticker(item.id).catch(() => false),
      onRemoveRecentSticker ? onRemoveRecentSticker(item.id).catch(() => false) : Promise.resolve(false),
    ])
    if (!localRemoved && !nativeRemoved) {
      toast.error('Could not remove the sticker')
      return
    }
    setNativeRecent((prev) => ({
      ...prev,
      items: prev.items.filter((entry) => entry.id !== item.id),
    }))
    setLocalRecent((prev) => ({
      ...prev,
      items: prev.items.filter((entry) => entry.id !== item.id),
    }))
    const open = visibleAliveRef.current
    if (open) loadRecentSources(open, true)
  }

  function stickerMenuItems(
    item: TileItem,
    tab: 'recent' | 'favorites',
  ): StickerMenuItem[] {
    const copy: StickerMenuItem = {
      label: t('Copy sticker image'),
      icon: <CopyIcon size={16} />,
      onSelect: () => void copyItemImage(item),
    }
    if (tab === 'favorites') {
      return item.origin === 'local'
        ? [
            copy,
            {
              label: t('Remove from Favorites'),
              icon: <TrashIcon size={16} />,
              destructive: true,
              onSelect: () => void removeStickerItem(item, 'favorites'),
            },
          ]
        : [copy]
    }
    const items: StickerMenuItem[] = [
      {
        label: t('Add to Favorites'),
        icon: <StarIcon size={16} />,
        onSelect: () => void addItemToFavorites(item),
      },
      copy,
    ]
    if (item.origin === 'local' || onRemoveRecentSticker) {
      items.push({
        label: t('Remove from recents'),
        icon: <TrashIcon size={16} />,
        destructive: true,
        onSelect: () => void removeStickerItem(item, 'recent'),
      })
    }
    return items
  }

  async function sendStickerItem(item: TileItem) {
    if (sendingStickerUrl) return
    setSendingStickerUrl(item.id)
    let sent = false
    try {
      const blob = await resolveItemBlob(item)
      const storedAudio = await getStickerAudio(item.id)
      sent = true
      const reply = replyOptions()
      await onSendSticker(blob, {
        quotedId: reply.quotedId,
        ...(storedAudio ? { stickerAudio: storedAudio } : {}),
      })
      reply.done()
      // Track the send locally (never throws), then refresh Recent.
      await addRecentSticker(blob)
      refreshRecentAfterSend()
    } catch (error) {
      console.warn('[wui] sticker send failed', error)
      // Fetch failures happen before the App's send path, so toast here;
      // send failures are already toasted by the App (avoid duplicates).
      if (!sent) toast.error('Could not send sticker')
    } finally {
      setSendingStickerUrl(null)
    }
  }

  function revokePendingFiles(list: PendingFile[]) {
    for (const item of list) URL.revokeObjectURL(item.url)
  }

  // Restore draft or call-preserved composer state on chat switch / mount,
  // and preserve full composer state (text, selection, mentions, pending files)
  // when unmounting for a call hold.
  useEffect(() => {
    const restored = consumeCallComposerState(chatId)
    if (restored) {
      setText(restored.text)
      setSelectedMentions(restored.mentions)
      editRestoreDraftRef.current = restored.editRestoreDraft
      // Prevent the edit effect from overwriting half-edited text restored
      // across a call hold for the same message.
      if (editingPreview?.messageId) lastEditIdRef.current = editingPreview.messageId
      const rebuilt: PendingFile[] = restored.pendingFiles.map((item) => ({
        id: `pf-${++pendingFileSeq}`,
        file: item.file,
        url: URL.createObjectURL(item.file),
        kind: item.kind,
        asDocument: item.asDocument,
        viewOnce: item.viewOnce,
        caption: item.caption,
      }))
      setPendingFiles((previous) => {
        revokePendingFiles(previous)
        pendingRef.current = rebuilt
        return rebuilt
      })
      setActivePendingIndex(
        rebuilt.length > 0
          ? Math.max(0, Math.min(restored.activePendingIndex, rebuilt.length - 1))
          : 0,
      )
      setMentionTrigger(null)
      setEmojiOpen(false)
      setCreatorOpen(false)
      setEmojiQuery('')
      setAttachOpen(false)
      stopRecording(true)
      const timer = window.setTimeout(() => {
        const el = inputRef.current
        if (!el) return
        el.focus()
        try {
          el.setSelectionRange(restored.selectionStart, restored.selectionEnd)
        } catch {
          /* ignore */
        }
      }, 60)
      return () => {
        window.clearTimeout(timer)
        if (isCallHoldActive()) {
          saveCallComposerState(chatId, {
            text: textRef.current,
            selectionStart: inputRef.current?.selectionStart ?? textRef.current.length,
            selectionEnd: inputRef.current?.selectionEnd ?? textRef.current.length,
            mentions: selectedMentionsRef.current,
            pendingFiles: pendingRef.current.map((item, idx) => ({
              file: item.file,
              kind: item.kind,
              asDocument: item.asDocument,
              viewOnce: item.viewOnce,
              caption: idx === activePendingIndexRef.current ? textRef.current : item.caption,
            })),
            activePendingIndex: activePendingIndexRef.current,
            editRestoreDraft: editRestoreDraftRef.current,
          })
          return
        }
        const draft =
          editRestoreDraftRef.current !== undefined
            ? editRestoreDraftRef.current
            : textRef.current
        if (draft.trim()) drafts.set(chatId, draft)
        else drafts.delete(chatId)
      }
    }

    setText(drafts.get(chatId) ?? '')
    setSelectedMentions([])
    setMentionTrigger(null)
    dismissedMentionStartRef.current = null
    setEmojiTrigger(null)
    dismissedEmojiStartRef.current = null
    editRestoreDraftRef.current = undefined
    lastEditIdRef.current = null
    setEmojiOpen(false)
    setCreatorOpen(false)
    setEmojiQuery('')
    setAttachOpen(false)
    setPendingFiles((previous) => {
      revokePendingFiles(previous)
      pendingRef.current = []
      return []
    })
    setActivePendingIndex(0)
    setMediaEditorOpen(false)
    stopRecording(true)
    const timer = window.setTimeout(() => inputRef.current?.focus(), 60)
    return () => {
      window.clearTimeout(timer)
      if (isCallHoldActive()) {
        saveCallComposerState(chatId, {
          text: textRef.current,
          selectionStart: inputRef.current?.selectionStart ?? textRef.current.length,
          selectionEnd: inputRef.current?.selectionEnd ?? textRef.current.length,
          mentions: selectedMentionsRef.current,
          pendingFiles: pendingRef.current.map((item, idx) => ({
            file: item.file,
            kind: item.kind,
            asDocument: item.asDocument,
            caption: idx === activePendingIndexRef.current ? textRef.current : item.caption,
          })),
          activePendingIndex: activePendingIndexRef.current,
          editRestoreDraft: editRestoreDraftRef.current,
        })
        return
      }
      // Leaving this chat (or unmounting): keep what was typed (or the
      // stashed draft if the user was editing an existing message).
      const draft =
        editRestoreDraftRef.current !== undefined
          ? editRestoreDraftRef.current
          : textRef.current
      if (draft.trim()) drafts.set(chatId, draft)
      else drafts.delete(chatId)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId])

  // Enter/leave edit mode: preserve the user's draft before pre-filling the
  // message body, and hydrate @digits mentions into friendly @Name tokens.
  useEffect(() => {
    const nextId = editingPreview?.messageId ?? null
    if (nextId === lastEditIdRef.current) return
    lastEditIdRef.current = nextId
    if (!editingPreview) return
    if (editRestoreDraftRef.current === undefined) {
      editRestoreDraftRef.current = textRef.current
    }
    const hydrated = hydrateMentionsForEdit(editingPreview.originalBody, participants)
    setText(hydrated.text)
    setSelectedMentions(hydrated.mentions)
    setMentionTrigger(null)
    setAttachOpen(false)
    requestAnimationFrame(() => {
      const el = inputRef.current
      if (!el) return
      el.focus()
      const end = el.value.length
      el.setSelectionRange(end, end)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingPreview?.messageId])

  useEffect(() => {
    if (!droppedFiles || droppedFiles.token === lastDropTokenRef.current) return
    lastDropTokenRef.current = droppedFiles.token
    if (editingPreview) return
    pickFiles(droppedFiles.files, false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [droppedFiles])

  useEffect(() => {
    const element = inputRef.current
    if (!element) return
    element.style.height = 'auto'
    element.style.height = `${Math.min(element.scrollHeight, 144)}px`
  }, [text])

  const activeReply = editingPreview ? null : (replyPreview ?? null)
  const cancelReply = onCancelReply

  // @mention candidates from group participants (excluding self).
  const mentionCandidates = useMemo(() => {
    if (!mentionTrigger || !participants || participants.length === 0) return []
    const term = normalizeSearchText(mentionTrigger.query)
    const eligible = participants.filter((part) => !part.isMe && part.id)
    const matches = term
      ? eligible.filter((part) => {
          const normName = normalizeSearchText(part.name)
          const bare = bareWid(part.id)
          return normName.includes(term) || bare.includes(term)
        })
      : eligible
    return matches
      .sort((a, b) => {
        if (!term) return a.name.localeCompare(b.name)
        const aStarts = normalizeSearchText(a.name).startsWith(term)
        const bStarts = normalizeSearchText(b.name).startsWith(term)
        if (aStarts !== bStarts) return aStarts ? -1 : 1
        return a.name.localeCompare(b.name)
      })
      .slice(0, 12)
  }, [mentionTrigger, participants])

  const mentionOpen = mentionTrigger !== null && mentionCandidates.length > 0

  useEffect(() => {
    setMentionIndex(0)
  }, [mentionTrigger?.query, mentionCandidates.length])

  useEffect(() => {
    if (!mentionOpen || !onRequestAvatar) return
    for (const part of mentionCandidates) onRequestAvatar(part.id)
  }, [mentionOpen, mentionCandidates, onRequestAvatar])

  function updateMentionTrigger(value: string, caret: number) {
    if (!participants || participants.length === 0) {
      setMentionTrigger(null)
      return
    }
    const before = value.slice(0, caret)
    const match = /(?:^|\s)@([^\n@]{0,30})$/.exec(before)
    if (!match) {
      dismissedMentionStartRef.current = null
      setMentionTrigger(null)
      return
    }
    const query = match[1]
    // Stop matching if the user typed multiple spaces that don't match any name.
    if (query.split(' ').length > 3) {
      setMentionTrigger(null)
      return
    }
    const start = caret - query.length - 1
    if (dismissedMentionStartRef.current === start) {
      setMentionTrigger(null)
      return
    }
    setMentionTrigger({ start, end: caret, query })
  }

  function insertMention(participant: ChatInfoParticipant) {
    if (!mentionTrigger) return
    const label = `@${participant.name}`
    const bareId = bareWid(participant.id)
    const before = text.slice(0, mentionTrigger.start)
    const after = text.slice(mentionTrigger.end)
    const insertion = `${label} `
    const next = `${before}${insertion}${after}`
    setText(next)
    setSelectedMentions((current) =>
      current.some((entry) => entry.label === label && entry.id === participant.id)
        ? current
        : [...current, { label, id: participant.id, bareId }],
    )
    setMentionTrigger(null)
    dismissedMentionStartRef.current = null
    setEmojiTrigger(null)
    dismissedEmojiStartRef.current = null
    const caret = before.length + insertion.length
    requestAnimationFrame(() => {
      const el = inputRef.current
      if (!el) return
      el.focus()
      el.setSelectionRange(caret, caret)
    })
  }

  const emojiShortcodeCandidates = useMemo<EmojiShortcodeEntry[]>(
    () => (emojiTrigger ? searchEmojiShortcodes(emojiTrigger.query, 8) : []),
    [emojiTrigger],
  )
  const emojiAutocompleteOpen = emojiTrigger !== null && emojiShortcodeCandidates.length > 0

  useEffect(() => {
    setEmojiAutoIndex(0)
  }, [emojiTrigger?.query, emojiShortcodeCandidates.length])

  function updateEmojiTrigger(value: string, caret: number): boolean {
    const before = value.slice(0, caret)
    // Auto-replace a completed :shortcode: immediately (e.g. :broken_heart: -> 💔).
    const closed = /(?:^|[\s([{"']):([a-zA-Z0-9_+-]{2,32}):$/.exec(before)
    if (closed) {
      const found = findExactEmojiShortcode(closed[1])
      if (found) {
        const tokenLen = closed[1].length + 2
        const start = caret - tokenLen
        const next = `${value.slice(0, start)}${found}${value.slice(caret)}`
        const nextCaret = start + found.length
        setText(next)
        rememberEmoji(found)
        setEmojiTrigger(null)
        dismissedEmojiStartRef.current = null
        requestAnimationFrame(() => {
          const el = inputRef.current
          if (!el) return
          el.focus()
          el.setSelectionRange(nextCaret, nextCaret)
        })
        return true
      }
    }
    const open = /(?:^|[\s([{"']):([a-zA-Z0-9_+-]{2,32})$/.exec(before)
    if (!open) {
      dismissedEmojiStartRef.current = null
      setEmojiTrigger(null)
      return false
    }
    const query = open[1]
    const start = caret - query.length - 1
    if (dismissedEmojiStartRef.current === start) {
      setEmojiTrigger(null)
      return false
    }
    setEmojiTrigger({ start, end: caret, query })
    return false
  }

  function insertEmojiShortcode(entry: EmojiShortcodeEntry) {
    if (!emojiTrigger) return
    const before = text.slice(0, emojiTrigger.start)
    const after = text.slice(emojiTrigger.end)
    const next = `${before}${entry.emoji}${after}`
    const nextCaret = before.length + entry.emoji.length
    setText(next)
    rememberEmoji(entry.emoji)
    setEmojiTrigger(null)
    dismissedEmojiStartRef.current = null
    requestAnimationFrame(() => {
      const el = inputRef.current
      if (!el) return
      el.focus()
      el.setSelectionRange(nextCaret, nextCaret)
    })
  }

  function cancelEditMode() {
    const restore = editRestoreDraftRef.current
    editRestoreDraftRef.current = undefined
    lastEditIdRef.current = null
    setText(restore ?? '')
    setSelectedMentions([])
    setMentionTrigger(null)
    onCancelEdit?.()
    requestAnimationFrame(() => inputRef.current?.focus())
  }

  const emojiTerm = emojiQuery.trim()
  const emojiCategories = [
    { id: 'RECENT', label: 'Recent', emojis: recentEmojis },
    ...emojiCatalog.categories,
  ]
  const activeEmojiCategory =
    emojiCategories.find((category) => category.id === emojiCategory) ?? emojiCategories[0]
  const matchingEmojiCategory = emojiTerm
    ? emojiCatalog.categories.find((category) =>
        normalizeSearchText(category.label).includes(normalizeSearchText(emojiTerm)),
      )
    : undefined
  const visibleEmojis = emojiTerm
    ? matchingEmojiCategory
      ? matchingEmojiCategory.emojis
      : emojiCatalog.all.filter((emoji) => emojiMatchesQuery(emoji, emojiQuery))
    : (activeEmojiCategory?.emojis ?? [])

  const replyId = activeReply?.messageId
  // Mirrors the current reply id so submit() can clear the preview only on
  // success, and only if the user has not picked a newer reply meanwhile.
  const activeReplyIdRef = useRef(replyId)
  activeReplyIdRef.current = replyId
  useEffect(() => {
    if (replyId) inputRef.current?.focus()
  }, [replyId])

  useEffect(
    () => () => {
      stopRecording(true)
      revokePendingFiles(pendingRef.current)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  async function submit() {
    if (editingPreview && onSaveEdit) {
      const trimmed = text.trim()
      if (!trimmed || sending) return
      const { text: wireText, mentions } = serializeMentions(
        trimmed,
        selectedMentionsRef.current,
        participants,
      )
      if (wireText === editingPreview.originalBody.trim()) {
        cancelEditMode()
        return
      }
      setSending(true)
      try {
        await onSaveEdit(
          editingPreview.messageId,
          wireText,
          mentions.length > 0 ? mentions : undefined,
        )
        const restore = editRestoreDraftRef.current
        editRestoreDraftRef.current = undefined
        lastEditIdRef.current = null
        setText(restore ?? '')
        setSelectedMentions([])
        setMentionTrigger(null)
        onCancelEdit?.()
      } catch (error) {
        console.warn('[wui] edit failed', error)
      } finally {
        setSending(false)
        if (chatRef.current === chatId) inputRef.current?.focus()
      }
      return
    }
    if (pendingRef.current.length > 0) {
      void sendPending()
      return
    }
    const value = text.trim()
    if (!value) return
    const sentChatId = chatId
    const quotedId = activeReply?.messageId
    const { text: wireText, mentions } = serializeMentions(
      value,
      selectedMentionsRef.current,
      participants,
    )

    // No lock: like native, the next message can go while this one is
    // still on its way (failed sends land as a retryable bubble in the chat).
    setText('')
    setSelectedMentions([])
    setMentionTrigger(null)
    setEmojiTrigger(null)
    drafts.delete(sentChatId)
    if (quotedId && activeReplyIdRef.current === quotedId) cancelReply?.()
    try {
      await onSend(wireText, {
        ...(quotedId ? { quotedId } : {}),
        ...(mentions.length > 0 ? { mentions } : {}),
      })
    } catch (error) {
      console.warn('[wui] send failed', error)
    } finally {
      if (chatRef.current === sentChatId) inputRef.current?.focus()
    }
  }

  function pickFiles(input: FileList | File[] | undefined | null, asDocument = false) {
    if (!input) return
    const list = Array.from(input).filter((file) => file && file.size >= 0)
    if (list.length === 0) return
    const existing = pendingRef.current
    const room = MAX_PENDING_FILES - existing.length
    if (room <= 0) {
      toast.info(`You can attach up to ${MAX_PENDING_FILES} files at once`)
      return
    }
    const accepted = list.slice(0, room)
    if (list.length > room) {
      toast.info(`Added the first ${room} files (limit ${MAX_PENDING_FILES})`)
    }
    // If the user already typed a message before attaching the first file,
    // carry it as the first file's caption.
    const carriedCaption = existing.length === 0 ? textRef.current : ''
    const added: PendingFile[] = accepted.map((file, index) => {
      const { kind, asDocument: docFlag } = classifyFile(file, asDocument)
      return {
        id: `pf-${++pendingFileSeq}`,
        file,
        url: URL.createObjectURL(file),
        kind,
        asDocument: docFlag,
        caption: index === 0 ? carriedCaption : '',
      }
    })
    // Save current active item's caption before appending.
    const updatedExisting =
      existing.length > 0
        ? existing.map((item, idx) =>
            idx === activePendingIndexRef.current ? { ...item, caption: textRef.current } : item,
          )
        : existing
    const next = [...updatedExisting, ...added]
    const nextIndex = updatedExisting.length
    pendingRef.current = next
    setPendingFiles(next)
    setActivePendingIndex(nextIndex)
    setText(added[0].caption)
    setAttachOpen(false)
    if (added.some((item) => item.kind === 'image' || item.kind === 'video')) {
      setMediaEditorOpen(true)
    } else {
      requestAnimationFrame(() => inputRef.current?.focus())
    }
  }

  function togglePendingViewOnce(index: number) {
    const current = pendingRef.current
    const target = current[index]
    if (!target || target.asDocument || (target.kind !== 'image' && target.kind !== 'video')) {
      return
    }
    const next = current.map((item, idx) =>
      idx === index ? { ...item, viewOnce: !item.viewOnce } : item,
    )
    pendingRef.current = next
    setPendingFiles(next)
  }

  function updatePendingCaption(index: number, caption: string) {
    const current = pendingRef.current
    if (index < 0 || index >= current.length) return
    const next = current.map((item, idx) => (idx === index ? { ...item, caption } : item))
    pendingRef.current = next
    setPendingFiles(next)
    if (index === activePendingIndexRef.current) setText(caption)
  }

  function updatePendingFile(index: number, nextFile: File) {
    const current = pendingRef.current
    const target = current[index]
    if (!target) return
    URL.revokeObjectURL(target.url)
    const nextUrl = URL.createObjectURL(nextFile)
    const next = current.map((item, idx) =>
      idx === index ? { ...item, file: nextFile, url: nextUrl } : item,
    )
    pendingRef.current = next
    setPendingFiles(next)
  }

  function selectPending(index: number) {
    const current = pendingRef.current
    if (index < 0 || index >= current.length || index === activePendingIndexRef.current) return
    const saved = current.map((item, idx) =>
      idx === activePendingIndexRef.current ? { ...item, caption: textRef.current } : item,
    )
    pendingRef.current = saved
    setPendingFiles(saved)
    setActivePendingIndex(index)
    setText(saved[index].caption)
    requestAnimationFrame(() => inputRef.current?.focus())
  }

  function removePending(index: number) {
    const current = pendingRef.current
    if (index < 0 || index >= current.length) return
    const saved = current.map((item, idx) =>
      idx === activePendingIndexRef.current ? { ...item, caption: textRef.current } : item,
    )
    const [removed] = saved.splice(index, 1)
    if (removed) URL.revokeObjectURL(removed.url)
    pendingRef.current = saved
    setPendingFiles(saved)
    if (saved.length === 0) {
      setActivePendingIndex(0)
      setMediaEditorOpen(false)
      setText('')
      return
    }
    const nextIndex = Math.min(activePendingIndexRef.current, saved.length - 1)
    setActivePendingIndex(nextIndex)
    setText(saved[nextIndex].caption)
  }

  function clearPending() {
    revokePendingFiles(pendingRef.current)
    pendingRef.current = []
    setPendingFiles([])
    setActivePendingIndex(0)
    setMediaEditorOpen(false)
    setText('')
  }

  // Pasting images/files (clipboard screenshot, copied files) goes through the
  // multi-attachment tray: it previews first and sends when confirmed.
  function pickPastedFiles(data: DataTransfer | null): boolean {
    if (!data || editingPreview) return false
    const fromItems = Array.from(data.items ?? [])
      .filter((item) => item.kind === 'file')
      .map((item) => item.getAsFile())
      .filter((file): file is File => !!file)
    const fromFiles = Array.from(data.files ?? [])
    const picked = fromItems.length > 0 ? fromItems : fromFiles
    if (picked.length === 0) return false
    pickFiles(picked, false)
    return true
  }

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    if (pickPastedFiles(event.clipboardData)) event.preventDefault()
  }

  // Ctrl+V with the focus on the chat (not in the composer, or in the search
  // field) still attaches copied images/files; other inputs keep their own paste.
  const pickPastedFilesRef = useRef(pickPastedFiles)
  pickPastedFilesRef.current = pickPastedFiles

  useEffect(() => {
    const onPaste = (event: globalThis.ClipboardEvent) => {
      const target = event.target as HTMLElement | null
      if (target?.closest('input, textarea, [contenteditable="true"]')) return
      if (pickPastedFilesRef.current(event.clipboardData)) event.preventDefault()
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [])

  // Typing any printable character while a chat is open focuses the composer
  // automatically (capture phase so App root key stopping cannot swallow it),
  // unless focus is already in another input or a modal/menu is open.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.isComposing ||
        event.key.length !== 1
      ) {
        return
      }
      const el = inputRef.current
      if (!el || document.activeElement === el) return
      const target = event.target as HTMLElement | null
      const activeEl = document.activeElement as HTMLElement | null
      if (
        target?.closest('input, textarea, select, [contenteditable="true"]') ||
        activeEl?.closest('input, textarea, select, [contenteditable="true"]')
      ) {
        return
      }
      // Don't steal typing from open dialogs, menus, or media/sticker overlays.
      const blocking = document.querySelectorAll('[role="dialog"], [role="menu"]')
      for (const node of blocking) {
        if (node.closest('[inert],[aria-hidden="true"],[hidden]')) continue
        const style = getComputedStyle(node as HTMLElement)
        if (style.display !== 'none' && style.visibility !== 'hidden') return
      }
      el.focus()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])

  async function sendPending() {
    const currentList = pendingRef.current
    if (currentList.length === 0 || sending) return
    const sentChatId = chatId
    // Sync the currently edited caption into its item before sending.
    const batch = currentList.map((item, idx) =>
      idx === activePendingIndexRef.current ? { ...item, caption: textRef.current } : item,
    )
    const mentionsSnapshot = selectedMentionsRef.current
    setSending(true)
    const reply = replyOptions()
    // Clear tray immediately and revoke URLs after the batch finishes; failed
    // files become retryable bubbles in the conversation so nothing is lost.
    pendingRef.current = []
    setPendingFiles([])
    setActivePendingIndex(0)
    setMediaEditorOpen(false)
    setText('')
    setSelectedMentions([])
    setMentionTrigger(null)
    try {
      for (let i = 0; i < batch.length; i += 1) {
        if (chatRef.current !== sentChatId) {
          toast.info(`Cancelled ${batch.length - i} remaining attachment(s) after switching chats`)
          break
        }
        const item = batch[i]
        const rawCaption = item.caption.trim()
        const serialized = rawCaption
          ? serializeMentions(rawCaption, mentionsSnapshot, participants)
          : { text: '', mentions: [] }
        try {
          await onSendFile(item.file, serialized.text || undefined, {
            quotedId: i === 0 ? reply.quotedId : undefined,
            asDocument: item.asDocument,
            ...(item.viewOnce ? { viewOnce: true } : {}),
            ...(serialized.mentions.length > 0 ? { mentions: serialized.mentions } : {}),
          })
          if (i === 0) reply.done()
        } catch (error) {
          console.warn('[wui] file send failed', error)
        }
      }
    } finally {
      revokePendingFiles(batch)
      setSending(false)
      if (chatRef.current === sentChatId) inputRef.current?.focus()
    }
  }

  function rememberEmoji(emoji: string) {
    setRecentEmojis((current) => {
      if (current[0] === emoji) return current
      const next = [emoji, ...current.filter((item) => item !== emoji)].slice(
        0,
        RECENT_EMOJIS_LIMIT,
      )
      writeRecentEmojis(next)
      return next
    })
  }

  function insertEmoji(emoji: string) {
    rememberEmoji(emoji)
    const element = inputRef.current
    if (!element) {
      setText((value) => value + emoji)
      return
    }
    const currentValue = element.value
    const start = element.selectionStart ?? currentValue.length
    const end = element.selectionEnd ?? currentValue.length
    const next = currentValue.slice(0, start) + emoji + currentValue.slice(end)
    setText(next)
    requestAnimationFrame(() => {
      element.focus()
      const caret = start + emoji.length
      element.setSelectionRange(caret, caret)
    })
  }

  function clearRecordedPreview() {
    if (recordedPreviewRef.current) {
      URL.revokeObjectURL(recordedPreviewRef.current.url)
      recordedPreviewRef.current = null
    }
    setRecordedPreview(null)
  }

  function stopRecording(discard: boolean, toPreview = false) {
    // Invalidate any in-flight getUserMedia so it aborts on completion.
    recordingSessionRef.current += 1
    recordingStartingRef.current = false
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current)
      timerRef.current = null
    }
    discardRef.current = discard
    previewModeRef.current = toPreview && !discard
    const recorder = recorderRef.current
    recorderRef.current = null
    // The decision belongs to this recorder: a later stopRecording(true)
    // (chat switch right after Send) must not discard a note already sent.
    if (recorder) recorderDiscard.set(recorder, discard)
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop()
      } catch {
        /* ignore */
      }
    }
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    setRecording(false)
    setRecordPaused(false)
    if (discard) {
      setRecordSeconds(0)
      clearRecordedPreview()
    }
  }

  function togglePauseRecording() {
    const recorder = recorderRef.current
    if (!recorder) return
    try {
      if (recorder.state === 'recording') {
        recorder.pause()
        setRecordPaused(true)
        if (timerRef.current !== null) {
          window.clearInterval(timerRef.current)
          timerRef.current = null
        }
      } else if (recorder.state === 'paused') {
        recorder.resume()
        setRecordPaused(false)
        if (timerRef.current === null) {
          timerRef.current = window.setInterval(() => {
            setRecordSeconds((value) => value + 1)
          }, 1000)
        }
      }
    } catch {
      /* ignore */
    }
  }

  function sendAudioBlob(blob: Blob) {
    const reply = replyOptions()
    const viewOnce = recordViewOnceRef.current
    setRecordViewOnce(false)
    void webmToOgg(blob)
      .then((oggBlob) =>
        onSendAudio(oggBlob, {
          quotedId: reply.quotedId,
          ...(viewOnce ? { viewOnce: true } : {}),
        }),
      )
      .then(reply.done, (error) => {
        console.warn('[wui] audio send failed', error)
      })
  }

  async function startRecording() {
    if (recording || recordingStartingRef.current || recorderRef.current) return
    const startChatId = chatId
    const session = ++recordingSessionRef.current
    recordingStartingRef.current = true
    let stream: MediaStream | null = null
    let recorder: MediaRecorder | null = null
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      // Aborted while awaiting permission (chat switched, stopped or a
      // newer recording started): drop the stream without touching state.
      if (session !== recordingSessionRef.current || chatRef.current !== startChatId) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      // Assign before constructing the recorder so every later error path
      // (and stopRecording) can reach and stop these tracks.
      streamRef.current = stream
      const mimeType = [
        'audio/ogg;codecs=opus',
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/ogg',
        'audio/mp4',
      ].find((type) => MediaRecorder.isTypeSupported(type))
      recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
      recorderRef.current = recorder
      chunksRef.current = []
      discardRef.current = false
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data)
      }
      recorder.onerror = (event) => {
        // `MediaRecorderErrorEvent` is not in the TS DOM lib; the error event
        // carries the failure in an extra `error` property.
        const recorderError =
          event && typeof event === 'object' && 'error' in event
            ? (event as { error?: unknown }).error
            : undefined
        console.warn('[wui] recording failed', recorderError ?? event)
        stopRecording(true)
        toast.error(recordingErrorMessage(recorderError ?? event))
      }
      recorder.onstop = () => {
        stream?.getTracks().forEach((track) => track.stop())
        if (streamRef.current === stream) streamRef.current = null
        if (recorderRef.current === recorder) recorderRef.current = null
        if (recorder ? (recorderDiscard.get(recorder) ?? discardRef.current) : discardRef.current) return
        const blob = new Blob(chunksRef.current, {
          type: recorder?.mimeType || 'audio/webm',
        })
        if (blob.size === 0) return
        if (previewModeRef.current) {
          previewModeRef.current = false
          const url = URL.createObjectURL(blob)
          setRecordedPreview({ blob, url, seconds: recordSecondsRef.current })
          return
        }
        sendAudioBlob(blob)
      }
      recorder.start()
      clearRecordedPreview()
      setRecording(true)
      setRecordPaused(false)
      setRecordSeconds(0)
      setRecordViewOnce(false)
      timerRef.current = window.setInterval(() => {
        setRecordSeconds((value) => value + 1)
      }, 1000)
    } catch (error) {
      console.warn('[wui] recording failed', error)
      // Stop tracks on every error path (permission, construction, start).
      stream?.getTracks().forEach((track) => track.stop())
      if (stream && streamRef.current === stream) streamRef.current = null
      if (recorder && recorderRef.current === recorder) recorderRef.current = null
      if (session === recordingSessionRef.current && timerRef.current !== null) {
        window.clearInterval(timerRef.current)
        timerRef.current = null
      }
      if (session === recordingSessionRef.current && chatRef.current === startChatId) {
        toast.error(recordingErrorMessage(error))
      }
    } finally {
      // Only the owning session may clear the starting flag; a newer
      // session started after a chat switch owns it now.
      if (session === recordingSessionRef.current) recordingStartingRef.current = false
    }
  }

  // Escape closes the topmost surface first: creator, sticker menu, mention
  // picker, emoji/attach panel, or edit mode.
  useEffect(() => {
    const onKeyDown = (event: WindowEventMap['keydown']) => {
      if (event.key !== 'Escape') return
      if (creatorOpen) {
        setCreatorOpen(false)
        return
      }
      if (stickerMenu) {
        setStickerMenu(null)
        return
      }
      if (emojiAutocompleteOpen && emojiTrigger) {
        dismissedEmojiStartRef.current = emojiTrigger.start
        setEmojiTrigger(null)
        return
      }
      if (mentionOpen && mentionTrigger) {
        dismissedMentionStartRef.current = mentionTrigger.start
        setMentionTrigger(null)
        return
      }
      if (emojiOpen || attachOpen) {
        setEmojiOpen(false)
        setAttachOpen(false)
        return
      }
      if (editingPreview) {
        event.preventDefault()
        cancelEditMode()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [creatorOpen, stickerMenu, mentionOpen, mentionTrigger, emojiOpen, attachOpen, editingPreview])

  if (recording) {
    return (
      <div className="shrink-0 bg-canvas">
        <div className="flex min-h-[62px] items-center gap-3 px-3">
          <button
            type="button"
            aria-label="Discard recording"
            title="Discard recording"
            onClick={() => stopRecording(true)}
            className="grid size-10 shrink-0 place-items-center rounded-full text-ink-2 transition-colors hover:bg-fill hover:text-red-500"
          >
            <TrashIcon size={20} />
          </button>
          <span
            className={cn(
              'size-2.5 shrink-0 rounded-full',
              recordPaused ? 'bg-amber-400' : 'animate-pulse bg-red-500',
            )}
          />
          <span className="text-[13px] font-medium tabular-nums text-ink">
            {formatSeconds(recordSeconds)}
          </span>
          <span className="text-[12px] text-ink-2">
            {recordPaused
              ? 'Paused'
              : recordViewOnce
                ? 'Recording view once audio…'
                : 'Recording audio…'}
          </span>
          <div className="ml-auto flex items-center gap-1.5">
            <button
              type="button"
              aria-label={recordPaused ? 'Resume recording' : 'Pause recording'}
              title={recordPaused ? 'Resume' : 'Pause'}
              onClick={togglePauseRecording}
              className="grid size-9 shrink-0 place-items-center rounded-full text-ink-2 transition-colors hover:bg-fill hover:text-ink"
            >
              {recordPaused ? <MicIcon size={18} /> : <PauseIcon size={18} />}
            </button>
            <button
              type="button"
              aria-label="Preview before sending"
              title="Stop and listen before sending"
              onClick={() => stopRecording(false, true)}
              className="grid size-9 shrink-0 place-items-center rounded-full text-ink-2 transition-colors hover:bg-fill hover:text-ink"
            >
              <PlayIcon size={17} />
            </button>
            <button
              type="button"
              aria-label={recordViewOnce ? 'Disable view once audio' : 'Send audio as view once'}
              aria-pressed={recordViewOnce}
              title={recordViewOnce ? 'View once enabled' : 'Send as view once'}
              onClick={() => setRecordViewOnce((v) => !v)}
              className={cn(
                'grid size-9 shrink-0 place-items-center rounded-full transition-colors',
                recordViewOnce
                  ? 'bg-accent text-white shadow-sm'
                  : 'text-ink-2 hover:bg-fill hover:text-ink',
              )}
            >
              <ViewOnceIcon size={18} />
            </button>
            <RoundSendButton label="Send audio" onClick={() => stopRecording(false)}>
              <SendIcon size={18} />
            </RoundSendButton>
          </div>
        </div>
      </div>
    )
  }

  if (recordedPreview) {
    return (
      <div className="shrink-0 bg-canvas">
        <div className="flex min-h-[62px] items-center gap-2.5 px-3">
          <button
            type="button"
            aria-label="Discard recording"
            title="Discard recording"
            onClick={() => {
              clearRecordedPreview()
              setRecordSeconds(0)
              setRecordViewOnce(false)
            }}
            className="grid size-10 shrink-0 place-items-center rounded-full text-ink-2 transition-colors hover:bg-fill hover:text-red-500"
          >
            <TrashIcon size={20} />
          </button>
          <audio
            src={recordedPreview.url}
            controls
            className="h-9 min-w-0 flex-1"
          />
          <button
            type="button"
            aria-label={recordViewOnce ? 'Disable view once audio' : 'Send audio as view once'}
            aria-pressed={recordViewOnce}
            title={recordViewOnce ? 'View once enabled' : 'Send as view once'}
            onClick={() => setRecordViewOnce((v) => !v)}
            className={cn(
              'grid size-9 shrink-0 place-items-center rounded-full transition-colors',
              recordViewOnce
                ? 'bg-accent text-white shadow-sm'
                : 'text-ink-2 hover:bg-fill hover:text-ink',
            )}
          >
            <ViewOnceIcon size={18} />
          </button>
          <RoundSendButton
            label="Send audio"
            onClick={() => {
              const { blob } = recordedPreview
              clearRecordedPreview()
              setRecordSeconds(0)
              sendAudioBlob(blob)
            }}
          >
            <SendIcon size={18} />
          </RoundSendButton>
        </div>
      </div>
    )
  }

  return (
    <div className="relative z-30 shrink-0 bg-canvas">
      {emojiOpen ? (
        <>
          <button
            type="button"
            aria-label="Close emojis"
            className="fixed inset-0 z-0 cursor-default"
            onClick={() => setEmojiOpen(false)}
          />
          <div className="absolute bottom-full left-3 z-10 mb-2 h-[430px] max-h-[calc(100dvh-140px)] w-[460px] max-w-[calc(100%-1.5rem)]">
            <GlassCard {...GLASS_CARD_PROPS} className="h-full w-full overflow-hidden rounded-[24px]">
              <div className="relative z-10 flex h-full min-h-0 flex-col">
          <div className="shrink-0 px-3 pt-2.5 pb-2">
            <div className="flex items-center gap-2">
              {panelTab === 'emoji' ? (
                <label className="flex min-w-0 flex-1 items-center gap-1.5 rounded-full bg-fill px-3 py-2 text-ink-3">
                  <SearchIcon size={14} />
                  <input
                    type="text"
                    value={emojiQuery}
                    onChange={(event) => setEmojiQuery(event.target.value)}
                    placeholder={t('Search emoji')}
                    aria-label="Search emoji"
                    className="min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-ink-3"
                  />
                  {emojiQuery ? (
                    <button
                      type="button"
                      aria-label="Clear search"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => setEmojiQuery('')}
                      className="grid size-5 shrink-0 place-items-center rounded-full text-ink-3 transition-colors hover:bg-line-strong hover:text-ink"
                    >
                      <CloseIcon size={11} />
                    </button>
                  ) : null}
                </label>
              ) : (
                <span className="min-w-0 flex-1 text-[13px] font-semibold text-ink-2">
                  {panelTab === 'gifs' ? 'GIFs' : 'Stickers'}
                </span>
              )}
              <button
                type="button"
                aria-label="Close picker"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => setEmojiOpen(false)}
                className="grid size-8 shrink-0 place-items-center rounded-full text-ink-2 transition-colors hover:bg-fill hover:text-ink"
              >
                <CloseIcon size={13} />
              </button>
            </div>
          </div>
          {panelTab === 'gifs' ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
              <span className="rounded-xl bg-accent/15 px-3 py-1 text-[13px] font-bold tracking-wider text-accent">
                GIF
              </span>
              <p className="text-[13px] text-ink-2">
                Send an animated GIF from your device (no external GIF servers contacted).
              </p>
              <button
                type="button"
                onClick={() => {
                  setEmojiOpen(false)
                  setAccept('image/gif')
                  attachAsDocumentRef.current = false
                  window.setTimeout(() => fileRef.current?.click(), 30)
                }}
                className="rounded-full bg-accent px-4 py-2 text-[13px] font-semibold text-white transition-all hover:brightness-110"
              >
                Choose GIF file
              </button>
            </div>
          ) : panelTab === 'emoji' ? (
            <div className="flex min-h-0 flex-1 flex-col px-3 pb-3">
              <div className="-mx-1 flex shrink-0 gap-1 overflow-x-auto px-1 pb-1.5">
                {emojiCategories.map((category) => {
                  const active = !emojiTerm && emojiCategory === category.id
                  return (
                    <button
                      key={category.id}
                      type="button"
                      aria-pressed={active}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => {
                        setEmojiCategory(category.id)
                        setEmojiQuery('')
                      }}
                      className={cn(
                        'shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap transition-colors',
                        active
                          ? 'bg-accent-soft text-accent'
                          : 'text-ink-2 hover:bg-fill hover:text-ink',
                      )}
                    >
                      {category.label}
                    </button>
                  )
                })}
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto">
                {visibleEmojis.length > 0 ? (
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(40px,1fr))] gap-1">
                    {visibleEmojis.map((emoji) => {
                      const sprite = emojiSprites[emoji]
                      return (
                        <button
                          key={emoji}
                          type="button"
                          aria-label={emoji}
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => insertEmoji(emoji)}
                          className="grid size-10 place-items-center rounded-lg transition-colors hover:bg-fill"
                        >
                          {sprite ? (
                            <img
                              src={TRANSPARENT_GIF}
                              alt={emoji}
                              draggable={false}
                              className={sprite.classes}
                              style={sprite.style}
                            />
                          ) : (
                            <span className="text-[26px] leading-none">{emoji}</span>
                          )}
                        </button>
                      )
                    })}
                  </div>
                ) : (
                  <p className="py-10 text-center text-[12.5px] text-ink-2">
                    {emojiCategory === 'RECENT' && !emojiTerm
                      ? 'Emojis you use will appear here.'
                      : 'No emojis found'}
                  </p>
                )}
              </div>
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col px-3 pb-3">
              <div className="-mx-1 flex shrink-0 gap-1 overflow-x-auto px-1 pb-1.5">
                {(['recent', 'favorites'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    aria-pressed={stickerTab === tab}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => setStickerTab(tab)}
                    className={cn(
                      'shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap transition-colors',
                      stickerTab === tab
                        ? 'bg-accent-soft text-accent'
                        : 'text-ink-2 hover:bg-fill hover:text-ink',
                    )}
                  >
                    {tab === 'recent' ? 'Recent' : 'Favorites'}
                  </button>
                ))}
              </div>
              <div data-sticker-scroll className="min-h-0 flex-1 overflow-y-auto pr-0.5">
                <div className="grid grid-cols-5 content-start gap-2">
                  <CreateStickerTile onClick={() => setCreatorOpen(true)} />
                  {activeSource.status === 'ready'
                    ? activeSource.items.map((item) => (
                        <StickerTile
                          key={item.id}
                          item={item}
                          hasAudio={Boolean(item.hasAudio || stickerAudioHashes.has(item.id))}
                          disabled={sendingStickerUrl !== null}
                          onSend={(picked) => void sendStickerItem(picked)}
                          onMenu={openStickerMenu}
                        />
                      ))
                    : null}
                </div>
                {activeSource.status === 'loading' ? (
                  <p className="py-8 text-center text-[12px] text-ink-2">Loading stickers…</p>
                ) : activeSource.status === 'error' ? (
                  <div className="flex flex-col items-center gap-2 py-8">
                    <p className="text-center text-[12px] text-ink-2">Could not load stickers</p>
                    <button
                      type="button"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => retryStickers(stickerTab)}
                      className="rounded-full px-3 py-1 text-[11px] font-semibold text-accent transition-colors hover:bg-fill"
                    >
                      Retry
                    </button>
                  </div>
                ) : activeSource.items.length === 0 ? (
                  <p className="py-8 text-center text-[12px] text-ink-2">
                    {stickerTab === 'recent'
                      ? 'Stickers you send will appear here'
                      : 'Favorite a sticker from a message to add it here'}
                  </p>
                ) : null}
              </div>
            </div>
          )}
          <div className="shrink-0 border-t border-line/60 px-3 py-2">
            <div className="flex items-center justify-center">
              <GlassTabs
                size="sm"
                aria-label="Picker mode"
                value={panelTab}
                onValueChange={(value) => setPanelTab(value as 'emoji' | 'stickers' | 'gifs')}
                options={[
                  { value: 'emoji', label: 'Emoji', icon: <SmileIcon size={15} /> },
                  { value: 'stickers', label: 'Stickers', icon: <StickerTabIcon size={15} /> },
                  { value: 'gifs', label: 'GIFs' },
                ]}
              />
            </div>
          </div>
              </div>
            </GlassCard>
          </div>
        </>
      ) : null}

      {stickerMenu ? (
        <StickerContextMenu
          x={stickerMenu.x}
          y={stickerMenu.y}
          items={stickerMenu.items}
          onClose={() => setStickerMenu(null)}
        />
      ) : null}
      {creatorOpen ? (
        <StickerCreator
          onSend={sendCreatedSticker}
          onClose={() => setCreatorOpen(false)}
        />
      ) : null}

      {attachOpen ? (
        <>
          <button
            type="button"
            aria-label="Close attachments"
            className="fixed inset-0 z-0 cursor-default"
            onClick={() => setAttachOpen(false)}
          />
          <div className="absolute bottom-full left-3 z-10 mb-2 w-60 max-w-[calc(100%-1.5rem)]">
            <GlassCard {...GLASS_CARD_PROPS} className="w-full overflow-hidden rounded-3xl">
              <div className="p-1.5">
                {ATTACH_OPTIONS.map((option) => {
                  const OptionIcon = option.icon
                  return (
                    <button
                      key={option.id}
                      type="button"
                      onClick={() => {
                        setAccept(option.accept)
                        attachAsDocumentRef.current = option.id === 'docs'
                        setAttachOpen(false)
                        window.setTimeout(() => fileRef.current?.click(), 30)
                      }}
                      className="flex w-full items-center gap-3 rounded-2xl px-2.5 py-2 text-left transition-colors hover:bg-fill"
                    >
                      <span
                        style={{ backgroundColor: option.color }}
                        className="grid size-12 shrink-0 place-items-center rounded-full text-white"
                      >
                        <OptionIcon size={22} />
                      </span>
                      <span className="block truncate text-[13.5px] font-medium text-ink">
                        {option.label}
                      </span>
                    </button>
                  )
                })}
                {onSendPoll ? (
                  <button
                    type="button"
                    onClick={() => {
                      setAttachOpen(false)
                      setPollQuestion('')
                      setPollOptions(['', ''])
                      setPollMultiple(false)
                      setPollOpen(true)
                    }}
                    className="flex w-full items-center gap-3 rounded-2xl px-2.5 py-2 text-left transition-colors hover:bg-fill"
                  >
                    <span
                      style={{ backgroundColor: '#eab308' }}
                      className="grid size-12 shrink-0 place-items-center rounded-full text-white"
                    >
                      <CheckIcon size={20} />
                    </span>
                    <span className="text-[14px] font-medium text-ink">Poll</span>
                  </button>
                ) : null}
              </div>
            </GlassCard>
          </div>
        </>
      ) : null}

      {pollOpen && onSendPoll
        ? createPortal(
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Create poll"
              onMouseDown={() => !pollBusy && setPollOpen(false)}
              className="fixed inset-0 z-[2147483200] grid place-items-center bg-black/55 p-4 backdrop-blur-sm"
            >
              <div onMouseDown={(e) => e.stopPropagation()} className="w-full max-w-md">
                <GlassCard {...GLASS_CARD_PROPS} className="w-full overflow-hidden rounded-[24px]">
                  <div className="relative z-10 p-5 text-ink">
                <div className="flex items-center justify-between">
                  <h3 className="text-[16px] font-semibold">Create poll</h3>
                  <button
                    type="button"
                    aria-label="Close poll dialog"
                    onClick={() => !pollBusy && setPollOpen(false)}
                    className="grid size-8 place-items-center rounded-full text-ink-2 hover:bg-fill hover:text-ink"
                  >
                    <CloseIcon size={15} />
                  </button>
                </div>
                <div className="mt-3">
                  <span className="mb-1 block text-[12px] font-medium text-ink-2">Question</span>
                  <GlassInput
                    size="sm"
                    aria-label="Poll question"
                    value={pollQuestion}
                    onValueChange={setPollQuestion}
                    placeholder="Ask a question…"
                    clearable={false}
                    className="wui-input-focus w-full"
                  />
                </div>
                <div className="mt-3">
                  <span className="block text-[12px] font-medium text-ink-2">Options</span>
                  <div className="mt-1.5 flex max-h-52 flex-col gap-1.5 overflow-y-auto">
                    {pollOptions.map((opt, idx) => (
                      <div key={idx} className="flex items-center gap-1.5">
                        <div className="min-w-0 flex-1">
                          <GlassInput
                            size="sm"
                            aria-label={`Option ${idx + 1}`}
                            value={opt}
                            onValueChange={(value) =>
                              setPollOptions((prev) =>
                                prev.map((v, i) => (i === idx ? value : v)),
                              )
                            }
                            placeholder={`Option ${idx + 1}`}
                            clearable={false}
                            className="wui-input-focus w-full"
                          />
                        </div>
                        {pollOptions.length > 2 ? (
                          <button
                            type="button"
                            aria-label={`Remove option ${idx + 1}`}
                            onClick={() =>
                              setPollOptions((prev) => prev.filter((_, i) => i !== idx))
                            }
                            className="grid size-8 shrink-0 place-items-center rounded-full text-ink-3 hover:bg-fill hover:text-ink"
                          >
                            <CloseIcon size={13} />
                          </button>
                        ) : null}
                      </div>
                    ))}
                  </div>
                  {pollOptions.length < 12 ? (
                    <button
                      type="button"
                      onClick={() => setPollOptions((prev) => [...prev, ''])}
                      className="mt-2 text-[12.5px] font-medium text-accent hover:underline"
                    >
                      + Add option
                    </button>
                  ) : null}
                </div>
                <label className="mt-3 flex cursor-pointer items-center gap-2 text-[13px] text-ink-2">
                  <input
                    type="checkbox"
                    checked={pollMultiple}
                    onChange={(e) => setPollMultiple(e.target.checked)}
                    className="accent-[var(--wui-accent)]"
                  />
                  <span>Allow multiple answers</span>
                </label>
                <div className="mt-5 flex justify-end gap-2">
                  <GlassButton
                    size="sm"
                    pull={false}
                    disabled={pollBusy}
                    onClick={() => setPollOpen(false)}
                  >
                    Cancel
                  </GlassButton>
                  <GlassButton
                    size="sm"
                    material="tinted"
                    disabled={
                      pollBusy ||
                      !pollQuestion.trim() ||
                      pollOptions.filter((o) => o.trim()).length < 2
                    }
                    onClick={async () => {
                      const clean = pollOptions.map((o) => o.trim()).filter(Boolean)
                      if (!pollQuestion.trim() || clean.length < 2) return
                      setPollBusy(true)
                      try {
                        await onSendPoll(pollQuestion.trim(), clean, pollMultiple ? 0 : 1)
                        setPollOpen(false)
                      } catch {
                        /* toast shown by App */
                      } finally {
                        setPollBusy(false)
                      }
                    }}
                    className="bg-solid text-white"
                  >
                    {pollBusy ? 'Sending…' : 'Send poll'}
                  </GlassButton>
                </div>
                  </div>
                </GlassCard>
              </div>
            </div>,
            document.body,
          )
        : null}

      {emojiAutocompleteOpen && !mentionOpen ? (
        <div
          role="listbox"
          aria-label="Emoji suggestions"
          className="absolute bottom-full left-3 z-20 mb-2 w-72 max-w-[calc(100%-1.5rem)]"
        >
          <GlassCard {...GLASS_POPOVER_PROPS} className="w-full overflow-hidden rounded-2xl">
            <div className="max-h-64 overflow-y-auto p-1.5">
              <EmojiSpriteProvider texts={emojiShortcodeCandidates.map((item) => item.emoji)}>
                {emojiShortcodeCandidates.map((item, index) => {
                  const active = index === emojiAutoIndex
                  return (
                    <button
                      key={`${item.shortcode}-${item.emoji}`}
                      type="button"
                      role="option"
                      aria-selected={active}
                      onMouseDown={(event) => {
                        event.preventDefault()
                        insertEmojiShortcode(item)
                      }}
                      onMouseEnter={() => setEmojiAutoIndex(index)}
                      className={cn(
                        'flex w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left transition-colors',
                        active ? 'bg-fill text-ink' : 'text-ink-2 hover:bg-fill/70 hover:text-ink',
                      )}
                    >
                      <span className="text-[19px] leading-none">
                        <EmojiText text={item.emoji} />
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
                        :{item.shortcode}:
                      </span>
                    </button>
                  )
                })}
              </EmojiSpriteProvider>
            </div>
          </GlassCard>
        </div>
      ) : null}

      {mentionOpen ? (
        <div
          role="listbox"
          aria-label="Mention participant"
          className="absolute bottom-full left-3 z-20 mb-2 w-80 max-w-[calc(100%-1.5rem)]"
        >
          <GlassCard {...GLASS_POPOVER_PROPS} className="w-full overflow-hidden rounded-2xl">
            <div className="max-h-64 overflow-y-auto p-1.5">
              {mentionCandidates.map((participant, index) => {
                const active = index === mentionIndex
                return (
                  <button
                    key={participant.id}
                    type="button"
                    role="option"
                    aria-selected={active}
                    onMouseDown={(event) => event.preventDefault()}
                    onMouseEnter={() => setMentionIndex(index)}
                    onClick={() => insertMention(participant)}
                    className={cn(
                      'flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors',
                      active ? 'bg-accent-soft text-accent' : 'text-ink hover:bg-fill',
                    )}
                  >
                    <Avatar
                      name={participant.name}
                      id={participant.id}
                      picture={avatars[participant.id] ?? null}
                      size={30}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-semibold">
                        {participant.name}
                      </span>
                      <span className="block truncate text-[11px] text-ink-2">
                        @{bareWid(participant.id)}
                      </span>
                    </span>
                    {participant.isAdmin ? (
                      <span className="shrink-0 rounded-full bg-accent-soft px-2 py-0.5 text-[10px] font-semibold text-accent">
                        admin
                      </span>
                    ) : null}
                  </button>
                )
              })}
            </div>
          </GlassCard>
        </div>
      ) : null}

      {!editingPreview && pendingFiles.length > 0 && mediaEditorOpen ? (
        <MediaEditor
          items={pendingFiles.map((item, idx) =>
            idx === activePendingIndex ? { ...item, caption: text } : item,
          )}
          activeIndex={activePendingIndex}
          sending={sending}
          maxFiles={MAX_PENDING_FILES}
          onSelectIndex={selectPending}
          onChangeCaption={updatePendingCaption}
          onToggleViewOnce={togglePendingViewOnce}
          onUpdateFile={updatePendingFile}
          onRemove={removePending}
          onAddMore={() => {
            setAccept(ATTACH_ALL)
            attachAsDocumentRef.current = false
            window.setTimeout(() => fileRef.current?.click(), 30)
          }}
          onSend={sendPending}
          onMinimize={() => setMediaEditorOpen(false)}
          onDiscardAll={clearPending}
        />
      ) : null}

      {!editingPreview && pendingFiles.length > 0 ? (() => {
        const safeIndex = Math.min(activePendingIndex, pendingFiles.length - 1)
        const currentPending = pendingFiles[safeIndex]
        const canViewOnce =
          !currentPending.asDocument &&
          (currentPending.kind === 'image' || currentPending.kind === 'video')
        return (
          <div className="mx-3 mt-2 max-w-xl rounded-2xl border border-line bg-canvas p-2.5">
            <div className="flex items-center gap-3">
              {currentPending.kind === 'image' ? (
                <button
                  type="button"
                  title="Open image editor"
                  onClick={() => setMediaEditorOpen(true)}
                  className="relative size-14 shrink-0 overflow-hidden rounded-xl ring-1 ring-line transition-opacity hover:opacity-90"
                >
                  <img
                    src={currentPending.url}
                    alt=""
                    className="size-full object-cover"
                  />
                </button>
              ) : currentPending.kind === 'video' ? (
                <button
                  type="button"
                  title="Open media preview"
                  onClick={() => setMediaEditorOpen(true)}
                  className="relative h-14 w-20 shrink-0 overflow-hidden rounded-xl ring-1 ring-line transition-opacity hover:opacity-90"
                >
                  <video
                    src={currentPending.url}
                    muted
                    playsInline
                    preload="metadata"
                    className="size-full object-cover"
                  />
                </button>
              ) : (
                <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-fill text-ink-2">
                  {currentPending.kind === 'audio' ? (
                    <MicIcon size={20} />
                  ) : (
                    <FileTextIcon size={20} />
                  )}
                </span>
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12.5px] font-semibold text-ink">
                  {currentPending.file.name}
                </span>
                <span className="block text-[11px] text-ink-2">
                  {formatFileSize(currentPending.file.size)}
                  {pendingFiles.length > 1 ? ` · ${safeIndex + 1} of ${pendingFiles.length}` : ''}
                  {currentPending.viewOnce ? ' · View once' : ''}
                  {currentPending.kind === 'image' || currentPending.kind === 'video'
                    ? ' · caption in the field below'
                    : ''}
                </span>
              </span>
              {currentPending.kind === 'image' || currentPending.kind === 'video' ? (
                <button
                  type="button"
                  aria-label="Edit media"
                  title="Edit / Preview"
                  onClick={() => setMediaEditorOpen(true)}
                  className="grid size-8 shrink-0 place-items-center rounded-full text-ink-2 transition-colors hover:bg-fill hover:text-ink"
                >
                  <PencilIcon size={15} />
                </button>
              ) : null}
              {canViewOnce ? (
                <button
                  type="button"
                  aria-label={
                    currentPending.viewOnce ? 'Disable view once' : 'Send as view once'
                  }
                  aria-pressed={!!currentPending.viewOnce}
                  title={currentPending.viewOnce ? 'View once enabled' : 'Send as view once'}
                  onClick={() => togglePendingViewOnce(safeIndex)}
                  className={cn(
                    'grid size-8 shrink-0 place-items-center rounded-full transition-colors',
                    currentPending.viewOnce
                      ? 'bg-accent text-white'
                      : 'text-ink-2 hover:bg-fill hover:text-ink',
                  )}
                >
                  <ViewOnceIcon size={16} />
                </button>
              ) : null}
              <button
                type="button"
                aria-label="Add more files"
                title="Add more files"
                disabled={pendingFiles.length >= MAX_PENDING_FILES || sending}
                onClick={() => {
                  setAccept(ATTACH_ALL)
                  attachAsDocumentRef.current = false
                  window.setTimeout(() => fileRef.current?.click(), 30)
                }}
                className="grid size-8 shrink-0 place-items-center rounded-full text-ink-2 transition-colors hover:bg-fill hover:text-ink disabled:opacity-40"
              >
                <PlusIcon size={16} />
              </button>
              <button
                type="button"
                aria-label="Cancel all attachments"
                title="Remove all"
                onClick={clearPending}
                className="grid size-8 shrink-0 place-items-center rounded-full text-ink-2 transition-colors hover:bg-fill hover:text-ink"
              >
                <CloseIcon size={15} />
              </button>
              <RoundSendButton
                label={
                  pendingFiles.length > 1 ? `Send ${pendingFiles.length} files` : 'Send file'
                }
                title={pendingFiles.length > 1 ? `Send all (${pendingFiles.length})` : 'Send'}
                disabled={sending}
                onClick={() => void sendPending()}
              >
                <SendIcon size={18} />
              </RoundSendButton>
            </div>
            {pendingFiles.length > 1 ? (
              <div className="mt-2 flex items-center gap-1.5 overflow-x-auto pt-1 pb-0.5">
                {pendingFiles.map((item, index) => {
                  const selected = index === safeIndex
                  return (
                    <div key={item.id} className="relative shrink-0">
                      <button
                        type="button"
                        aria-label={`Select attachment ${index + 1}: ${item.file.name}`}
                        onClick={() => selectPending(index)}
                        className={cn(
                          'block size-12 overflow-hidden rounded-xl border transition-all',
                          selected
                            ? 'border-accent ring-2 ring-accent/50'
                            : 'border-line opacity-75 hover:opacity-100',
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
                          <span className="grid size-full place-items-center bg-fill text-ink-2">
                            {item.kind === 'audio' ? (
                              <MicIcon size={16} />
                            ) : (
                              <FileTextIcon size={16} />
                            )}
                          </span>
                        )}
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove ${item.file.name}`}
                        onClick={(event) => {
                          event.stopPropagation()
                          removePending(index)
                        }}
                        className="absolute -top-1 -right-1 grid size-4 place-items-center rounded-full border border-line bg-canvas text-ink-2 shadow-sm hover:text-ink"
                      >
                        <CloseIcon size={9} />
                      </button>
                    </div>
                  )
                })}
              </div>
            ) : null}
          </div>
        )
      })() : null}

      {editingPreview ? (
        <div
          data-edit-banner=""
          className="mx-3 mt-2 flex max-w-md items-center gap-3 rounded-2xl border border-line bg-canvas px-3 py-2"
        >
          <span className="grid size-7 shrink-0 place-items-center rounded-full bg-accent-soft text-accent">
            <PencilIcon size={14} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[11.5px] font-semibold text-accent">
              Editing message
            </span>
            <span className="block truncate text-[12px] leading-snug text-ink-2">
              {editingPreview.originalBody}
            </span>
          </span>
          <button
            type="button"
            aria-label="Cancel edit"
            onClick={cancelEditMode}
            className="grid size-8 shrink-0 place-items-center rounded-full text-ink-2 transition-colors hover:bg-fill hover:text-ink"
          >
            <CloseIcon size={15} />
          </button>
        </div>
      ) : null}

      {activeReply ? (
        <div className="pointer-events-none absolute inset-x-3 bottom-full z-20 mb-2 flex justify-start">
          <div className="pointer-events-auto max-w-[min(420px,100%)]">
            <GlassCard {...GLASS_POPOVER_PROPS} className="rounded-2xl">
              <div className="relative z-10 inline-flex max-w-full items-center gap-2.5 px-3 py-2">
                <span className="min-w-0 border-l-[3px] border-accent pl-2.5">
                  <span className="block truncate text-[11.5px] font-semibold text-accent">
                    {activeReply.author}
                  </span>
                  <span className="block truncate text-[12px] leading-snug text-ink-2">
                    {activeReply.excerpt}
                  </span>
                </span>
                <button
                  type="button"
                  aria-label="Cancel reply"
                  onClick={cancelReply}
                  className="grid size-7 shrink-0 place-items-center rounded-full text-ink-2 transition-colors hover:bg-fill hover:text-ink"
                >
                  <CloseIcon size={14} />
                </button>
              </div>
            </GlassCard>
          </div>
        </div>
      ) : null}

      <div className="flex min-h-[62px] items-end gap-2 px-3 pt-2 pb-2.5">
        <GlassButton
          aria-label="Attach"
          title="Attach"
          aria-expanded={attachOpen}
          disabled={!!editingPreview}
          icon={<PlusIcon size={22} />}
          size="md"
          className="w-10 !px-0"
          onClick={() => {
            setAttachOpen((open) => !open)
            setEmojiOpen(false)
          }}
        />
        <input
          ref={fileRef}
          type="file"
          multiple
          accept={accept || undefined}
          className="hidden"
          onChange={(event) => {
            const files = event.target.files
            pickFiles(files, attachAsDocumentRef.current)
            event.target.value = ''
          }}
        />

        <div
          className={cn(
            'flex min-w-0 flex-1 items-end rounded-[22px] bg-pill py-1 pr-1 pl-1.5 shadow-sm ring-1 ring-pill-ring backdrop-blur-md backdrop-saturate-150 transition-shadow',
            'focus-within:ring-1 focus-within:ring-line-strong',
          )}
        >
          <button
            type="button"
            aria-label="Stickers"
            title="Stickers"
            aria-expanded={emojiOpen}
            onClick={(event) => {
              event.preventDefault()
              event.stopPropagation()
              if (!emojiOpen) {
                setPanelTab(editingPreview ? 'emoji' : 'stickers')
                setStickerTab('recent')
              }
              setEmojiOpen(!emojiOpen)
              setAttachOpen(false)
            }}
            className={cn(
              'relative z-10 grid size-8 shrink-0 place-items-center rounded-full transition-colors',
              emojiOpen ? 'bg-fill text-accent' : 'text-ink-2 hover:bg-fill hover:text-ink',
            )}
          >
            <StickerTabIcon size={22} />
          </button>

          <div className="relative min-w-0 flex-1">
            <div
              ref={mirrorRef}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 overflow-hidden px-1.5 py-1.5 text-[15px] leading-[1.45] break-words whitespace-pre-wrap text-ink"
            >
              <EmojiSpriteProvider texts={[text]}>
                {renderMirrorText(text, selectedMentions)}
              </EmojiSpriteProvider>
              {text.endsWith('\n') ? '\u200b' : null}
            </div>
            <textarea
              ref={inputRef}
              rows={1}
              value={text}
              onChange={(event) => {
                const value = event.target.value
                const caret = event.target.selectionStart ?? value.length
                if (updateEmojiTrigger(value, caret)) return
                setText(value)
                updateMentionTrigger(value, caret)
              }}
              onClick={(event) => {
                const value = event.currentTarget.value
                const caret = event.currentTarget.selectionStart ?? value.length
                updateMentionTrigger(value, caret)
                updateEmojiTrigger(value, caret)
              }}
              onKeyUp={(event) => {
                if (
                  event.key === 'ArrowLeft' ||
                  event.key === 'ArrowRight' ||
                  event.key === 'Home' ||
                  event.key === 'End'
                ) {
                  const value = event.currentTarget.value
                  const caret = event.currentTarget.selectionStart ?? value.length
                  updateMentionTrigger(value, caret)
                  updateEmojiTrigger(value, caret)
                }
              }}
              onScroll={(event) => {
                if (mirrorRef.current) mirrorRef.current.scrollTop = event.currentTarget.scrollTop
              }}
              onKeyDown={(event) => {
                if (emojiAutocompleteOpen && !mentionOpen) {
                  if (event.key === 'ArrowDown') {
                    event.preventDefault()
                    setEmojiAutoIndex((index) => (index + 1) % emojiShortcodeCandidates.length)
                    return
                  }
                  if (event.key === 'ArrowUp') {
                    event.preventDefault()
                    setEmojiAutoIndex(
                      (index) =>
                        (index - 1 + emojiShortcodeCandidates.length) %
                        emojiShortcodeCandidates.length,
                    )
                    return
                  }
                  if ((event.key === 'Enter' || event.key === 'Tab') && !event.nativeEvent.isComposing) {
                    event.preventDefault()
                    const picked = emojiShortcodeCandidates[emojiAutoIndex] ?? emojiShortcodeCandidates[0]
                    if (picked) insertEmojiShortcode(picked)
                    return
                  }
                  if (event.key === 'Escape' && emojiTrigger) {
                    event.preventDefault()
                    dismissedEmojiStartRef.current = emojiTrigger.start
                    setEmojiTrigger(null)
                    return
                  }
                }
                if (mentionOpen) {
                  if (event.key === 'ArrowDown') {
                    event.preventDefault()
                    setMentionIndex((index) => (index + 1) % mentionCandidates.length)
                    return
                  }
                  if (event.key === 'ArrowUp') {
                    event.preventDefault()
                    setMentionIndex(
                      (index) =>
                        (index - 1 + mentionCandidates.length) % mentionCandidates.length,
                    )
                    return
                  }
                  if ((event.key === 'Enter' || event.key === 'Tab') && !event.nativeEvent.isComposing) {
                    event.preventDefault()
                    const picked = mentionCandidates[mentionIndex] ?? mentionCandidates[0]
                    if (picked) insertMention(picked)
                    return
                  }
                  if (event.key === 'Escape' && mentionTrigger) {
                    event.preventDefault()
                    dismissedMentionStartRef.current = mentionTrigger.start
                    setMentionTrigger(null)
                    return
                  }
                }
                if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
                  // Keep select-all inside the composer: never let the hidden
                  // WhatsApp page or the app chrome take the selection.
                  event.preventDefault()
                  event.currentTarget.select()
                  return
                }
                if (
                  event.key === 'Enter' &&
                  !event.shiftKey &&
                  !event.ctrlKey &&
                  !event.metaKey &&
                  !event.altKey &&
                  !event.nativeEvent.isComposing
                ) {
                  event.preventDefault()
                  void submit()
                }
              }}
              onPaste={handlePaste}
              spellCheck
              aria-label={editingPreview ? 'Edit message' : 'Message'}
              className="relative block max-h-36 min-h-[32px] w-full resize-none bg-transparent px-1.5 py-1.5 text-[15px] leading-[1.45] text-transparent caret-[var(--wui-accent)] outline-none selection:bg-accent/30 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            />
          </div>
        </div>

        {editingPreview ? (
          <RoundSendButton
            label="Save edit"
            title="Save edit"
            disabled={sending || !text.trim()}
            onClick={() => void submit()}
          >
            <CheckIcon size={18} />
          </RoundSendButton>
        ) : text.trim() || pendingFiles.length > 0 || sending ? (
          <RoundSendButton
            label="Send message"
            disabled={sending}
            onClick={() => void submit()}
          >
            <SendIcon size={18} />
          </RoundSendButton>
        ) : (
          <RoundSendButton label="Record audio" title="Record audio" onClick={() => void startRecording()}>
            <MicIcon size={20} />
          </RoundSendButton>
        )}
      </div>
    </div>
  )
}
