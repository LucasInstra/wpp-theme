import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type {
  CallRecord,
  Chat,
  ChatInfo,
  Me,
  NewsletterHit,
  StatusEntry,
  WaClient,
} from '../client/types'
import { sortChats } from '../client/types'
import { GlassButton, GlassCard } from '@/components/liquid-glass'
import { GLASS_CARD_PROPS } from '../lib/glassSurface'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { notify as toast } from '../lib/notify'
import { cn } from '../lib/cn'
import { formatClock, formatListTime } from '../lib/time'
import { Avatar } from './Avatar'
import {
  ArrowLeftIcon,
  BellOffIcon,
  ChatIcon,
  CheckIcon,
  CloseIcon,
  ImageIcon,
  MegaphoneIcon,
  MicIcon,
  PauseIcon,
  PhoneIcon,
  PinIcon,
  PlayIcon,
  PlusIcon,
  SearchIcon,
  SendIcon,
  StatusIcon,
  TrashIcon,
  UsersIcon,
  VideoIcon,
} from './Icons'

function useAsync<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null)
  const [loading, setLoading] = useState(true)
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    let alive = true
    setLoading(true)
    load()
      .then((value) => {
        if (alive) setData(value)
      })
      .catch((error) => {
        console.warn('[wui] view load failed', error)
        if (alive) setData(null)
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, reloadKey])

  return { data, loading, reload: () => setReloadKey((key) => key + 1) }
}

export function ListHeader({
  title,
  count,
  children,
}: {
  title: string
  count?: number
  children?: React.ReactNode
}) {
  return (
    <header className="shrink-0 px-5 pt-5 pb-3">
      <div className="flex items-baseline gap-2">
        <h1 className="truncate text-[22px] font-bold tracking-[-0.03em] text-ink">{title}</h1>
        {count !== undefined ? (
          <span className="text-[11px] font-medium tabular-nums text-ink-3">{count}</span>
        ) : null}
      </div>
      {children}
    </header>
  )
}

export function DetailEmpty({
  icon,
  title,
  text,
}: {
  icon: React.ReactNode
  title: string
  text: string
}) {
  return (
    <section className="flex h-full w-full flex-col items-center justify-center px-6 text-center">
      <div className="grid size-16 place-items-center rounded-full bg-accent/10 text-accent ring-1 ring-accent/20">
        {icon}
      </div>
      <h2 className="mt-5 text-[15px] font-semibold tracking-[-0.02em] text-ink">{title}</h2>
      <p className="mt-1.5 max-w-[300px] text-[12.5px] leading-5 text-ink-2">{text}</p>
    </section>
  )
}

function SkeletonRows({ count = 6 }: { count?: number }) {
  return (
    <div className="space-y-1 px-2">
      {Array.from({ length: count }).map((_, index) => (
        <div key={index} className="flex h-[66px] items-center gap-3 px-2.5">
          <div className="size-10 animate-pulse rounded-full bg-fill" />
          <div className="flex-1 space-y-2">
            <div className="h-2.5 w-1/2 animate-pulse rounded bg-fill" />
            <div className="h-2.5 w-4/5 animate-pulse rounded bg-fill" />
          </div>
        </div>
      ))}
    </div>
  )
}

function callSummary(call: CallRecord) {
  // Outcome first for non-completed results: a Failed/AcceptedElsewhere call
  // with duration must not collapse into a bare duration string.
  if (call.outcome === 'Failed') return 'Failed'
  if (call.outcome === 'AcceptedElsewhere') return 'Answered on another device'
  if (call.duration > 0) return formatDuration(call.duration)
  switch (call.outcome) {
    case 'Missed':
      return 'Missed'
    case 'Rejected':
      return 'Declined'
    case 'Canceled':
      return call.fromMe ? 'Canceled by you' : 'Canceled'
    case 'Unavailable':
      return 'No answer'
    case 'Completed':
      return 'Completed'
    default:
      return 'No answer'
  }
}

function formatDuration(totalSeconds: number) {
  if (!totalSeconds) return 'Call not answered'
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  const mm = hours > 0 ? String(minutes).padStart(2, '0') : String(minutes)
  return `${hours > 0 ? `${hours}:` : ''}${mm}:${String(seconds).padStart(2, '0')}`
}

/* ------------------------------- Calls ------------------------------- */

export function CallsList({
  client,
  selectedId,
  onSelect,
  avatars,
  onRequestAvatar,
}: {
  client: WaClient
  selectedId: string | null
  onSelect: (call: CallRecord) => void
  avatars?: Record<string, string | null>
  onRequestAvatar?: (id: string) => void
}) {
  const { data, loading } = useAsync(() => client.getCalls(), [client])
  const calls = data ?? []

  useEffect(() => {
    if (!onRequestAvatar) return
    for (const call of calls) onRequestAvatar(call.chatId)
  }, [calls, onRequestAvatar])

  return (
    <section className="flex h-full w-full flex-col">
      <ListHeader title="Calls" count={calls.length} />
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {loading ? (
          <SkeletonRows />
        ) : calls.length === 0 ? (
          <p className="px-5 py-14 text-center text-[12.5px] leading-5 text-ink-2">
            No recent calls.
          </p>
        ) : (
          calls.map((call) => (
            <button
              key={call.id}
              type="button"
              onClick={() => onSelect(call)}
              aria-current={call.id === selectedId ? 'true' : undefined}
              className={cn(
                'flex h-[66px] w-full items-center gap-3 rounded-xl px-2.5 text-left transition-colors',
                call.id === selectedId ? 'bg-fill' : 'hover:bg-row-hover',
              )}
            >
              <Avatar name={call.chatName} id={call.chatId} size={40} picture={avatars?.[call.chatId] ?? null} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] font-semibold text-ink">
                  {call.chatName}
                </span>
                <span className="mt-0.5 flex items-center gap-1.5 text-[12.5px] text-ink-2">
                  {call.video ? <VideoIcon size={13} /> : <PhoneIcon size={13} />}
                  {call.fromMe ? 'Outgoing' : 'Incoming'} · {callSummary(call)}
                </span>
              </span>
              <span className="shrink-0 text-[11px] text-ink-2 tabular-nums">
                {formatListTime(call.timestamp)}
              </span>
            </button>
          ))
        )}
      </div>
    </section>
  )
}

export function CallDetail({
  call,
  picture,
  onCallBack,
  onOpenChat,
}: {
  call: CallRecord | null
  picture?: string | null
  onCallBack: (call: CallRecord, video: boolean) => void
  onOpenChat: (chatId: string, name: string) => void
}) {
  if (!call) {
    return (
      <DetailEmpty
        icon={<PhoneIcon size={28} />}
        title="No call selected"
        text="Choose a call from the list to see its details."
      />
    )
  }

  return (
    <section className="flex h-full w-full flex-col items-center justify-center px-6 text-center">
      <Avatar name={call.chatName} id={call.chatId} size={84} picture={picture ?? null} />
      <h2 className="mt-5 text-[18px] font-semibold tracking-[-0.02em] text-ink">{call.chatName}</h2>
      <p className="mt-1.5 flex items-center gap-1.5 text-[13px] text-ink-2">
        {call.video ? <VideoIcon size={15} /> : <PhoneIcon size={15} />}
        {call.video ? 'Video call' : 'Voice call'} · {call.fromMe ? 'Outgoing' : 'Incoming'}
      </p>
      <p className="mt-1 text-[12.5px] text-ink-2">
        {formatListTime(call.timestamp)} · {callSummary(call)}
      </p>
      {call.creatorName ? (
        <p className="mt-1 text-[12px] text-ink-3">Started by {call.creatorName}</p>
      ) : null}
      {call.participants && call.participants.length > 0 ? (
        <GlassCard {...GLASS_CARD_PROPS} className="mt-4 w-full max-w-xs overflow-hidden rounded-2xl">
          <div className="p-2.5 text-left">
            <p className="px-1.5 pb-1.5 text-[11px] font-semibold tracking-wide text-ink-3 uppercase">
              Participants ({call.participants.length})
            </p>
            <div className="flex max-h-40 flex-col gap-0.5 overflow-y-auto">
              {call.participants.map((part) => (
                <button
                  key={part.id}
                  type="button"
                  onClick={() => onOpenChat(part.id, part.name)}
                  className="flex items-center gap-2 rounded-xl px-1.5 py-1.5 text-left text-[13px] text-ink transition-colors hover:bg-fill"
                >
                  <Avatar name={part.name} id={part.id} size={26} picture={null} />
                  <span className="min-w-0 flex-1 truncate">{part.name}</span>
                </button>
              ))}
            </div>
          </div>
        </GlassCard>
      ) : null}
      <div className="mt-6 flex items-center gap-2">
        <GlassButton
          icon={<PhoneIcon />}
          size="md"

          onClick={() => onCallBack(call, false)}
        >
          Call back
        </GlassButton>
        <GlassButton
          icon={<VideoIcon />}
          size="md"
          material="tinted"
          className="bg-solid text-white"
          onClick={() => onCallBack(call, true)}
        >
          Video
        </GlassButton>
        <GlassButton
          icon={<ChatIcon />}
          size="md"

          onClick={() => onOpenChat(call.chatId, call.chatName)}
        >
          Chat
        </GlassButton>
      </div>
    </section>
  )
}

/* ------------------------------- Status ------------------------------ */

// Viewer contract coming from the client layer: segmented items per contact.
// Typed locally (instead of imported) so this file keeps compiling against
// both the current single-item shape and the segmented one. fetchStatusItems
// normalizes an array, a single object, or null into StatusItemLike[].
type StatusItemLike = {
  id: string
  type: string
  text: string
  url: string | null
  mediaId?: string
  timestamp: number
  mimetype?: string
  duration?: number
  textColor?: string
  backgroundColor?: string
}

type StatusEntryLike = StatusEntry & { picture?: string | null }

// Session-scoped seen state shared between the list and the viewer. App owns
// the selection and only Views.tsx may change here, so viewed items live in
// this tiny external store: the viewer marks items seen as they are shown
// and the list re-partitions into "Recent updates" / "Viewed" from it.
const statusStore = (() => {
  const seen = new Map<string, Set<string>>()
  const totals = new Map<string, number>()
  const currentIds = new Map<string, string[]>()
  const listeners = new Set<() => void>()
  let version = 0
  let pendingSelection: StatusEntryLike | null = null
  let viewerChatId: string | null = null
  let requestTick = 0
  let publishedTick = 0

  function emit() {
    version += 1
    listeners.forEach((listener) => listener())
  }

  // Seen counts are always intersected with the item ids of the chat's
  // current generation, so statuses posted later by the same contact are
  // never pre-satisfied by ids seen in a previous generation.
  function seenCount(chatId: string) {
    const seenSet = seen.get(chatId)
    if (!seenSet) return 0
    const ids = currentIds.get(chatId)
    if (ids) return ids.filter((id) => seenSet.has(id)).length
    return seenSet.size
  }

  function isComplete(chatId: string) {
    const ids = currentIds.get(chatId)
    if (ids) return ids.length > 0 && seenCount(chatId) >= ids.length
    const total = totals.get(chatId)
    return total !== undefined && total > 0 && seenCount(chatId) >= total
  }

  return {
    subscribe(callback: () => void) {
      listeners.add(callback)
      return () => {
        listeners.delete(callback)
      }
    },
    getVersion() {
      return version
    },
    getPending() {
      return pendingSelection
    },
    getViewerChatId() {
      return viewerChatId
    },
    getRequestTick() {
      return requestTick
    },
    getPublishedTick() {
      return publishedTick
    },
    hasSeen(chatId: string, itemId: string) {
      return seen.get(chatId)?.has(itemId) ?? false
    },
    isComplete,
    isUnread(entry: StatusEntry) {
      if (!entry.unread) return false
      const ids = currentIds.get(entry.chatId)
      if (ids && ids.length > 0 && !(entry.total > 0 && ids.length !== entry.total)) {
        return seenCount(entry.chatId) < ids.length
      }
      const total = entry.total ?? totals.get(entry.chatId) ?? 0
      const count = seenCount(entry.chatId)
      return total > 0 ? count < total : count === 0
    },
    noteTotal(chatId: string, total: number) {
      if (!(total > 0) || totals.get(chatId) === total) return
      totals.set(chatId, total)
      // A changed total without a fresh item list means a new generation of
      // statuses for this chat: previous seen ids must not satisfy it.
      const ids = currentIds.get(chatId)
      if (ids && ids.length !== total) {
        currentIds.delete(chatId)
        seen.delete(chatId)
      }
      emit()
    },
    setItems(chatId: string, ids: string[]) {
      const previous = currentIds.get(chatId)
      const seenSet = seen.get(chatId)
      const kept = seenSet ? ids.filter((id) => seenSet.has(id)) : []
      const unchanged =
        previous !== undefined &&
        previous.length === ids.length &&
        previous.every((id, index) => id === ids[index]) &&
        (seenSet?.size ?? 0) === kept.length &&
        totals.get(chatId) === ids.length
      if (unchanged) return
      currentIds.set(chatId, ids)
      if (seenSet) seen.set(chatId, new Set(kept))
      if (ids.length > 0) totals.set(chatId, ids.length)
      emit()
    },
    markSeen(chatId: string, itemId: string, total?: number) {
      let items = seen.get(chatId)
      if (!items) {
        items = new Set<string>()
        seen.set(chatId, items)
      }
      const before = items.size
      items.add(itemId)
      let totalChanged = false
      if (total !== undefined && total > 0 && totals.get(chatId) !== total) {
        totals.set(chatId, total)
        totalChanged = true
      }
      if (items.size !== before || totalChanged) emit()
    },
    setPending(entry: StatusEntryLike | null) {
      if (pendingSelection === entry) return
      pendingSelection = entry
      emit()
    },
    setViewerChatId(chatId: string | null) {
      if (viewerChatId === chatId) return
      viewerChatId = chatId
      emit()
    },
    request() {
      requestTick += 1
      emit()
    },
    notifyPublished() {
      publishedTick += 1
      emit()
    },
  }
})()

function formatStatusTime(timestamp: number) {
  if (!timestamp) return ''
  const startOfDay = (value: number) => {
    const date = new Date(value)
    date.setHours(0, 0, 0, 0)
    return date.getTime()
  }
  const days = Math.round((startOfDay(Date.now()) - startOfDay(timestamp)) / 86_400_000)
  if (days === 0) return `Today at ${formatClock(timestamp)}`
  if (days === 1) return `Yesterday at ${formatClock(timestamp)}`
  return new Date(timestamp).toLocaleDateString('en-US', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  })
}

function normalizeStatusItem(raw: unknown): StatusItemLike | null {
  if (!raw || typeof raw !== 'object') return null
  const item = raw as Record<string, unknown>
  const id =
    typeof item.id === 'string'
      ? item.id
      : item.id !== undefined && item.id !== null
        ? String(item.id)
        : typeof item.mediaId === 'string'
          ? item.mediaId
          : ''
  const rawType = typeof item.type === 'string' && item.type ? item.type : 'chat'
  return {
    id,
    type: rawType === 'ptt' ? 'audio' : rawType,
    text: typeof item.text === 'string' ? item.text : typeof item.body === 'string' ? item.body : '',
    url: typeof item.url === 'string' && item.url ? item.url : null,
    mediaId: typeof item.mediaId === 'string' && item.mediaId ? item.mediaId : undefined,
    timestamp: typeof item.timestamp === 'number' ? item.timestamp : 0,
    mimetype: typeof item.mimetype === 'string' ? item.mimetype : undefined,
    duration: typeof item.duration === 'number' && item.duration > 0 ? item.duration : undefined,
    textColor: typeof item.textColor === 'string' ? item.textColor : undefined,
    backgroundColor: typeof item.backgroundColor === 'string' ? item.backgroundColor : undefined,
  }
}

async function fetchStatusItems(client: WaClient, chatId: string): Promise<StatusItemLike[]> {
  const raw = await (
    client as unknown as { getStatusDetail(chatId: string): Promise<unknown> }
  ).getStatusDetail(chatId)
  if (!raw) return []
  const list = Array.isArray(raw) ? raw : [raw]
  return list
    .map(normalizeStatusItem)
    .filter((item): item is StatusItemLike => item !== null)
}

async function reportItemSeen(client: WaClient, chatId: string, itemId: string): Promise<boolean> {
  try {
    await (
      client as unknown as { markStatusSeen(chatId: string, itemId?: string): Promise<void> }
    ).markStatusSeen(chatId, itemId || undefined)
    return true
  } catch {
    return false
  }
}

export function StatusList({
  client,
  me,
  mePicture,
  selectedChatId,
  onSelect,
  onCompose,
  avatars,
  onRequestAvatar,
}: {
  client: WaClient
  me: Me
  mePicture: string | null
  selectedChatId: string | null
  onSelect: (entry: StatusEntry) => void
  onCompose: () => void
  avatars?: Record<string, string | null>
  onRequestAvatar?: (id: string) => void
}) {
  const { data, loading, reload } = useAsync(() => client.listStatuses(), [client])
  const version = useSyncExternalStore(statusStore.subscribe, statusStore.getVersion)
  void version
  const entries = (data ?? []) as StatusEntryLike[]
  const recent = entries.filter((entry) => statusStore.isUnread(entry))
  const viewed = entries.filter((entry) => !statusStore.isUnread(entry))
  const effectiveSelected =
    statusStore.getPending()?.chatId ?? statusStore.getViewerChatId() ?? selectedChatId

  // A freshly published own status may only now appear in listStatuses.
  const publishedTickRef = useRef(statusStore.getPublishedTick())
  useEffect(() => {
    const tick = statusStore.getPublishedTick()
    if (tick !== publishedTickRef.current) {
      publishedTickRef.current = tick
      reload()
    }
  }, [version, reload])

  useEffect(() => {
    if (!onRequestAvatar) return
    for (const entry of entries) onRequestAvatar(entry.chatId)
  }, [entries, onRequestAvatar])

  function renderRow(entry: StatusEntryLike) {
    const unread = statusStore.isUnread(entry)
    return (
      <button
        key={entry.chatId}
        type="button"
        onClick={() => {
          statusStore.setPending(null)
          statusStore.request()
          onSelect(entry)
        }}
        aria-current={entry.chatId === effectiveSelected ? 'true' : undefined}
        className={cn(
          'flex h-[66px] w-full items-center gap-3 rounded-xl px-2.5 text-left transition-colors hover:bg-row-hover',
          entry.chatId === effectiveSelected && 'bg-fill',
        )}
      >
        <span
          className={cn(
            'rounded-full ring-2 ring-offset-2 ring-offset-canvas',
            unread ? 'ring-online' : 'ring-line',
          )}
        >
          <Avatar
            name={entry.name}
            id={entry.chatId}
            size={40}
            picture={entry.picture ?? avatars?.[entry.chatId] ?? null}
          />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] font-semibold text-ink">{entry.name}</span>
          <span className="block truncate text-[12.5px] text-ink-2">
            {formatStatusTime(entry.timestamp)}
          </span>
        </span>
      </button>
    )
  }

  function renderSection(title: string, list: StatusEntryLike[]) {
    if (list.length === 0) return null
    return (
      <>
        <p className="px-3 pt-3 pb-1.5 text-[11px] font-semibold tracking-wide text-ink-2 uppercase">
          {title}
        </p>
        {list.map(renderRow)}
      </>
    )
  }

  return (
    <section className="flex h-full w-full flex-col">
      <ListHeader title="Status" />
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        <button
          type="button"
          onClick={onCompose}
          className={cn(
            'flex h-[66px] w-full items-center gap-3 rounded-xl px-2.5 text-left transition-colors hover:bg-row-hover',
            effectiveSelected === 'me' && 'bg-fill',
          )}
        >
          <span className="relative shrink-0">
            <Avatar name={me.name} id={me.id} picture={mePicture} size={40} />
            <span className="absolute -right-0.5 -bottom-0.5 grid size-[16px] place-items-center rounded-full bg-badge text-white ring-2 ring-canvas">
              <PlusIcon size={10} />
            </span>
          </span>
          <span className="min-w-0">
            <span className="block truncate text-[14px] font-semibold text-ink">My status</span>
            <span className="block truncate text-[12.5px] text-ink-2">
              Post a text status
            </span>
          </span>
        </button>

        {loading ? (
          <SkeletonRows count={4} />
        ) : entries.length === 0 ? (
          <p className="px-5 py-10 text-center text-[12.5px] leading-5 text-ink-2">
            No recent statuses from your contacts.
          </p>
        ) : (
          <>
            {renderSection('Recent updates', recent)}
            {renderSection('Viewed', viewed)}
          </>
        )}
      </div>
    </section>
  )
}

const STATUS_REACTIONS = ['❤️', '😂', '😮', '😢', '🙏', '👍']

function segmentDurationMs(item: StatusItemLike | null, mediaDurationMs: number | null) {
  if (!item) return 5000
  if (item.type === 'video') {
    if (item.duration) return Math.round(item.duration * 1000)
    if (mediaDurationMs) return mediaDurationMs
    return 10000
  }
  if (item.type === 'audio') {
    if (item.duration) return Math.round(item.duration * 1000)
    if (mediaDurationMs) return mediaDurationMs
    return 5000
  }
  return 5000
}

export function StatusDetail({
  client,
  entry,
  composing,
  picture,
  onCloseCompose,
  onPublished,
}: {
  client: WaClient
  entry: StatusEntry | null
  composing: boolean
  picture?: string | null
  onCloseCompose: () => void
  onPublished: () => void
}) {
  const [text, setText] = useState('')
  const [statusFile, setStatusFile] = useState<{ file: File; url: string } | null>(null)
  const statusFileInputRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [activeEntry, setActiveEntry] = useState<StatusEntryLike | null>(null)
  const [viewerOpen, setViewerOpen] = useState(false)
  const [allEntries, setAllEntries] = useState<StatusEntryLike[]>([])
  const version = useSyncExternalStore(statusStore.subscribe, statusStore.getVersion)
  void version
  const requestTick = statusStore.getRequestTick()
  const desiredEntry = (entry ?? statusStore.getPending()) as StatusEntryLike | null
  const desiredChatId = desiredEntry?.chatId ?? null

  // A list click (prop change or repeat click via requestTick) adopts the
  // entry and opens the fullscreen viewer. Internal next-contact navigation
  // does not touch these deps, so it never fights the viewer's own entry.
  useEffect(() => {
    if (!desiredEntry) {
      setActiveEntry(null)
      setViewerOpen(false)
      statusStore.setViewerChatId(null)
      return
    }
    setActiveEntry(desiredEntry)
    setViewerOpen(true)
    statusStore.setViewerChatId(desiredEntry.chatId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desiredChatId, requestTick])

  useEffect(() => {
    if (!viewerOpen || !activeEntry) return
    let alive = true
    client
      .listStatuses()
      .then((list) => {
        if (alive) setAllEntries(list as StatusEntryLike[])
      })
      .catch(() => {
        /* navigation falls back to closing at the end of the contact */
      })
    return () => {
      alive = false
    }
  }, [client, viewerOpen, activeEntry?.chatId])

  function findNextUnseen(currentChatId: string): StatusEntryLike | null {
    if (allEntries.length === 0) return null
    const currentIndex = allEntries.findIndex((item) => item.chatId === currentChatId)
    const ordered =
      currentIndex >= 0
        ? [...allEntries.slice(currentIndex + 1), ...allEntries.slice(0, currentIndex)]
        : allEntries
    return (
      ordered.find((item) => item.chatId !== currentChatId && statusStore.isUnread(item)) ??
      null
    )
  }

  function closeViewer() {
    statusStore.setPending(null)
    setViewerOpen(false)
    statusStore.setViewerChatId(null)
  }

  function advanceFrom(currentChatId: string) {
    const next = findNextUnseen(currentChatId)
    if (!next) {
      closeViewer()
      return
    }
    setActiveEntry(next)
    statusStore.setViewerChatId(next.chatId)
  }

  if (composing) {
    const canPost = statusFile ? !busy : !!text.trim() && !busy
    return (
      <section className="relative flex h-full w-full flex-col items-center justify-center px-6">
        <h2 className="text-[17px] font-semibold tracking-[-0.02em] text-ink">
          {statusFile ? 'New media status' : 'New status'}
        </h2>
        {statusFile ? (
          <div className="relative mt-4 overflow-hidden rounded-2xl border border-line bg-black/30">
            {statusFile.file.type.startsWith('video/') ? (
              <video
                src={statusFile.url}
                controls
                playsInline
                className="max-h-60 max-w-sm rounded-2xl"
              />
            ) : (
              <img
                src={statusFile.url}
                alt=""
                className="max-h-60 max-w-sm rounded-2xl object-contain"
              />
            )}
            <button
              type="button"
              aria-label="Remove media"
              onClick={() => {
                URL.revokeObjectURL(statusFile.url)
                setStatusFile(null)
              }}
              className="absolute top-2 right-2 grid size-7 place-items-center rounded-full bg-black/65 text-white hover:bg-black/85"
            >
              <CloseIcon size={13} />
            </button>
          </div>
        ) : null}
        <div className="mt-4 w-full max-w-sm">
          <GlassInput
            size="lg"
            aria-label={statusFile ? 'Status caption' : 'Status text'}
            placeholder={statusFile ? 'Add a caption…' : 'Write your status…'}
            value={text}
            onValueChange={setText}
            autoFocus
            className="wui-input-focus w-full"
          />
        </div>
        <input
          ref={statusFileInputRef}
          type="file"
          accept="image/*,video/*"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (!file) return
            if (statusFile) URL.revokeObjectURL(statusFile.url)
            setStatusFile({ file, url: URL.createObjectURL(file) })
          }}
        />
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          <GlassButton
            onClick={() => {
              if (statusFile) {
                URL.revokeObjectURL(statusFile.url)
                setStatusFile(null)
              }
              onCloseCompose()
            }}
          >
            Cancel
          </GlassButton>
          {client.sendMediaStatus ? (
            <GlassButton
              icon={<ImageIcon size={16} />}
              disabled={busy}
              onClick={() => statusFileInputRef.current?.click()}
            >
              {statusFile ? 'Change media' : 'Photo / Video'}
            </GlassButton>
          ) : null}
          <GlassButton
            material="tinted"
            className="bg-solid text-white"
            disabled={!canPost}
            onClick={() => {
              setBusy(true)
              void (async () => {
                try {
                  if (statusFile && client.sendMediaStatus) {
                    await client.sendMediaStatus(statusFile.file, text.trim() || undefined)
                    URL.revokeObjectURL(statusFile.url)
                    setStatusFile(null)
                  } else {
                    await client.sendTextStatus(text.trim())
                  }
                  try {
                    const [meInfo, list] = await Promise.all([
                      client.me().catch(() => null),
                      client.listStatuses().catch(() => [] as StatusEntry[]),
                    ])
                    const mine = (list as StatusEntryLike[]).find(
                      (item) =>
                        (meInfo ? item.chatId === meInfo.id : false) || item.chatId === 'me',
                    )
                    if (mine) {
                      statusStore.setPending(mine)
                      statusStore.noteTotal(mine.chatId, mine.total)
                    }
                    statusStore.notifyPublished()
                  } catch {
                    /* selecting my status is best-effort */
                  }
                  toast.success('Status published')
                  setText('')
                  onPublished()
                } catch {
                  toast.error('Could not publish status')
                } finally {
                  setBusy(false)
                }
              })()
            }}
          >
            Post
          </GlassButton>
        </div>
      </section>
    )
  }

  if (!activeEntry) {
    return (
      <DetailEmpty
        icon={<StatusIcon size={28} />}
        title="No status selected"
        text="Choose a status from the list to view it."
      />
    )
  }

  const activePicture =
    activeEntry.picture ??
    (activeEntry.chatId === entry?.chatId ? (picture ?? null) : null)

  if (!viewerOpen) {
    return (
      <section className="relative flex h-full w-full flex-col items-center justify-center px-6 text-center">
        <Avatar name={activeEntry.name} id={activeEntry.chatId} size={64} picture={activePicture} />
        <h2 className="mt-4 text-[16px] font-semibold tracking-[-0.02em] text-ink">
          {activeEntry.name}
        </h2>
        <p className="mt-1 text-[12px] text-ink-2">{formatStatusTime(activeEntry.timestamp)}</p>
        <GlassButton
          material="tinted"
          className="mt-5 bg-solid text-white"
          onClick={() => {
            setViewerOpen(true)
            statusStore.setViewerChatId(activeEntry.chatId)
          }}
        >
          View status
        </GlassButton>
      </section>
    )
  }

  return (
    <section className="relative h-full w-full">
      <StatusViewer
        key={activeEntry.chatId}
        client={client}
        entry={activeEntry}
        picture={activePicture}
        onClose={closeViewer}
        onAdvance={() => advanceFrom(activeEntry.chatId)}
      />
    </section>
  )
}

function StatusViewer({
  client,
  entry,
  picture,
  onClose,
  onAdvance,
}: {
  client: WaClient
  entry: StatusEntryLike
  picture?: string | null
  onClose: () => void
  onAdvance: () => void
}) {
  const [items, setItems] = useState<StatusItemLike[] | null>(null)
  const [index, setIndex] = useState(0)
  const [progress, setProgress] = useState(0)
  const [holdPaused, setHoldPaused] = useState(false)
  const [inputPaused, setInputPaused] = useState(false)
  const [mediaPaused, setMediaPaused] = useState(false)
  const [mediaUrl, setMediaUrl] = useState<string | null>(null)
  const [mediaFailed, setMediaFailed] = useState(false)
  const [mediaDurationMs, setMediaDurationMs] = useState<number | null>(null)
  const [audioPlaying, setAudioPlaying] = useState(false)
  const [replyText, setReplyText] = useState('')
  const [sendingReply, setSendingReply] = useState(false)
  const [isMyStatus, setIsMyStatus] = useState(entry.chatId === 'me')
  const [deletingStatus, setDeletingStatus] = useState(false)

  useEffect(() => {
    if (entry.chatId === 'me') {
      setIsMyStatus(true)
      return
    }
    let alive = true
    void client
      .me()
      .then((meInfo) => {
        if (alive && meInfo?.id) {
          setIsMyStatus(
            meInfo.id === entry.chatId ||
              meInfo.id.split('@')[0] === entry.chatId.split('@')[0],
          )
        }
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [client, entry.chatId])

  const elapsedRef = useRef(0)
  const progressRef = useRef(0)
  const pausedRef = useRef(false)
  const readyRef = useRef(false)
  const durationRef = useRef(5000)
  const advancingRef = useRef(false)
  const pressRef = useRef<{ at: number } | null>(null)
  const urlCacheRef = useRef(new Map<string, string>())
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const uiPausedRef = useRef(false)
  const syncVideoPauseRef = useRef(false)
  const syncAudioPauseRef = useRef(false)
  const userPausedRef = useRef({ video: false, audio: false })
  const resumeOnUnpauseRef = useRef({ video: false, audio: false })
  const pendingEndedRef = useRef(false)
  const longHoldEndedAtRef = useRef(0)
  const wasUnreadRef = useRef(entry.unread && !statusStore.isComplete(entry.chatId))
  const seenInFlightRef = useRef<Set<string>>(new Set())

  const item = items?.[index] ?? null
  const isVideo = item?.type === 'video'
  const isAudio = item?.type === 'audio' || item?.type === 'ptt'
  const isImage = item?.type === 'image' || item?.type === 'sticker'
  const isTextItem = item !== null && !isVideo && !isAudio && !isImage

  useEffect(() => {
    let alive = true
    setItems(null)
    setIndex(0)
    setProgress(0)
    fetchStatusItems(client, entry.chatId)
      .then((loaded) => {
        if (!alive) return
        setItems(loaded)
        statusStore.setItems(
          entry.chatId,
          loaded.map((loadedItem) => loadedItem.id),
        )
        // Fresh ids are authoritative now: a newly appended item must not be
        // gated by the previous generation's completeness.
        wasUnreadRef.current = entry.unread && !statusStore.isComplete(entry.chatId)
      })
      .catch(() => {
        if (alive) setItems([])
      })
    return () => {
      alive = false
    }
  }, [client, entry.chatId])

  function markCurrentSeen(current: StatusItemLike) {
    if (!wasUnreadRef.current || !current.id) return
    if (statusStore.hasSeen(entry.chatId, current.id)) return
    const flightKey = `${entry.chatId}:${current.id}`
    if (seenInFlightRef.current.has(flightKey)) return
    seenInFlightRef.current.add(flightKey)
    void reportItemSeen(client, entry.chatId, current.id).then((ok) => {
      seenInFlightRef.current.delete(flightKey)
      // Only confirmed reads move the entry to "Viewed"; on failure the item
      // stays unread and can be retried when it is shown again.
      if (ok) statusStore.markSeen(entry.chatId, current.id, items?.length ?? entry.total)
    })
  }

  // Reset per segment. Image/text (and any non-media item) counts as seen as
  // soon as it is shown; video/audio are marked from their play events.
  useEffect(() => {
    elapsedRef.current = 0
    progressRef.current = 0
    advancingRef.current = false
    readyRef.current = false
    setProgress(0)
    setMediaUrl(null)
    setMediaFailed(false)
    setMediaDurationMs(null)
    setAudioPlaying(false)
    setReplyText('')
    userPausedRef.current = { video: false, audio: false }
    resumeOnUnpauseRef.current = { video: false, audio: false }
    syncVideoPauseRef.current = false
    syncAudioPauseRef.current = false
    pendingEndedRef.current = false
    setMediaPaused(isVideo || isAudio)
    durationRef.current = segmentDurationMs(item, null)
    if (item && !isVideo && !isAudio) markCurrentSeen(item)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, items])

  useEffect(() => {
    if (!item) return
    let alive = true
    const cacheKey = item.id || item.mediaId || ''
    const cached = cacheKey ? urlCacheRef.current.get(cacheKey) : undefined
    if (cached) {
      setMediaUrl(cached)
      if (!isVideo && !isAudio) readyRef.current = true
      return
    }
    if (isImage) {
      if (item.url) {
        if (cacheKey) urlCacheRef.current.set(cacheKey, item.url)
        setMediaUrl(item.url)
        readyRef.current = true
        return
      }
      if (item.mediaId) {
        void client
          .downloadMedia(item.mediaId)
          .then((url) => {
            if (!alive) return
            if (url) {
              if (cacheKey) urlCacheRef.current.set(cacheKey, url)
              setMediaUrl(url)
            } else {
              setMediaFailed(true)
            }
            readyRef.current = true
          })
          .catch(() => {
            if (alive) {
              setMediaFailed(true)
              readyRef.current = true
            }
          })
      } else {
        setMediaFailed(true)
        readyRef.current = true
      }
      return
    }
    if (isVideo || isAudio) {
      void (async () => {
        let url: string | null = null
        if (item.mediaId) {
          try {
            url = await client.downloadMedia(item.mediaId)
          } catch {
            url = null
          }
        }
        if (!url) url = item.url
        if (!alive) return
        if (url) {
          if (cacheKey) urlCacheRef.current.set(cacheKey, url)
          setMediaUrl(url)
        } else {
          setMediaFailed(true)
          readyRef.current = true
          setMediaPaused(false)
        }
      })()
      return () => {
        alive = false
      }
    }
    readyRef.current = true
    return () => {
      alive = false
    }
  }, [client, item, isImage, isVideo, isAudio])

  useEffect(() => {
    durationRef.current = segmentDurationMs(item, mediaDurationMs)
  }, [item, mediaDurationMs])

  useEffect(() => {
    pausedRef.current = holdPaused || inputPaused || mediaPaused
  }, [holdPaused, inputPaused, mediaPaused])

  // Hold-to-pause and reply focus must pause the media elements themselves,
  // not just the segment timer. Resume only media that was playing when the
  // UI pause started and that the user did not pause via native controls.
  useEffect(() => {
    const uiPaused = holdPaused || inputPaused
    uiPausedRef.current = uiPaused
    const video = videoRef.current
    const audio = audioRef.current
    if (uiPaused) {
      if (video && !video.paused) {
        resumeOnUnpauseRef.current.video = true
        syncVideoPauseRef.current = true
        video.pause()
      }
      if (audio && !audio.paused) {
        resumeOnUnpauseRef.current.audio = true
        syncAudioPauseRef.current = true
        audio.pause()
      }
      return
    }
    if (video && resumeOnUnpauseRef.current.video && !userPausedRef.current.video) {
      void video.play().catch(() => {})
    }
    if (audio && resumeOnUnpauseRef.current.audio && !userPausedRef.current.audio) {
      void audio.play().catch(() => {})
    }
    resumeOnUnpauseRef.current = { video: false, audio: false }
  }, [holdPaused, inputPaused, mediaUrl])

  function goNext() {
    if (!items || advancingRef.current) return
    advancingRef.current = true
    if (items && index < items.length - 1) {
      setIndex(index + 1)
    } else {
      onAdvance()
    }
  }

  function goPrev() {
    advancingRef.current = false
    if (index > 0) {
      setIndex(index - 1)
    } else {
      elapsedRef.current = 0
      progressRef.current = 0
      setProgress(0)
    }
  }

  const navRef = useRef({ next: goNext, prev: goPrev })
  useEffect(() => {
    navRef.current = { next: goNext, prev: goPrev }
  })

  // A media element that ended while the UI was paused advances only now.
  useEffect(() => {
    if (!holdPaused && !inputPaused && pendingEndedRef.current) {
      pendingEndedRef.current = false
      navRef.current.next()
    }
  }, [holdPaused, inputPaused])

  useEffect(() => {
    let raf = 0
    let lastTs: number | null = null
    const tick = (ts: number) => {
      if (lastTs !== null && !pausedRef.current && readyRef.current) {
        // rAF stops while the tab is hidden; the first frame back must not
        // count the whole absence (it skipped segments).
        elapsedRef.current += Math.min(ts - lastTs, 100)
        const duration = durationRef.current
        if (duration > 0) {
          const nextProgress = Math.min(1, elapsedRef.current / duration)
          if (Math.abs(nextProgress - progressRef.current) > 0.001) {
            progressRef.current = nextProgress
            setProgress(nextProgress)
          }
          if (elapsedRef.current >= duration) navRef.current.next()
        }
      }
      lastTs = ts
      raf = window.requestAnimationFrame(tick)
    }
    raf = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(raf)
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose()
        return
      }
      const target = event.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return
      if (event.key === 'ArrowRight') navRef.current.next()
      else if (event.key === 'ArrowLeft') navRef.current.prev()
    }
    // Capture: the app root stops non-Escape keys from bubbling to window.
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  function isInteractiveStageTarget(event: React.PointerEvent) {
    const target = event.target as HTMLElement | null
    if (!target) return false
    if (target.closest('button, input, textarea, a')) return true
    const video = target.closest('video')
    if (video) {
      const rect = video.getBoundingClientRect()
      // Native video controls live in the bottom strip of the element.
      if (event.clientY >= rect.bottom - 56) return true
    }
    return false
  }

  function onStagePointerDown(event: React.PointerEvent) {
    if (isInteractiveStageTarget(event)) return
    pressRef.current = { at: Date.now() }
    setHoldPaused(true)
  }

  function onStagePointerUp(event: React.PointerEvent) {
    const press = pressRef.current
    pressRef.current = null
    setHoldPaused(false)
    if (!press) return
    if (Date.now() - press.at > 250) {
      longHoldEndedAtRef.current = Date.now()
      return
    }
    const rect = event.currentTarget.getBoundingClientRect()
    if (event.clientX < rect.left + rect.width / 2) navRef.current.prev()
    else navRef.current.next()
  }

  function cancelPress() {
    pressRef.current = null
    setHoldPaused(false)
  }

  async function sendReply(event: React.FormEvent) {
    event.preventDefault()
    const value = replyText.trim()
    if (!value || sendingReply || !item) return
    setSendingReply(true)
    try {
      await client.sendText(entry.chatId, value, item.id || undefined)
      setReplyText('')
    } catch {
      // Quoting a third-party status can be rejected by the server when the
      // item is no longer resolvable; a plain reply to the author always
      // delivers — retry without the quote instead of losing the message.
      try {
        await client.sendText(entry.chatId, value)
        setReplyText('')
        toast.info('Reply sent without quote')
      } catch {
        toast.error('Could not send reply')
      }
    } finally {
      setSendingReply(false)
    }
  }

  function sendQuickReaction(emoji: string) {
    if (!item?.id) return
    if (typeof client.sendReaction !== 'function') return
    void client.sendReaction(item.id, emoji).catch(() => toast.error('Could not send reaction'))
  }

  function toggleAudio() {
    const audio = audioRef.current
    if (!audio) return
    if (audio.paused) void audio.play().catch(() => {})
    else audio.pause()
  }

  function handleMediaMetadata(event: React.SyntheticEvent<HTMLMediaElement>) {
    const duration = event.currentTarget.duration
    if (Number.isFinite(duration) && duration > 0) {
      setMediaDurationMs(Math.round(duration * 1000))
    }
  }

  function handleVideoPlay() {
    userPausedRef.current.video = false
    readyRef.current = true
    setMediaPaused(false)
    if (item) markCurrentSeen(item)
  }

  function handleVideoPause() {
    if (syncVideoPauseRef.current) {
      syncVideoPauseRef.current = false
      setMediaPaused(true)
      return
    }
    // The release click after a long hold can toggle the controls-bearing
    // video back to paused; resume instead of treating it as a user pause.
    if (Date.now() - longHoldEndedAtRef.current < 350) {
      void videoRef.current?.play().catch(() => {})
      return
    }
    setMediaPaused(true)
    userPausedRef.current.video = true
    resumeOnUnpauseRef.current.video = false
  }

  function handleAudioPlay() {
    userPausedRef.current.audio = false
    readyRef.current = true
    setMediaPaused(false)
    setAudioPlaying(true)
    if (item) markCurrentSeen(item)
  }

  function handleAudioPause() {
    setMediaPaused(true)
    setAudioPlaying(false)
    if (syncAudioPauseRef.current) {
      syncAudioPauseRef.current = false
    } else {
      userPausedRef.current.audio = true
      resumeOnUnpauseRef.current.audio = false
    }
  }

  function handleMediaEnded() {
    if (isAudio) {
      setAudioPlaying(false)
      userPausedRef.current.audio = false
    }
    if (uiPausedRef.current) {
      pendingEndedRef.current = true
      return
    }
    navRef.current.next()
  }

  function handleMediaError() {
    setMediaFailed(true)
    readyRef.current = true
    setMediaPaused(false)
    if (isAudio) setAudioPlaying(false)
  }

  const viewerBackground = isTextItem && item ? (item.backgroundColor ?? '#15181d') : '#000000'

  return (
    <section
      role="dialog"
      aria-modal="true"
      aria-label={`Status from ${entry.name}`}
      className="absolute inset-0 z-10 flex flex-col text-white"
      style={{ backgroundColor: viewerBackground }}
    >
      <div
        className="relative z-20 shrink-0 px-3 pt-3"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="flex items-center gap-1" aria-hidden="true">
          {(items ?? []).map((segment, segmentIndex) => (
            <span
              key={`${segment.id}-${segmentIndex}`}
              className="h-[3px] flex-1 overflow-hidden rounded-full bg-white/30"
            >
              <span
                className="block h-full rounded-full bg-white"
                style={{
                  width:
                    segmentIndex < index
                      ? '100%'
                      : segmentIndex === index
                        ? `${Math.round(progress * 1000) / 10}%`
                        : '0%',
                }}
              />
            </span>
          ))}
        </div>
        <div className="mt-2.5 flex items-center gap-2.5">
          <Avatar name={entry.name} id={entry.chatId} size={36} picture={picture ?? null} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[14px] font-semibold">{entry.name}</span>
            <span className="block text-[12px] text-white/65">
              {formatStatusTime(item?.timestamp || entry.timestamp)}
            </span>
          </span>
          {isMyStatus && item && client.deleteStatus ? (
            <GlassButton
              size="sm"
              pull={false}
              aria-label="Delete status"
              title="Delete status"
              icon={<TrashIcon size={16} />}
              disabled={deletingStatus}
              onClick={async () => {
                if (!item || !client.deleteStatus) return
                setDeletingStatus(true)
                try {
                  await client.deleteStatus(item.id)
                  toast.success('Status deleted')
                  statusStore.notifyPublished()
                  onClose()
                } catch {
                  toast.error('Could not delete status')
                } finally {
                  setDeletingStatus(false)
                }
              }}
              className="w-9 shrink-0 !px-0 text-red-300"
            />
          ) : null}
          <GlassButton
            size="sm"
            pull={false}
            aria-label="Close status viewer"
            icon={<CloseIcon size={17} />}
            onClick={onClose}
            className="w-9 shrink-0 !px-0 text-white"
          />
        </div>
      </div>

      <div
        className="relative min-h-0 flex-1 touch-none select-none"
        onPointerDown={onStagePointerDown}
        onPointerUp={onStagePointerUp}
        onPointerCancel={cancelPress}
        onPointerLeave={cancelPress}
      >
        {items === null ? (
          <div className="grid h-full place-items-center px-6 text-center text-[14px] text-white/70">
            Loading status…
          </div>
        ) : items.length === 0 || !item ? (
          <div className="grid h-full place-items-center px-6 text-center text-[14px] text-white/70">
            Status unavailable or expired
          </div>
        ) : isVideo ? (
          <div className="relative flex h-full items-center justify-center">
            {mediaUrl && !mediaFailed ? (
              <video
                key={item.id || String(index)}
                ref={videoRef}
                src={mediaUrl}
                autoPlay
                muted
                controls
                playsInline
                preload="auto"
                className="max-h-full w-full object-contain"
                onLoadedMetadata={handleMediaMetadata}
                onPlay={handleVideoPlay}
                onPlaying={handleVideoPlay}
                onPause={handleVideoPause}
                onEnded={handleMediaEnded}
                onError={handleMediaError}
              />
            ) : (
              <div className="flex flex-col items-center gap-2 text-white/70">
                <VideoIcon size={28} />
                <span className="text-[13px]">
                  {mediaFailed ? 'Could not load video' : 'Loading video…'}
                </span>
              </div>
            )}
            {item.text ? (
              <p className="pointer-events-none absolute inset-x-0 bottom-3 px-6 text-center text-[13px] leading-5 text-white/90 [text-shadow:0_1px_8px_rgba(0,0,0,0.9)]">
                {item.text}
              </p>
            ) : null}
          </div>
        ) : isAudio ? (
          <div className="flex h-full flex-col items-center justify-center gap-4 px-6">
            <span className="grid size-16 place-items-center rounded-full bg-white/10 text-white/80">
              <MicIcon size={26} />
            </span>
            {mediaUrl && !mediaFailed ? (
              <>
                <button
                  type="button"
                  aria-label={audioPlaying ? 'Pause audio' : 'Play audio'}
                  onClick={toggleAudio}
                  className="grid size-14 place-items-center rounded-full bg-white text-black transition-transform hover:scale-105"
                >
                  {audioPlaying ? (
                    <PauseIcon size={20} />
                  ) : (
                    <PlayIcon size={20} className="translate-x-[1px]" />
                  )}
                </button>
                <audio
                  key={item.id || String(index)}
                  ref={audioRef}
                  src={mediaUrl}
                  preload="metadata"
                  onLoadedMetadata={handleMediaMetadata}
                  onPlay={handleAudioPlay}
                  onPause={handleAudioPause}
                  onEnded={handleMediaEnded}
                  onError={handleMediaError}
                />
                <span className="text-[13px] text-white/70">
                  {item.duration ? `${item.duration}s` : 'Voice status'}
                </span>
              </>
            ) : (
              <span className="text-[13px] text-white/70">
                {mediaFailed ? 'Could not load audio' : 'Loading audio…'}
              </span>
            )}
            {item.text ? (
              <p className="max-w-sm text-center text-[15px] leading-6 text-white/85">
                {item.text}
              </p>
            ) : null}
          </div>
        ) : isImage ? (
          <div className="relative flex h-full items-center justify-center">
            {mediaUrl && !mediaFailed ? (
              <img
                src={mediaUrl}
                alt={item.text || 'Status'}
                draggable={false}
                className="max-h-full w-full object-contain"
                onError={() => {
                  setMediaFailed(true)
                  readyRef.current = true
                }}
              />
            ) : (
              <div className="flex flex-col items-center gap-2 text-white/70">
                <StatusIcon size={28} />
                <span className="text-[13px]">
                  {mediaFailed ? 'Could not load image' : 'Loading image…'}
                </span>
              </div>
            )}
            {item.text ? (
              <p className="pointer-events-none absolute inset-x-0 bottom-3 px-6 text-center text-[13px] leading-5 text-white/90 [text-shadow:0_1px_8px_rgba(0,0,0,0.9)]">
                {item.text}
              </p>
            ) : null}
          </div>
        ) : (
          <div
            className="grid h-full place-items-center px-8 py-10 text-center"
            style={{ color: item.textColor ?? '#ffffff' }}
          >
            <p className="max-w-md text-[26px] leading-snug font-medium whitespace-pre-wrap">
              {item.text || 'Status'}
            </p>
          </div>
        )}
      </div>

      <div
        className="relative z-20 shrink-0 px-3 pt-2 pb-4"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="mb-2 flex items-center justify-center gap-1">
          {STATUS_REACTIONS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              aria-label={`React with ${emoji}`}
              onClick={() => sendQuickReaction(emoji)}
              className="rounded-full p-1.5 text-[20px] leading-none transition-transform hover:scale-125"
            >
              {emoji}
            </button>
          ))}
        </div>
        <form className="flex items-center gap-2" onSubmit={sendReply}>
          <input
            value={replyText}
            onChange={(event) => setReplyText(event.target.value)}
            onFocus={() => setInputPaused(true)}
            onBlur={() => setInputPaused(false)}
            placeholder="Reply"
            aria-label="Reply to status"
            className="h-10 min-w-0 flex-1 rounded-full bg-white/15 px-4 text-[14px] text-white outline-none placeholder:text-white/55 focus:ring-2 focus:ring-white/40"
          />
          <button
            type="submit"
            aria-label="Send reply"
            disabled={!replyText.trim() || sendingReply}
            className="grid size-10 shrink-0 place-items-center rounded-full bg-white text-black transition-opacity disabled:opacity-40"
          >
            <SendIcon size={16} />
          </button>
        </form>
      </div>
    </section>
  )
}

/* ------------------------------ Channels ----------------------------- */

// Optional chat/newsletter fields from the client layer. They are read
// defensively (undefined simply means "not shown") so this file keeps
// compiling against clients that do not expose them yet.
type ChatExt = Chat & {
  isAnnouncement?: boolean
  subscribers?: number
  description?: string
  verified?: boolean
  joined?: boolean
  groupCount?: number
  subgroupCount?: number
  groupsCount?: number
  subgroupsCount?: number
  subgroups?: unknown
}

export type NewsletterHitLike = NewsletterHit & {
  category?: string
  categories?: string[]
  // False when the raw hit carried no subscriber count at all: the count
  // line is hidden instead of showing a fabricated "0 subscribers".
  subscribersKnown?: boolean
}

const DIRECTORY_PROBE_TERMS = ['news', 'technology', 'sports', 'entertainment', 'music']

function asChatExt(chat: Chat) {
  return chat as ChatExt
}

function formatCompactCount(value: number | null | undefined) {
  if (value === null || value === undefined || !Number.isFinite(value) || value < 0) return '0'
  if (value < 1000) return String(Math.floor(value))
  const units = [
    [1_000_000_000, 'B'],
    [1_000_000, 'M'],
    [1_000, 'K'],
  ] as const
  for (const [unit, label] of units) {
    if (value >= unit) {
      const scaled = value / unit
      const text =
        scaled >= 100
          ? String(Math.floor(scaled))
          : String(Math.round(scaled * 10) / 10).replace(/\.0$/, '')
      return `${text}${label}`
    }
  }
  return String(Math.floor(value))
}

function subscribersLabel(value: number | null | undefined) {
  return `${formatCompactCount(value)} ${value === 1 ? 'subscriber' : 'subscribers'}`
}

function VerifiedBadge({ size = 14 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      className="shrink-0 text-accent"
      role="img"
      aria-label="Verified channel"
    >
      <circle cx="12" cy="12" r="10" fill="currentColor" />
      <path
        d="M8.2 12.4l2.4 2.4 5.2-5.4"
        fill="none"
        stroke="white"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function UnreadBadge({
  count,
  muted,
  active,
}: {
  count: number
  muted?: boolean
  active?: boolean
}) {
  if (!count) return null
  return (
    <span
      className={cn(
        'grid h-[18px] min-w-[18px] shrink-0 place-items-center rounded-full px-1 text-[10px] font-semibold tabular-nums',
        muted ? 'bg-avatar text-avatar-ink' : active ? 'bg-white text-solid' : 'bg-solid text-white',
      )}
    >
      {count > 99 ? '99+' : count}
    </span>
  )
}

function categoryLabel(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed ? trimmed : null
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    for (const key of ['name', 'label', 'title', 'id']) {
      const label = categoryLabel(record[key])
      if (label) return label
    }
  }
  return null
}

function collectRawHits(raw: unknown): unknown[] {
  if (Array.isArray(raw)) {
    return raw.flatMap((item) => (Array.isArray(item) ? collectRawHits(item) : [item]))
  }
  if (raw && typeof raw === 'object') {
    const record = raw as Record<string, unknown>
    for (const key of ['newsletters', 'hits', 'results', 'data', 'items', 'channels']) {
      if (Array.isArray(record[key])) return collectRawHits(record[key])
    }
    if (Array.isArray(record.pages)) {
      return record.pages.flatMap((page) => collectRawHits(page))
    }
  }
  return []
}

function normalizeHit(raw: unknown): NewsletterHitLike | null {
  if (!raw || typeof raw !== 'object') return null
  const item = raw as Record<string, unknown>
  const id =
    typeof item.id === 'string' && item.id
      ? item.id
      : typeof item.idJid === 'string'
        ? item.idJid
        : ''
  if (!id) return null
  const subscribersRaw = item.subscribersCount ?? item.subscribers ?? item.subscriberCount
  const subscribersKnown =
    subscribersRaw !== undefined &&
    subscribersRaw !== null &&
    Number.isFinite(Number(subscribersRaw))
  const subscribers = subscribersKnown ? Number(subscribersRaw) : 0
  const verification = item.verified ?? item.verification
  const verified =
    typeof verification === 'boolean'
      ? verification
      : typeof verification === 'string'
        ? /verif/i.test(verification) && !/unverif/i.test(verification)
        : Boolean(verification)
  const pictureRaw = typeof item.picture === 'string' ? item.picture : ''
  const picture = pictureRaw.startsWith('/')
    ? `https://mmg.whatsapp.net${pictureRaw}`
    : pictureRaw
  const categoriesList = Array.isArray(item.categories)
    ? item.categories
        .map((category) => categoryLabel(category))
        .filter((category): category is string => category !== null)
    : []
  const singleCategory = categoryLabel(item.category)
  return {
    id,
    name: typeof item.name === 'string' && item.name ? item.name : id,
    description: typeof item.description === 'string' ? item.description : '',
    subscribers,
    picture,
    verified,
    subscribersKnown,
    handle: typeof item.handle === 'string' ? item.handle : null,
    ...(singleCategory ? { category: singleCategory } : {}),
    ...(categoriesList.length > 0 ? { categories: categoriesList } : {}),
  }
}

function normalizeNewsletterSearch(raw: unknown) {
  const hits: NewsletterHitLike[] = []
  for (const item of collectRawHits(raw)) {
    const hit = normalizeHit(item)
    if (hit && !hits.some((existing) => existing.id === hit.id)) hits.push(hit)
  }
  const categories: string[] = []
  const pushCategory = (value: unknown) => {
    const label = categoryLabel(value)
    if (label && !categories.includes(label)) categories.push(label)
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const record = raw as Record<string, unknown>
    const exposed = record.categories ?? record.categoryOptions
    if (Array.isArray(exposed)) exposed.forEach(pushCategory)
  }
  for (const hit of hits) {
    pushCategory(hit.category)
    hit.categories?.forEach(pushCategory)
  }
  return { hits, categories }
}

function mergeCategoryLists(current: string[], incoming: string[]) {
  const merged = [...current]
  for (const category of incoming) {
    if (!merged.includes(category)) merged.push(category)
  }
  return merged
}

function chatFromHit(hit: NewsletterHitLike): Chat {
  const chat: ChatExt = {
    id: hit.id,
    name: hit.name,
    isGroup: false,
    favorite: false,
    unread: 0,
    muted: false,
    pinned: false,
    archived: false,
    timestamp: Date.now(),
    preview: hit.description || '',
    previewFromMe: false,
    previewAck: 0,
    online: false,
    typing: false,
    subscribers: hit.subscribers,
    description: hit.description,
    verified: hit.verified,
  }
  return chat
}

// Follow / Following action shared by hit rows, the inline preview card and
// ChannelPreview. "Following" opens a two-step inline confirmation before
// calling onUnfollow, so leaving a channel is never a single stray click.
function FollowAction({
  hit,
  followed,
  showOpen,
  onFollow,
  onUnfollow,
  onOpen,
}: {
  hit: NewsletterHitLike
  followed: boolean
  showOpen?: boolean
  onFollow: (hit: NewsletterHitLike) => Promise<boolean> | void
  onUnfollow: (hit: NewsletterHitLike) => Promise<boolean> | void
  onOpen?: (hit: NewsletterHitLike) => void
}) {
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)

  useEffect(() => {
    setConfirming(false)
    setBusy(false)
  }, [hit.id, followed])

  async function run(action: (hit: NewsletterHitLike) => Promise<boolean> | void) {
    setBusy(true)
    try {
      await action(hit)
    } catch {
      /* the action reports its own failures; just reset the confirm state */
    } finally {
      setBusy(false)
      setConfirming(false)
    }
  }

  if (followed) {
    if (confirming) {
      return (
        <span
          className="flex shrink-0 items-center gap-1.5"
          onClick={(event) => event.stopPropagation()}
        >
          <span className="text-[12px] font-medium text-ink-2">Unfollow?</span>
          <GlassButton
            size="sm"
            material="tinted"
            className="bg-solid text-white"
            disabled={busy}
            onClick={() => void run(onUnfollow)}
          >
            Yes
          </GlassButton>
          <GlassButton size="sm" disabled={busy} onClick={() => setConfirming(false)}>
            No
          </GlassButton>
        </span>
      )
    }
    return (
      <span
        className="flex shrink-0 items-center gap-1.5"
        onClick={(event) => event.stopPropagation()}
      >
        {showOpen && onOpen ? (
          <GlassButton
            size="sm"
            material="tinted"
            className="bg-solid text-white"
            onClick={() => onOpen(hit)}
          >
            Open
          </GlassButton>
        ) : null}
        <GlassButton size="sm" disabled={busy} onClick={() => setConfirming(true)}>
          Following
        </GlassButton>
      </span>
    )
  }

  return (
    <span className="shrink-0" onClick={(event) => event.stopPropagation()}>
      <GlassButton
        size="sm"
        material="tinted"
        className="bg-solid text-white"
        disabled={busy}
        onClick={() => void run(onFollow)}
      >
        Follow
      </GlassButton>
    </span>
  )
}

// Right-panel channel preview (description, compact subscriber count,
// verified seal, follow state). Exported for the App to render in the
// detail panel; ChannelsList also shows a compact inline version of the
// same content until the App wires a preview selection through.
export function ChannelPreview({
  hit,
  followed,
  picture,
  onFollow,
  onUnfollow,
  onOpen,
  onClose,
}: {
  hit: NewsletterHitLike | null
  followed?: boolean
  picture?: string | null
  onFollow?: (hit: NewsletterHitLike) => Promise<boolean> | void
  onUnfollow?: (hit: NewsletterHitLike) => Promise<boolean> | void
  onOpen?: (hit: NewsletterHitLike) => void
  onClose?: () => void
}) {
  if (!hit) {
    return (
      <DetailEmpty
        icon={<MegaphoneIcon size={28} />}
        title="Select a channel"
        text="Choose a channel from the list to open the conversation."
      />
    )
  }

  const metaLine = [
    hit.subscribersKnown !== false ? subscribersLabel(hit.subscribers) : null,
    hit.handle ? `@${hit.handle.replace(/^@/, '')}` : null,
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <section className="relative flex h-full w-full flex-col items-center overflow-y-auto px-6 py-10 text-center">
      {onClose ? (
        <button
          type="button"
          aria-label="Close preview"
          onClick={onClose}
          className="absolute top-4 right-4 grid size-9 place-items-center rounded-full bg-accent/10 text-accent ring-1 ring-accent/20 transition-colors hover:bg-accent/20"
        >
          <CloseIcon size={18} />
        </button>
      ) : null}
      <Avatar name={hit.name} id={hit.id} size={84} picture={picture || hit.picture || null} />
      <h2 className="mt-4 flex max-w-full items-center gap-1.5 text-[18px] font-semibold tracking-[-0.02em] text-ink">
        <span className="truncate">{hit.name}</span>
        {hit.verified ? <VerifiedBadge size={18} /> : null}
      </h2>
      {metaLine ? <p className="mt-1 text-[12.5px] text-ink-2">{metaLine}</p> : null}
      {hit.description ? (
        <p className="mt-3 max-w-[340px] text-[13px] leading-5 whitespace-pre-wrap text-ink-2">
          {hit.description}
        </p>
      ) : null}
      <div className="mt-6">
        <FollowAction
          hit={hit}
          followed={Boolean(followed)}
          showOpen
          onFollow={onFollow ?? (async () => false)}
          onUnfollow={onUnfollow ?? (async () => false)}
          onOpen={onOpen}
        />
      </div>
    </section>
  )
}

export function ChannelsList({
  client,
  onOpen,
  avatars,
  onRequestAvatar,
  selectedId,
  selectedChannelId,
  refreshTick,
  onPreview,
  onFollowStateChange,
  externalFollow,
}: {
  client: WaClient
  onOpen: (chat: Chat) => void
  avatars?: Record<string, string | null>
  onRequestAvatar?: (id: string) => void
  selectedId?: string | null
  selectedChannelId?: string | null
  refreshTick?: number
  onPreview?: (hit: NewsletterHitLike | null) => void
  onFollowStateChange?: (id: string, followed: boolean) => void
  externalFollow?: { id: string; followed: boolean; tick: number } | null
}) {
  const { data, loading, reload } = useAsync(() => client.listNewsletters(), [client, refreshTick])
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<NewsletterHitLike[]>([])
  const [searching, setSearching] = useState(false)
  const [extra, setExtra] = useState<Chat[]>([])
  const [followOverrides, setFollowOverrides] = useState<Record<string, boolean>>({})

  // Follow/unfollow performed in the right-panel preview (owned by App)
  // flows back into the list's optimistic state, so row and preview never
  // disagree while listNewsletters catches up.
  useEffect(() => {
    if (!externalFollow) return
    setFollowOverrides((previous) =>
      previous[externalFollow.id] === externalFollow.followed
        ? previous
        : { ...previous, [externalFollow.id]: externalFollow.followed },
    )
  }, [externalFollow])
  const [previewHit, setPreviewHit] = useState<NewsletterHitLike | null>(null)
  const [localSelectedId, setLocalSelectedId] = useState<string | null>(null)
  const [categories, setCategories] = useState<string[]>([])
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null)
  const [directory, setDirectory] = useState<NewsletterHitLike[]>([])
  const [directoryLoading, setDirectoryLoading] = useState(true)
  const [createOpen, setCreateOpen] = useState(false)
  const [newChannelName, setNewChannelName] = useState('')
  const [newChannelDescription, setNewChannelDescription] = useState('')
  const [creatingChannel, setCreatingChannel] = useState(false)

  // Server data wins over optimistic extras for the same id; extras only
  // fill the gap until listNewsletters catches up with a fresh follow.
  const rawChannels = useMemo(() => {
    const byId = new Map<string, Chat>()
    for (const channel of [...extra, ...(data ?? [])]) byId.set(channel.id, channel)
    return [...byId.values()]
  }, [data, extra])
  // Archived channels (archived from the conversation panel, picked up via
  // refreshTick) and just-unfollowed channels leave the list right away.
  const channels = useMemo(
    () =>
      sortChats(
        rawChannels.filter(
          (channel) => !channel.archived && followOverrides[channel.id] !== false,
        ),
      ),
    [rawChannels, followOverrides],
  )
  const effectiveSelectedId = selectedChannelId ?? selectedId ?? localSelectedId
  const canCreateChannel = typeof client.createNewsletter === 'function'

  // Reconcile optimistic follow state with freshly loaded server data:
  // confirmed follows drop their override (and synthetic extra), confirmed
  // unfollows drop their tombstone, and an App-driven refreshTick makes
  // the server list authoritative for everything.
  const refreshTickRef = useRef(refreshTick)
  useEffect(() => {
    const tickChanged = refreshTickRef.current !== refreshTick
    refreshTickRef.current = refreshTick
    if (!data) return
    const dataIds = new Set(data.map((channel) => channel.id))
    setExtra((previous) => {
      const next = previous.filter((channel) => !dataIds.has(channel.id) && !tickChanged)
      return next.length === previous.length ? previous : next
    })
    setFollowOverrides((previous) => {
      let changed = false
      const next = { ...previous }
      for (const id of Object.keys(previous)) {
        if (previous[id] === true && (dataIds.has(id) || tickChanged)) {
          delete next[id]
          changed = true
        } else if (previous[id] === false && !dataIds.has(id)) {
          delete next[id]
          changed = true
        }
      }
      return changed ? next : previous
    })
  }, [data, refreshTick])

  function isFollowed(id: string) {
    return followOverrides[id] ?? rawChannels.some((channel) => channel.id === id)
  }

  useEffect(() => {
    if (!onRequestAvatar) return
    for (const channel of channels) onRequestAvatar(channel.id)
  }, [channels, onRequestAvatar])

  // Directory/suggestions visible without typing: prefer a paged search
  // entry point when the client exposes one, otherwise probe with generic
  // category terms (the underlying search requires a term).
  useEffect(() => {
    let alive = true
    void (async () => {
      const found: NewsletterHitLike[] = []
      let foundCategories: string[] = []
      const mergeRaw = (raw: unknown) => {
        const normalized = normalizeNewsletterSearch(raw)
        for (const hit of normalized.hits) {
          if (!found.some((existing) => existing.id === hit.id)) found.push(hit)
        }
        foundCategories = mergeCategoryLists(foundCategories, normalized.categories)
      }
      if (typeof client.searchNewslettersPage === 'function') {
        for (const term of DIRECTORY_PROBE_TERMS) {
          try {
            mergeRaw(await client.searchNewslettersPage(term))
          } catch {
            /* fall through to the next probe term */
          }
          if (!alive) return
          if (found.length > 0) break
        }
      }
      if (found.length === 0) {
        for (const term of DIRECTORY_PROBE_TERMS) {
          try {
            mergeRaw(await client.searchNewsletters(term))
          } catch {
            /* keep probing the remaining terms */
          }
          if (!alive) return
        }
      }
      if (!alive) return
      setDirectory(found)
      if (foundCategories.length > 0) {
        setCategories((previous) => mergeCategoryLists(previous, foundCategories))
      }
      setDirectoryLoading(false)
    })()
    return () => {
      alive = false
    }
  }, [client])

  useEffect(() => {
    const term = query.trim()
    const hasTerm = term.length >= 2
    // Query text and category filter are independent: a selected category
    // searches with a generic probe term plus the categories option when
    // no query is typed, and never overwrites what the user typed.
    if (!hasTerm && !selectedCategory) {
      setHits([])
      setSearching(false)
      return
    }
    let alive = true
    setSearching(true)
    const timer = window.setTimeout(() => {
      const effectiveTerm = hasTerm ? term : DIRECTORY_PROBE_TERMS[0]
      void client.searchNewsletters(
        effectiveTerm,
        selectedCategory ? { categories: [selectedCategory] } : undefined,
      )
        .then((raw) => {
          if (!alive) return
          const normalized = normalizeNewsletterSearch(raw)
          setHits(normalized.hits)
          if (normalized.categories.length > 0) {
            setCategories((previous) => mergeCategoryLists(previous, normalized.categories))
          }
        })
        .catch(() => {
          if (alive) setHits([])
        })
        .finally(() => {
          if (alive) setSearching(false)
        })
    }, 450)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [client, query, selectedCategory])

  async function follow(hit: NewsletterHitLike): Promise<boolean> {
    try {
      const ok = await client.followNewsletter(hit.id)
      if (!ok) {
        toast.error('Could not follow channel')
        return false
      }
      toast.success(`You now follow ${hit.name}`)
      // listNewsletters may lag behind a fresh follow; show it right away.
      setFollowOverrides((previous) => ({ ...previous, [hit.id]: true }))
      setExtra((previous) =>
        previous.some((item) => item.id === hit.id) ? previous : [...previous, chatFromHit(hit)],
      )
      onFollowStateChange?.(hit.id, true)
      reload()
      return true
    } catch {
      toast.error('Could not follow channel')
      return false
    }
  }

  async function unfollow(hit: NewsletterHitLike): Promise<boolean> {
    if (typeof client.unfollowNewsletter !== 'function') {
      toast.error('Could not unfollow channel')
      return false
    }
    try {
      await client.unfollowNewsletter?.(hit.id)
    } catch {
      toast.error('Could not unfollow channel')
      return false
    }
    toast.success(`You unfollowed ${hit.name}`)
    setFollowOverrides((previous) => ({ ...previous, [hit.id]: false }))
    setExtra((previous) => previous.filter((item) => item.id !== hit.id))
    onFollowStateChange?.(hit.id, false)
    reload()
    return true
  }

  function openHit(hit: NewsletterHitLike) {
    const chat = rawChannels.find((channel) => channel.id === hit.id) ?? chatFromHit(hit)
    setLocalSelectedId(hit.id)
    setPreviewHit(null)
    onPreview?.(null)
    onOpen(chat)
  }

  function handleHitClick(hit: NewsletterHitLike) {
    // Already-followed hits open the channel; new hits open its preview
    // first, so following is always a deliberate action from the preview
    // (or from the row's Follow button).
    if (isFollowed(hit.id)) {
      openHit(hit)
      return
    }
    // When the App supplies onPreview it renders the preview itself (in
    // the detail panel); the inline card below is only the fallback when
    // it does not, so there is never more than one preview.
    if (typeof onPreview === 'function') {
      setLocalSelectedId(hit.id)
      onPreview(hit)
      return
    }
    const next = previewHit?.id === hit.id ? null : hit
    setPreviewHit(next)
    if (next) setLocalSelectedId(next.id)
  }

  function pickCategory(category: string | null) {
    // Category selection never touches the typed query.
    setSelectedCategory(category)
  }

  async function createChannel() {
    const name = newChannelName.trim()
    if (!name || creatingChannel) return
    if (typeof client.createNewsletter !== 'function') {
      toast.error('Could not create channel')
      return
    }
    setCreatingChannel(true)
    try {
      await client.createNewsletter?.({ name, description: newChannelDescription.trim() })
      toast.success('Channel created')
      setNewChannelName('')
      setNewChannelDescription('')
      setCreateOpen(false)
      reload()
    } catch {
      toast.error('Could not create channel')
    } finally {
      setCreatingChannel(false)
    }
  }

  function renderPreviewCard(hit: NewsletterHitLike) {
    return (
      <div className="mx-2.5 mb-2 rounded-2xl bg-fill/60 px-3 py-3 ring-1 ring-line/60">
        <div className="flex items-start gap-3">
          <Avatar
            name={hit.name}
            id={hit.id}
            size={44}
            picture={hit.picture || avatars?.[hit.id] || null}
          />
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5">
              <span className="truncate text-[14px] font-semibold text-ink">{hit.name}</span>
              {hit.verified ? <VerifiedBadge /> : null}
            </span>
            <span className="mt-0.5 block truncate text-[12px] text-ink-2">
              {hit.subscribersKnown !== false
                ? subscribersLabel(hit.subscribers)
                : hit.handle
                  ? `@${hit.handle.replace(/^@/, '')}`
                  : 'Channel'}
              {hit.subscribersKnown !== false && hit.handle
                ? ` · @${hit.handle.replace(/^@/, '')}`
                : ''}
            </span>
          </span>
          <button
            type="button"
            aria-label="Close preview"
            onClick={(event) => {
              event.stopPropagation()
              setPreviewHit(null)
              onPreview?.(null)
            }}
            className="grid size-7 shrink-0 place-items-center rounded-full text-ink-2 transition-colors hover:bg-row-hover"
          >
            <CloseIcon size={15} />
          </button>
        </div>
        {hit.description ? (
          <p className="mt-2.5 text-[12.5px] leading-5 whitespace-pre-wrap text-ink-2">
            {hit.description}
          </p>
        ) : null}
        <div className="mt-3 flex justify-end">
          <FollowAction
            hit={hit}
            followed={isFollowed(hit.id)}
            showOpen
            onFollow={(item) => follow(item)}
            onUnfollow={(item) => unfollow(item)}
            onOpen={(item) => openHit(item)}
          />
        </div>
      </div>
    )
  }

  function renderHit(hit: NewsletterHitLike) {
    const followed = isFollowed(hit.id)
    const expanded = previewHit?.id === hit.id
    return (
      <div key={hit.id}>
        <div
          role="button"
          tabIndex={0}
          onClick={() => handleHitClick(hit)}
          onKeyDown={(event) => {
            // Enter/Space on inner buttons belongs to those buttons.
            if (event.target !== event.currentTarget) return
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              handleHitClick(hit)
            }
          }}
          className={cn(
            'flex min-h-[66px] cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2 transition-colors hover:bg-row-hover',
            hit.id === effectiveSelectedId && 'bg-fill',
          )}
        >
          <Avatar
            name={hit.name}
            id={hit.id}
            size={40}
            picture={hit.picture || avatars?.[hit.id] || null}
          />
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5">
              <span className="truncate text-[14px] font-semibold text-ink">{hit.name}</span>
              {hit.verified ? <VerifiedBadge /> : null}
            </span>
            {hit.description ? (
              <span className="mt-0.5 block truncate text-[12.5px] text-ink-2">
                {hit.description}
              </span>
            ) : null}
            {/* Subscriber count stays visible even when a description is present. */}
            {hit.subscribersKnown !== false ? (
              <span className="mt-0.5 block truncate text-[11.5px] text-ink-3">
                {subscribersLabel(hit.subscribers)}
              </span>
            ) : null}
          </span>
          <FollowAction
            hit={hit}
            followed={followed}
            onFollow={(item) => follow(item)}
            onUnfollow={(item) => unfollow(item)}
            onOpen={(item) => openHit(item)}
          />
        </div>
        {expanded ? renderPreviewCard(hit) : null}
      </div>
    )
  }

  function renderChannelRow(channel: Chat) {
    const selected = channel.id === effectiveSelectedId
    return (
      <button
        key={channel.id}
        type="button"
        aria-current={selected ? 'true' : undefined}
        onClick={() => {
          setLocalSelectedId(channel.id)
          setPreviewHit(null)
          onPreview?.(null)
          onOpen(channel)
        }}
        className={cn(
          'flex h-[66px] w-full items-center gap-3 rounded-xl px-2.5 text-left transition-colors hover:bg-row-hover',
          selected && 'bg-fill',
        )}
      >
        <Avatar
          name={channel.name}
          id={channel.id}
          size={40}
          group
          picture={avatars?.[channel.id] ?? null}
        />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="truncate text-[14px] font-semibold text-ink">{channel.name}</span>
            {asChatExt(channel).verified ? <VerifiedBadge /> : null}
          </span>
          <span
            className={cn(
              'mt-0.5 block truncate text-[12.5px] text-ink-2',
              channel.unread > 0 && 'font-semibold text-ink',
            )}
          >
            {channel.preview || 'Channel'}
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1">
          <span
            className={cn(
              'text-[11px] tabular-nums',
              channel.unread > 0 ? 'font-semibold text-accent' : 'text-ink-2',
            )}
          >
            {formatListTime(channel.timestamp)}
          </span>
          {channel.muted || channel.pinned || channel.unread > 0 ? (
            <span className="flex items-center gap-1">
              {channel.muted ? (
                <BellOffIcon size={12} className="shrink-0 text-ink-2" />
              ) : null}
              {channel.pinned ? <PinIcon size={12} className="shrink-0 text-ink-2" /> : null}
              <UnreadBadge count={channel.unread} muted={channel.muted} />
            </span>
          ) : null}
        </span>
      </button>
    )
  }

  const chipClass = (active: boolean) =>
    cn(
      'shrink-0 rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-colors',
      active ? 'bg-solid text-white' : 'bg-fill text-ink-2 hover:bg-row-hover',
    )

  return (
    <section className="flex h-full w-full flex-col">
      <ListHeader title="Channels" count={channels.length}>
        <div className="mt-3">
          <GlassInput
            size="sm"
            aria-label="Search channels"
            placeholder="Search channels"
            value={query}
            onValueChange={setQuery}
            start={<SearchIcon />}
            className="wui-input-focus w-full"
          />
        </div>
        {categories.length > 0 ? (
          <div className="mt-2.5 flex gap-1.5 overflow-x-auto pb-0.5">
            <button type="button" onClick={() => pickCategory(null)} className={chipClass(!selectedCategory)}>
              All
            </button>
            {categories.map((category) => (
              <button
                key={category}
                type="button"
                onClick={() => pickCategory(category)}
                className={cn(chipClass(selectedCategory === category), 'max-w-[150px] truncate')}
              >
                {category}
              </button>
            ))}
          </div>
        ) : null}
        {canCreateChannel && !createOpen ? (
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="mt-2.5 flex items-center gap-1.5 rounded-full bg-fill px-3 py-1.5 text-[12.5px] font-semibold text-ink transition-colors hover:bg-row-hover"
          >
            <PlusIcon size={14} /> New channel
          </button>
        ) : null}
      </ListHeader>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {createOpen ? (
          <form
            className="mx-1 mt-1 mb-2 rounded-2xl bg-fill/60 p-3 ring-1 ring-line/60"
            onSubmit={(event) => {
              event.preventDefault()
              void createChannel()
            }}
          >
            <p className="text-[13px] font-semibold text-ink">New channel</p>
            <div className="mt-2.5 space-y-2">
              <GlassInput
                size="sm"
                aria-label="Channel name"
                placeholder="Channel name"
                value={newChannelName}
                onValueChange={setNewChannelName}
                className="wui-input-focus w-full"
              />
              <GlassInput
                size="sm"
                aria-label="Channel description"
                placeholder="Description (optional)"
                value={newChannelDescription}
                onValueChange={setNewChannelDescription}
                className="wui-input-focus w-full"
              />
            </div>
            <div className="mt-3 flex items-center justify-end gap-2">
              <GlassButton size="sm" onClick={() => setCreateOpen(false)}>
                Cancel
              </GlassButton>
              <GlassButton
                size="sm"
                material="tinted"
                className="bg-solid text-white"
                disabled={!newChannelName.trim() || creatingChannel}
                onClick={() => void createChannel()}
              >
                Create
              </GlassButton>
            </div>
          </form>
        ) : null}

        {query.trim().length >= 2 || selectedCategory ? (
          <>
            <p className="px-3 pt-1 pb-1.5 text-[11px] font-semibold tracking-wide text-ink-2 uppercase">
              Results
            </p>
            {searching ? (
              <SkeletonRows count={3} />
            ) : hits.length === 0 ? (
              <p className="px-5 py-8 text-center text-[12.5px] text-ink-2">
                No channels found.
              </p>
            ) : (
              hits.map((hit) => renderHit(hit))
            )}
          </>
        ) : (
          <>
            {loading ? (
              <SkeletonRows />
            ) : channels.length === 0 ? (
              !directoryLoading && directory.length === 0 ? (
                <p className="px-5 py-14 text-center text-[12.5px] leading-5 text-ink-2">
                  You don't follow any channel yet. Search above or browse suggestions to find
                  channels.
                </p>
              ) : null
            ) : (
              <>
                <p className="px-3 pt-1 pb-1.5 text-[11px] font-semibold tracking-wide text-ink-2 uppercase">
                  My channels
                </p>
                {channels.map((channel) => renderChannelRow(channel))}
              </>
            )}

            {directoryLoading ? (
              <>
                <p className="px-3 pt-4 pb-1.5 text-[11px] font-semibold tracking-wide text-ink-2 uppercase">
                  Discover channels
                </p>
                <SkeletonRows count={3} />
              </>
            ) : directory.length > 0 ? (
              <>
                <p className="px-3 pt-4 pb-1.5 text-[11px] font-semibold tracking-wide text-ink-2 uppercase">
                  Discover channels
                </p>
                {directory.map((hit) => renderHit(hit))}
              </>
            ) : null}
          </>
        )}
      </div>
    </section>
  )
}

/* ----------------------------- Communities ----------------------------- */

// Counts learned from a detail visit fill the list subtitle
// ("N members · M groups") until listCommunities exposes group counts.
const communityMetaCache = new Map<string, { members?: number; groups?: number }>()

function communityMetaLine(community: Chat, loadedGroups?: number) {
  const ext = asChatExt(community)
  const meta = communityMetaCache.get(community.id)
  const members = community.participants ?? meta?.members
  const groups =
    loadedGroups ??
    ext.groupCount ??
    ext.subgroupCount ??
    ext.groupsCount ??
    ext.subgroupsCount ??
    (Array.isArray(ext.subgroups) ? ext.subgroups.length : undefined) ??
    meta?.groups
  const parts: string[] = []
  if (members !== undefined) parts.push(`${members} ${members === 1 ? 'member' : 'members'}`)
  if (groups !== undefined) parts.push(`${groups} ${groups === 1 ? 'group' : 'groups'}`)
  return parts.length > 0 ? parts.join(' · ') : null
}

export function CommunitiesList({
  client,
  selectedId,
  onSelect,
  avatars,
  onRequestAvatar,
}: {
  client: WaClient
  selectedId: string | null
  onSelect: (community: Chat) => void
  avatars?: Record<string, string | null>
  onRequestAvatar?: (id: string) => void
}) {
  const { data, loading, reload } = useAsync(() => client.listCommunities(), [client])
  const communities = data ?? []
  const [createOpen, setCreateOpen] = useState(false)
  const [newName, setNewName] = useState('')
  const [newDescription, setNewDescription] = useState('')
  const [creating, setCreating] = useState(false)
  const [groupOptions, setGroupOptions] = useState<Chat[]>([])
  const [groupsLoading, setGroupsLoading] = useState(false)
  const [pickedGroups, setPickedGroups] = useState<Set<string>>(new Set())

  useEffect(() => {
    if (!onRequestAvatar) return
    for (const community of communities) onRequestAvatar(community.id)
  }, [communities, onRequestAvatar])

  useEffect(() => {
    if (!createOpen) return
    let alive = true
    setGroupsLoading(true)
    client
      .listChats()
      .then((list) => {
        if (alive) setGroupOptions(list.filter((chat) => chat.isGroup))
      })
      .catch(() => {
        if (alive) setGroupOptions([])
      })
      .finally(() => {
        if (alive) setGroupsLoading(false)
      })
    return () => {
      alive = false
    }
  }, [client, createOpen])

  const communityIds = new Set(communities.map((community) => community.id))
  const selectableGroups = groupOptions.filter(
    (group) => group.isGroup && !communityIds.has(group.id),
  )

  function toggleGroup(id: string) {
    setPickedGroups((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  async function createCommunity() {
    const name = newName.trim()
    if (!name || creating) return
    if (typeof client.createCommunity !== 'function') {
      toast.error('Could not create community')
      return
    }
    setCreating(true)
    try {
      await client.createCommunity?.({
        name,
        description: newDescription.trim(),
        subgroupIds: [...pickedGroups],
      })
      toast.success('Community created')
      setNewName('')
      setNewDescription('')
      setPickedGroups(new Set())
      setCreateOpen(false)
      reload()
    } catch {
      toast.error('Could not create community')
    } finally {
      setCreating(false)
    }
  }

  return (
    <section className="flex h-full w-full flex-col">
      <ListHeader title="Communities" count={communities.length}>
        <button
          type="button"
          onClick={() => setCreateOpen((open) => !open)}
          className="mt-2 flex items-center gap-1.5 rounded-full bg-fill px-3 py-1.5 text-[12.5px] font-semibold text-ink transition-colors hover:bg-row-hover"
        >
          <PlusIcon size={14} /> New community
        </button>
      </ListHeader>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {createOpen ? (
          <form
            className="mx-1 mt-1 mb-2 rounded-2xl bg-fill/60 p-3 ring-1 ring-line/60"
            onSubmit={(event) => {
              event.preventDefault()
              void createCommunity()
            }}
          >
            <p className="text-[13px] font-semibold text-ink">New community</p>
            <div className="mt-2.5 space-y-2">
              <GlassInput
                size="sm"
                aria-label="Community name"
                placeholder="Community name"
                value={newName}
                onValueChange={setNewName}
                className="wui-input-focus w-full"
              />
              <GlassInput
                size="sm"
                aria-label="Community description"
                placeholder="Description (optional)"
                value={newDescription}
                onValueChange={setNewDescription}
                className="wui-input-focus w-full"
              />
            </div>
            <p className="mt-3 text-[11px] font-semibold tracking-wide text-ink-2 uppercase">
              Groups
            </p>
            {groupsLoading ? (
              <p className="px-1 py-3 text-[12.5px] text-ink-2">Loading groups…</p>
            ) : selectableGroups.length === 0 ? (
              <p className="px-1 py-3 text-[12.5px] text-ink-2">No existing groups found.</p>
            ) : (
              <div className="mt-1.5 max-h-44 space-y-0.5 overflow-y-auto">
                {selectableGroups.map((group) => {
                  const picked = pickedGroups.has(group.id)
                  return (
                    <button
                      key={group.id}
                      type="button"
                      aria-pressed={picked}
                      onClick={() => toggleGroup(group.id)}
                      className={cn(
                        'flex h-11 w-full items-center gap-2.5 rounded-xl px-2 text-left transition-colors hover:bg-row-hover',
                        picked && 'bg-fill',
                      )}
                    >
                      <Avatar name={group.name} id={group.id} size={30} group picture={avatars?.[group.id] ?? null} />
                      <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink">
                        {group.name}
                      </span>
                      {picked ? <CheckIcon size={16} className="shrink-0 text-accent" /> : null}
                    </button>
                  )
                })}
              </div>
            )}
            <div className="mt-3 flex items-center justify-end gap-2">
              <GlassButton size="sm" onClick={() => setCreateOpen(false)}>
                Cancel
              </GlassButton>
              <GlassButton
                size="sm"
                material="tinted"
                className="bg-solid text-white"
                disabled={!newName.trim() || creating}
                onClick={() => void createCommunity()}
              >
                Create
              </GlassButton>
            </div>
          </form>
        ) : null}

        {loading ? (
          <SkeletonRows />
        ) : communities.length === 0 ? (
          <p className="px-5 py-14 text-center text-[12.5px] leading-5 text-ink-2">
            You are not part of any community.
          </p>
        ) : (
          communities.map((community) => (
            <button
              key={community.id}
              type="button"
              onClick={() => onSelect(community)}
              aria-current={community.id === selectedId ? 'true' : undefined}
              className={cn(
                'flex h-[66px] w-full items-center gap-3 rounded-xl px-2.5 text-left transition-colors hover:bg-row-hover',
                community.id === selectedId && 'bg-fill',
              )}
            >
              <Avatar name={community.name} id={community.id} size={40} group picture={avatars?.[community.id] ?? null} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] font-semibold text-ink">{community.name}</span>
                <span className="block truncate text-[12.5px] text-ink-2">
                  {communityMetaLine(community) || community.preview || 'Community'}
                </span>
              </span>
              <span className="flex shrink-0 flex-col items-end gap-1">
                <span className="text-[11px] tabular-nums text-ink-2">
                  {formatListTime(community.timestamp)}
                </span>
                <UnreadBadge count={community.unread} muted={community.muted} />
              </span>
            </button>
          ))
        )}
      </div>
    </section>
  )
}

export function CommunityDetail({
  client,
  community,
  onOpenChat,
  avatars,
  onRequestAvatar,
  onBack,
}: {
  client: WaClient
  community: Chat | null
  onOpenChat: (chat: Chat) => void
  avatars?: Record<string, string | null>
  onRequestAvatar?: (id: string) => void
  onBack?: () => void
}) {
  const { data, loading: subgroupsLoading } = useAsync(
    () => (community ? client.getCommunitySubgroups(community.id) : Promise.resolve([])),
    [client, community?.id],
  )
  const subgroups = data ?? []
  const [info, setInfo] = useState<ChatInfo | null>(null)

  useEffect(() => {
    if (!community) {
      setInfo(null)
      return
    }
    let alive = true
    setInfo(null)
    client
      .getChatInfo(community.id)
      .then((value) => {
        if (alive) setInfo(value)
      })
      .catch(() => {
        if (alive) setInfo(null)
      })
    return () => {
      alive = false
    }
  }, [client, community?.id])

  useEffect(() => {
    if (!onRequestAvatar) return
    if (community) onRequestAvatar(community.id)
    for (const group of subgroups) onRequestAvatar(group.id)
  }, [community, subgroups, onRequestAvatar])

  // Cache counts for the list subtitle on the next visit.
  useEffect(() => {
    if (!community || subgroupsLoading) return
    communityMetaCache.set(community.id, {
      members: community.participants ?? info?.participants?.length,
      groups: subgroups.length,
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [community?.id, community?.participants, info, subgroupsLoading, subgroups.length])

  if (!community) {
    return (
      <DetailEmpty
        icon={<UsersIcon size={28} />}
        title="No community selected"
        text="Choose a community to see its groups."
      />
    )
  }

  const ext = asChatExt(community)
  const description =
    info?.description?.trim() || info?.about?.trim() || ext.description?.trim() || ''
  const meParticipant = info?.participants?.find((participant) => participant.isMe)
  const meKnown = meParticipant !== undefined
  const meIsAdmin = meParticipant?.isAdmin === true
  const metaLine = communityMetaLine(community, subgroupsLoading ? undefined : subgroups.length)

  const announcements = subgroups.filter((group) => asChatExt(group).isAnnouncement === true)
  const regularGroups = subgroups.filter((group) => asChatExt(group).isAnnouncement !== true)

  function renderGroupRow(group: Chat, announcement: boolean) {
    const groupExt = asChatExt(group)
    const notJoined = groupExt.joined === false
    return (
      <button
        key={group.id}
        type="button"
        onClick={() => onOpenChat(group)}
        className="flex h-[60px] w-full items-center gap-3 rounded-xl px-2.5 text-left transition-colors hover:bg-row-hover"
      >
        <span className="relative shrink-0">
          <Avatar name={group.name} id={group.id} size={38} group picture={avatars?.[group.id] ?? null} />
          {announcement ? (
            <span className="absolute -right-1 -bottom-1 grid size-[18px] place-items-center rounded-full bg-badge text-white ring-2 ring-canvas">
              <MegaphoneIcon size={10} />
            </span>
          ) : null}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="truncate text-[13.5px] font-semibold text-ink">{group.name}</span>
            {notJoined ? (
              <span className="shrink-0 rounded-full bg-fill px-1.5 py-0.5 text-[10px] font-medium text-ink-2">
                Not joined
              </span>
            ) : null}
          </span>
          <span
            className={cn(
              'block truncate text-[12px] text-ink-2',
              group.unread > 0 && 'font-semibold text-ink',
            )}
          >
            {group.preview ||
              (announcement
                ? 'Announcements'
                : group.participants
                  ? `${group.participants} members`
                  : 'Group')}
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1">
          <span className="text-[11px] tabular-nums text-ink-2">
            {formatListTime(group.timestamp)}
          </span>
          <UnreadBadge count={group.unread} muted={group.muted} />
        </span>
      </button>
    )
  }

  return (
    <section className="h-full w-full overflow-y-auto px-6 py-8">
      {onBack ? (
        <div className="mx-auto w-full max-w-lg">
          <button
            type="button"
            onClick={onBack}
            className="mb-4 flex items-center gap-1.5 rounded-full bg-fill px-3 py-1.5 text-[12.5px] font-semibold text-ink transition-colors hover:bg-row-hover"
          >
            <ArrowLeftIcon size={14} /> Back
          </button>
        </div>
      ) : null}

      <div className="mx-auto flex w-full max-w-lg flex-col items-center text-center">
        <Avatar name={community.name} id={community.id} size={76} group picture={avatars?.[community.id] ?? null} />
        <h2 className="mt-4 flex max-w-full items-center gap-1.5 text-[19px] font-semibold tracking-[-0.02em] text-ink">
          <span className="truncate">{community.name}</span>
          {ext.verified ? <VerifiedBadge size={17} /> : null}
        </h2>
        <p className="mt-1 text-[12.5px] text-ink-2">{metaLine ?? 'Community'}</p>
        {description ? (
          <p className="mt-2.5 max-w-[420px] text-[13px] leading-5 whitespace-pre-wrap text-ink-2">
            {description}
          </p>
        ) : null}
      </div>

      {subgroupsLoading ? (
        <div className="mx-auto mt-8 w-full max-w-lg">
          <SkeletonRows count={4} />
        </div>
      ) : (
        <>
          {announcements.length > 0 ? (
            <>
              <h3 className="mx-auto mt-8 flex w-full max-w-lg items-center gap-1.5 text-[11px] font-semibold tracking-wide text-ink-2 uppercase">
                <MegaphoneIcon size={13} /> Announcements
              </h3>
              {meKnown && !meIsAdmin ? (
                <p className="mx-auto mt-1.5 w-full max-w-lg text-[12px] text-ink-3">
                  Only admins can post announcements.
                </p>
              ) : null}
              <div className="mx-auto mt-2 w-full max-w-lg space-y-0.5">
                {announcements.map((group) => renderGroupRow(group, true))}
              </div>
            </>
          ) : null}

          <h3 className="mx-auto mt-8 w-full max-w-lg text-[11px] font-semibold tracking-wide text-ink-2 uppercase">
            Groups
          </h3>
          <div className="mx-auto mt-2 w-full max-w-lg space-y-0.5">
            {regularGroups.length === 0 ? (
              <p className="py-6 text-center text-[12.5px] text-ink-2">No groups yet.</p>
            ) : (
              regularGroups.map((group) => renderGroupRow(group, false))
            )}
          </div>
        </>
      )}
    </section>
  )
}

export function ChannelsEmpty() {
  return (
    <DetailEmpty
      icon={<MegaphoneIcon size={28} />}
      title="Select a channel"
      text="Choose a channel from the list to open the conversation."
    />
  )
}
